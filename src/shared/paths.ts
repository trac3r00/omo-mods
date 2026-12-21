import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export function resolveOmoHome(env: NodeJS.ProcessEnv = process.env): string {
	return env.OMO_HOME?.trim() ? resolve(env.OMO_HOME) : join(homedir(), ".omo");
}

export function resolveAgentDir(env: NodeJS.ProcessEnv = process.env): string {
	return env.OMO_CODING_AGENT_DIR ?? env.SENPI_CODING_AGENT_DIR ?? join(resolveOmoHome(env), "agent");
}

/** OmO's shared session host runs this extension for every session it serves, and reports those sessions as `tui`; only its arguments tell it apart from a terminal. */
export function isSessionHost(argv: readonly string[] = process.argv): boolean {
	const mode = argv.indexOf("--mode");
	return argv.includes("--multi-session") || (mode !== -1 && argv[mode + 1] === "rpc");
}

/** This package's name. */
export const PACKAGE_NAME = "omo-mods";

export function extensionDataDir(agentDir: string): string {
	return join(agentDir, PACKAGE_NAME);
}

/** `~/.local/state/omo-mods` (browser profiles, repair backups). */
export function extensionStateDir(): string {
	return join(homedir(), ".local", "state", PACKAGE_NAME);
}

function packageRootNamed(start: string, name: string): string | undefined {
	let dir = start;
	for (let i = 0; i < 8; i++) {
		const manifest = join(dir, "package.json");
		if (existsSync(manifest)) {
			try {
				if ((JSON.parse(readFileSync(manifest, "utf8")) as { name?: string }).name === name) return dir;
			} catch {
				// A malformed manifest on the way up is not ours; keep walking.
			}
		}
		const parent = dirname(dir);
		if (parent === dir) break;
		dir = parent;
	}
	return undefined;
}

function isOmoAi(dir: string): boolean {
	try {
		return (JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as { name?: string }).name === "omo-ai";
	} catch {
		return false;
	}
}

/**
 * The omo-ai package that owns `entry`. `npm i -g` nests the engine inside omo-ai, so walking up from
 * the engine's CLI reaches omo-ai; `bun add -g` hoists the engine beside it, so omo-ai is a sibling in
 * the same node_modules instead.
 */
export function omoAiRootFrom(entry: string): string | undefined {
	let dir: string;
	try {
		dir = dirname(realpathSync(entry));
	} catch {
		// A compiled omo reports its own path inside Bun's virtual filesystem (/$bunfs/root/omo): it exists, but has no real path.
		return undefined;
	}
	for (let i = 0; i < 12; i++) {
		if (isOmoAi(dir)) return dir;
		if (basename(dir) === "node_modules" && isOmoAi(join(dir, "omo-ai"))) return join(dir, "omo-ai");
		const parent = dirname(dir);
		if (parent === dir) break;
		dir = parent;
	}
	return undefined;
}

/** Where global installs keep omo-ai; bun puts only a shell shim on PATH, so walking up from `omo` finds nothing. */
export function globalOmoAiCandidates(): string[] {
	const candidates = [join(process.env.BUN_INSTALL ?? join(homedir(), ".bun"), "install", "global", "node_modules", "omo-ai")];
	try {
		candidates.push(join(execFileSync("npm", ["root", "-g"], { encoding: "utf8", timeout: 5_000 }).trim(), "omo-ai"));
	} catch {
		// npm absent: the bun location is the remaining candidate.
	}
	return candidates;
}

function displayVersionOf(brand: string | undefined): string | undefined {
	if (!brand) return undefined;
	try {
		const display = (JSON.parse(brand) as { displayVersion?: unknown }).displayVersion;
		return typeof display === "string" && display.trim() ? display.trim() : undefined;
	} catch {
		// A malformed brand is not a version source.
		return undefined;
	}
}

/** The JSON value of `SENPI_BRAND=` in a `ps -E` command line, where entries are joined by spaces. */
export function brandFromCommandLine(text: string): string | undefined {
	const at = text.indexOf(" SENPI_BRAND={");
	if (at < 0) return undefined;
	const start = at + " SENPI_BRAND=".length;
	let depth = 0;
	let inString = false;
	for (let i = start; i < text.length; i++) {
		const char = text[i];
		if (inString) {
			if (char === "\\") i++;
			else if (char === '"') inString = false;
		} else if (char === '"') inString = true;
		else if (char === "{") depth++;
		else if (char === "}" && --depth === 0) return text.slice(start, i + 1);
	}
	return undefined;
}

/**
 * The brand OmO's launcher gave this process. The engine reads SENPI_BRAND and then deletes it from
 * process.env, so it is read back from the environment the process started with.
 */
function launchBrand(): string | undefined {
	try {
		if (process.platform === "linux") {
			const entry = readFileSync("/proc/self/environ", "utf8").split("\0").find((line) => line.startsWith("SENPI_BRAND="));
			return entry?.slice("SENPI_BRAND=".length);
		}
		if (process.platform === "darwin") {
			return brandFromCommandLine(execFileSync("ps", ["-E", "-ww", "-o", "command=", "-p", String(process.pid)], { encoding: "utf8", timeout: 2_000 }));
		}
	} catch {
		// Unreadable: the installed package is the remaining source.
	}
	return undefined;
}

function installedOmoVersion(): string {
	const root = omoAiRoot();
	if (!root) return "";
	try {
		const version = (JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { version?: unknown }).version;
		return typeof version === "string" ? version.trim() : "";
	} catch {
		// An unreadable manifest means unknown, not a guess.
		return "";
	}
}

// Held on globalThis: a /reload re-imports this module, and an OmO update installed since the process
// started must not change the answer, because the running engine is still the version it launched with.
const RUNNING_VERSION = Symbol.for("omo-mods.runningOmoVersion");

/**
 * The OmO version this process is running: the display version its launcher passed in, else the installed
 * omo-ai package as it was when first asked (at extension load, so the version that started). Fixed for
 * the life of the process, so the dashboard never reports an update as running before a restart.
 */
export function omoVersion(): string | undefined {
	const fromEnv = displayVersionOf(process.env.SENPI_BRAND);
	if (fromEnv) return fromEnv;
	const holder = globalThis as unknown as Record<symbol, string | undefined>;
	holder[RUNNING_VERSION] ??= displayVersionOf(launchBrand()) ?? installedOmoVersion();
	return holder[RUNNING_VERSION] || undefined;
}

export function omoAiRoot(): string | undefined {
	if (process.env.OMO_AI_ROOT) return process.env.OMO_AI_ROOT;
	const entries = [process.argv[1]];
	try {
		entries.push(execFileSync("sh", ["-c", "command -v omo"], { encoding: "utf8" }).trim());
	} catch {
		// omo not on PATH; argv may still identify the host.
	}
	for (const entry of entries) {
		if (!entry || !existsSync(entry)) continue;
		const root = omoAiRootFrom(entry);
		if (root) return root;
	}
	return globalOmoAiCandidates().find(isOmoAi);
}

/** The engine package owned by an omo-ai root, nested (npm) or hoisted beside it (bun). */
export function engineRootsFor(omoRoot: string): string[] {
	const engine = join("@code-yeongyu", "senpi");
	const nested = join(omoRoot, "node_modules", engine);
	if (existsSync(nested)) return [nested];
	return basename(dirname(omoRoot)) === "node_modules" ? [join(dirname(omoRoot), engine)] : [nested];
}

export function extensionPackageRoot(): string {
	const dir = dirname(fileURLToPath(import.meta.url));
	return packageRootNamed(dir, PACKAGE_NAME) ?? join(dir, "..", "..");
}

export function omoCommand(): { command: string; args: string[] } {
	const root = omoAiRoot();
	const bin = root ? join(root, "bin", "omo.js") : undefined;
	return bin && existsSync(bin) ? { command: process.execPath, args: [bin] } : { command: "omo", args: [] };
}
