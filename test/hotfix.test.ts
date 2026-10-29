import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { applyHotfix, classify, ensureHotfixes, HOTFIXES, hotfixStatus, hotfixTargets, parseCheck, revertHotfix, type Hotfix } from "../src/modules/repair/hotfix.ts";

const hotfix = HOTFIXES.find((entry) => entry.id === "mcp-schema-cache") as Hotfix;
const edit = hotfix.edits[0]!;
const STOCK = `function hasSupportedModernToolSchemas(){return true}function normalizeTools(value,modern){let tools=[];for(let tool of value){${edit.before}export{normalizeTools};\n`;
const UNRELATED = "export const unrelated = 1;\n";

const roots: string[] = [];
afterEach(() => {
	for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function engine(files: Record<string, string>): { root: string; state: string; chunk: (name: string) => string } {
	const root = mkdtempSync(join(tmpdir(), "omo-mods-hotfix-"));
	roots.push(root);
	writeFileSync(join(root, "package.json"), JSON.stringify({ name: "@code-yeongyu/senpi", version: "9.9.9", type: "module" }));
	const dir = join(root, hotfix.dir);
	mkdirSync(dir, { recursive: true });
	for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
	return { root, state: join(root, "state"), chunk: (name) => readFileSync(join(dir, name), "utf8") };
}

describe("mcp-schema-cache hotfix", () => {
	test("the stock anchor is valid JavaScript before and after the edit", () => {
		expect(() => new Function(STOCK.replace("export{normalizeTools};", ""))).not.toThrow();
		expect(() => new Function(STOCK.replace(edit.before, edit.after).replace("export{normalizeTools};", ""))).not.toThrow();
	});

	test("classify: untouched, pending, applied and conflicting files", () => {
		expect(classify(UNRELATED, hotfix.edits)).toBeNull();
		expect(classify(STOCK, hotfix.edits)).toEqual({ pending: [edit] });
		expect(classify(STOCK.replace(edit.before, edit.after), hotfix.edits)).toEqual({ pending: [] });
		expect(classify(STOCK + STOCK, hotfix.edits)).toBe("conflict");
	});

	test("apply patches only the file holding the anchor, keeps the original, and is idempotent", async () => {
		const fx = engine({ "chunk-a.js": STOCK, "chunk-b.js": UNRELATED });
		expect((await hotfixStatus(fx.root, hotfix)).state).toBe("pending");
		const applied = await applyHotfix(fx.root, hotfix, { stateRoot: fx.state });
		expect(applied.state).toBe("applied");
		expect(fx.chunk("chunk-a.js")).toBe(STOCK.replace(edit.before, edit.after));
		expect(fx.chunk("chunk-b.js")).toBe(UNRELATED);
		const backups = readdirSync(join(fx.state, "9.9.9"));
		expect(backups).toHaveLength(1);
		expect(readFileSync(join(fx.state, "9.9.9", backups[0]!), "utf8")).toBe(STOCK);
		expect((await applyHotfix(fx.root, hotfix, { stateRoot: fx.state })).state).toBe("applied");
		expect(fx.chunk("chunk-a.js")).toBe(STOCK.replace(edit.before, edit.after));
		expect(readdirSync(join(fx.root, hotfix.dir)).filter((name) => name.endsWith(".tmp"))).toEqual([]);
	});

	test("an anchor found twice is a conflict and nothing is written", async () => {
		const fx = engine({ "chunk-a.js": STOCK + STOCK });
		const status = await applyHotfix(fx.root, hotfix, { stateRoot: fx.state });
		expect(status.state).toBe("conflict");
		expect(fx.chunk("chunk-a.js")).toBe(STOCK + STOCK);
		expect(existsSync(fx.state)).toBe(false);
	});

	test("an engine without the code reports not-applicable", async () => {
		const fx = engine({ "chunk-a.js": UNRELATED });
		const status = await applyHotfix(fx.root, hotfix, { stateRoot: fx.state });
		expect(status.state).toBe("not-applicable");
		expect(fx.chunk("chunk-a.js")).toBe(UNRELATED);
	});

	test("a result that fails the syntax check is never installed", async () => {
		const fx = engine({ "chunk-a.js": STOCK });
		const failing = async (): Promise<void> => {
			throw new Error("SyntaxError");
		};
		await expect(applyHotfix(fx.root, hotfix, { stateRoot: fx.state, check: failing })).rejects.toThrow("SyntaxError");
		expect(fx.chunk("chunk-a.js")).toBe(STOCK);
		expect(readdirSync(join(fx.root, hotfix.dir)).filter((name) => name.endsWith(".tmp"))).toEqual([]);
	});

	test("session start patches the install and the runtime snapshots OmO really runs, then skips unchanged engines", async () => {
		const install = engine({ "chunk-a.js": STOCK });
		const agentDir = join(install.root, "agent");
		const snapshot = join(agentDir, "runtime", "build1-install1");
		const other = join(agentDir, "runtime", "build1-elsewhere");
		for (const [dir, from] of [[snapshot, install.root], [other, "/nonexistent/senpi"]] as const) {
			mkdirSync(join(dir, hotfix.dir), { recursive: true });
			writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "@code-yeongyu/senpi", version: "9.9.9", type: "module" }));
			writeFileSync(join(dir, "runtime-snapshot.json"), JSON.stringify({ buildId: "build1", installPackageDir: from }));
			writeFileSync(join(dir, hotfix.dir, "chunk-a.js"), STOCK);
		}
		expect(hotfixTargets(install.root, agentDir)).toEqual([install.root, snapshot]);
		const dataDir = join(install.root, "data");
		const [status] = await ensureHotfixes(install.root, dataDir, agentDir, { stateRoot: install.state });
		expect(status?.state).toBe("applied");
		expect(install.chunk("chunk-a.js")).toBe(STOCK.replace(edit.before, edit.after));
		expect(readFileSync(join(snapshot, hotfix.dir, "chunk-a.js"), "utf8")).toBe(STOCK.replace(edit.before, edit.after));
		expect(readFileSync(join(other, hotfix.dir, "chunk-a.js"), "utf8")).toBe(STOCK);
		let checked = 0;
		await ensureHotfixes(install.root, dataDir, agentDir, { stateRoot: install.state, check: async () => void checked++ });
		expect(checked).toBe(0);
	});

	test("the default check parses without executing and rejects broken code", async () => {
		const fx = engine({ "run.js": `throw new Error("executed");\n`, "broken.js": "function (" });
		await expect(parseCheck(join(fx.root, hotfix.dir, "run.js"))).resolves.toBeUndefined();
		await expect(parseCheck(join(fx.root, hotfix.dir, "broken.js"))).rejects.toThrow();
	});

	test("revert restores the original bytes, and leaves a file it did not patch alone", async () => {
		const fx = engine({ "chunk-a.js": STOCK });
		await applyHotfix(fx.root, hotfix, { stateRoot: fx.state });
		const reverted = await revertHotfix(fx.root, hotfix, { stateRoot: fx.state });
		expect(reverted.state).toBe("pending");
		expect(fx.chunk("chunk-a.js")).toBe(STOCK);

		const foreign = engine({ "chunk-a.js": STOCK.replace(edit.before, edit.after) });
		expect((await revertHotfix(foreign.root, hotfix, { stateRoot: foreign.state })).state).toBe("applied");
		expect(foreign.chunk("chunk-a.js")).toBe(STOCK.replace(edit.before, edit.after));
	});
});
