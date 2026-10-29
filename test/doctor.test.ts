import { expect, test } from "bun:test";
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { collectDoctor } from "../src/modules/doctor.ts";
import { CONTRACT } from "../src/modules/guard/contract.ts";

function sandbox(): { readonly path: string; [Symbol.dispose](): void } {
	const path = mkdtempSync(join(tmpdir(), "omo-doctor-"));
	return { path, [Symbol.dispose]: () => rmSync(path, { recursive: true, force: true }) };
}

test("doctor checks actual contracts on an unreviewed build", async () => {
	using box = sandbox();
	const root = join(box.path, "extension");
	const agentDir = join(box.path, "agent");
	const engine = join(box.path, "engine");
	for (const dir of [root, agentDir, engine]) mkdirSync(dir);
	writeFileSync(join(root, "package.json"), JSON.stringify({ name: "omo-mods", version: "0.8.1" }));
	writeFileSync(join(agentDir, "settings.json"), JSON.stringify({ packages: [root] }));
	writeFileSync(join(engine, "package.json"), JSON.stringify({ name: "@code-yeongyu/senpi", version: "2099.1.1" }));
	const report = await collectDoctor({
		root, agentDir, engineRoot: () => engine,
		repair: (engineRoot) => ({ engineRoot, state: "unsupported", changed: 0, detail: "no recipe" }),
	});
	expect(report.status.omo).toMatchObject({ tested: false, reviewed: false, repair: "unsupported" });
	expect(report.checks.length).toBe(CONTRACT.filter((item) => item.kind !== "recipe" && item.file !== undefined).length);
	expect(report.checks.every((check) => !check.ok)).toBe(true);
	expect(report.problems).toBe(report.checks.length + 1);
});

test("doctor CLI emits structured diagnostics without dashboard dependencies", async () => {
	using box = sandbox();
	const engine = join(box.path, "engine");
	mkdirSync(engine);
	writeFileSync(join(engine, "package.json"), JSON.stringify({ name: "@code-yeongyu/senpi", version: "2099.1.1" }));
	const run = promisify(execFile);
	try {
		await run("node", [join(import.meta.dir, "../dist/bin/omo-mods.js"), "doctor", "--json", "--offline", "--engine-root", engine], {
			env: { ...process.env, OMO_CODING_AGENT_DIR: join(box.path, "agent") }, timeout: 20_000,
		});
		throw new Error("Expected diagnostics to report the incomplete installation");
	} catch (error) {
		if (!(error instanceof Error) || !("code" in error) || !("stdout" in error) || typeof error.stdout !== "string") throw error;
		expect(error.code).toBe(1);
		const report = JSON.parse(error.stdout);
		expect(report.status.omo.engine).toBe("2099.1.1");
		expect(report.checks.length).toBeGreaterThan(0);
		expect(report.problems).toBeGreaterThan(0);
	}
});
