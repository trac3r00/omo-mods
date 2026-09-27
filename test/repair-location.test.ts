import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { locateRepairEngine } from "../src/modules/repair/engine.ts";

const roots: string[] = [];

afterEach(() => {
	for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function makePackage(root: string, name: string, dependencies?: Record<string, string>): void {
	mkdirSync(root, { recursive: true });
	writeFileSync(join(root, "package.json"), JSON.stringify({ name, version: "1.0.0", dependencies }));
}

function sandbox(): string {
	const root = join(tmpdir(), `omo-repair-location-${crypto.randomUUID()}`);
	roots.push(root);
	return root;
}

describe("repair engine install layouts", () => {
	test("locates an engine nested under the npm omo-ai package", () => {
		const root = sandbox();
		const omo = join(root, "lib", "node_modules", "omo-ai");
		const engine = join(omo, "node_modules", "@code-yeongyu", "senpi");
		makePackage(omo, "omo-ai", { "@code-yeongyu/senpi": "1.0.0" });
		mkdirSync(join(omo, "bin"), { recursive: true });
		writeFileSync(join(omo, "bin", "omo.js"), "");
		makePackage(engine, "@code-yeongyu/senpi");

		expect(locateRepairEngine(join(omo, "bin", "omo.js"))).toBe(realpathSync(engine));
	});

	test("locates the engine hoisted beside omo-ai in the bun global node_modules", () => {
		const root = sandbox();
		const modules = join(root, "install", "global", "node_modules");
		const omo = join(modules, "omo-ai");
		const engine = join(modules, "@code-yeongyu", "senpi");
		makePackage(omo, "omo-ai", { "@code-yeongyu/senpi": "1.0.0" });
		mkdirSync(join(omo, "bin"), { recursive: true });
		writeFileSync(join(omo, "bin", "omo.js"), "");
		makePackage(engine, "@code-yeongyu/senpi");

		expect(locateRepairEngine(join(omo, "bin", "omo.js"))).toBe(realpathSync(engine));
	});

	test("does not treat the developer .host engine as an installed OmO engine", () => {
		const root = sandbox();
		const hostEngine = join(root, ".host", "senpi");
		makePackage(hostEngine, "@code-yeongyu/senpi");
		expect(() => locateRepairEngine(join(hostEngine, "dist", "index.js"))).toThrow(
			"Cannot locate omo's engine dependency; pass --engine-root PATH",
		);
	});
});
