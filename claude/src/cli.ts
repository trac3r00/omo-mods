import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { parseArgs } from "node:util";
import { ago, syncProject, titleOf } from "./handoff.ts";
import { runHook } from "./hook.ts";
import { errorText } from "./json.ts";
import { listSessions, type SessionInfo } from "./omo.ts";
import { referencedHeaders } from "./mcp-headers.ts";
import { syncMemory } from "./memory.ts";
import { applySettings, planSettings } from "./settings.ts";
import { install, registration, ROOT, status, uninstall } from "./setup.ts";
import { transfer, type TransferResult } from "./transfer.ts";

const HELP = `claude-mods: skills for Claude Code, and your OMO sessions in it.

  claude-mods continue [id or words]   Open an OMO session in Claude Code. Without words: the newest one in this folder.
  claude-mods list [words] [--all]     OMO sessions of this folder, or of every folder.
  claude-mods sync [--all]             Bring this folder's OMO sessions and memory over, ready for /resume.
  claude-mods settings [--apply]       Show, then copy, OMO's MCP servers and global instructions.
  claude-mods status                   Check the installation.
  claude-mods install
  claude-mods uninstall [--purge]      --purge also removes transferred sessions you never continued, copied memory and settings.

Options for continue:
  --into <folder>        Continue in this folder, for a project that moved.
  --no-open              Transfer only and print the command that opens it.
  --max-context <n>      Tokens of history to keep inline; older large tool output goes to files (default 800000).
  -- <claude options>    Passed to claude, for example -- --model opus

OMO's own files are only read, never changed.`;

class UsageError extends Error {}

function search(sessions: SessionInfo[], words: string): SessionInfo[] {
	const wanted = words.toLowerCase();
	const byId = sessions.filter((info) => info.id.toLowerCase().startsWith(wanted));
	return byId.length ? byId : sessions.filter((info) => `${info.name ?? ""}\n${info.firstPrompt ?? ""}`.toLowerCase().includes(wanted));
}

function row(info: SessionInfo, withFolder: boolean): string {
	return `${info.id}  ${ago(info.lastActivityMs).padStart(8)}  ${titleOf(info)}${withFolder ? `  [${info.cwd}]` : ""}`;
}

function choose(words: string): SessionInfo {
	const here = listSessions({ cwd: process.cwd() });
	if (!words) {
		const [latest] = here;
		if (latest) return latest;
		throw new UsageError(`No OMO session was started in ${process.cwd()}. See every folder with: claude-mods list --all`);
	}
	const local = search(here, words);
	const matches = local.length ? local : search(listSessions(), words);
	const [first, ...others] = matches;
	if (!first) throw new UsageError(`No OMO session matches "${words}". See every folder with: claude-mods list --all`);
	if (others.length === 0) return first;
	throw new UsageError(`${matches.length} OMO sessions match "${words}". Pick one by id:\n${matches.slice(0, 20).map((info) => `  ${row(info, true)}`).join("\n")}`);
}

function describe(result: TransferResult): string {
	const { stats } = result;
	const lines = [`"${result.title}" ${{ created: "is now in Claude Code", updated: "was brought up to date", unchanged: "is already up to date in Claude Code", branched: "has newer OMO turns; they are in a second session" }[result.outcome]}.`];
	if (stats) {
		const parts = [`${stats.userMessages} prompts`, `${stats.assistantMessages} replies`, `${stats.toolCalls} tool calls`];
		if (stats.images) parts.push(`${stats.images} images`);
		if (stats.compactions) parts.push(`${stats.compactions} compactions`);
		if (result.children) parts.push(`${result.children} subagent transcripts`);
		lines.push(`  ${parts.join(", ")}; about ${Math.round(stats.contextTokens / 1000)}k tokens of live context.`);
		if (stats.movedToolResults) lines.push(`  ${stats.movedToolResults} old tool outputs were too large to keep inline and are in files Claude can read.`);
	}
	if (result.messagesOnOtherBranches) lines.push(`  ${result.messagesOnOtherBranches} messages on branches you had left stay in OMO only.`);
	if (result.unreadableLines) lines.push(`  ${result.unreadableLines} damaged lines in the OMO file were skipped.`);
	if (result.continuedElsewhere) lines.push(`  The one you already continued in Claude: claude --resume ${result.continuedElsewhere}`);
	return lines.join("\n");
}

function open(result: TransferResult, extra: string[]): Promise<number> {
	const found = registration();
	const plugin = found.loaded && found.enabled ? [] : ["--plugin-dir", ROOT];
	const child = spawn("claude", ["--resume", result.sessionId, ...plugin, ...extra], { cwd: result.cwd, stdio: "inherit", shell: process.platform === "win32" });
	const ignore = (): void => undefined;
	process.on("SIGINT", ignore);
	return new Promise((resolve, reject) => {
		child.on("error", reject);
		child.on("exit", (code, signal) => resolve(signal ? 1 : (code ?? 1)));
	});
}

async function continueSession(args: string[], extra: string[]): Promise<number> {
	const { values, positionals } = parseArgs({ args, allowPositionals: true, options: { into: { type: "string" }, "no-open": { type: "boolean" }, "max-context": { type: "string" } } });
	const budget = values["max-context"] === undefined ? undefined : Number(values["max-context"]);
	if (budget !== undefined && !(budget > 0)) throw new UsageError("--max-context needs a positive number");
	const info = choose(positionals.join(" "));
	const folder = values.into ?? info.cwd;
	if (!existsSync(folder)) throw new UsageError(`${folder} does not exist. If the project moved, add --into <new folder>.`);
	const result = transfer(info.path, { touch: true, ...(budget === undefined ? {} : { contextBudget: budget }), ...(values.into === undefined ? {} : { into: values.into }) });
	console.log(describe(result));
	syncMemory(info.cwd, process.env, result.cwd);
	const command = `cd ${JSON.stringify(result.cwd)} && claude --resume ${result.sessionId}`;
	if (values["no-open"] || !process.stdout.isTTY || !process.stdin.isTTY) {
		console.log(`Open it with: ${command}`);
		return 0;
	}
	return open(result, extra);
}

function list(args: string[]): number {
	const { values, positionals } = parseArgs({ args, allowPositionals: true, options: { all: { type: "boolean" }, json: { type: "boolean" } } });
	const sessions = listSessions(values.all ? {} : { cwd: process.cwd() });
	const words = positionals.join(" ");
	const shown = words ? search(sessions, words) : sessions;
	if (values.json) console.log(JSON.stringify(shown, null, "\t"));
	else if (shown.length === 0) console.log(values.all ? "No OMO sessions found." : `No OMO sessions in ${process.cwd()}. Every folder: claude-mods list --all`);
	else console.log(shown.map((info) => row(info, values.all === true)).join("\n"));
	return 0;
}

function sync(args: string[]): number {
	const { values } = parseArgs({ args, options: { all: { type: "boolean" } } });
	const { ready, problems, memory } = syncProject(process.cwd(), { all: values.all === true });
	console.log(ready.length ? `${ready.length} OMO session${ready.length === 1 ? " is" : "s are"} ready. Open claude here and type /resume.` : `No OMO sessions to bring over for ${process.cwd()}.`);
	for (const info of ready) console.log(`  ${row(info, false)}`);
	if (memory) console.log(`${memory.notes} memory notes copied to ${memory.dir}`);
	if (memory?.keptEdits.length) console.log(`  Kept because they were edited in Claude: ${memory.keptEdits.join(", ")}`);
	for (const problem of problems) console.error(`  Not transferred: ${problem}`);
	return problems.length ? 1 : 0;
}

function settings(args: string[]): number {
	const { values } = parseArgs({ args, options: { apply: { type: "boolean" } } });
	const plan = planSettings();
	console.log(`MCP servers to add: ${plan.servers.map((server) => server.name).join(", ") || "none"}`);
	if (plan.present.length) console.log(`Already in Claude Code: ${plan.present.join(", ")}`);
	for (const { name, reason } of plan.unsupported) console.log(`Not copied: ${name}, ${reason}`);
	console.log(plan.instructions ? `Global instructions to add (${plan.skippedSections} sections are already in CLAUDE.md):\n${plan.instructions.split("\n").filter((line) => line.startsWith("## ")).map((line) => `  ${line}`).join("\n")}` : "Global instructions: nothing to add.");
	if (!values.apply) {
		if (plan.servers.length || plan.instructions) console.log("Nothing was changed. Copy them with: claude-mods settings --apply");
		return 0;
	}
	const { added, failed, ruleFile } = applySettings(plan);
	if (added.length) console.log(`Added: ${added.join(", ")}`);
	if (ruleFile) console.log(`Wrote ${ruleFile}`);
	for (const { name, reason } of failed) console.error(`Could not add ${name}: ${reason}`);
	return failed.length ? 1 : 0;
}

function showStatus(): number {
	const checks = status();
	for (const check of checks) console.log(`${check.ok ? "ok  " : "FAIL"}  ${check.name}: ${check.detail}`);
	return checks.every((check) => check.ok) ? 0 : 1;
}

function runInstall(): number {
	const { launcher, onPath } = install();
	console.log(`Installed. Claude Code now loads ${ROOT} directly.\nCommand: ${launcher}${onPath ? "" : " (its folder is not on your PATH yet)"}`);
	console.log("Open claude in a project you used with OMO, or run: claude-mods continue");
	return 0;
}

function runUninstall(args: string[]): number {
	const { values } = parseArgs({ args, options: { purge: { type: "boolean" } } });
	const removed = uninstall({ purge: values.purge === true });
	console.log(removed.plugin ? "Removed the plugin from Claude Code." : "The plugin was not installed.");
	if (removed.launcher) console.log("Removed the claude-mods command.");
	const { purged } = removed;
	if (!purged) console.log("Transferred sessions, copied memory and settings were kept. To remove them too, use --purge.");
	else {
		console.log(`Removed ${purged.sessions} transferred sessions and copied memory from ${purged.memories} projects. Kept ${purged.keptSessions} sessions you continued in Claude.`);
		if (purged.servers.length) console.log(`Removed MCP servers: ${purged.servers.join(", ")}`);
	}
	console.log(`This folder and OMO are untouched: ${ROOT}`);
	return 0;
}

async function main(argv: string[]): Promise<number> {
	const divider = argv.indexOf("--");
	const own = divider < 0 ? argv : argv.slice(0, divider);
	const extra = divider < 0 ? [] : argv.slice(divider + 1);
	const [command = "help", ...args] = own;
	switch (command) {
		case "continue":
			return continueSession(args, extra);
		case "list":
			return list(args);
		case "sync":
			return sync(args);
		case "settings":
			return settings(args);
		case "status":
			return showStatus();
		case "install":
			return runInstall();
		case "uninstall":
			return runUninstall(args);
		case "mcp-headers":
			console.log(JSON.stringify(referencedHeaders(args[0] ?? "")));
			return 0;
		case "hook":
			return runHook(args[0]);
		case "help":
		case "--help":
		case "-h":
			console.log(HELP);
			return 0;
		default:
			throw new UsageError(`Unknown command "${command}".\n\n${HELP}`);
	}
}

try {
	process.exitCode = await main(process.argv.slice(2));
} catch (error) {
	console.error(`claude-mods: ${errorText(error)}`);
	process.exitCode = error instanceof UsageError ? 2 : 1;
}
