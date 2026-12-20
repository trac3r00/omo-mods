import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { replayTargets, replayVersion } from "./replay-history.ts";

const run = promisify(execFile);

type BunParser = { Transpiler: new (options: { loader: "js" }) => { transformSync(code: string): string } };

/**
 * Parses without running. Under Bun the in-process transpiler; elsewhere `node --check`, but never through a
 * `node` that is really Bun (bun's node shim ignores --check and executes the file, engine code included).
 */
export async function parseCheck(path: string): Promise<void> {
	const bun = (globalThis as { Bun?: BunParser }).Bun;
	if (bun) {
		new bun.Transpiler({ loader: "js" }).transformSync(readFileSync(path, "utf8"));
		return;
	}
	const { stdout } = await run("node", ["-p", "typeof Bun"]);
	if (stdout.trim() !== "undefined") throw new Error("no parser available: `node` on PATH is Bun");
	await run("node", ["--check", path]);
}

/**
 * Engine hotfixes keyed by content, not by version. A reviewed recipe (recipes/) is exact bytes for one engine
 * release, so an OmO update leaves it behind; a hotfix is one exact `before` -> `after` edit per bundle file
 * that applies to any release whose code still contains `before` exactly once, and to nothing else. A file is
 * replaced atomically (temp + rename), which running OmO processes never notice: they parsed it at start.
 */
export interface HotfixEdit {
	readonly before: string;
	readonly after: string;
}

export interface HotfixTarget {
	readonly path: string;
	readonly edits: readonly HotfixEdit[];
}

export interface Hotfix {
	readonly id: string;
	readonly summary: string;
	readonly dir: string;
	readonly edits: readonly HotfixEdit[];
	readonly targets?: (root: string) => HotfixTarget[];
	readonly versionEdits?: Readonly<Record<string, readonly HotfixEdit[]>>;
	readonly onlyVersion?: string;
}

function toolRefresh(invalidate: string): HotfixEdit {
	const changed = "activeToolNamesChanged&&this._extensionBindingPromptReadiness===void 0";
	const update = `&&(${invalidate}this.abortCompaction(),this._incrementMessageRevision())`;
	return {
		before: changed + update,
		after: changed + "&&this._compactionAbortController===void 0&&this._autoCompactionAbortController===void 0" + update,
	};
}

export const HOTFIXES: readonly Hotfix[] = [
	{
		id: "oversized-compaction-turn",
		summary: "Summarize an older completed answer that alone exceeds the retention budget when the next user turn can be kept intact",
		dir: join("dist", "bundle", "chunks"),
		edits: [
			{
				// After native brief accounting, include the oversized answer in the summary.
				// prepareCompaction's settings parameter has different names in the CLI and worker.
				before: "let firstKeptEntry=projectedEntries[cutPoint.firstKeptEntryIndex]?.sourceEntry;",
				after: "{let i=cutPoint.firstKeptEntryIndex,current=projectedEntries[i],next=projectedEntries[i+1],budget=arguments[1]?.keepRecentTokens;"
					+ "if(budget>0&&current?.sourceEntry.type==='message'&&current.messages.length===1&&current.messages[0].role==='assistant'"
					+ "&&current.messages[0].stopReason==='stop'&&next?.sourceEntry.type==='message'&&next.messages[0]?.role==='user'"
					+ "&&typeof estimateCutPointTokens==='function'&&estimateCutPointTokens(current.messages[0])>budget)"
					+ "cutPoint={firstKeptEntryIndex:i+1,turnStartIndex:-1,isSplitTurn:!1}}const firstKeptEntry=projectedEntries[cutPoint.firstKeptEntryIndex]?.sourceEntry;",
			},
		],
	},
	{
		id: "bounded-monitor-deadline",
		summary: "Allow explicit monitor deadlines up to 24 hours without making a watch persistent (default: five minutes)",
		dir: join("dist", "bundle", "chunks"),
		edits: [
			{
				// The schema and scheduler share this ceiling. Changing only the schema silently cuts jobs short.
				before: "DEFAULT_MONITOR_TIMEOUT_MS=3e5,MAX_MONITOR_TIMEOUT_MS=36e5,monitorSchema=",
				after: "DEFAULT_MONITOR_TIMEOUT_MS=3e5,MAX_MONITOR_TIMEOUT_MS=864e5,monitorSchema=",
			},
		],
	},
	{
		id: "monitor-state-dir-race",
		summary: "kill_bash and a monitor's own exit both remove its state dir; the loser of that race no longer fails kill_bash with EPERM (Bun's recursive rm of a vanished dir)",
		dir: join("dist", "bundle", "chunks"),
		edits: [
			{
				// Bun's rm({recursive, force}) of a directory another rm is removing can throw EPERM on macOS
				// (unlink of a directory) instead of ENOENT. A retry of the same forced rm then sees it gone.
				before: "async function removeMonitorStateDir(terminalDir,monitorId){await ",
				after: "async function removeMonitorStateDir(terminalDir,monitorId){for(let attempt=0;;attempt++)try{return await removeMonitorStateDirOnce(terminalDir,monitorId)}"
					+ "catch(error){if(attempt>=3||error?.code!==\"EPERM\"&&error?.code!==\"ENOTEMPTY\")throw error;await new Promise(done=>setTimeout(done,20*(attempt+1)))}}"
					+ "async function removeMonitorStateDirOnce(terminalDir,monitorId){await ",
			},
		],
	},
	{
		id: "monitor-stop-hint",
		summary: "The monitor schema says how to stop a watch (kill_bash), so a call with action \"stop\" is not guessed",
		dir: join("dist", "bundle", "chunks"),
		edits: [
			{
				before: "description:\"Defaults to create. rearm resumes a monitor paused by the wake budget or the runaway guard.\"",
				after: "description:\"Defaults to create. rearm resumes a monitor paused by the wake budget or the runaway guard. There is no stop action: stop a monitor with kill_bash({ bash_id }).\"",
			},
		],
	},
	{
		id: "compaction-tool-refresh",
		summary: "Keep a running summary and its continuation when late MCP registration refreshes the active tools",
		dir: join("dist", "bundle", "chunks"),
		edits: [toolRefresh("")],
		versionEdits: { "2026.12.19-12": [toolRefresh("this._noteCompactionInvalidated(),")] },
	},
	{
		id: "mcp-schema-cache",
		summary: "MCP catalog cache read no longer compiles every cached tool schema at startup (fixes a 10-20 s TUI freeze with large MCP catalogs); tools are still checked when offered and validated when called",
		dir: join("dist", "bundle", "chunks"),
		edits: [
			{
				before: "(!modern||hasSupportedModernToolSchemas(tool))&&tools.push(tool)}return tools}",
				after: "tools.push(tool)}return tools}",
			},
		],
	},
	{
		id: "host-session-reclaim",
		summary: "omo, omo -r and omo --session open a session the multi-session host holds as a normal OmO in this terminal (extensions, Herdr status and omo-mods panels) instead of a thin attach: once the session is idle the host unloads it and this terminal takes it; if the host refuses (another terminal is attached) it attaches as before. OMO_MODS_HOST_ATTACH=1 keeps the attach",
		dir: join("dist", "bundle", "chunks"),
		edits: [
			{
				before: "if(socket!==void 0&&sessionId!==void 0)return{attach:{socket,sessionId}};",
				after: "if(socket!==void 0&&sessionId!==void 0){if(process.env.OMO_MODS_HOST_ATTACH!==\"1\"&&await(async()=>{try{await admission.release();let{execFile}=await import(\"node:child_process\"),host=(args,ms)=>new Promise(done=>execFile(process.execPath,[process.env.OMO_MODS_HOST_CLI||process.argv[1],\"host\",\"session\",...args,\"--socket\",socket],{timeout:ms,maxBuffer:1048576},(_error,stdout)=>{try{done(JSON.parse(String(stdout).trim().split(\"\\n\").pop()))}catch{done(void 0)}}));process.stderr.write(\"omo-mods: this session is running in the multi-session host; opening it in this terminal once its current turn ends (OMO_MODS_HOST_ATTACH=1 attaches instead)\\n\");let waited=await host([\"wait\",sessionId,\"--timeout\",\"600000\"],62e4);if(!waited||![\"idle\",\"already_idle\",\"done\"].includes(waited.outcome))return!1;let unloaded=await host([\"unload\",sessionId],6e4);return unloaded?.outcome===\"unloaded\"}catch{return!1}})())return await admission.retake()?\"open\":(process.stderr.write(\"omo-mods: the host released the session but this terminal could not take it; open it again\\n\"),\"refused\");return{attach:{socket,sessionId}}}",
			},
		],
	},
	{
		id: "replay-history",
		summary: `Keep follow-up turns, rendering and context estimates working with missing text or thinking in Senpi ${replayVersion}`,
		onlyVersion: replayVersion,
		dir: ".",
		edits: [],
		targets: replayTargets,
	},
];

export type HotfixState = "applied" | "pending" | "not-applicable" | "conflict" | "stale";

export interface HotfixFileStatus {
	readonly path: string;
	readonly pending: readonly HotfixEdit[];
}

export interface HotfixStatus {
	readonly id: string;
	readonly state: HotfixState;
	readonly detail: string;
	readonly files: readonly HotfixFileStatus[];
}

const count = (text: string, needle: string): number => text.split(needle).length - 1;
const digest = (text: string): string => createHash("sha256").update(text).digest("hex");

export function defaultHotfixStateRoot(): string {
	return join(homedir(), ".local", "state", "omo-mods", "hotfix");
}

/**
 * Where one hotfix stands in one file. `null`: the file has nothing to do with it. Every edit must be either
 * present exactly once as `before` (to apply) or already applied (`after` present, `before` gone); anything
 * else (twice, half-changed) is a conflict and nothing is written.
 */
export function classify(text: string, edits: readonly HotfixEdit[]): { pending: HotfixEdit[] } | "conflict" | null {
	let touched = false;
	const pending: HotfixEdit[] = [];
	for (const edit of edits) {
		const before = count(text, edit.before);
		const after = count(text, edit.after);
		if (before === 0 && after === 0) continue;
		touched = true;
		if (before === 1) pending.push(edit);
		else if (before > 1 || after === 0) return "conflict";
	}
	if (!touched) return null;
	// A file that holds only some of the edits' anchors is not the code the hotfix was reviewed against.
	const seen = edits.filter((edit) => text.includes(edit.before) || text.includes(edit.after)).length;
	return seen === edits.length ? { pending } : "conflict";
}

function engineVersion(engineRoot: string): string {
	try {
		const { name, version } = JSON.parse(readFileSync(join(engineRoot, "package.json"), "utf8")) as { name?: unknown; version?: unknown };
		return name === "@code-yeongyu/senpi" && typeof version === "string" && version.trim() ? version : "unknown";
	} catch {
		return "unknown";
	}
}

type ScannedFile = HotfixFileStatus & HotfixTarget & { text: string };

function bundleEdits(root: string, hotfix: Hotfix): readonly HotfixEdit[] {
	const variants = hotfix.versionEdits;
	if (!variants) return hotfix.edits;
	const version = engineVersion(root);
	return Object.hasOwn(variants, version) ? variants[version]! : hotfix.edits;
}

async function scan(engineRoot: string, hotfix: Hotfix): Promise<{ files: ScannedFile[]; conflicts: string[] }> {
	const dir = join(engineRoot, hotfix.dir);
	const files: ScannedFile[] = [];
	const conflicts: string[] = [];
	if (!existsSync(dir)) return { files, conflicts };
	const editsForBuild = bundleEdits(engineRoot, hotfix);
	const targets = hotfix.targets?.(engineRoot) ?? readdirSync(dir).filter((entry) => entry.endsWith(".js")).sort()
		.map((name) => ({ path: join(dir, name), edits: editsForBuild }));
	for (const { path, edits } of targets) {
		if (hotfix.targets && !existsSync(path)) {
			conflicts.push(path);
			continue;
		}
		const text = await readFile(path, "utf8");
		if (!hotfix.targets && !edits.some(({ before, after }) => text.includes(before) || text.includes(after))) continue;
		const result = classify(text, edits);
		if (result === "conflict" || (!result && hotfix.targets)) conflicts.push(path);
		else if (result) files.push({ path, edits, pending: result.pending, text });
	}
	return { files, conflicts };
}

export async function hotfixStatus(engineRoot: string, hotfix: Hotfix): Promise<HotfixStatus> {
	return scanStatus(engineRoot, hotfix, await scan(engineRoot, hotfix));
}

function scanStatus(engineRoot: string, hotfix: Hotfix, { files, conflicts }: Awaited<ReturnType<typeof scan>>): HotfixStatus {
	const listed = files.map(({ path, pending }) => ({ path, pending }));
	if (conflicts.length) return { id: hotfix.id, state: "conflict", detail: `unexpected code in ${conflicts.map((path) => basename(path)).join(", ")}; left unchanged`, files: listed };
	if (files.length === 0) {
		const version = engineVersion(engineRoot);
		const detail = hotfix.onlyVersion && hotfix.onlyVersion !== version
			? `legacy fix for ${hotfix.onlyVersion} only; installed ${version}`
			: `no matching code in ${version}; upstream fix not verified`;
		return { id: hotfix.id, state: "not-applicable", detail, files: listed };
	}
	const pending = files.filter((file) => file.pending.length > 0);
	if (pending.length === 0) return { id: hotfix.id, state: "applied", detail: `applied to ${files.map((file) => basename(file.path)).join(", ")}`, files: listed };
	return { id: hotfix.id, state: "pending", detail: `to apply in ${pending.map((file) => basename(file.path)).join(", ")}`, files: listed };
}

export interface HotfixOptions {
	readonly stateRoot?: string;
	readonly check?: (path: string) => Promise<void>;
}

function backupPath(stateRoot: string, engineRoot: string, path: string, hotfix: Hotfix): string {
	// Targeted fixes can share a bundle with an older fix. Preserve its already-patched bytes.
	return join(stateRoot, engineVersion(engineRoot), hotfix.targets ? hotfix.id : "", `${basename(path)}.${digest(path).slice(0, 12)}.orig`);
}

/** Applies every pending edit. The original bytes are kept first; a result that does not parse is never installed. */
export async function applyHotfix(engineRoot: string, hotfix: Hotfix, options: HotfixOptions = {}): Promise<HotfixStatus> {
	const stateRoot = options.stateRoot ?? defaultHotfixStateRoot();
	const check = options.check ?? parseCheck;
	const scanned = await scan(engineRoot, hotfix);
	const pending = scanned.files.filter((entry) => entry.pending.length > 0);
	if (scanned.conflicts.length || !pending.length) return scanStatus(engineRoot, hotfix, scanned);
	for (const file of pending) {
		const backup = backupPath(stateRoot, engineRoot, file.path, hotfix);
		mkdirSync(dirname(backup), { recursive: true, mode: 0o700 });
		if (!existsSync(backup)) writeFileSync(backup, file.text, { mode: 0o600 });
		let output = file.text;
		for (const edit of file.pending) output = output.replace(edit.before, () => edit.after);
		const temp = join(dirname(file.path), `.${basename(file.path)}.omo-hotfix-${process.pid}.tmp`);
		try {
			writeFileSync(temp, output, { mode: statSync(file.path).mode & 0o777 });
			await check(temp);
			// Re-read right before the swap: an update that replaced the file meanwhile wins.
			if (readFileSync(file.path, "utf8") !== file.text) continue;
			renameSync(temp, file.path);
		} finally {
			if (existsSync(temp)) unlinkSync(temp);
		}
	}
	return hotfixStatus(engineRoot, hotfix);
}

/** Rebuild from the shared backup, accepting only the exact output of known edits. */
export async function revertHotfix(engineRoot: string, hotfix: Hotfix, options: HotfixOptions = {}): Promise<HotfixStatus> {
	const stateRoot = options.stateRoot ?? defaultHotfixStateRoot();
	const { files } = await scan(engineRoot, hotfix);
	for (const file of files.filter((entry) => entry.pending.length === 0)) {
		const backup = backupPath(stateRoot, engineRoot, file.path, hotfix);
		if (!existsSync(backup)) continue;
		let restored = readFileSync(backup, "utf8");
		for (const sibling of HOTFIXES) {
			if (hotfix.targets || sibling.targets || sibling.id === hotfix.id || sibling.dir !== hotfix.dir) continue;
			const edits = bundleEdits(engineRoot, sibling);
			const live = classify(file.text, edits);
			if (!live || live === "conflict" || live.pending.length) continue;
			const base = classify(restored, edits);
			if (!base || base === "conflict") continue;
			for (const edit of base.pending) restored = restored.replace(edit.before, () => edit.after);
		}
		let expected = restored;
		for (const edit of file.edits) expected = expected.replace(edit.before, () => edit.after);
		if (expected !== file.text) continue;
		const temp = join(dirname(file.path), `.${basename(file.path)}.omo-hotfix-${process.pid}.tmp`);
		try {
			writeFileSync(temp, restored, { mode: statSync(file.path).mode & 0o777 });
			if (readFileSync(file.path, "utf8") !== file.text) continue;
			renameSync(temp, file.path);
		} finally {
			if (existsSync(temp)) unlinkSync(temp);
		}
	}
	return hotfixStatus(engineRoot, hotfix);
}

/**
 * OmO does not run the engine from where the package manager put it: each launch runs from a snapshot under
 * `<agentDir>/runtime/<build>-<install>`, copied once per engine build and marked with the install it came
 * from. The install and every snapshot of it are patched, so the running copy and later copies agree.
 */
export function hotfixTargets(engineRoot: string, agentDir: string | undefined): string[] {
	const targets = [engineRoot];
	const runtime = agentDir ? join(agentDir, "runtime") : undefined;
	if (!runtime || !existsSync(runtime)) return targets;
	const install = realpathSync(engineRoot);
	for (const name of readdirSync(runtime).sort()) {
		const dir = join(runtime, name);
		try {
			const marker = JSON.parse(readFileSync(join(dir, "runtime-snapshot.json"), "utf8")) as { installPackageDir?: unknown };
			if (typeof marker.installPackageDir === "string" && existsSync(marker.installPackageDir) && realpathSync(marker.installPackageDir) === install) targets.push(dir);
		} catch {
			// Not a snapshot (lock, claims, staging): skipped.
		}
	}
	return targets;
}

function combine(id: string, entries: ReadonlyArray<{ root: string; status: HotfixStatus }>): HotfixStatus {
	const files = entries.flatMap(({ status }) => status.files);
	const currentVersion = entries[0] ? engineVersion(entries[0].root) : "unknown";
	const active = entries.filter(({ root }, index) => index === 0 || engineVersion(root) === currentVersion);
	const older = entries.filter(({ root }, index) => index > 0 && engineVersion(root) !== currentVersion);
	const activeState = (["conflict", "pending", "applied"] as const).find((state) => active.some(({ status }) => status.state === state)) ?? "not-applicable";
	const state: HotfixState = activeState === "not-applicable" && older.some(({ status }) => status.state === "applied") ? "stale" : activeState;
	const summary = entries.map(({ root, status }, index) => `${index === 0 ? "install" : basename(root)}=${status.state}`).join(", ");
	const detail = [...new Set(active.filter(({ status }) => status.state === activeState).map(({ status }) => status.detail))].join("; ");
	const copies = entries.length === 1 ? "1 engine copy" : `${entries.length} copies: ${summary}`;
	return { id, state, detail: `${detail} (${copies})`, files };
}

function checkedTargets(engineRoot: string, agentDir: string | undefined): string[] {
	const targets = hotfixTargets(engineRoot, agentDir);
	for (const target of targets) {
		if (engineVersion(target) === "unknown") throw new Error(`Expected a versioned @code-yeongyu/senpi package in ${target}; check the engine root and runtime snapshots`);
	}
	return targets;
}

export async function forTargets(targets: readonly string[], hotfix: Hotfix, action: (root: string, hotfix: Hotfix) => Promise<HotfixStatus>): Promise<HotfixStatus> {
	const entries: Array<{ root: string; status: HotfixStatus }> = [];
	for (const root of targets) entries.push({ root, status: await action(root, hotfix) });
	return combine(hotfix.id, entries);
}

/**
 * Session-start entry: applies what is pending and reports one line per hotfix. A chunk directory's mtime moves
 * whenever an update, a new snapshot or a hotfix replaces a file in it, so an unchanged stamp skips reading the
 * multi-MB bundles.
 */
export async function ensureHotfixes(engineRoot: string, dataDir: string, agentDir: string | undefined, options: HotfixOptions = {}): Promise<HotfixStatus[]> {
	const stampPath = join(dataDir, "hotfix.json");
	const targets = checkedTargets(engineRoot, agentDir);
	const stamp = (): string => targets.flatMap((root) => HOTFIXES.map((hotfix) => {
		if (hotfix.targets) return `${root}/${hotfix.id}:` + hotfix.targets(root).map(({ path }) => {
			const stat = statSync(path, { throwIfNoEntry: false });
			return `${path}:${stat?.mtimeMs}:${stat?.size}`;
		}).join(",");
		const dir = join(root, hotfix.dir);
		const variant = hotfix.versionEdits ? digest(JSON.stringify(bundleEdits(root, hotfix))) : "";
		return `${root}/${hotfix.id}:${variant}:${existsSync(dir) ? statSync(dir).mtimeMs : 0}`;
	})).join("|");
	try {
		const saved = JSON.parse(readFileSync(stampPath, "utf8")) as { stamp?: string; statuses?: HotfixStatus[] };
		if (saved.stamp === stamp() && Array.isArray(saved.statuses)) return saved.statuses;
	} catch {
		// No or unreadable stamp: inspect the engine.
	}
	const statuses: HotfixStatus[] = [];
	for (const hotfix of HOTFIXES) statuses.push(await forTargets(targets, hotfix, (root, fix) => applyHotfix(root, fix, options)));
	mkdirSync(dataDir, { recursive: true });
	writeFileSync(stampPath, JSON.stringify({ stamp: stamp(), statuses: statuses.map(({ id, state, detail }) => ({ id, state, detail, files: [] })) }));
	return statuses;
}

export async function hotfixCommand(argv: readonly string[], locate: () => string, agentDir: string | undefined): Promise<number> {
	const usage = "omo-mods hotfix status [--json] [--engine-root PATH] | hotfix apply|revert [--engine-root PATH]";
	const [action, ...args] = argv;
	const json = action === "status" && (args[0] === "--json" || args.at(-1) === "--json");
	if (json) args.splice(args[0] === "--json" ? 0 : -1, 1);
	const [flag, root, ...extra] = args;
	if (!action || !["status", "apply", "revert"].includes(action) || (flag !== undefined && (flag !== "--engine-root" || !root || root.startsWith("--"))) || extra.length) {
		process.stderr.write(`${usage}\n`);
		return 1;
	}
	try {
		const engineRoot = root ?? locate();
		const targets = checkedTargets(engineRoot, agentDir);
		const hotfixes = [];
		let failed = false;
		for (const hotfix of action === "revert" ? [...HOTFIXES].reverse() : HOTFIXES) {
			const status = await forTargets(targets, hotfix, action === "apply" ? (target, fix) => applyHotfix(target, fix) : action === "revert" ? (target, fix) => revertHotfix(target, fix) : hotfixStatus);
			if (json) hotfixes.push({ id: hotfix.id, state: status.state, detail: status.detail, files: status.files.map(({ path }) => path) });
			else process.stdout.write(`${hotfix.id}: ${status.state} - ${status.detail}\n`);
			if (status.state === "conflict" || (action === "apply" && status.state === "pending")) failed = true;
		}
		process.stdout.write(json ? `${JSON.stringify({ engine: engineVersion(engineRoot), targets, hotfixes })}\n` : `Engine: ${targets.join("\n        ")}\n`);
		return failed ? 2 : 0;
	} catch (error) {
		process.stderr.write(`Hotfix refused: ${error instanceof Error ? error.message : String(error)}\n`);
		return 1;
	}
}
