import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { RECIPES } from "../src/modules/repair/catalog.ts";

// Read-only qualification: never writes to the engine being inspected.
const root = resolve(process.argv[2] ?? "");
const mode = process.argv[3];
assert.ok(process.argv[2] && ["before", "after"].includes(mode ?? ""),
	"Usage: node scripts/repair-qa-verify.ts ENGINE_ROOT before|after");
const pkg = JSON.parse(await readFile(resolve(root, "package.json"), "utf8"));
const recipe = RECIPES.find((entry) => entry.engineVersion === pkg.version);
assert.ok(recipe, `No exact recipe for ${pkg.version}`);
const ai = JSON.parse(await readFile(resolve(root, "node_modules/@earendil-works/pi-ai/package.json"), "utf8"));
assert.equal(ai.version, recipe.aiVersion);
const sha = (text: string) => createHash("sha256").update(text).digest("hex");
assert.equal(new Set(recipe.files.map((file) => file.path)).size, 21);
for (const file of recipe.files) {
	let source: string | null;
	try {
		source = await readFile(resolve(root, file.path), "utf8");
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
		const check = spawnSync(process.execPath, ["--check", resolve(root, file.path)], { encoding: "utf8" });
		assert.equal(check.status, 0, `${file.path}: ${check.stderr}`);
	}
}
console.log(`${recipe.engineVersion}: ${recipe.files.length} exact ${mode} hashes verified`);
