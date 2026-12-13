import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { basename, dirname, join, resolve } from "node:path";
import { defaultRunner, type HerdrRunner } from "../../shared/herdr.ts";
import { type RunnerEntry, remoteHome, remoteOmo, sshTarget } from "./config.ts";
import { type Exec, defaultExec, expandSessionPath, type RemoteSession, ssh } from "./remote.ts";
import { pushRepo, type PushResult, quote } from "./sync.ts";

export interface Launched {
	workspaceId: string;
	paneId: string;
	label: string;
	runner: string;
}

export interface HerdrPane {
	pane_id: string;
	/** Absent in Herdr.app, whose terminal list does not name the space. */
	workspace_id?: string;
	cwd?: string;
	terminal_title?: string;
	title?: string;
}

function parseJson(text: string): Record<string, unknown> {
	const json: unknown = JSON.parse(text);
	return typeof json === "object" && json !== null && "result" in json && typeof (json as { result: unknown }).result === "object" ? ((json as { result: Record<string, unknown> }).result ?? {}) : {};
}

export async function listPanes(run: HerdrRunner = defaultRunner): Promise<HerdrPane[]> {
	const result = parseJson(await run(["pane", "list"]));
	return Array.isArray(result.panes) ? (result.panes as HerdrPane[]) : [];
}

function quoteRemotePath(path: string): string {
	return path === "~" ? '"$HOME"' : path.startsWith("~/") ? `"$HOME"/${quote(path.slice(2))}` : quote(path);
}

/** Home expansion belongs to the remote shell; the complete command is quoted again at the SSH boundary. */
export function remoteCommand(runner: RunnerEntry, remoteDir: string, options: { name?: string; session?: string; rebind?: string } = {}): string {
	const omo = quoteRemotePath(remoteOmo(runner));
	const flags = options.rebind ? ` --rebind ${quoteRemotePath(options.rebind)}` : options.session ? ` --session ${quote(options.session)}` : "";
	const name = options.name && !options.session && !options.rebind ? ` --name ${quote(options.name)}` : "";
	return `cd ${quoteRemotePath(remoteDir)} && exec ${omo}${flags}${name}`;
}

export interface SpaceRecord {
	runner: string;
	remoteDir: string;
	sessionId?: string;
	paneId: string;
	workspaceId: string;
	openedAt: number;
	handoffId?: string;
	remote?: string;
	prompt?: string;
	jobId?: string;
}

export function spacesPath(dataDir: string): string {
	return join(dataDir, "runner", "spaces.json");
}

export function readSpaces(path: string): SpaceRecord[] {
	if (!existsSync(path)) return [];
	try {
		const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
		return Array.isArray(parsed) ? (parsed as SpaceRecord[]).filter((s) => typeof s.paneId === "string" && typeof s.remoteDir === "string") : [];
	} catch {
		return [];
	}
}

export function recordSpace(path: string, record: SpaceRecord): void {
	const kept = readSpaces(path).filter((s) => s.paneId !== record.paneId).slice(-50);
	mkdirSync(dirname(path), { recursive: true });
	writeFileSync(`${path}.tmp`, JSON.stringify([...kept, record], null, 2));
	renameSync(`${path}.tmp`, path);
}

/** Space opened by this module for the session: same runner and repo dir, or the exact session id when one was recorded. */
export function spaceForSession(spaces: readonly SpaceRecord[], panes: readonly HerdrPane[], runner: RunnerEntry, session: RemoteSession): SpaceRecord | undefined {
	const alive = new Set(panes.map((p) => p.pane_id));
	return [...spaces]
		.reverse()
		.find((s) => alive.has(s.paneId) && s.runner === runner.name && (s.sessionId ? s.sessionId === session.id : expandSessionPath(s.remoteDir, session) === session.cwd));
}

export async function openSpace(options: { runner: RunnerEntry; cwd: string; label: string; remote: string; run?: HerdrRunner; focus?: boolean; spaces?: string; remoteDir?: string; sessionId?: string; prompt?: string }): Promise<Launched> {
	const run = options.run ?? defaultRunner;
	const created = parseJson(await run(["workspace", "create", "--cwd", options.cwd, "--label", options.label, options.focus ? "--focus" : "--no-focus"]));
	const root = created.root_pane as Record<string, unknown> | undefined;
	const paneId = root && typeof root.pane_id === "string" ? root.pane_id : undefined;
	const workspaceId = root && typeof root.workspace_id === "string" ? root.workspace_id : undefined;
	if (!paneId || !workspaceId) throw new Error(`herdr workspace create returned no pane: ${JSON.stringify(created).slice(0, 200)}`);
	const handoffId = options.spaces ? randomUUID() : undefined;
	const remote = handoffId ? trackedRemoteCommand(options.remote, handoffId, options.remoteDir ?? "", options.sessionId) : options.remote;
	await run(["pane", "run", paneId, `ssh -t ${quote(sshTarget(options.runner))} ${quote(remote)}`]);
	if (options.spaces && options.remoteDir) recordSpace(options.spaces, { runner: options.runner.name, remoteDir: options.remoteDir, remote: options.remote,
		...(options.prompt ? { prompt: options.prompt } : {}), ...(options.sessionId ? { sessionId: options.sessionId } : {}), ...(handoffId ? { handoffId } : {}), paneId, workspaceId, openedAt: Date.now() });
	return { workspaceId, paneId, label: options.label, runner: options.runner.name };
}

/** Exit status survives the SSH terminal and is read by the background host probe, never the UI tick. */
export function trackedRemoteCommand(command: string, id: string, cwd: string, sessionId?: string): string {
	if (!/^[\w-]+$/.test(id)) throw new Error("Invalid runner handoff id");
	const base = { id, cwd, ...(sessionId ? { sessionId } : {}) };
	const start = JSON.stringify({ ...base, state: "running" }).slice(0, -1);
	const end = JSON.stringify({ ...base, state: "ended" }).slice(0, -1);
	// A closed pane or dropped SSH hangs the shell up; `:` (unlike '') is not inherited, so the command still gets
	// the signal while this shell lives on to record its exit instead of leaving a dead "running" record behind.
	return `trap : HUP INT TERM; d="$HOME/.omo/agent/runner-handoffs"; mkdir -p "$d" || exit 1; f="$d/${id}.json"; ` +
		`printf '%s,"pid":%s,"updatedAt":%s}\\n' ${quote(start)} "$$" "$(($(date +%s)*1000))" > "$f.tmp" && mv "$f.tmp" "$f"; ` +
		`( ${command} ); c=$?; printf '%s,"exitCode":%s,"updatedAt":%s}\\n' ${quote(end)} "$c" "$(($(date +%s)*1000))" > "$f.tmp" && mv "$f.tmp" "$f"; exit "$c"`;
}

export async function sendPrompt(paneId: string, prompt: string, run: HerdrRunner = defaultRunner, waitMs = 180_000): Promise<void> {
	await run(["pane", "wait-output", "--match", "\u276f", "--timeout", String(waitMs), paneId]);
	await run(["pane", "run", paneId, prompt]);
}

export async function runOnRunner(options: { repo: string; prompt: string; runner: RunnerEntry; name?: string; exec?: Exec; run?: HerdrRunner; log?: (line: string) => void; spaces?: string }): Promise<Launched & PushResult> {
	const pushed = await pushRepo(options.repo, options.runner, options.exec ?? defaultExec, options.log);
	const label = options.name ?? `${options.runner.name}: ${pushed.name}`;
	const launched = await openSpace({ runner: options.runner, cwd: pushed.cwd, label, prompt: options.prompt, remote: remoteCommand(options.runner, pushed.remoteDir, { name: options.name }), remoteDir: pushed.remoteDir, ...(options.spaces ? { spaces: options.spaces } : {}), ...(options.run ? { run: options.run } : {}) });
	await sendPrompt(launched.paneId, options.prompt, options.run ?? defaultRunner);
	return { ...launched, ...pushed };
}

export async function resumeOnRunner(options: { repo: string; sessionFile: string; runner: RunnerEntry; exec?: Exec; run?: HerdrRunner; log?: (line: string) => void; spaces?: string }): Promise<Launched & PushResult> {
	const exec = options.exec ?? defaultExec;
	const pushed = await pushRepo(options.repo, options.runner, exec, options.log);
	const local = resolve(options.sessionFile);
	const migrate = `${remoteHome(options.runner)}/.omo/agent/sessions/migrate`;
	const target = sshTarget(options.runner);
	await ssh(options.runner, `mkdir -p ${migrate}`, exec);
	await exec(["scp", "-q", local, `${target}:${migrate}/`]);
	const artifacts = local.replace(/\.jsonl$/, "-artifacts");
	await exec(["bash", "-c", `[ -d ${quote(artifacts)} ] && scp -rq ${quote(artifacts)} ${target}:${migrate}/ || true`]);
	const label = `${options.runner.name}: ${pushed.name} (resumed)`;
	const sessionId = basename(local).match(/_([0-9a-f-]{36})\.jsonl$/)?.[1];
	const launched = await openSpace({ runner: options.runner, cwd: pushed.cwd, label, remote: remoteCommand(options.runner, pushed.remoteDir, { rebind: `${migrate}/${basename(local)}` }), remoteDir: pushed.remoteDir, ...(sessionId ? { sessionId } : {}), ...(options.spaces ? { spaces: options.spaces } : {}), ...(options.run ? { run: options.run } : {}) });
	return { ...launched, ...pushed };
}

/** The Herdr pane already attached to a runner session: its shell command names the runner and the session's repo. */
export function paneForSession(panes: readonly HerdrPane[], runner: RunnerEntry, session: RemoteSession): HerdrPane | undefined {
	const repo = basename(session.cwd);
	const titled = session.title.slice(0, 30);
	return panes.find((pane) => {
		const text = `${pane.terminal_title ?? ""} ${pane.title ?? ""}`;
		const sameRepo = pane.cwd ? basename(pane.cwd) === repo : false;
		return (sameRepo && text.includes(runner.name)) || (titled.length > 8 && text.includes(titled));
	});
}

export async function jumpToSession(options: { runner: RunnerEntry; session: RemoteSession; localCwd: string; run?: HerdrRunner; spaces?: string; restart?: boolean }): Promise<{ action: "focused" | "opened"; paneId: string }> {
	const run = options.run ?? defaultRunner;
	const panes = await listPanes(run);
	const recorded = options.spaces ? spaceForSession(readSpaces(options.spaces), panes, options.runner, options.session) : undefined;
	const existing = options.restart ? undefined : recorded ? { pane_id: recorded.paneId, workspace_id: recorded.workspaceId } : paneForSession(panes, options.runner, options.session);
	if (existing) {
		await run(existing.workspace_id ? ["workspace", "focus", existing.workspace_id] : ["agent", "focus", existing.pane_id]);
		return { action: "focused", paneId: existing.pane_id };
	}
	const launched = await openSpace({
		runner: options.runner,
		cwd: options.localCwd,
		label: `${options.runner.name}: ${basename(options.session.cwd)} ${options.session.id.slice(0, 8)}`,
		remote: remoteCommand(options.runner, options.session.cwd, { session: options.session.id }),
		run,
		focus: true,
		remoteDir: options.session.cwd,
		sessionId: options.session.id,
		...(options.spaces ? { spaces: options.spaces } : {}),
	});
	return { action: "opened", paneId: launched.paneId };
}

