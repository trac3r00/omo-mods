import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { engineEntryCandidates } from "../src/shared/engine.ts";
import { engineRootsFor, omoAiRootFrom } from "../src/shared/paths.ts";
import { engineVersions, findEngineDir } from "../src/modules/guard/seams.ts";

const dirs: string[] = [];
afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function pkg(dir: string, name: string, version = "1.0.0"): string {
	mkdirSync(join(dir, "dist"), { recursive: true });
	writeFileSync(join(dir, "package.json"), JSON.stringify({ name, version }));
	writeFileSync(join(dir, "dist", "index.js"), "");
	return dir;
}

function tree(): string {
	const root = realpathSync(mkdtempSync(join(tmpdir(), "omo-mods-paths-")));
	dirs.push(root);
	return root;
}

describe("engine lookup", () => {
	test("npm nests the engine inside omo-ai: walking up from the engine CLI reaches omo-ai", () => {
		const omo = pkg(join(tree(), "lib", "node_modules", "omo-ai"), "omo-ai", "5.0.0");
		const engine = pkg(join(omo, "node_modules", "@code-yeongyu", "senpi"), "@code-yeongyu/senpi", "2026.9.26");
		expect(omoAiRootFrom(join(engine, "dist", "index.js"))).toBe(omo);
		expect(engineEntryCandidates(omo)[0]).toBe(join(engine, "dist", "index.js"));
		expect(findEngineDir(join(engine, "dist", "cli-main.js"))).toBe(engine);
		expect(engineVersions(engine)).toEqual({ senpi: "2026.9.26", omo: "5.0.0" });
	});

	test("bun hoists the engine beside omo-ai: the sibling omo-ai is found and the hoisted engine is a candidate", () => {
		const modules = join(tree(), "install", "global", "node_modules");
		const omo = pkg(join(modules, "omo-ai"), "omo-ai", "5.0.0");
		const engine = pkg(join(modules, "@code-yeongyu", "senpi"), "@code-yeongyu/senpi", "2026.9.26");
		expect(omoAiRootFrom(join(engine, "dist", "index.js"))).toBe(omo);
		expect(engineRootsFor(omo)).toEqual([engine]);
		expect(engineEntryCandidates(omo)).toContain(join(engine, "dist", "index.js"));
		expect(findEngineDir(join(engine, "dist", "cli-main.js"))).toBe(engine);
		expect(engineVersions(engine)).toEqual({ senpi: "2026.9.26", omo: "5.0.0" });
	});

	test("a path outside any omo-ai install resolves to nothing", () => {
		const other = pkg(join(tree(), "node_modules", "something-else"), "something-else");
		expect(omoAiRootFrom(join(other, "dist", "index.js"))).toBeUndefined();
	});
});
