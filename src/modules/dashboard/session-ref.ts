import type { ExtensionAPI } from "@code-yeongyu/senpi";
import { spawn } from "node:child_process";
import { existsSync, readdirSync, unlinkSync, watch } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";
import { safeInterval } from "../../shared/timers.ts";
import { isRecord, readJson, writeJsonAtomic } from "../usage/util.ts";
import { configPath, findRunner, readRunnerConfig, sshTarget } from "../runner/config.ts";
import { dashboardDir } from "./config.ts";

/**
 * A Session Ref (`omo://<host>[/<runner>]/session/<id>`, copied from the OmO panel) names the route the panel
 * used: the Herdr machine `<host>` (or this computer), then optionally a runner reached from there over ssh.
 * Sending follows that route with `hc exec --on <machine>` and `ssh <runner>`, never OmO's account relay, and
 * hands the text to the session through its panel request channel (`dashboard/requests/<pane>`).
 */
export interface SessionRef { host: string; runner?: string; kind: "session" | "job"; id: string }

export type SendStatus = "delivered" | "unresolved" | "unreachable" | "not_found" | "not_running" | "refused";
export interface SendOutcome { status: SendStatus; message: string; host?: string; pane?: string; queued?: boolean }

export const SEND_EXIT: Record<SendStatus, number> = { delivered: 0, unresolved: 2, unreachable: 3, not_found: 4, not_running: 5, refused: 6 };
export const MAX_MESSAGE = 20_000;
const SAFE_ID = /^[\w.-]{1,200}$/;

export function parseSessionRef(text: string): SessionRef {
	const match = /^omo:\/\/([^/\s]+)(?:\/([^/\s]+))?\/(session|job)\/([^/\s]+)\/?$/.exec(text.trim());
	if (!match) throw new Error(`Not a Session Ref: ${text.trim() || "(empty)"}. Expected omo://<host>[/<runner>]/session/<id>`);
	const decode = (part: string): string => {
		try { return decodeURIComponent(part); } catch { throw new Error(`Session Ref has a malformed part: ${part}`); }
	};
	const [, host = "", runner, kind, id = ""] = match;
	const ref: SessionRef = { host: decode(host), kind: kind === "job" ? "job" : "session", id: decode(id) };
	if (runner) ref.runner = decode(runner);
	if (!SAFE_ID.test(ref.id)) throw new Error(`Session Ref has an unsafe id: ${ref.id}`);
	return ref;
}

const hostKey = (name: string): string => name.trim().toLowerCase().replace(/\.local$/, "");

export interface HerdrMachine { name: string; host?: string }
export type Route = { kind: "here"; runner?: string } | { kind: "machine"; machine: string; runner?: string };

export function resolveRoute(ref: SessionRef, localHost: string, machines: readonly HerdrMachine[] | undefined): Route | SendOutcome {
	const key = hostKey(ref.host);
	const runner = ref.runner ? { runner: ref.runner } : {};
	if (key === hostKey(localHost)) return { kind: "here", ...runner };
	const found = machines?.find((m) => hostKey(m.name) === key) ?? machines?.find((m) => m.host && hostKey(m.host) === key);
	if (found) return { kind: "machine", machine: found.name, ...runner };
	const known = machines === undefined
		? "hc (herdr-core) is not available here, so its machines cannot be checked"
		: `Herdr machines here: ${machines.map((m) => m.name).join(", ") || "none"}`;
	return {
		status: "unresolved", host: ref.host,
		message: `Cannot route to host "${ref.host}": it is not this computer (${localHost}) and not a Herdr machine here (${known}). Add it with \`hc machine add\`. The only other route is OmO's account relay (thread_send), which needs \`omo account\` sign-in on both machines.`,
	};
}

function pickPane(dataDir: string, sessionId: string): { pane: string; running: boolean } | undefined {
	const base = dashboardDir(dataDir);
	let names: string[];
	try { names = readdirSync(join(base, "hud")).filter((name) => name.endsWith(".json")); } catch { return undefined; }
	const panes = names.flatMap((name) => {
		const hud = readJson<unknown>(join(base, "hud", name), undefined);
		if (!isRecord(hud) || hud.sessionId !== sessionId) return [];
		const pane = name.slice(0, -5);
		return [{ pane, running: existsSync(join(base, "requests", pane)), at: typeof hud.updatedAt === "number" ? hud.updatedAt : 0 }];
	});
	panes.sort((a, b) => Number(b.running) - Number(a.running) || b.at - a.at);
	return panes[0];
}

function receipt(path: string, id: string): { ok: boolean; error?: string; data?: unknown } | undefined {
	const raw = readJson<unknown>(path, undefined);
	if (!isRecord(raw)) return undefined;
	const entries = [raw, ...(Array.isArray(raw.recent) ? raw.recent : [])];
	const hit = entries.find((entry) => isRecord(entry) && entry.id === id && typeof entry.ok === "boolean");
	return hit as { ok: boolean; error?: string; data?: unknown } | undefined;
}

/** Waits for `found()` on changes in `dir`, with a slow re-check for missed events; `undefined` at the deadline. */
function waitFor<T>(dir: string, found: () => T | undefined, timeoutMs: number): Promise<T | undefined> {
	return new Promise((resolve) => {
		let settled = false;
		let watcher: ReturnType<typeof watch> | undefined;
		const finish = (value: T | undefined): void => {
			if (settled) return;
			settled = true;
			watcher?.close(); clearInterval(backstop); clearTimeout(deadline);
			resolve(value);
		};
		const check = (): void => { const value = found(); if (value !== undefined) finish(value); };
		try { watcher = watch(dir, check); watcher.on("error", () => watcher?.close()); } catch { /* the backstop still checks */ }
		const backstop = safeInterval("session send receipt", check, 250);
		const deadline = setTimeout(() => finish(undefined), timeoutMs);
		check();
	});
}

export async function deliverHere(dataDir: string, sessionId: string, text: string, timeoutMs = 15_000): Promise<SendOutcome> {
	if (!SAFE_ID.test(sessionId)) return { status: "refused", message: `Unsafe session id: ${sessionId}` };
	if (!text.trim()) return { status: "refused", message: "Nothing to send: the message is empty" };
	if (text.length > MAX_MESSAGE) return { status: "refused", message: `Message is ${text.length} characters; the limit is ${MAX_MESSAGE}` };
	const found = pickPane(dataDir, sessionId);
	if (!found) {
		return { status: "not_found", message: `No OmO session ${sessionId} on this host: no omo-mods panel snapshot names it (the session must run in Herdr or on a runner with omo-mods enabled)` };
	}
	const { pane } = found;
	if (!found.running) return { status: "not_running", pane, message: `Session ${sessionId} last ran in pane ${pane} but is not running now (its request channel is closed)` };
	const requests = join(dashboardDir(dataDir), "requests");
	const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
	const requestPath = join(requests, pane, `${id}.json`);
	writeJsonAtomic(requestPath, { id, action: "message", text, sessionId });
	const result = await waitFor(requests, () => receipt(join(requests, `${pane}.result.json`), id), timeoutMs);
	if (!result) {
		try {
			unlinkSync(requestPath);
		} catch {
			return { status: "delivered", pane, message: `Session ${sessionId} picked the message up; its receipt did not arrive within ${Math.round(timeoutMs / 1000)}s` };
		}
		return { status: "not_running", pane, message: `Session ${sessionId} in pane ${pane} did not take the message within ${Math.round(timeoutMs / 1000)}s (not running or not answering); it was withdrawn` };
	}
	if (!result.ok) {
		const error = result.error ?? "refused";
		const hint = /unknown panel action/i.test(error) ? "; its omo-mods build predates session send, so restart OmO there on the current build" : "";
		return { status: "refused", pane, message: `Session ${sessionId} refused the message: ${error}${hint}` };
	}
	const queued = isRecord(result.data) && result.data.queued === true;
	return { status: "delivered", pane, queued, message: `Delivered to session ${sessionId} in pane ${pane}${queued ? " (queued as a follow-up: the session is busy)" : ""}` };
}

export interface RunResult { code: number; stdout: string; stderr: string }
export type Runner = (argv: readonly string[], input: string, timeoutMs: number) => Promise<RunResult>;

export const runProcess: Runner = (argv, input, timeoutMs) => new Promise((resolve) => {
	const [command = "", ...args] = argv;
	const child = spawn(command, args, { stdio: ["pipe", "pipe", "pipe"] });
	let stdout = "", stderr = "";
	const timer = setTimeout(() => child.kill("SIGTERM"), timeoutMs);
	child.stdout.on("data", (chunk) => { stdout += chunk; });
	child.stderr.on("data", (chunk) => { stderr += chunk; });
	child.once("error", (error) => { clearTimeout(timer); resolve({ code: 127, stdout, stderr: `${stderr}${error.message}` }); });
	child.once("close", (code) => { clearTimeout(timer); resolve({ code: code ?? 1, stdout, stderr }); });
	child.stdin.on("error", () => {});
	child.stdin.end(input);
});

/** `omo-mods session deliver` arguments; the text goes on stdin and the id is validated, so nothing reaches a shell unquoted. */
const deliverArgs = (id: string, timeoutMs: number, runner?: string): string[] =>
	["--json", "--timeout", String(Math.ceil(timeoutMs / 1000)), ...(runner ? ["--runner", runner] : []), id];
const loginShell = (args: readonly string[]): string[] => ["sh", "-lc", 'exec omo-mods session deliver "$@"', "sh", ...args];
const quote = (text: string): string => `'${text.replace(/'/g, "'\\''")}'`;

export function remoteOutcome(where: string, r: RunResult): SendOutcome {
	const last = r.stdout.trim().split("\n").at(-1) ?? "";
	try {
		const parsed: unknown = JSON.parse(last);
		if (isRecord(parsed) && typeof parsed.status === "string" && parsed.status in SEND_EXIT && typeof parsed.message === "string") {
			return { ...(parsed as unknown as SendOutcome), host: where };
		}
	} catch { /* not an outcome */ }
	const said = `${r.stderr}\n${r.stdout}`;
	try {
		const hc: unknown = JSON.parse(r.stderr.trim().split("\n").at(-1) ?? "");
		if (isRecord(hc) && isRecord(hc.error) && typeof hc.error.message === "string") {
			return { status: "unreachable", host: where, message: `Host ${where} is unreachable: ${hc.error.message}` };
		}
	} catch { /* not an hc error */ }
	if (/omo-mods: (?:command )?not found|omo-mods: No such file/i.test(said)) {
		return { status: "unreachable", host: where, message: `Host ${where} answered but has no omo-mods CLI on its login PATH; install omo-mods there` };
	}
	if (/usage: omo-mods|^omo-mods\b.*\n.*(?:usage|commands)/im.test(said)) {
		return { status: "refused", host: where, message: `omo-mods on ${where} is too old for session send; update it there (omo-mods update)` };
	}
	const detail = said.trim().split("\n").slice(-3).join(" ").slice(0, 400) || `exit ${r.code}`;
	return { status: "unreachable", host: where, message: `Could not reach ${where}: ${detail}` };
}

export async function deliverViaRunner(dataDir: string, runnerName: string, sessionId: string, text: string, timeoutMs: number, run: Runner = runProcess): Promise<SendOutcome> {
	let target: string;
	try { target = sshTarget(findRunner(readRunnerConfig(configPath(dataDir)), runnerName)); }
	catch (error) {
		return { status: "unresolved", host: runnerName, message: `Runner "${runnerName}" is not in this machine's runner config: ${error instanceof Error ? error.message : String(error)}` };
	}
	const remote = loginShell(deliverArgs(sessionId, timeoutMs)).map(quote).join(" ");
	const r = await run(["ssh", "-o", "BatchMode=yes", "-o", "ConnectTimeout=10", target, remote], text, timeoutMs + 20_000);
	if (r.code === 255 && !r.stdout.trim()) return { status: "unreachable", host: runnerName, message: `Runner ${runnerName} (${target}) is unreachable over ssh: ${r.stderr.trim().split("\n").at(-1) ?? "connection failed"}` };
	return remoteOutcome(runnerName, r);
}

export interface SendDeps { dataDir: string; localHost?: string; machines?: () => Promise<HerdrMachine[] | undefined>; run?: Runner; timeoutMs?: number }

export async function herdrMachines(run: Runner = runProcess): Promise<HerdrMachine[] | undefined> {
	const r = await run(["hc", "machine", "ls", "--json"], "", 15_000);
	if (r.code !== 0) return undefined;
	try {
		const parsed: unknown = JSON.parse(r.stdout);
		const list = isRecord(parsed) && Array.isArray(parsed.machines) ? parsed.machines : [];
		return list.filter(isRecord).filter((m) => typeof m.name === "string")
			.map((m) => ({ name: m.name as string, ...(typeof m.host === "string" ? { host: m.host } : {}) }));
	} catch { return undefined; }
}

export async function sendToRef(refText: string, text: string, deps: SendDeps): Promise<SendOutcome> {
	let ref: SessionRef;
	try { ref = parseSessionRef(refText); }
	catch (error) { return { status: "refused", message: error instanceof Error ? error.message : String(error) }; }
	if (ref.kind === "job") return { status: "refused", host: ref.host, message: "A Job Ref names an isolated job with no interactive session to message" };
	const run = deps.run ?? runProcess;
	const timeoutMs = deps.timeoutMs ?? 15_000;
	const localHost = deps.localHost ?? hostname();
	const route = resolveRoute(ref, localHost, hostKey(ref.host) === hostKey(localHost) ? [] : await (deps.machines ?? (() => herdrMachines(run)))());
	if ("status" in route) return route;
	const label = ref.runner ? `${ref.host}/${ref.runner}` : ref.host;
	if (route.kind === "here") {
		const outcome = route.runner
			? await deliverViaRunner(deps.dataDir, route.runner, ref.id, text, timeoutMs, run)
			: await deliverHere(deps.dataDir, ref.id, text, timeoutMs);
		return { ...outcome, host: label };
	}
	const r = await run(["hc", "exec", "--on", route.machine, "-i", ...loginShell(deliverArgs(ref.id, timeoutMs, route.runner))], text, timeoutMs + 30_000);
	return { ...remoteOutcome(route.machine, r), host: label };
}

export function registerSessionSendTool(pi: ExtensionAPI, dataDir: string): void {
	pi.registerTool({
		name: "session_send", label: "Send to Session Ref",
		description: "Send a message to the OmO session an omo:// Session Ref names (omo://<host>[/<runner>]/session/<id>, copied from the OmO panel). It follows the SSH/Herdr route the panel used (hc exec --on <machine>, then ssh to a runner) and needs no OmO account sign-in; use it instead of thread_send for omo:// refs. Reports delivered, unresolved, unreachable, not_found, not_running or refused.",
		parameters: { type: "object", properties: {
			ref: { type: "string", description: "The Session Ref, e.g. omo://imac/session/<id>" },
			text: { type: "string", description: `Message for that session (at most ${MAX_MESSAGE} characters)` },
		}, required: ["ref", "text"], additionalProperties: false },
		async execute(_id, params) {
			const p = params as unknown as { ref: string; text: string };
			const outcome = await sendToRef(p.ref, p.text, { dataDir });
			return { content: [{ type: "text" as const, text: `${outcome.status}: ${outcome.message}` }], details: outcome, ...(outcome.status === "delivered" ? {} : { isError: true }) };
		},
	});
}
