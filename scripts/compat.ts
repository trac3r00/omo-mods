#!/usr/bin/env bun
// Checks this package against an OmO release before we publish:
//   bun scripts/compat.ts [latest|installed|<omo-ai version>]
// Installs the candidate into a throwaway folder (never the real install), points
// .host/senpi at it, runs typecheck + tests + seam probes + API diff, then restores
// the link. A pass records the engine build in package.json (omoMods.testedWith).
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { apiMembers, engineVersions, probeSeams, usedMembers } from "../src/modules/guard/seams.ts";
import { ACCOUNT_ROUTING_RECIPES, RECIPES } from "../src/modules/repair/catalog.ts";
import { omoPackageRoot, repair, repairStatus, type RepairStatus } from "../src/modules/repair/engine.ts";
import { npmCommand } from "../src/shared/shell.ts";
import { linkHostDeps } from "./host-deps.mjs";
import { compareVersions, omoDistTags } from "./omo-versions.mjs";
import { chooseCandidate, installStandaloneEngine, standaloneRelease, type StandaloneRelease } from "./standalone-engine.ts";
import { writeVersionCatalog } from "./version-catalog.ts";

const root = join(import.meta.dir, "..");
const hostLink = join(root, ".host", "senpi");
const compatDir = join(root, "compat");

interface Check {
	name: string;
	ok: boolean;
	detail: string;
	scope?: RepairStatus["scope"];
	/** A failing advisory check is reported but does not fail the run. */
	advisory?: boolean;
}

export function repairRecipeCheck(omo: string, engine: string, recipes: readonly { engineVersion: string; omoVersion?: string; scope?: RepairStatus["scope"] }[], state?: RepairStatus["state"]): Check {
	const reviewed = recipes.some((recipe) => recipe.engineVersion === engine && recipe.omoVersion === omo);
	const scope = recipes.find((recipe) => recipe.engineVersion === engine && recipe.omoVersion === omo)?.scope;
	return {
		name: "repair recipe",
		scope,
		ok: reviewed && (state === "patched" || state === "fixed"),
		detail: !reviewed
			? `no reviewed repair recipe for omo-ai ${omo} / engine ${engine}; run scripts/port-check.ts ${omo}`
			: state === "patched" || state === "fixed" ? `${state}${scope === "account-management" ? "; coverage: account-management only" : ""}` : `reviewed repair did not apply: ${state ?? "unknown"}`,
	};
}

export function testTotals(output: string): string | undefined {
	const totals = /^\s*(\d+) pass$[\s\S]*?^\s*(\d+) fail$/m.exec(output);
	return totals ? `${totals[1]} pass, ${totals[2]} fail` : undefined;
}

function sh(command: string, args: string[], cwd = root, env: NodeJS.ProcessEnv = process.env): { ok: boolean; out: string } {
	const result = spawnSync(command, args, { cwd, encoding: "utf8", env: { ...env, FORCE_COLOR: "0" } });
	return { ok: result.status === 0, out: `${result.stdout ?? ""}${result.stderr ?? ""}` };
}

function npm(args: string[], cwd: string, env: NodeJS.ProcessEnv): { ok: boolean; out: string } {
	const [command, ...rest] = npmCommand(args);
	return sh(command, rest, cwd, env);
}

function installCandidate(version: string, standalone?: StandaloneRelease): { sandbox: string; engineDir: string } {
	const sandbox = mkdtempSync(join(tmpdir(), "omo-compat-"));
	// `npm run` re-exports ~/.npmrc's allow-scripts as npm_config_allow_scripts; npm 11 treats that env var as a CLI flag and rejects it in a --prefix install.
	const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => key.toLowerCase() !== "npm_config_allow_scripts"));
	if (standalone) return { sandbox, engineDir: installStandaloneEngine(standalone, join(sandbox, "node_modules", "omo-ai"), env) };
	const install = npm(["i", "--prefix", sandbox, `omo-ai@${version}`, "--ignore-scripts", "--omit=optional", "--no-audit", "--no-fund"], sandbox, env);
	if (!install.ok) throw new Error(`npm install failed:\n${install.out.slice(-1500)}`);
	const engineDir = [join(sandbox, "node_modules", "omo-ai", "node_modules", "@code-yeongyu", "senpi"), join(sandbox, "node_modules", "@code-yeongyu", "senpi")].find(existsSync);
	if (!engineDir) throw new Error("the candidate has no @code-yeongyu/senpi engine");
	return { sandbox, engineDir };
}

function sourceTexts(dir: string): string[] {
	return readdirSync(dir, { recursive: true, withFileTypes: true })
		.filter((entry) => entry.isFile() && entry.name.endsWith(".ts"))
		.map((entry) => readFileSync(join(entry.parentPath, entry.name), "utf8"));
}

function runChecks(engineDir: string, fullCheck: boolean): { checks: Check[]; members: string[] } {
	const checks: Check[] = [];
	for (const seam of probeSeams(engineDir)) checks.push({ name: `seam · ${seam.feature} · ${seam.name}`, ok: seam.ok, detail: seam.ok ? "present" : `missing in dist/${seam.file}` });

	const members = apiMembers(engineDir);
	const baselinePath = join(compatDir, "baseline.json");
	const baseline = existsSync(baselinePath) ? (JSON.parse(readFileSync(baselinePath, "utf8")) as { members: string[] }).members : members;
	const removed = baseline.filter((m) => !members.includes(m));
	const added = members.filter((m) => !baseline.includes(m));
	const broken = usedMembers(removed, sourceTexts(join(root, "src")));
	checks.push({
		name: "extension API",
		ok: broken.length === 0,
		detail: `${members.length} members · +${added.length} -${removed.length}${broken.length ? ` · we use removed: ${broken.join(", ")}` : ""}`,
	});

	const env = { ...process.env, OMO_AI_ROOT: omoPackageRoot(engineDir) };
	if (fullCheck) {
		const checked = npm(["run", "check:linked"], root, env);
		process.stdout.write(checked.out);
		checks.push({ name: "check", ok: checked.ok, detail: checked.ok ? "typecheck, build, Bun tests and skill tests passed" : "check:linked failed (see output above)" });
	} else {
		const tsc = npm(["run", "--silent", "typecheck"], root, env);
		checks.push({ name: "typecheck", ok: tsc.ok, detail: tsc.ok ? "clean" : tsc.out.trim().split("\n").slice(0, 8).join("\n") });
		const tests = sh(process.execPath, ["test"], root, env);
		checks.push({ name: "tests", ok: tests.ok, detail: tests.ok ? testTotals(tests.out) ?? tests.out : tests.out });
	}
	return { checks, members };
}

function recordPass(senpi: string, members: string[]): void {
	const pkgPath = join(root, "package.json");
	const pkg = JSON.parse(readFileSync(pkgPath, "utf8")) as { omoMods?: { testedWith?: string[] } };
	const tested = [...new Set([...(pkg.omoMods?.testedWith ?? []), senpi])].slice(-10);
	pkg.omoMods = { ...pkg.omoMods, testedWith: tested };
	writeFileSync(pkgPath, `${JSON.stringify(pkg, null, 2)}\n`);
	writeFileSync(join(compatDir, "baseline.json"), `${JSON.stringify({ members }, null, 2)}\n`);
	writeVersionCatalog(root);
}

async function main(target: string, json: boolean, fullCheck: boolean): Promise<number> {
	mkdirSync(join(compatDir, "reports"), { recursive: true });
	mkdirSync(join(root, ".host"), { recursive: true });
	const original = existsSync(hostLink) ? readlinkSync(hostLink) : undefined;
	let sandbox: string | undefined;
	let repairStateRoot: string | undefined;
	let engineDir: string;
	if (target === "installed") {
		if (!original) throw new Error("no .host/senpi link; run npm run link-host first");
		engineDir = realpathSync(hostLink);
	} else {
		const { version, standalone } = chooseCandidate(target, target === "latest" ? (await omoDistTags()).distTags : {}, standaloneRelease());
		if (!json) process.stdout.write(`installing ${standalone ? `the engine of standalone OmO ${version} (senpi ${standalone.engine})` : `omo-ai@${version}`} into a sandbox…\n`);
		({ sandbox, engineDir } = installCandidate(version, standalone));
	}
	try {
		let recipeState: RepairStatus["state"] | undefined;
		if (sandbox) {
			const engineVersion = JSON.parse(readFileSync(join(engineDir, "package.json"), "utf8")).version;
			const omoVersion = JSON.parse(readFileSync(join(sandbox, "node_modules", "omo-ai", "package.json"), "utf8")).version;
			if (RECIPES.some((recipe) => recipe.engineVersion === engineVersion && recipe.omoVersion === omoVersion)) {
				repairStateRoot = mkdtempSync(join(tmpdir(), "omo-compat-repair-"));
				const status = await repair("apply", {
					engineRoot: engineDir, recipes: RECIPES, stateRoot: repairStateRoot, consumers: async () => [],
				});
				recipeState = status.state;
			}
			rmSync(hostLink, { force: true });
			symlinkSync(engineDir, hostLink, "junction");
		}
		const versions = engineVersions(engineDir);
		if (!sandbox) recipeState = repairStatus({ engineRoot: engineDir, recipes: RECIPES }).state;
		// No reviewed recipe only turns the repaired account features off (stock engine code runs); it is not a compatibility failure.
		const recipeCheck = { ...repairRecipeCheck(versions.omo ?? "?", versions.senpi, RECIPES, recipeState), advisory: true };
		const missing = linkHostDeps(engineDir, join(root, ".host"));
		if (missing.length) throw new Error(`the candidate's engine dependencies were not found: ${missing.join(", ")}`);
		const { checks, members } = runChecks(engineDir, fullCheck);
		checks.unshift(recipeCheck);
		const pass = checks.every((check) => check.ok || check.advisory);
		const report = { at: new Date().toISOString(), ...versions, pass, checks };
		if (!fullCheck) writeFileSync(join(compatDir, "reports", `${versions.omo ?? versions.senpi}.json`), `${JSON.stringify(report, null, "\t")}\n`);
		if (json) process.stdout.write(`${JSON.stringify(report)}\n`);
		else {
			process.stdout.write(`\nOmO ${versions.omo ?? "?"} · engine ${versions.senpi}\n`);
			for (const check of checks) process.stdout.write(`  ${check.ok ? "✓" : check.advisory ? "!" : "✗"} ${check.name}  ${check.detail.split("\n")[0]}\n`);
			for (const check of checks.filter((c) => !c.ok && !c.advisory && c.detail.includes("\n"))) process.stdout.write(`\n${check.name}:\n${check.detail}\n`);
		}
		if (pass && !fullCheck) recordPass(versions.senpi, members);
		if (!json) process.stdout.write(pass ? fullCheck ? `\nPASS · checked against ${versions.senpi}\n` : `\nPASS · recorded ${versions.senpi} as tested\n` : "\nFAIL · do not publish against this build\n");
		return pass ? 0 : 1;
	} finally {
		if (sandbox) {
			rmSync(hostLink, { force: true });
			if (original) {
				symlinkSync(original, hostLink, "junction");
				linkHostDeps(realpathSync(hostLink), join(root, ".host"));
			}
			rmSync(sandbox, { recursive: true, force: true });
		}
		if (repairStateRoot) rmSync(repairStateRoot, { recursive: true, force: true });
	}
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	try {
		const fullCheck = process.argv.includes("--check");
		const target = process.argv.slice(2).find((arg) => arg !== "--json" && arg !== "--check")
			?? (fullCheck ? ACCOUNT_ROUTING_RECIPES.map((recipe) => recipe.omoVersion).filter((version): version is string => version !== undefined).sort(compareVersions).at(-1) : "latest");
		if (!target) throw new Error("no reviewed OmO release is available for check");
		process.exitCode = await main(target, process.argv.includes("--json"), fullCheck);
	} catch (error) {
		process.stderr.write(`compat: ${error instanceof Error ? error.message : String(error)}\n`);
		process.exitCode = 2;
	}
}
