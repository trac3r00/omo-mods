import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { RECIPES } from "../src/modules/repair/catalog.ts";
import { aiPathBase, tuiPathBase } from "../src/modules/repair/engine.ts";

// Read-only qualification: never writes to the engine being inspected.
const TUI_DIR = "node_modules/@earendil-works/pi-tui";
const root = resolve(process.argv[2] ?? "");
const mode = process.argv[3];
assert.ok(process.argv[2] && ["before", "after"].includes(mode ?? ""),
	"Usage: node scripts/repair-qa-verify.ts ENGINE_ROOT before|after");
const pkg = JSON.parse(await readFile(resolve(root, "package.json"), "utf8"));
// `plugin/` paths belong to the omo-ai package owning the engine, nested or hoisted beside it.
const omoRoot = [resolve(root, "../../.."), resolve(root, "../../omo-ai")].find((candidate) =>
	existsSync(resolve(candidate, "package.json")) && JSON.parse(readFileSync(resolve(candidate, "package.json"), "utf8")).name === "omo-ai");
const omoVersion = omoRoot ? JSON.parse(readFileSync(resolve(omoRoot, "package.json"), "utf8")).version : undefined;
const target = (path: string): string => {
	if (path.startsWith(`${TUI_DIR}/`)) {
		const base = tuiPathBase(root);
		assert.ok(base, `pi-tui is neither nested in nor hoisted beside ${root}: ${path}`);
		return resolve(base, path);
	}
	if (path.startsWith("node_modules/")) {
		const base = aiPathBase(root);
		assert.ok(base, `pi-ai is neither nested in nor hoisted beside ${root}: ${path}`);
		return resolve(base, path);
	}
	if (!path.startsWith("plugin/")) return resolve(root, path);
	assert.ok(omoRoot, `No omo-ai package owns ${root}: ${path}`);
	return resolve(omoRoot, path);
};
const recipe = RECIPES.find((entry) => entry.engineVersion === pkg.version && (entry.omoVersion === undefined || entry.omoVersion === omoVersion));
assert.ok(recipe, `No exact recipe for ${pkg.version} / omo-ai ${omoVersion ?? "not found"}`);
const ai = JSON.parse(await readFile(target("node_modules/@earendil-works/pi-ai/package.json"), "utf8"));
assert.equal(ai.version, recipe.aiVersion);
if (recipe.files.some((file) => file.path.startsWith(`${TUI_DIR}/`))) {
	assert.ok(recipe.tuiVersion, "pi-tui files require an exact tuiVersion");
	const base = tuiPathBase(root);
	assert.ok(base, `No pi-tui package is nested in or hoisted beside ${root}`);
	const tui = JSON.parse(await readFile(resolve(base, TUI_DIR, "package.json"), "utf8"));
	assert.ok(["@earendil-works/pi-tui", "@code-yeongyu/senpi-tui"].includes(tui.name), "Unexpected pi-tui package name");
	assert.equal(tui.version, recipe.tuiVersion);
}
const sha = (text: string) => createHash("sha256").update(text).digest("hex");
assert.equal(new Set(recipe.files.map((file) => file.path)).size, recipe.files.length, "Duplicate recipe path");
for (const file of recipe.files) {
	let source: string | null;
	try {
		source = await readFile(target(file.path), "utf8");
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
		source = null;
	}
	assert.equal(source === null ? null : sha(source),
		mode === "before" ? file.beforeSha256 : file.afterSha256, file.path);
	if (mode === "before") {
		let output = source ?? file.content;
		assert.ok(output !== undefined, file.path);
		assert.equal(file.content !== undefined, file.beforeSha256 === null);
		for (const edit of file.edits) {
			assert.ok(edit.before.length > 0);
			assert.equal(output.split(edit.before).length, 2, `Ambiguous edit: ${file.path}`);
			output = output.replace(edit.before, () => edit.after);
		}
		assert.equal(sha(output), file.afterSha256, `Postimage mismatch: ${file.path}`);
	} else {
		const check = spawnSync(process.execPath, ["--check", target(file.path)], { encoding: "utf8" });
		assert.equal(check.status, 0, `${file.path}: ${check.stderr}`);
	}
}
console.log(`${recipe.engineVersion}: ${recipe.files.length} exact ${mode} hashes verified`);
