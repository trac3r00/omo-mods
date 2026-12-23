import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { basename, dirname, join, posix } from "node:path";
import { fileURLToPath } from "node:url";
import type { HerdrRunner } from "../../shared/herdr.ts";
import { extensionDataDir, resolveAgentDir, scriptCommand } from "../../shared/paths.ts";
import { assertDispatchable, type RunnerEntry, remoteOmo, sshTarget } from "./config.ts";
import { type Exec, defaultExec, expandSessionPath, type RemoteSession } from "./remote.ts";
import { jobDirectory, prepareJob, type RunnerJob } from "./jobs.ts";
import { quoteRemotePath } from "../../shared/shell.ts";
import { quote } from "./sync.ts";
import { busyCommand, headlessCore, type HeadlessCore, openTerminal, type OpenedTerminal, parseResult, runnerHerdr } from "./terminal.ts";

export interface Launched extends OpenedTerminal {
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

export async function listPanes(run: HerdrRunner = runnerHerdr): Promise<HerdrPane[]> {
	const result = parseResult(await run(["pane", "list"]));
	return Array.isArray(result.panes) ? (result.panes as HerdrPane[]) : [];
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

export async function openSpace(options: { runner: RunnerEntry; cwd: string; label: string; remote: string; run?: HerdrRunner; headless?: HeadlessCore; focus?: boolean; spaces?: string; remoteDir?: string; sessionId?: string; prompt?: string; jobId?: string; collect?: string; script?: string }): Promise<Launched> {
	assertDispatchable(options.runner);
	const handoffId = options.jobId ?? (options.spaces ? randomUUID() : undefined);
	const remote = handoffId ? trackedRemoteCommand(options.remote, handoffId, options.remoteDir ?? "", options.sessionId) : options.remote;
	// Claim the job before publishing a PID: replaying a pane must not overwrite a live handoff.
	const guarded = options.jobId && options.remoteDir ? `mkdir ${quote(posix.join(options.remoteDir, "../..", "started"))} || exit 255; ${remote}` : remote;
	const launch = `ssh -t ${quote(sshTarget(options.runner))} ${quote(`umask 077; ${guarded}`)}`;
	const busy = options.jobId ? `${busyCommand(options.label)}; ` : "";
	const command = options.collect ? `( ${busy}c=0; ${launch} || c=$?; if [ "$c" -eq 255 ]; then echo 'SSH uncertain; job retained' >&2; exit 255; fi; ${options.collect} || exit 1; exit "$c" )` : launch;
	const opened = await openTerminal({ cwd: options.cwd, label: options.label, command, ...(options.focus ? { focus: true } : {}), ...(options.script ? { script: options.script } : {}),
		labels: { app: "omo-runner", runner: options.runner.name, repo: basename(options.remoteDir ?? options.cwd), ...(options.jobId ? { job: options.jobId } : {}) } }, options.run, options.headless);
	if (options.spaces && options.remoteDir) recordSpace(options.spaces, { runner: options.runner.name, remoteDir: options.remoteDir, remote: options.remote,
		...(options.jobId ? { jobId: options.jobId } : {}),
		...(options.prompt ? { prompt: options.prompt } : {}), ...(options.sessionId ? { sessionId: options.sessionId } : {}), ...(handoffId ? { handoffId } : {}), paneId: opened.paneId, workspaceId: opened.workspaceId, openedAt: Date.now() });
	return { ...opened, label: options.label, runner: options.runner.name };
}

/** Exit status survives the SSH terminal and is read by the background host probe, never the UI tick. */
export function trackedRemoteCommand(command: string, id: string, cwd: string, sessionId?: string): string {
	if (!/^[\w-]+$/.test(id)) throw new Error("Invalid runner handoff id");
	const base = { id, cwd, ...(sessionId ? { sessionId } : {}) };
	const start = JSON.stringify({ ...base, state: "running" }).slice(0, -1);
	const end = JSON.stringify({ ...base, state: "ended" }).slice(0, -1);
	// A closed pane or dropped SSH hangs the shell up; `:` (unlike '') is not inherited, so the command still gets
	// the signal while this shell lives on to record its exit instead of leaving a dead "running" record behind.
	return `trap : HUP INT TERM; umask 077; d="$HOME/.omo/agent/runner-handoffs"; mkdir -p "$d" || exit 1; f="$d/${id}.json"; ` +
		`printf '%s,"pid":%s,"updatedAt":%s}\\n' ${quote(start)} "$$" "$(($(date +%s)*1000))" > "$f.tmp" && mv "$f.tmp" "$f"; ` +
		`( ${command} ); c=$?; printf '%s,"exitCode":%s,"updatedAt":%s}\\n' ${quote(end)} "$c" "$(($(date +%s)*1000))" > "$f.tmp" && mv "$f.tmp" "$f"; exit "$c"`;
}

export async function sendPrompt(paneId: string, prompt: string, run: HerdrRunner = runnerHerdr, waitMs = 180_000): Promise<void> {
	await run(["pane", "wait-output", "--match", "\u276f", "--timeout", String(waitMs), paneId]);
	await run(["pane", "run", paneId, prompt]);
}

type LaunchOptions = { repo: string; runner: RunnerEntry; name?: string; exec?: Exec; run?: HerdrRunner; headless?: HeadlessCore; log?: (line: string) => void; spaces?: string };

async function launchJob(options: LaunchOptions & ({ prompt: string } | { sessionFile: string })): Promise<Launched & RunnerJob> {
	const exec = options.exec ?? defaultExec;
	const dataDir = options.spaces ? dirname(dirname(options.spaces)) : extensionDataDir(resolveAgentDir());
	const job = await prepareJob(dataDir, options.repo, options.runner, exec, options, options.log);
	const script = quote(posix.join(job.remoteDir, "../..", "run.sh"));
	const bin = fileURLToPath(new URL(`../../../bin/omo-mods.${import.meta.url.endsWith(".ts") ? "ts" : "js"}`, import.meta.url));
	const collect = scriptCommand(bin, "runner", "pull", job.cwd, "--to", job.host, "--job", job.jobId, "--data-dir", dataDir).map(quote).join(" ");
	const launched = await openSpace({ runner: options.runner, cwd: job.cwd, label: options.name ?? `${job.host}: ${job.name} (${job.jobId.slice(0, 8)})`,
		remote: `bash ${script}`, remoteDir: job.remoteDir, jobId: job.jobId, spaces: options.spaces, run: options.run, headless: options.headless, collect, script: join(jobDirectory(dataDir, job.jobId), "launch.sh"),
		...("prompt" in options ? { prompt: options.prompt } : {}) });
	return { ...launched, ...job };
}

export const runOnRunner = (options: LaunchOptions & { prompt: string }) => launchJob(options);
export const resumeOnRunner = (options: LaunchOptions & { sessionFile: string }) => launchJob(options);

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

export async function jumpToSession(options: { runner: RunnerEntry; session: RemoteSession; localCwd: string; run?: HerdrRunner; headless?: HeadlessCore; spaces?: string; restart?: boolean }): Promise<{ action: "focused" | "opened"; paneId: string; attach?: string }> {
	assertDispatchable(options.runner);
	const run = options.run ?? runnerHerdr;
	const panes = await listPanes(run);
	const recorded = options.spaces ? spaceForSession(readSpaces(options.spaces), panes, options.runner, options.session) : undefined;
	const disposable = options.session.cwd.includes("/.omo-jobs/");
	const existing = options.restart ? undefined : recorded ? { pane_id: recorded.paneId, workspace_id: recorded.workspaceId } : disposable ? undefined : paneForSession(panes, options.runner, options.session);
	if (existing) {
		if (!options.run && (await (options.headless ?? headlessCore)())) throw new Error(`No Herdr window is open; run: hc attach ${existing.pane_id}`);
		await run(existing.workspace_id ? ["workspace", "focus", existing.workspace_id] : ["agent", "focus", existing.pane_id]);
		return { action: "focused", paneId: existing.pane_id };
	}
	if (disposable) throw new Error("No attached job pane; recover the ended job with runner pull --job instead of reopening its sandbox");
	const launched = await openSpace({
		runner: options.runner,
		cwd: options.localCwd,
		label: `${options.runner.name}: ${basename(options.session.cwd)} ${options.session.id.slice(0, 8)}`,
		remote: remoteCommand(options.runner, options.session.cwd, { session: options.session.id }),
		run: options.run,
		headless: options.headless,
		focus: true,
		remoteDir: options.session.cwd,
		sessionId: options.session.id,
		...(options.spaces ? { spaces: options.spaces } : {}),
	});
	return { action: "opened", paneId: launched.paneId, ...(launched.core && !launched.workspaceId ? { attach: `hc attach ${launched.paneId}` } : {}) };
}

