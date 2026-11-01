#!/usr/bin/env bun
// Qualify a mechanical repair port without writing to the checkout or an installed OmO.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { ACCOUNT_ROUTING_RECIPES, RECIPES } from "../src/modules/repair/catalog.ts";
import { aiPathBase, omoPackageRoot, repair, tuiPathBase } from "../src/modules/repair/engine.ts";
import type { RepairFile, RepairRecipe } from "../src/modules/repair/types.ts";
import { compareVersions, newestVersion, omoDistTags } from "./omo-versions.mjs";

const root = join(import.meta.dir, "..");
const registry = "https://registry.npmjs.org/";
const sha = (text: string): string => createHash("sha256").update(text).digest("hex");

export type PortResult = { kind: "clean"; files: number; edits: number } | { kind: "manual"; failures: readonly string[] };
export function formatPortResult(result: PortResult): string {
	return result.kind === "clean"
		? `clean port: ${result.files} files, ${result.edits} edits`
		: `needs manual rebase:\n- ${result.failures.join("\n- ")}`;
}

function target(engine: string, path: string): string {
	const base = path.startsWith("plugin/") ? omoPackageRoot(engine)
		: path.startsWith("node_modules/@earendil-works/pi-ai/") ? aiPathBase(engine)
		: path.startsWith("node_modules/@earendil-works/pi-tui/") ? tuiPathBase(engine) : engine;
	if (!base) throw new Error(`No package owns ${path}`);
	return join(base, path);
}

// Report every anchor that cannot be applied in order, rather than just amend's first assertion.
function failedEdits(engine: string, recipe: RepairRecipe): string[] {
	const failures: string[] = [];
	for (const file of recipe.files) {
		let path = file.path;
		if (path.startsWith("dist/bundle/chunks/") && !existsSync(target(engine, path))) {
			const directory = path.slice(0, path.lastIndexOf("/"));
			const prefix = path.slice(directory.length + 1, path.lastIndexOf("-") + 1);
			const ranked = readdirSync(join(engine, directory))
				.filter((name) => name.startsWith(prefix) && name.endsWith(".js"))
				.map((name) => {
					const candidate = `${directory}/${name}`;
					const text = readFileSync(target(engine, candidate), "utf8");
					return { candidate, matches: file.edits.filter((edit) => text.includes(edit.before)).length };
				}).sort((a, b) => b.matches - a.matches);
			if (!ranked[0] || ranked[0].matches === 0 || ranked[0].matches === (ranked[1]?.matches ?? -1)) {
				failures.push(`${path}: cannot uniquely relocate bundle chunk`);
				continue;
			}
			path = ranked[0].candidate;
		}
		const source = target(engine, path);
		if (!existsSync(source)) {
			if (file.beforeSha256 !== null) failures.push(`${path}: missing source`);
			continue;
		}
		let text = readFileSync(source, "utf8");
		for (const edit of file.edits) {
			if (!edit.before || text.split(edit.before).length !== 2) failures.push(`${path}: ${edit.before.slice(0, 80).replaceAll("\n", "\\n").replaceAll("\r", "\\r")}`);
			else text = text.replace(edit.before, () => edit.after);
		}
	}
	return failures;
}

function verify(engine: string, recipe: RepairRecipe, mode: "before" | "after"): void {
	const ai = aiPathBase(engine);
	if (!ai || JSON.parse(readFileSync(join(ai, "node_modules/@earendil-works/pi-ai/package.json"), "utf8")).version !== recipe.aiVersion) {
		throw new Error("pi-ai version does not match the ported recipe");
	}
	if (recipe.tuiVersion) {
		const tui = tuiPathBase(engine);
		if (!tui || JSON.parse(readFileSync(join(tui, "node_modules/@earendil-works/pi-tui/package.json"), "utf8")).version !== recipe.tuiVersion) {
			throw new Error("pi-tui version does not match the ported recipe");
		}
	}
	if (new Set(recipe.files.map((file) => file.path)).size !== recipe.files.length) throw new Error("Duplicate recipe path");
	for (const file of recipe.files) {
		const path = target(engine, file.path);
		const source = existsSync(path) ? readFileSync(path, "utf8") : null;
		const expected = mode === "before" ? file.beforeSha256 : file.afterSha256;
		if ((source === null ? null : sha(source)) !== expected) throw new Error(`${file.path}: ${mode} hash mismatch`);
		if (mode === "before") {
			let text = source ?? file.content;
			if (text === undefined) throw new Error(`${file.path}: missing content`);
			for (const edit of file.edits) {
				if (!edit.before || text.split(edit.before).length !== 2) throw new Error(`${file.path}: ambiguous edit ${edit.before.slice(0, 80)}`);
				text = text.replace(edit.before, () => edit.after);
			}
			if (sha(text) !== file.afterSha256) throw new Error(`${file.path}: postimage mismatch`);
		} else {
			const syntax = spawnSync("node", ["--check", path], { encoding: "utf8" });
			if (syntax.status !== 0) throw new Error(`${file.path}: ${syntax.stderr.trim()}`);
		}
	}
}

async function main(versionArg: string): Promise<number> {
	const version = versionArg === "latest" ? newestVersion((await omoDistTags(registry)).distTags) : versionArg;
	if (!version) throw new Error("omo-ai has no dist-tags");
	const temp = mkdtempSync(join(tmpdir(), "omo-port-check-"));
	try {
		const installRoot = join(temp, "installed");
		mkdirSync(installRoot);
		const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => key.toLowerCase() !== "npm_config_allow_scripts"));
		const install = spawnSync("npm", ["install", "--prefix", installRoot, `omo-ai@${version}`, "--registry", registry, "--ignore-scripts", "--omit=optional", "--no-audit", "--no-fund"], { encoding: "utf8", env });
		if (install.status !== 0) throw new Error(`npm install failed: ${install.stderr.trim()}`);
		const omo = join(installRoot, "node_modules", "omo-ai");
		const candidate = [join(omo, "node_modules/@code-yeongyu/senpi"), join(installRoot, "node_modules/@code-yeongyu/senpi")].find(existsSync);
		if (!candidate) throw new Error("candidate has no @code-yeongyu/senpi engine");
		const engineVersion = JSON.parse(readFileSync(join(candidate, "package.json"), "utf8")).version as string;
		const actualOmo = JSON.parse(readFileSync(join(omo, "package.json"), "utf8")).version as string;
		if (ACCOUNT_ROUTING_RECIPES.some((recipe) => recipe.engineVersion === engineVersion && recipe.omoVersion === actualOmo)) {
			process.stdout.write(`reviewed: omo-ai ${actualOmo} / engine ${engineVersion}\n`);
			return 0;
		}
		if (RECIPES.some((recipe) => recipe.engineVersion === engineVersion && recipe.omoVersion === actualOmo)) throw new Error("Scoped native mods exist; full account-routing qualification requires a reviewed combined port");
		const previous = [...ACCOUNT_ROUTING_RECIPES].sort((a, b) => compareVersions(a.omoVersion ?? a.engineVersion, b.omoVersion ?? b.engineVersion)).at(-1);
		if (!previous) throw new Error("no reviewed recipe to port");
		const work = join(temp, "work");
		mkdirSync(join(work, "scripts"), { recursive: true });
		mkdirSync(join(work, "src/modules"), { recursive: true });
		cpSync(join(root, "scripts/recipe-amend.ts"), join(work, "scripts/recipe-amend.ts"));
		cpSync(join(root, "src/modules/repair"), join(work, "src/modules/repair"), { recursive: true });
		const amend = spawnSync(process.execPath, [join(work, "scripts/recipe-amend.ts"), engineVersion, candidate, "--new", "--from-recipe", previous.engineVersion], { encoding: "utf8", cwd: work });
		if (amend.status !== 0) {
			const failures = failedEdits(candidate, previous);
			process.stdout.write(`${formatPortResult({ kind: "manual", failures: failures.length ? failures : [amend.stderr.trim().split("\n").at(-1) ?? "recipe-amend failed"] })}\n`);
			return 4;
		}
		try {
			const recipePath = join(work, "src/modules/repair/recipes", `${engineVersion}.ts`);
			const { recipe } = await import(pathToFileURL(recipePath).href) as { recipe: RepairRecipe };
			if (recipe.engineVersion !== engineVersion || recipe.omoVersion !== actualOmo) throw new Error("ported recipe does not match the candidate");
			verify(candidate, recipe, "before");
			const patched = join(temp, "patched");
			cpSync(installRoot, patched, { recursive: true });
			const copiedEngine = join(patched, relative(installRoot, candidate));
			const result = await repair("apply", { engineRoot: copiedEngine, recipes: [recipe], stateRoot: join(temp, "state"), consumers: async () => [] });
			if (result.state !== "patched" && result.state !== "fixed") throw new Error(`repair returned ${result.state}: ${result.detail}`);
			verify(copiedEngine, recipe, "after");
			process.stdout.write(`${formatPortResult({ kind: "clean", files: recipe.files.length, edits: recipe.files.reduce((count: number, file: RepairFile) => count + file.edits.length, 0) })}\n`);
			return 0;
		} catch (error) {
			process.stdout.write(`${formatPortResult({ kind: "manual", failures: [error instanceof Error ? error.message : String(error)] })}\n`);
			return 4;
		}
	} finally {
		rmSync(temp, { recursive: true, force: true });
	}
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	try {
		process.exitCode = await main(process.argv[2] ?? "latest");
	} catch (error) {
		process.stderr.write(`port-check: ${error instanceof Error ? error.message : String(error)}\n`);
		process.exitCode = 2;
	}
}
