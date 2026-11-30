import { execFile } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import { extensionPackageRoot, resolveAgentDir } from "../shared/paths.ts";
import { engineVersions } from "./guard/seams.ts";
import { ACCOUNT_ROUTING_RECIPES, RECIPES } from "./repair/catalog.ts";
import { accountRoutingRepairState, locateRepairEngine, repairStatus, type RepairStatus } from "./repair/engine.ts";
import { registeredEntries } from "./setup.ts";

const run = promisify(execFile);

interface Manifest {
	version?: string;
	omoMods?: { testedWith?: string[] };
}

function manifest(root: string): Manifest {
	return JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as Manifest;
}

export function packageVersion(root: string = extensionPackageRoot()): string {
	return manifest(root).version ?? "unknown";
}

/** Numeric comparison of dotted versions; a pre-release suffix sorts before its release. */
export function compareVersions(a: string, b: string): number {
	const parse = (v: string): { nums: number[]; pre: boolean } => ({ nums: v.split("-")[0]!.split(".").map((n) => Number(n) || 0), pre: v.includes("-") });
	const x = parse(a);
	const y = parse(b);
	for (let i = 0; i < Math.max(x.nums.length, y.nums.length); i++) {
		const diff = (x.nums[i] ?? 0) - (y.nums[i] ?? 0);
		if (diff !== 0) return diff;
	}
	return x.pre === y.pre ? 0 : x.pre ? -1 : 1;
}

export interface StatusDeps {
	root: string;
	agentDir: string;
	/** The newest version on the checkout's upstream branch and where it was read; undefined skips the check. */
	latest?: () => Promise<{ version: string; registry: string }>;
	engineRoot: () => string;
	repair: (engineRoot: string) => RepairStatus;
}

export interface StatusReport {
	extension: { version: string; root: string; registered: boolean; otherCopies: string[]; registrationError?: string };
	latest?: { version: string; registry: string; newer: boolean } | { error: string };
	omo?: { version?: string; engine: string; tested: boolean; reviewed: boolean; repair: RepairStatus["state"]; repairScope?: RepairStatus["scope"]; accountRouting: RepairStatus["state"]; repairDetail: string; nativeRouting?: boolean } | { error: string };
	problems: number;
}

function errorText(error: unknown): string {
	return (error instanceof Error ? error.message : String(error)).split("\n")[0] ?? "";
}

export async function collectStatus(deps: StatusDeps): Promise<StatusReport> {
	const version = packageVersion(deps.root);
	// OmO's settings list resolved paths (as setup registers them), so a symlinked install must compare by its real path.
	const root = realpathSync(deps.root);
	let extension: StatusReport["extension"] = { version, root, registered: false, otherCopies: [] };
	try {
		const entries = registeredEntries(deps.agentDir);
		extension = { version, root, registered: entries.some((entry) => entry.real === root), otherCopies: entries.filter((entry) => entry.real !== root).map((entry) => entry.path) };
	} catch (error) {
		extension.registrationError = errorText(error);
	}
	let latest: StatusReport["latest"];
	if (deps.latest) {
		try {
			const found = await deps.latest();
			latest = { ...found, newer: compareVersions(found.version, version) > 0 };
		} catch (error) {
			latest = { error: errorText(error) };
		}
	}
	let omo: StatusReport["omo"];
	try {
		const engineRoot = deps.engineRoot();
		const versions = engineVersions(engineRoot);
		const tested = (manifest(deps.root).omoMods?.testedWith ?? []).includes(versions.senpi);
		const reviewed = ACCOUNT_ROUTING_RECIPES.some((recipe) => recipe.engineVersion === versions.senpi && (recipe.omoVersion === undefined || recipe.omoVersion === versions.omo));
		const repair = deps.repair(engineRoot);
		// Bundled engines (senpi 2026.11.30+) ship no dist/core; omo-mods routes them through the credential's own order.
		const nativeRouting = !existsSync(join(engineRoot, "dist", "core", "model-runtime.js")) && existsSync(join(engineRoot, "dist", "bundle", "chunks", "session-worker.js"));
		omo = { ...(versions.omo ? { version: versions.omo } : {}), engine: versions.senpi, tested, reviewed, repair: repair.state, repairScope: repair.scope, accountRouting: accountRoutingRepairState(repair), repairDetail: repair.detail, ...(nativeRouting ? { nativeRouting } : {}) };
	} catch (error) {
		omo = { error: errorText(error) };
	}
	const repairOk = omo && !("error" in omo) && (omo.repair === "patched" || omo.repair === "fixed");
	const problems = [!extension.registered, extension.otherCopies.length > 0, !omo || "error" in omo, !repairOk].filter(Boolean).length;
	return { extension, ...(latest ? { latest } : {}), ...(omo ? { omo } : {}), problems };
}

export function renderStatus(report: StatusReport): string[] {
	const ok = (text: string): string => `  ✓ ${text}`;
	const warn = (text: string): string => `  ! ${text}`;
	const { extension, latest, omo } = report;
	const lines = [`omo-mods ${extension.version}  (${extension.root})`];
	lines.push(extension.registrationError
		? warn(`could not inspect registration: ${extension.registrationError}; fix settings.json before running setup`)
		: extension.registered ? ok("registered with OmO") : warn("not registered with OmO; run: omo-mods setup"));
	for (const other of extension.otherCopies) lines.push(warn(`another copy is registered and would load twice: ${other} (omo remove ${other})`));
	if (latest && "error" in latest) lines.push(warn(`could not check for updates: ${latest.error}`));
	else if (latest?.newer) lines.push(warn(`update available: ${extension.version} -> ${latest.version} on ${latest.registry}; run: /mods update in OmO, or install.sh again`));
	else if (latest) lines.push(ok(`up to date (latest on ${latest.registry} is ${latest.version})`));
	if (!omo || "error" in omo) {
		lines.push(`OmO: not found`, warn(omo && "error" in omo ? omo.error : "no OmO installation found"));
		return lines;
	}
	lines.push(`OmO ${omo.version ?? "(version unknown)"}  (engine senpi ${omo.engine})`);
	lines.push(omo.tested ? ok("tested with this extension") : warn("not in this extension's tested list; the startup guard switches off only what changed"));
	if (omo.repair === "patched" || omo.repair === "fixed") lines.push(ok(`runtime repairs ${omo.repair} (${omo.repairScope ?? "coverage unverified"})`));
	// Reviewed builds are older OmO releases, so pointing at them would mean a downgrade; only newer recipes are offered.
	else if (!omo.reviewed && omo.repairScope === undefined) lines.push(warn(`no reviewed runtime repairs for this OmO (${omo.repair}); stock OmO remains usable. Run omo-mods update to get new recipes`));
	else if (omo.repair === "pristine" || omo.repair === "outdated") lines.push(warn(`runtime repairs ${omo.repair}; re-applied automatically once every OmO window is closed, or close OmO and run: omo-mods repair apply`));
	else lines.push(warn(`runtime repairs ${omo.repair}: ${omo.repairDetail}`));
	if (omo.repairScope === "account-management") {
		lines.push(omo.nativeRouting
			? ok("repairs cover Anthropic account management; account routing runs through OmO's own account order (priority, stickiness, quota admission)")
			: warn("Anthropic account-management mods only; full Codex/Claude account-routing repairs are not covered."));
	}
	return lines;
}

/** Fetches the checkout's upstream and reads package.json there; install.sh installs omo-mods as a git checkout. */
async function gitLatest(root: string): Promise<{ version: string; registry: string }> {
	const options = { timeout: 30_000 };
	await run("git", ["-C", root, "fetch", "--quiet"], options);
	const { stdout: upstream } = await run("git", ["-C", root, "rev-parse", "--abbrev-ref", "@{upstream}"], options);
	const { stdout: text } = await run("git", ["-C", root, "show", `${upstream.trim()}:package.json`], options);
	const version = (JSON.parse(text) as Manifest).version;
	if (!version) throw new Error(`${upstream.trim()} has no package version`);
	return { version, registry: upstream.trim() };
}

const USAGE = "omo-mods status [--json] [--offline]";

/** Exit 0 when everything is in order (an available update included), 1 when something needs attention, 2 on bad arguments. */
export async function statusCommand(argv: readonly string[], overrides: Partial<StatusDeps> = {}): Promise<number> {
	const unknown = argv.filter((arg) => arg !== "--json" && arg !== "--offline");
	if (argv.includes("--help") || argv.includes("-h") || unknown.length) {
		process.stdout.write(`${USAGE}\nShows this extension's version, whether it is registered with OmO, whether a newer version is published (skip with --offline), and the installed OmO with its tested and runtime-repair state.\n`);
		return unknown.length && !argv.includes("--help") && !argv.includes("-h") ? 2 : 0;
	}
	try {
		const report = await collectStatus({
			root: extensionPackageRoot(),
			agentDir: resolveAgentDir(),
			...(argv.includes("--offline") ? {} : { latest: () => gitLatest(extensionPackageRoot()) }),
			engineRoot: () => locateRepairEngine(),
			repair: (engineRoot) => repairStatus({ engineRoot, recipes: RECIPES }),
			...overrides,
		});
		process.stdout.write(argv.includes("--json") ? `${JSON.stringify(report, null, 2)}\n` : `${renderStatus(report).join("\n")}\n`);
		return report.problems > 0 ? 1 : 0;
	} catch (error) {
		process.stderr.write(`Status failed: ${errorText(error)}\n`);
		return 1;
	}
}
