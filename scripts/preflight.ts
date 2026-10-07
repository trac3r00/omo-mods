#!/usr/bin/env bun
// Does an OmO build still provide everything omo-mods needs? No install, no scripts, no test suite:
//   bun scripts/preflight.ts [installed|latest|beta|<omo-ai version>|<engine root>] [--json] [--port]
// A version or tag is resolved with `npm view`, then omo-ai, its engine and pi-tui are `npm pack`ed into a
// throwaway folder and extracted. Every item of src/modules/guard/contract.ts is checked against that tree.
// --port also dry-runs the mechanical repair-recipe port (scripts/port-check.ts) when the build has no recipe.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { CONTRACT, evaluateContract, type ContractItem } from "../src/modules/guard/contract.ts";
import { engineVersions } from "../src/modules/guard/seams.ts";
import { RECIPES } from "../src/modules/repair/catalog.ts";
import { aiPathBase, locateRepairEngine, tuiPathBase } from "../src/modules/repair/engine.ts";
import type { RepairRecipe } from "../src/modules/repair/types.ts";
import { newestVersion, omoDistTags } from "./omo-versions.mjs";

const ENGINE = "@code-yeongyu/senpi";
const AI_DIR = "node_modules/@earendil-works/pi-ai";
const TUI_DIR = "node_modules/@earendil-works/pi-tui";
const PORT_CHECK = join(import.meta.dir, "port-check.ts");

export type Status = "PASS" | "WARN" | "FAIL";

export interface Row {
	id: string;
	kind: ContractItem["kind"];
	feature: string;
	alsoBreaks: readonly string[];
	name: string;
	status: Status;
	detail: string;
}

export interface TreeVersions {
	senpi: string;
	omo?: string;
	ai?: string;
	tui?: string;
}

export interface Report extends TreeVersions {
	source: string;
	rows: Row[];
	pass: number;
	warn: number;
	fail: number;
	ms: number;
}

export interface PortOutcome {
	status: Status;
	detail: string;
}

export interface PreflightOptions {
	source?: string;
	recipes?: readonly RepairRecipe[];
	port?: (omo: string) => PortOutcome;
}

function readManifest(path: string): { version?: string; dependencies?: Record<string, string> } {
	return existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : {};
}

/** `npm:@code-yeongyu/senpi-ai@2026.10.10` and a plain `2026.10.10` both mean 2026.10.10. */
function aliasedVersion(spec: string | undefined): string | undefined {
	if (!spec) return undefined;
	return spec.startsWith("npm:") ? spec.slice(spec.lastIndexOf("@") + 1) : spec;
}

export function treeVersions(engineDir: string): TreeVersions {
	const { senpi, omo } = engineVersions(engineDir);
	const deps = readManifest(join(engineDir, "package.json")).dependencies ?? {};
	const aiBase = aiPathBase(engineDir);
	const tuiBase = tuiPathBase(engineDir);
	const ai = (aiBase ? readManifest(join(aiBase, AI_DIR, "package.json")).version : undefined) ?? aliasedVersion(deps["@earendil-works/pi-ai"]);
	const tui = (tuiBase ? readManifest(join(tuiBase, TUI_DIR, "package.json")).version : undefined) ?? aliasedVersion(deps["@earendil-works/pi-tui"]);
	return { senpi, ...(omo ? { omo } : {}), ...(ai ? { ai } : {}), ...(tui ? { tui } : {}) };
}

export function recipeReviewed(versions: TreeVersions, recipes: readonly RepairRecipe[]): boolean {
	return recipes.some((recipe) =>
		recipe.engineVersion === versions.senpi && recipe.omoVersion === versions.omo && recipe.aiVersion === versions.ai
		&& (recipe.tuiVersion === undefined || recipe.tuiVersion === versions.tui));
}

function rowOf(item: ContractItem, status: Status, detail: string): Row {
	return { id: item.id, kind: item.kind, feature: item.feature, alsoBreaks: item.alsoBreaks ?? [], name: item.name, status, detail };
}

export function runPreflight(engineDir: string, options: PreflightOptions = {}): Report {
	const started = performance.now();
	const versions = treeVersions(engineDir);
	const rows = evaluateContract(engineDir).map((result) => rowOf(result, result.ok ? "PASS" : "FAIL", result.detail));
	for (const item of CONTRACT.filter((candidate) => candidate.kind === "recipe")) {
		const build = `omo-ai ${versions.omo ?? "?"} / engine ${versions.senpi} / pi-ai ${versions.ai ?? "?"}`;
		if (recipeReviewed(versions, options.recipes ?? RECIPES)) rows.push(rowOf(item, "PASS", `reviewed recipe for ${build}`));
		else if (!options.port || !versions.omo) {
			rows.push(rowOf(item, "WARN", `no reviewed recipe for ${build}: the Codex/Claude account fixes stay off until one is ported${versions.omo ? " (--port dry-runs the port)" : ""}`));
		} else {
			const outcome = options.port(versions.omo);
			rows.push(rowOf(item, outcome.status, `no reviewed recipe for ${build}; ${outcome.detail}`));
		}
	}
	const count = (status: Status): number => rows.filter((row) => row.status === status).length;
	return { source: options.source ?? engineDir, ...versions, rows, pass: count("PASS"), warn: count("WARN"), fail: count("FAIL"), ms: Math.round(performance.now() - started) };
}

const RANK: Record<Status, number> = { PASS: 0, WARN: 1, FAIL: 2 };

function worst(rows: readonly Row[]): Status {
	return rows.reduce<Status>((status, row) => (RANK[row.status] > RANK[status] ? row.status : status), "PASS");
}

export function formatReport(report: Report): string {
	const groups = new Map<string, Row[]>();
	for (const row of report.rows) groups.set(row.feature, [...(groups.get(row.feature) ?? []), row]);
	const ordered = [...groups].sort(([a, x], [b, y]) => RANK[worst(y)] - RANK[worst(x)] || a.localeCompare(b));
	const width = ordered.reduce((max, [feature]) => Math.max(max, feature.length), 0);
	const lines = [`OmO ${report.omo ?? "?"} · engine ${report.senpi} · pi-ai ${report.ai ?? "?"} · pi-tui ${report.tui ?? "?"}  (${report.source})`, ""];
	for (const [feature, rows] of ordered) {
		lines.push(`${worst(rows)}  ${feature.padEnd(width)}  ${rows.filter((row) => row.status === "PASS").length}/${rows.length}`);
		for (const row of rows.filter((candidate) => candidate.status !== "PASS")) {
			lines.push(`    ${row.status} ${row.id}: ${row.name} - ${row.detail}${row.alsoBreaks.length ? ` (also breaks: ${row.alsoBreaks.join(", ")})` : ""}`);
		}
	}
	lines.push("", `${report.pass} pass · ${report.warn} warn · ${report.fail} fail · ${(report.ms / 1000).toFixed(2)}s`);
	return lines.join("\n");
}

function npm(args: string[], cwd: string): { ok: boolean; out: string; err: string } {
	// `npm run` re-exports ~/.npmrc's allow-scripts as npm_config_allow_scripts; npm 11 rejects it as a CLI flag.
	const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => key.toLowerCase() !== "npm_config_allow_scripts"));
	const result = spawnSync("npm", args, { cwd, encoding: "utf8", env: { ...env, FORCE_COLOR: "0" } });
	return { ok: result.status === 0, out: result.stdout ?? "", err: result.stderr ?? "" };
}

/** `npm pack` into `tmp` and extract without running anything: no install, no lifecycle scripts. */
function unpack(spec: string, dest: string, tmp: string): void {
	const packed = npm(["pack", spec, "--pack-destination", tmp, "--json", "--ignore-scripts"], tmp);
	if (!packed.ok) throw new Error(`npm pack ${spec} failed:\n${packed.err.slice(-800)}`);
	const file = (JSON.parse(packed.out) as { filename: string }[])[0]?.filename;
	if (!file) throw new Error(`npm pack ${spec} produced no tarball`);
	mkdirSync(dest, { recursive: true });
	const extract = spawnSync("tar", ["-xzf", join(tmp, file), "-C", dest, "--strip-components=1"], { encoding: "utf8" });
	if (extract.status !== 0) throw new Error(`could not extract ${file}: ${extract.stderr}`);
}

async function resolveOmoVersion(target: string, tmp: string): Promise<{ version: string; engine: string }> {
	const wanted = target === "latest" ? newestVersion((await omoDistTags()).distTags) : target;
	if (!wanted) throw new Error("omo-ai has no dist-tags");
	const view = npm(["view", `omo-ai@${wanted}`, "version", "dependencies", "--json"], tmp);
	if (!view.ok) throw new Error(`npm view omo-ai@${wanted} failed:\n${view.err.slice(-800)}`);
	const parsed = JSON.parse(view.out) as { version?: string; dependencies?: Record<string, string> } | { version?: string; dependencies?: Record<string, string> }[];
	const info = Array.isArray(parsed) ? parsed.at(-1) : parsed;
	const engine = info?.dependencies?.[ENGINE];
	if (!info?.version || !engine) throw new Error(`omo-ai@${wanted} does not depend on ${ENGINE}`);
	return { version: info.version, engine };
}

interface Resolved {
	engineDir: string;
	source: string;
	cleanup: () => void;
}

async function resolveTarget(target: string, say: (message: string) => void): Promise<Resolved> {
	if (target === "installed") return { engineDir: locateRepairEngine(), source: "installed", cleanup: () => undefined };
	const asPath = resolve(target);
	if (existsSync(asPath) && statSync(asPath).isDirectory()) {
		if (!existsSync(join(asPath, "package.json"))) throw new Error(`${asPath} is not an engine root (no package.json)`);
		return { engineDir: asPath, source: asPath, cleanup: () => undefined };
	}
	const tmp = mkdtempSync(join(tmpdir(), "omo-preflight-"));
	const cleanup = (): void => rmSync(tmp, { recursive: true, force: true });
	try {
		const { version, engine } = await resolveOmoVersion(target, tmp);
		say(`fetching omo-ai@${version} (engine ${engine}) without installing…\n`);
		const modules = join(tmp, "tree", "node_modules");
		const engineDir = join(modules, ENGINE);
		unpack(`omo-ai@${version}`, join(modules, "omo-ai"), tmp);
		unpack(`${ENGINE}@${engine}`, engineDir, tmp);
		const tuiSpec = readManifest(join(engineDir, "package.json")).dependencies?.["@earendil-works/pi-tui"];
		if (tuiSpec) unpack(tuiSpec.startsWith("npm:") ? tuiSpec.slice(4) : `@earendil-works/pi-tui@${tuiSpec}`, join(modules, "@earendil-works", "pi-tui"), tmp);
		return { engineDir, source: `omo-ai@${version}`, cleanup };
	} catch (error) {
		cleanup();
		throw error;
	}
}

/** Runs port-check as a subprocess: 0 is a clean mechanical port, 4 needs a manual rebase. */
function portOutcome(omo: string): PortOutcome {
	const result = spawnSync(process.execPath, [PORT_CHECK, omo], { encoding: "utf8", timeout: 600_000 });
	const firstLine = (result.stdout || result.stderr).trim().split("\n")[0] ?? "";
	if (result.status === 0) return { status: "PASS", detail: firstLine || "clean port" };
	if (result.status === 4) return { status: "FAIL", detail: `port needs manual rebase (${(result.stdout.trim().split("\n")[1] ?? firstLine).replace(/^- /, "")})` };
	return { status: "WARN", detail: `port check did not run: ${firstLine || `exit ${result.status}`}` };
}

export async function main(argv: string[]): Promise<number> {
	const started = performance.now();
	const flags = new Set(argv.filter((arg) => arg.startsWith("--")));
	const json = flags.has("--json");
	const target = argv.find((arg) => !arg.startsWith("--")) ?? "installed";
	const resolved = await resolveTarget(target, (message) => {
		if (!json) process.stderr.write(message);
	});
	try {
		const report = runPreflight(resolved.engineDir, { source: resolved.source, ...(flags.has("--port") ? { port: portOutcome } : {}) });
		report.ms = Math.round(performance.now() - started);
		process.stdout.write(json ? `${JSON.stringify(report)}\n` : `${formatReport(report)}\n`);
		return report.fail > 0 ? 1 : 0;
	} finally {
		resolved.cleanup();
	}
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	try {
		process.exitCode = await main(process.argv.slice(2));
	} catch (error) {
		process.stderr.write(`preflight: ${error instanceof Error ? error.message : String(error)}\n`);
		process.exitCode = 2;
	}
}
