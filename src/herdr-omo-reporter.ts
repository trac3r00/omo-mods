import { openSync, writeSync } from "node:fs";
import { win32 } from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@code-yeongyu/senpi";
import { taskDirs } from "./modules/activity/collect.ts";
import { CoreReporter, RESUME_CONTROL } from "./modules/herdr/core-reporter.ts";
import { countRunningChildren, HerdrReporter, type ReporterStore, type SessionRef } from "./modules/herdr/reporter.ts";
import { inHerdr } from "./shared/herdr.ts";
import { inHerdrCore } from "./shared/herdr-core.ts";
import { type HerdrSend, socketSend } from "./shared/herdr-socket.ts";
import { safeInterval } from "./shared/timers.ts";

const POLL_MS = 4_000;
/** Herdr is asked whether the pane still shows our agent every Nth tick (20 s): publishing is deduped, this read is not. */
export const VERIFY_EVERY_TICKS = 5;

function sessionRefOf(ctx: ExtensionContext): SessionRef {
	const file = ctx.sessionManager.getSessionFile?.();
	if (typeof file === "string" && win32.isAbsolute(file) && !RESUME_CONTROL.test(file)) return { agent_session_path: file };
	const id = ctx.sessionManager.getSessionId();
	return id && !RESUME_CONTROL.test(id) && !id.startsWith("-") ? { agent_session_id: id } : {};
}

function isBlockedEvent(data: unknown): data is { id: string; active: boolean; label?: string; kind?: string } {
	return typeof data === "object" && data !== null && typeof (data as { id?: unknown }).id === "string" && typeof (data as { active?: unknown }).active === "boolean";
}

/** OmO's goal extension publishes this while a goal waits to resume itself (cache keep-warm backstop, provider retry, grace). */
const GOAL_TIMER_EVENT = "goal_continuation_timer_state";

function goalWaitOf(data: unknown): string | undefined | null {
	const event = data as { armed?: unknown; kind?: unknown } | null;
	if (typeof event?.armed !== "boolean") return null;
	return event.armed ? (typeof event.kind === "string" ? event.kind : "monitor") : undefined;
}

/**
 * Herdr agent-state reporter for OmO. The file name matches `herdr-*.ts`, which is how OmO's
 * built-in reporter recognises a user reporter and stands down, so exactly one reporter owns
 * the pane. Nothing here is awaited on session start: a slow Herdr socket must not stall the
 * extension startup chain.
 */
let tty: number | undefined;

/**
 * Writes straight to the controlling terminal: OmO takes over process.stdout and diverts writes that
 * are not its own frames, so a status record sent there never reaches herdr-core.
 */
export function writeTerminal(sequence: string): void {
	try {
		tty ??= openSync(process.platform === "win32" ? "CONOUT$" : "/dev/tty", "w");
		writeSync(tty, sequence);
	} catch {
		process.stdout.write(sequence);
	}
}

/**
 * OmO's built-in herdr extension also writes an OSC 7501 status through `ui.setProgramStatus` when it defers to this
 * reporter (deferring only stops its socket client). Its report calls a finished turn idle while background sessions or
 * open-ended monitors run and knows no goal waits; both writers dedupe only against themselves, so its idle landed
 * after our working and Herdr.app showed the pane done. Every extension shares one `ui` (see hud-extras.ts), so muting
 * the setter makes this reporter the pane's only status writer. Returns the restore.
 */
export function muteHostProgramStatus(ui: ExtensionContext["ui"]): () => void {
	const original = ui.setProgramStatus;
	if (typeof original !== "function") return () => {};
	const muted: typeof original = () => {};
	ui.setProgramStatus = muted;
	return () => {
		if (ui.setProgramStatus === muted) ui.setProgramStatus = original;
	};
}

type Ctx = ExtensionContext;

/** What differs between the two reporters; the OmO events that drive them are wired once in `reportSessionStatus`. */
interface StatusSink<R extends ReporterStore> {
	name: string;
	create(): R;
	publish(reporter: R): void;
	syncSession?(reporter: R, ctx: Ctx): void;
	/** After the first state refresh: claim the pane and send the first report. Returns extra teardown. */
	start(reporter: R, ctx: Ctx, reason: string | undefined): (() => void) | undefined;
	tick(reporter: R, ctx: Ctx): Promise<void>;
	agentStart(reporter: R, ctx: Ctx): void;
	stop(reporter: R, reason: string | undefined): Promise<void> | void;
}

function reportSessionStatus<R extends ReporterStore>(pi: ExtensionAPI, sink: StatusSink<R>): void {
	let reporter: R | undefined;
	let poll: ReturnType<typeof setInterval> | undefined;
	const unsubscribe: Array<() => void> = [];
	const refresh = (active: R, ctx: Ctx): void => {
		sink.syncSession?.(active, ctx);
		active.setTurn(!ctx.isIdle());
		active.setChildren(countRunningChildren(taskDirs(ctx.cwd), ctx.sessionManager.getSessionId()));
	};
	const on = (event: string, apply: (active: R, data: unknown) => boolean) =>
		pi.events.on(event, (data: unknown) => {
			if (reporter && apply(reporter, data)) sink.publish(reporter);
		});

	pi.on("session_start", async (event, ctx) => {
		if (ctx.mode !== "tui") return;
		if (reporter) return sink.syncSession?.(reporter, ctx);
		const active = sink.create();
		reporter = active;
		refresh(active, ctx);
		const extra = sink.start(active, ctx, (event as { reason?: string }).reason);
		if (extra) unsubscribe.push(extra);
		unsubscribe.push(
			on("herdr:blocked", (r, data) => isBlockedEvent(data) && (r.setBlocked(data.id, data.active, data.label, data.kind), true)),
			on(GOAL_TIMER_EVENT, (r, data) => {
				const wait = goalWaitOf(data);
				return wait !== null && (r.setGoalWait(wait), true);
			}),
			on("terminal_monitor_state", (r, data) => {
				const count = (data as { activeCount?: unknown } | null)?.activeCount;
				return typeof count === "number" && (r.setMonitors(count), true);
			}),
			on("wake_source_state", (r, data) => {
				const wake = data as { source?: unknown; activeCount?: unknown } | null;
				return typeof wake?.source === "string" && typeof wake.activeCount === "number" && (r.setWakeSource(wake.source, wake.activeCount), true);
			}),
		);
		poll = safeInterval(sink.name, async () => {
			refresh(active, ctx);
			await sink.tick(active, ctx);
		}, POLL_MS);
	});

	pi.on("agent_start", async (_event, ctx) => {
		if (!reporter) return;
		sink.syncSession?.(reporter, ctx);
		reporter.setTurn(true);
		sink.agentStart(reporter, ctx);
	});
	pi.on("input", async (event) => {
		if (!reporter || event.source !== "interactive") return;
		reporter.releaseDialogs();
		sink.publish(reporter);
	});
	const settle = async (_event: unknown, ctx: Ctx): Promise<void> => {
		if (!reporter) return;
		refresh(reporter, ctx);
		sink.publish(reporter);
	};
	pi.on("agent_end", settle);
	(pi.on as unknown as (event: string, handler: (event: unknown, ctx: Ctx) => Promise<void>) => void)("agent_settled", settle);

	pi.on("session_shutdown", async (event) => {
		if (poll) clearInterval(poll);
		poll = undefined;
		for (const off of unsubscribe.splice(0)) off();
		const active = reporter;
		reporter = undefined;
		if (active) await sink.stop(active, (event as { reason?: string }).reason);
	});
}

// Session replacement can register a new extension instance in the same process.
// Keep the fallback token private rather than restoring it to the environment.
const resumeTokens = new WeakMap<NodeJS.ProcessEnv, string>();

/** herdr-core (Herdr.app, Doriterm, headless hc) reads agent status from OSC 7501 records the program writes to its own terminal. */
export function herdrCoreReporter(pi: ExtensionAPI, write: (sequence: string) => void = writeTerminal, env = process.env): void {
	// Current Senpi takes the token before extensions load and owns OSC 7577.
	// Only take over on older hosts; never pass the token on to child processes.
	if (env.OSC7577_TOKEN !== undefined) {
		resumeTokens.set(env, env.OSC7577_TOKEN);
		delete env.OSC7577_TOKEN;
	}
	const token = resumeTokens.get(env);
	reportSessionStatus<CoreReporter>(pi, {
		name: "herdr-core reporter",
		create: () => new CoreReporter(write, token),
		syncSession: (r, ctx) => {
			if (token) r.syncResume(sessionRefOf(ctx), ctx.sessionManager.getCwd?.() ?? ctx.cwd);
		},
		publish: (r) => r.publish(),
		start: (r, ctx) => {
			r.publish();
			return muteHostProgramStatus(ctx.ui);
		},
		tick: async (r) => r.publish(),
		agentStart: (r) => r.publish(),
		stop: (r, reason) => {
			if (reason === "quit") {
				resumeTokens.delete(env);
				r.clear();
			}
		},
	});
}

export default function herdrOmoReporter(pi: ExtensionAPI): void {
	if (inHerdrCore()) return herdrCoreReporter(pi);
	const socketPath = process.env.HERDR_SOCKET_PATH;
	const paneId = process.env.HERDR_PANE_ID;
	if (!inHerdr() || !socketPath || !paneId) return;
	herdrSocketReporter(pi, socketSend(socketPath), paneId);
}

/** Terminal herdr: reports over its socket, and checks every `VERIFY_EVERY_TICKS` ticks that Herdr shows what was sent. */
export function herdrSocketReporter(pi: ExtensionAPI, send: HerdrSend, paneId: string): void {
	let ticks = 0;
	reportSessionStatus<HerdrReporter>(pi, {
		name: "herdr reporter",
		create: () => new HerdrReporter({ paneId, send }),
		publish: (r) => void r.publish(),
		start: (r, ctx, reason) => {
			void r.claim(sessionRefOf(ctx), reason);
			void r.publish(true);
			// Sent even before the session has a name: the title metadata carries the app token Herdr resumes with.
			void r.title(ctx.sessionManager.getSessionName?.() ?? "");
			return undefined;
		},
		tick: async (r, ctx) => {
			const title = ctx.sessionManager.getSessionName?.();
			if (title) await r.title(title);
			await r.publish();
			if (++ticks % VERIFY_EVERY_TICKS === 0) await r.verify();
		},
		agentStart: (r, ctx) => {
			void r.claim(sessionRefOf(ctx));
			void r.publish().then(() => r.verify());
		},
		stop: async (r, reason) => {
			if (reason === "quit") await r.release();
		},
	});
}
