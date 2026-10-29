import { afterEach, expect, test } from "bun:test";
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import type { RepairStatus } from "../src/modules/repair/engine.ts";
import { collectStatus, compareVersions, renderStatus } from "../src/modules/status.ts";

const dirs: string[] = [];
afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function fixture(): { root: string; agentDir: string; engine: string } {
	const base = mkdtempSync(join(tmpdir(), "omo-mods-status-"));
	dirs.push(base);
	const root = join(base, "ext");
	mkdirSync(root, { recursive: true });
	writeFileSync(join(root, "package.json"), JSON.stringify({ name: "omo-mods", version: "0.4.1", omoMods: { testedWith: ["2026.10.10-6"] } }));
	const agentDir = join(base, "agent");
	mkdirSync(agentDir, { recursive: true });
	const modules = join(base, "global", "node_modules");
	mkdirSync(join(modules, "omo-ai"), { recursive: true });
	writeFileSync(join(modules, "omo-ai", "package.json"), JSON.stringify({ name: "omo-ai", version: "5.1.24" }));
	const engine = join(modules, "@code-yeongyu", "senpi");
	mkdirSync(engine, { recursive: true });
	writeFileSync(join(engine, "package.json"), JSON.stringify({ name: "@code-yeongyu/senpi", version: "2026.10.10-6" }));
	return { root, agentDir, engine };
}

const repairState = (state: RepairStatus["state"]) => (engineRoot: string): RepairStatus => ({ engineRoot, state, scope: "account-routing", changed: 0, detail: "" });

test("versions compare numerically, and a pre-release sorts before its release", () => {
	expect(compareVersions("0.4.10", "0.4.9")).toBeGreaterThan(0);
	expect(compareVersions("0.4.1", "0.4.1")).toBe(0);
	expect(compareVersions("5.0.0-0.beta.90", "5.0.0")).toBeLessThan(0);
	expect(compareVersions("0.3.0", "0.4.1")).toBeLessThan(0);
});

test("status distinguishes patched account management from reviewed full routing", async () => {
	const { root, agentDir, engine } = fixture();
	writeFileSync(join(engine, "package.json"), JSON.stringify({ name: "@code-yeongyu/senpi", version: "2026.10.23-1" }));
	writeFileSync(join(engine, "../../omo-ai/package.json"), JSON.stringify({ name: "omo-ai", version: "5.1.45" }));
	const report = await collectStatus({
		root, agentDir, engineRoot: () => engine,
		repair: (engineRoot) => ({ engineRoot, state: "patched", scope: "account-management", changed: 7, detail: "" }),
	});
	expect(report.omo).toMatchObject({ repair: "patched", repairScope: "account-management", accountRouting: "unsupported", reviewed: false });
});

test("status reports a registered, tested, repaired install as fine and names an available update", async () => {
	const { root, agentDir, engine } = fixture();
	writeFileSync(join(agentDir, "settings.json"), JSON.stringify({ packages: [root] }));
	const report = await collectStatus({ root, agentDir, latest: async () => ({ version: "0.4.2", registry: "origin/main" }), engineRoot: () => engine, repair: repairState("patched") });
	expect(report.problems).toBe(0);
	expect(report.extension.registered).toBe(true);
	expect(report.omo).toMatchObject({ version: "5.1.24", engine: "2026.10.10-6", tested: true, reviewed: true, repair: "patched" });
	const text = renderStatus(report).join("\n");
	expect(text).toContain("omo-mods 0.4.1");
	expect(text).toContain("update available: 0.4.1 -> 0.4.2 on origin/main; run: /mods update in OmO, or install.sh again");
	expect(text).toContain("OmO 5.1.24  (engine senpi 2026.10.10-6)");
	expect(text).toContain("runtime repairs patched");
});

test("status counts what needs attention and says what to run", async () => {
	const { root, agentDir, engine } = fixture();
	const report = await collectStatus({ root, agentDir, latest: async () => { throw new Error("offline"); }, engineRoot: () => engine, repair: repairState("pristine") });
	expect(report.problems).toBe(2);
	const text = renderStatus(report).join("\n");
	expect(text).toContain("not registered with OmO; run: omo-mods setup");
	expect(text).toContain("could not check for updates: offline");
	expect(text).toContain("runtime repairs pristine; re-applied automatically once every OmO window is closed, or close OmO and run: omo-mods repair apply");
	const missing = await collectStatus({ root, agentDir, engineRoot: () => { throw new Error("Cannot locate omo's engine"); }, repair: repairState("patched") });
	expect(renderStatus(missing).join("\n")).toContain("Cannot locate omo's engine");
	expect(missing.latest).toBeUndefined();
});

test("the CLI answers --version with the package version", async () => {
	const repo = join(import.meta.dir, "..");
	const version = (JSON.parse(readFileSync(join(repo, "package.json"), "utf8")) as { version: string }).version;
	const { stdout } = await promisify(execFile)(process.execPath, [join(repo, "bin", "omo-mods.ts"), "--version"], { timeout: 20_000 });
	expect(stdout.trim()).toBe(`omo-mods ${version}`);
}, 25_000);

test("status reports unreadable registration settings without crashing diagnostics", async () => {
	const { root, agentDir, engine } = fixture();
	writeFileSync(join(agentDir, "settings.json"), "{");
	const report = await collectStatus({ root, agentDir, engineRoot: () => engine, repair: repairState("patched") });
	expect(report.problems).toBe(1);
	expect(report.extension.registrationError).toBeDefined();
});

test("an untested engine is advisory when its runtime is healthy", async () => {
	const { root, agentDir, engine } = fixture();
	writeFileSync(join(agentDir, "settings.json"), JSON.stringify({ packages: [root] }));
	writeFileSync(join(engine, "package.json"), JSON.stringify({ name: "@code-yeongyu/senpi", version: "2026.10.19" }));
	const report = await collectStatus({ root, agentDir, engineRoot: () => engine, repair: repairState("fixed") });
	expect(report.omo).toMatchObject({ tested: false, repair: "fixed" });
	expect(report.problems).toBe(0);
});

test("status includes npm registrations when detecting duplicate copies", async () => {
	const { root, agentDir, engine } = fixture();
	writeFileSync(join(agentDir, "settings.json"), JSON.stringify({ packages: [root, "npm:omo-mods@0.7.0"] }));
	const report = await collectStatus({ root, agentDir, engineRoot: () => engine, repair: repairState("patched") });
	expect(report.extension.otherCopies).toEqual(["npm:omo-mods@0.7.0"]);
	expect(report.problems).toBe(1);
});
