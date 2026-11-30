import { openSync, writeSync } from "node:fs";
import type { ExtensionAPI, ExtensionContext } from "@code-yeongyu/senpi";
import { taskDirs } from "./modules/activity/collect.ts";
import { CoreReporter } from "./modules/herdr/core-reporter.ts";
import { countRunningChildren, HerdrReporter, type SessionRef } from "./modules/herdr/reporter.ts";
import { inHerdr } from "./shared/herdr.ts";
import { inHerdrCore } from "./shared/herdr-core.ts";
import { socketSend } from "./shared/herdr-socket.ts";
import { safeInterval } from "./shared/timers.ts";

const POLL_MS = 4_000;
/** Herdr is asked whether the pane still shows our agent every Nth tick (20 s): publishing is deduped, this read is not. */
export const VERIFY_EVERY_TICKS = 5;

function sessionRefOf(ctx: ExtensionContext): SessionRef {
	const file = ctx.sessionManager.getSessionFile?.();
	return typeof file === "string" && file.startsWith("/") ? { agent_session_path: file } : { agent_session_id: ctx.sessionManager.getSessionId() };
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
		tty ??= openSync("/dev/tty", "w");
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

/** Herdr.app (herdr-core) reads agent status from OSC 7501 records the program writes to its own terminal. */
export function herdrCoreReporter(pi: ExtensionAPI, write: (sequence: string) => void = writeTerminal): void {
	let reporter: CoreReporter | undefined;
	let poll: ReturnType<typeof setInterval> | undefined;
	const unsubscribe: Array<() => void> = [];
	const refresh = (ctx: ExtensionContext): void => {
		if (!reporter) return;
		reporter.setTurn(!ctx.isIdle());
		reporter.setChildren(countRunningChildren(taskDirs(ctx.cwd), ctx.sessionManager.getSessionId()));
		reporter.publish();
	};

	pi.on("session_start", async (_event, ctx) => {
		if (ctx.mode !== "tui" || reporter) return;
		const active = new CoreReporter(write);
		reporter = active;
		refresh(ctx);
		unsubscribe.push(
			muteHostProgramStatus(ctx.ui),
			pi.events.on("herdr:blocked", (data: unknown) => {
				if (!isBlockedEvent(data)) return;
				active.setBlocked(data.id, data.active, data.label, data.kind);
				active.publish();
			}),
			pi.events.on(GOAL_TIMER_EVENT, (data: unknown) => {
				const wait = goalWaitOf(data);
				if (wait === null) return;
				active.setGoalWait(wait);
				active.publish();
			}),
			pi.events.on("terminal_monitor_state", (data: unknown) => {
				const count = (data as { activeCount?: unknown } | null)?.activeCount;
				if (typeof count !== "number") return;
				active.setMonitors(count);
				active.publish();
			}),
			pi.events.on("wake_source_state", (data: unknown) => {
				const event = data as { source?: unknown; activeCount?: unknown } | null;
				if (typeof event?.source !== "string" || typeof event.activeCount !== "number") return;
				active.setWakeSource(event.source, event.activeCount);
				active.publish();
			}),
		);
		poll = safeInterval("herdr-core reporter", async () => refresh(ctx), POLL_MS);
	});

	pi.on("agent_start", async () => {
		if (!reporter) return;
		reporter.setTurn(true);
		reporter.publish();
	});
	pi.on("input", async (event) => {
		if (!reporter || event.source !== "interactive") return;
		reporter.releaseDialogs();
		reporter.publish();
	});
	pi.on("agent_end", async (_event, ctx) => refresh(ctx));
	(pi.on as unknown as (event: string, handler: (event: unknown, ctx: ExtensionContext) => Promise<void>) => void)("agent_settled", async (_event, ctx) => refresh(ctx));

	pi.on("session_shutdown", async (event) => {
		if (poll) clearInterval(poll);
		poll = undefined;
		for (const off of unsubscribe.splice(0)) off();
		if ((event as { reason?: string }).reason === "quit") reporter?.clear();
		reporter = undefined;
	});
}

export default function herdrOmoReporter(pi: ExtensionAPI): void {
	if (inHerdrCore()) return herdrCoreReporter(pi);
	const socketPath = process.env.HERDR_SOCKET_PATH;
	const paneId = process.env.HERDR_PANE_ID;
	if (!inHerdr() || !socketPath || !paneId) return;

	let reporter: HerdrReporter | undefined;
	let poll: ReturnType<typeof setInterval> | undefined;
	let ticks = 0;
	const unsubscribe: Array<() => void> = [];

	const refreshChildren = (ctx: ExtensionContext): void => {
		reporter?.setChildren(countRunningChildren(taskDirs(ctx.cwd), ctx.sessionManager.getSessionId()));
	};

	pi.on("session_start", async (event, ctx) => {
		if (ctx.mode !== "tui" || reporter) return;
		const active = new HerdrReporter({ paneId, send: socketSend(socketPath) });
		reporter = active;
		active.setTurn(!ctx.isIdle());
		refreshChildren(ctx);
		void active.claim(sessionRefOf(ctx), (event as { reason?: string }).reason);
		void active.publish(true);
		const name = ctx.sessionManager.getSessionName?.();
		if (name) void active.title(name);
		// OmO's built-in reporter stands down when this user reporter is loaded, so retain its
		// background bash, detached eval and DAG wake-source signals here too.
		unsubscribe.push(
			pi.events.on("herdr:blocked", (data: unknown) => {
				if (!isBlockedEvent(data)) return;
				active.setBlocked(data.id, data.active, data.label, data.kind);
				void active.publish();
			}),
			pi.events.on(GOAL_TIMER_EVENT, (data: unknown) => {
				const wait = goalWaitOf(data);
				if (wait === null) return;
				active.setGoalWait(wait);
				void active.publish();
			}),
			pi.events.on("terminal_monitor_state", (data: unknown) => {
				const count = (data as { activeCount?: unknown } | null)?.activeCount;
				if (typeof count !== "number") return;
				active.setMonitors(count);
				void active.publish();
			}),
			pi.events.on("wake_source_state", (data: unknown) => {
				const event = data as { source?: unknown; activeCount?: unknown } | null;
				if (typeof event?.source !== "string" || typeof event.activeCount !== "number") return;
				active.setWakeSource(event.source, event.activeCount);
				void active.publish();
			}),
		);
		poll = safeInterval("herdr reporter", async () => {
			active.setTurn(!ctx.isIdle());
			refreshChildren(ctx);
			const title = ctx.sessionManager.getSessionName?.();
			if (title) await active.title(title);
			await active.publish();
			if (++ticks % VERIFY_EVERY_TICKS === 0) await active.verify();
		}, POLL_MS);
	});

	pi.on("agent_start", async (_event, ctx) => {
		if (!reporter) return;
		const active = reporter;
		active.setTurn(true);
		void active.claim(sessionRefOf(ctx));
		void active.publish().then(() => active.verify());
	});

	pi.on("input", async (event) => {
		if (!reporter || event.source !== "interactive") return;
		reporter.releaseDialogs();
		void reporter.publish();
	});

	const settle = (ctx: ExtensionContext): void => {
		if (!reporter) return;
		reporter.setTurn(!ctx.isIdle());
		refreshChildren(ctx);
		void reporter.publish();
	};
	pi.on("agent_end", async (_event, ctx) => settle(ctx));
	(pi.on as unknown as (event: string, handler: (event: unknown, ctx: ExtensionContext) => Promise<void>) => void)("agent_settled", async (_event, ctx) => settle(ctx));

	pi.on("session_shutdown", async (event) => {
		if (poll) clearInterval(poll);
		poll = undefined;
		for (const off of unsubscribe.splice(0)) off();
		const active = reporter;
		reporter = undefined;
		if (active && (event as { reason?: string }).reason === "quit") await active.release();
	});
}
