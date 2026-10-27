import { expect, test } from "bun:test";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import { recipe } from "../src/modules/repair/recipes/2026.10.23-1.ts";
import { recipe as legacy } from "../src/modules/repair/recipes/2026.10.10-10.ts";
import { aiPathBase } from "../src/modules/repair/engine.ts";

const root = join(import.meta.dir, "..");
const engine = realpathSync(join(root, ".host/senpi"));
const generator = join(root, "scripts/recipe-amend.ts");
const payload = join(root, "src/modules/repair/patches/anthropic-accounts-2026.10.23-1.json");
const run = promisify(execFile);
const sha = (path: string): string => createHash("sha256").update(readFileSync(path)).digest("hex");
function generated(source: string): unknown {
	const header = "export const recipe = ", footer = " as const satisfies RepairRecipe;";
	return JSON.parse(source.slice(source.indexOf(header) + header.length, source.lastIndexOf(footer)));
}

test("stdout generation replays the native payload without writing project or installed files", async () => {
	const ai = aiPathBase(engine);
	if (!ai) throw new Error("Native AI dependency is required");
	const paths = recipe.files.map((file) => join(file.path.startsWith("node_modules/") ? ai : engine, file.path));
	const target = join(root, "src/modules/repair/recipes/2026.10.23-1.ts");
	const before = [...paths, target].map(sha);
	const { stdout } = await run("node", [generator, recipe.engineVersion, engine, "--new", "--scope", recipe.scope, "--omo-version", recipe.omoVersion, "--stdout", payload], { timeout: 20_000 });
	expect(generated(stdout)).toEqual(recipe);
	expect([...paths, target].map(sha)).toEqual(before);
}, 25_000);

test("metadata migration preserves all legacy repair hashes and upgrade preimages", async () => {
	const { stdout } = await run("node", [generator, legacy.engineVersion, root, "--metadata-only", "--scope", "account-routing", "--stdout"], { timeout: 20_000 });
	expect(generated(stdout)).toEqual(legacy);
});

test("an owner mismatch cannot generate a qualified scoped recipe", async () => {
	await expect(run("node", [generator, recipe.engineVersion, engine, "--new", "--scope", recipe.scope, "--omo-version", "5.1.44", "--stdout", payload], { timeout: 20_000 })).rejects.toMatchObject({ code: 1 });
});
