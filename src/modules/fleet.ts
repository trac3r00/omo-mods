import { existsSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { hostname } from "node:os";
import { dirname, join } from "node:path";
import { commandOnPath, extensionPackageRoot, installedStandaloneOmo, resolveAgentDir } from "../shared/paths.ts";
import { hcMachines, runOmoMods, runProcess, type Runner, shortHost } from "../shared/process.ts";
import { HOTFIXES, hotfixStatus, type HotfixState } from "./repair/hotfix.ts";
import { standaloneEngineVersion } from "./guard/standalone.ts";
import { locateRepairEngine } from "./repair/engine.ts";
import { compareVersions, packageVersion } from "./status.ts";

// What one machine runs. `doctor --host-facts --json` prints this; `doctor --fleet` gathers it from every
// machine `hc` reaches and compares the rows, so a machine that drifted from the others shows up by name.
export interface OmoResolution { readonly path: string | null; readonly version: string | null }
export interface HostFacts {
	readonly host: string;
	readonly omoMods: { readonly version: string; readonly root: string; readonly branch: string | null; readonly commit: string | null; readonly dirty: number | null; readonly mainCommit: string | null };
	readonly engine: { readonly version: string | null; readonly root: string | null };
	/** `omo` as a non-interactive login shell (scripts, `hc exec`, launchers) and an interactive one (a typed command) resolve it. */
	readonly omo: { readonly login: OmoResolution; readonly interactive: OmoResolution };
	readonly hotfixes: ReadonlyArray<{ readonly id: string; readonly state: HotfixState }>;
	/** Herdr agent-state extensions installed outside omo-mods; they report the same terminal as omo-mods' reporter. */
	readonly otherHerdrReporters: readonly string[];
	readonly cliOnPath: boolean;
}

const VERSION = /\bomo\s+(\d+\.\d+\.\d+[\w.-]*)/;
const MARK = "__omo_mods_fleet__";

/** Windows has one user Path and no login shell, so scripts and terminals start the same program. */
async function resolveOmoOnWindows(run: Runner): Promise<OmoResolution> {
	const path = commandOnPath("omo");
	if (!path) return { path: null, version: null };
	const { stdout } = await run(path.endsWith(".cmd") ? ["cmd.exe", "/d", "/c", "omo", "--version"] : [path, "--version"], "", 30_000);
	return { path, version: VERSION.exec(stdout)?.[1] ?? null };
}

async function resolveOmo(run: Runner, shellArgs: readonly string[]): Promise<OmoResolution> {
	if (process.platform === "win32") return resolveOmoOnWindows(run);
	const shell = process.env.SHELL || "/bin/sh";
	const r = await run([shell, ...shellArgs, `printf '${MARK}%s\\n' "$(whence -p omo 2>/dev/null || type -P omo 2>/dev/null || command -v omo)"; omo --version 2>/dev/null | head -1`], "", 30_000);
	const lines = r.stdout.split("\n");
	const at = lines.findIndex((line) => line.startsWith(MARK));
	if (at < 0) return { path: null, version: null };
	const found = lines[at]!.slice(MARK.length).trim();
	let path: string | null = found || null;
	// ~/.local/bin/omo is a link to the bun omo on a well set up machine: the same program by two names.
	try { if (path) path = realpathSync(path); } catch { /* a function name or a dangling link stays as found */ }
	return { path, version: VERSION.exec(lines.slice(at + 1).join("\n"))?.[1] ?? null };
}

async function git(run: Runner, root: string, args: readonly string[]): Promise<string | null> {
	const plain = await run(["git", "-C", root, ...args], "", 10_000);
	if (plain.code === 0) return plain.stdout.trim();
	// A checkout kept as a bare repository with its own work tree (this repo's layout) needs both named.
	const named = await run(["git", `--git-dir=${join(root, ".git")}`, `--work-tree=${root}`, ...args], "", 10_000);
	return named.code === 0 ? named.stdout.trim() : null;
}

export function otherHerdrReporters(agentDir: string): string[] {
	const dir = join(agentDir, "extensions");
	if (!existsSync(dir)) return [];
	return readdirSync(dir).filter((name) => /^herdr-[\w.-]+\.(?:[cm]?[jt]s)$/.test(name)).filter((name) => {
		try { return /HERDR_INTEGRATION_ID=|pane\.report_agent|\]7501;/.test(readFileSync(join(dir, name), "utf8")); }
		catch { return true; }
	}).sort();
}

function packageEngine(omo?: string): string | null {
	try { return locateRepairEngine(omo); } catch { return null; }
}

export async function collectHostFacts(run: Runner = runProcess, agentDir = resolveAgentDir(), root = extensionPackageRoot()): Promise<HostFacts> {
	const [login, interactive] = await Promise.all([resolveOmo(run, ["-lc"]), resolveOmo(run, ["-lic"])]);
	const usersShell = login.path ? { ...process.env, PATH: dirname(login.path) } : process.env;
	const standalone = installedStandaloneOmo(usersShell);
	const engineRoot = standalone ? null : (login.path && packageEngine(login.path)) || packageEngine();
	const engineVersion = standalone ? await standaloneEngineVersion(standalone) ?? null : (() => {
		if (!engineRoot) return null;
		try { return (JSON.parse(readFileSync(join(engineRoot, "package.json"), "utf8")) as { version?: string }).version ?? null; }
		catch { return null; }
	})();
	const [branch, commit, porcelain, mainCommit, cli] = await Promise.all([
		git(run, root, ["rev-parse", "--abbrev-ref", "HEAD"]),
		git(run, root, ["rev-parse", "--short", "HEAD"]),
		git(run, root, ["status", "--porcelain"]),
		git(run, root, ["rev-parse", "--short", "origin/main"]),
		process.platform === "win32" ? commandOnPath("omo-mods") !== undefined : run([process.env.SHELL || "/bin/sh", "-lc", "command -v omo-mods"], "", 15_000).then((r) => r.code === 0 && r.stdout.trim() !== ""),
	]);
	const hotfixes = engineRoot ? await Promise.all(HOTFIXES.map(async (hotfix) => ({ id: hotfix.id, state: (await hotfixStatus(engineRoot, hotfix)).state }))) : [];
	return {
		host: shortHost(hostname()),
		omoMods: { version: packageVersion(root), root, branch, commit, dirty: porcelain === null ? null : porcelain.split("\n").filter(Boolean).length, mainCommit },
		engine: { version: engineVersion, root: standalone?.root ?? engineRoot },
		omo: { login, interactive },
		hotfixes,
		otherHerdrReporters: otherHerdrReporters(agentDir),
		cliOnPath: cli,
	};
}

export type FleetRow =
	| { readonly machine: string; readonly kind: "host"; readonly facts: HostFacts }
	| { readonly machine: string; readonly kind: "runner" | "unreachable" | "no-omo-mods" | "old-omo-mods"; readonly detail: string };

export interface Finding { readonly machine: string; readonly issue: string; readonly fix: string }

export function compareFleet(rows: readonly FleetRow[]): Finding[] {
	const hosts = rows.filter((row): row is Extract<FleetRow, { kind: "host" }> => row.kind === "host");
	const findings: Finding[] = [];
	const newest = (values: Array<string | null>): string | null =>
		values.filter((value): value is string => Boolean(value)).sort(compareVersions).at(-1) ?? null;
	const engine = newest(hosts.map((row) => row.facts.engine.version));
	for (const row of rows) {
		if (row.kind === "unreachable" || row.kind === "old-omo-mods" || row.kind === "no-omo-mods") {
			findings.push({ machine: row.machine, issue: row.detail, fix: row.kind === "unreachable" ? "check that `hc machine ls` shows it connected, then run `omo-mods doctor` on that machine" : "install or update omo-mods there (install.sh / omo-mods update)" });
		}
	}
	for (const { machine, facts } of hosts) {
		const add = (issue: string, fix: string): void => { findings.push({ machine, issue, fix }); };
		if (engine && facts.engine.version && compareVersions(facts.engine.version, engine) < 0) add(`OmO engine ${facts.engine.version} is older than ${engine} elsewhere`, /[\\/]binary-runtime[\\/]/.test(facts.engine.root ?? "") ? "omo update" : "omo-mods upgrade latest");
		const { login, interactive } = facts.omo;
		if (!login.path) add("`omo` is not found in a non-interactive login shell (hc exec, scripts, Herdr launches)", "link ~/.local/bin/omo to the bun omo, or put it on the login PATH");
		else if (login.version !== interactive.version || login.path !== interactive.path) {
			add(`a non-interactive login shell runs ${login.path} (${login.version ?? "unknown"}) but an interactive one runs ${interactive.path ?? "nothing"} (${interactive.version ?? "unknown"})`, "make both shells resolve the same omo (PATH order in ~/.zprofile or ~/.zshenv)");
		}
		if (!facts.cliOnPath) add("the omo-mods command is not on the login PATH", "run install.sh, or link ~/.local/bin/omo-mods to dist/bin/omo-mods.js");
		if (facts.omoMods.branch && facts.omoMods.branch !== "main" && facts.omoMods.branch !== "HEAD") add(`OmO loads omo-mods from branch ${facts.omoMods.branch}`, "register a main checkout (install.sh) or merge the branch");
		if (facts.omoMods.dirty) add(`the omo-mods checkout has ${facts.omoMods.dirty} uncommitted change(s), so it runs code no commit describes`, "commit or stash them, or register a clean checkout");
		if (facts.omoMods.branch === "main" && facts.omoMods.commit && facts.omoMods.mainCommit && facts.omoMods.commit !== facts.omoMods.mainCommit) add(`omo-mods is at ${facts.omoMods.commit}, not origin/main ${facts.omoMods.mainCommit}`, "omo-mods update");
		for (const hotfix of facts.hotfixes) if (hotfix.state === "pending" || hotfix.state === "conflict") add(`engine hotfix ${hotfix.id} is ${hotfix.state}`, "omo-mods hotfix apply");
		if (facts.otherHerdrReporters.length) add(`other Herdr reporters installed: ${facts.otherHerdrReporters.join(", ")}`, "move them out of ~/.omo/agent/extensions; omo-mods reports Herdr status itself");
	}
	return findings;
}

const RUNNER = /^(?:omo-runner-\d+|bop-[\w-]+|bob-worker)$/;

export async function collectFleet(run: Runner = runProcess, local: () => Promise<HostFacts> = () => collectHostFacts(run)): Promise<FleetRow[]> {
	const rows: FleetRow[] = [];
	const self = await local();
	rows.push({ machine: self.host, kind: "host", facts: self });
	const machines = (await hcMachines(run)) ?? [];
	const remote = await Promise.all(machines.map(async (machine): Promise<FleetRow> => {
		if (machine.state && machine.state !== "connected") return { machine: machine.name, kind: "unreachable", detail: `hc lists it as ${machine.state}` };
		const r = await runOmoMods(machine.name, ["doctor", "--host-facts", "--json"], "", 90_000, run);
		try {
			const facts = JSON.parse(r.stdout.trim().split("\n").at(-1) ?? "") as HostFacts;
			if (facts && typeof facts.host === "string" && facts.omoMods) return { machine: machine.name, kind: "host", facts };
		} catch { /* not facts */ }
		const said = `${r.stderr}\n${r.stdout}`;
		if (/omo-mods: (?:command )?not found|No such file/i.test(said)) return RUNNER.test(machine.name)
			? { machine: machine.name, kind: "runner", detail: "runner without omo-mods (expected)" }
			: { machine: machine.name, kind: "no-omo-mods", detail: "omo-mods is not installed" };
		if (/usage: omo-mods doctor|--host-facts/i.test(said)) return { machine: machine.name, kind: "old-omo-mods", detail: "omo-mods there predates `doctor --host-facts`" };
		return { machine: machine.name, kind: "unreachable", detail: said.trim().split("\n").at(-1)?.slice(0, 200) || `exit ${r.code}` };
	}));
	rows.push(...remote);
	return rows;
}

export function renderFleet(rows: readonly FleetRow[], findings: readonly Finding[]): string[] {
	const lines: string[] = [];
	for (const row of rows) {
		if (row.kind !== "host") { lines.push(`${row.machine}: ${row.detail}`); continue; }
		const f = row.facts;
		lines.push(`${row.machine}: OmO ${f.engine.version ?? "?"} · omo-mods ${f.omoMods.version} ${f.omoMods.branch ?? "?"}@${f.omoMods.commit ?? "?"}${f.omoMods.dirty ? ` (+${f.omoMods.dirty} uncommitted)` : ""} · hotfixes ${f.hotfixes.map((h) => `${h.id}=${h.state}`).join(", ") || "none"}`);
	}
	lines.push("");
	if (!findings.length) lines.push("No drift between machines; no files changed.");
	else {
		for (const finding of findings) lines.push(`! ${finding.machine}: ${finding.issue}\n    fix: ${finding.fix}`);
		lines.push(`${findings.length} drift finding(s); no files changed.`);
	}
	return lines;
}
