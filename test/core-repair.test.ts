import { afterEach, expect, spyOn, test } from "bun:test";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { RECIPES } from "../src/modules/repair/catalog.ts";
import { accountRoutingRepairState, recipeVersions, repair, repairStatus, syntaxCheck, type RepairOptions } from "../src/modules/repair/engine.ts";
import { loadRecipes, REVIEWED_ENGINES } from "../src/modules/repair/index.ts";
import { applyHotfix, classify, ensureHotfixes, forTargets, HOTFIXES, hotfixStatus, revertHotfix } from "../src/modules/repair/hotfix.ts";
import { trimAutoRepairLog } from "../src/modules/repair/auto.ts";
import type { RepairRecipe } from "../src/modules/repair/types.ts";
import { tree } from "./repair-fixture.ts";
import { linkFile } from "./platform.ts";

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });
const sha = (text: string): string => createHash("sha256").update(text).digest("hex");
const before = "export const value = 1;\n";
const after = "export const value = 2;\n";
const paths = ["dist/one.js", "node_modules/@earendil-works/pi-ai/dist/two.js", "dist/new.js"] as const;
const recipe: RepairRecipe = {
	scope: "account-routing", engineVersion: "2026.9.23", aiVersion: "0.60.0",
	files: paths.map((path, i) => ({
		path, beforeSha256: i === 2 ? null : sha(before), afterSha256: sha(after),
		edits: i === 2 ? [] : [{ before: "value = 1", after: "value = 2" }],
		...(i === 2 ? { content: after } : {}),
	})),
};
function put(path: string, text: string): void {
	mkdirSync(dirname(path), { recursive: true });
	writeFileSync(path, text);
}
function fixture(multipleFiles = false) {
	const root = mkdtempSync(join(tmpdir(), "omo-core-repair-"));
	roots.push(root);
	const engineRoot = join(root, "engine");
	put(join(engineRoot, "package.json"), JSON.stringify({ name: "@code-yeongyu/senpi", version: recipe.engineVersion }));
	put(join(engineRoot, "node_modules/@earendil-works/pi-ai/package.json"), JSON.stringify({ name: "@earendil-works/pi-ai", version: recipe.aiVersion }));
	for (const path of paths.slice(0, 2)) put(join(engineRoot, path), before);
	const options: RepairOptions & { root: string; stateRoot: string } = {
		root, engineRoot, stateRoot: join(root, "state"),
		recipes: [multipleFiles ? recipe : { ...recipe, files: recipe.files.slice(0, 1) }], consumers: async () => [],
	};
	return options;
}

test("repair lifecycle preserves coverage and exact bytes across multiple files", async () => {
	const f = fixture(true);
	const original = tree(f.engineRoot);
	expect(repairStatus(f)).toMatchObject({ state: "pristine", scope: "account-routing" });
	expect(existsSync(f.stateRoot)).toBe(false);
	expect(await repair("apply", f)).toMatchObject({ state: "patched", changed: 3, scope: "account-routing" });
	for (const path of paths) expect(readFileSync(join(f.engineRoot, path), "utf8")).toBe(after);
	const applied = tree(f.root);
	expect((await repair("apply", f)).changed).toBe(0);
	expect(tree(f.root)).toEqual(applied);
	for (const scope of ["account-routing", "account-management"] as const) {
		f.recipes = [{ ...recipe, scope }];
		expect(repairStatus(f)).toMatchObject({ state: "patched", scope });
		expect(accountRoutingRepairState(repairStatus(f))).toBe(scope === "account-routing" ? "patched" : "unsupported");
	}
	expect((await repair("revert", f)).state).toBe("pristine");
	expect(tree(f.engineRoot)).toEqual(original);
});

test("each reviewed engine build loads exactly its catalog recipe", async () => {
	expect(REVIEWED_ENGINES).toEqual(RECIPES.map((entry) => entry.engineVersion));
	for (const reviewed of RECIPES) {
		const f = fixture();
		put(join(f.engineRoot, "package.json"), JSON.stringify({ name: "@code-yeongyu/senpi", version: reviewed.engineVersion }));
		const loaded = await loadRecipes(f.engineRoot, f.stateRoot);
		expect(loaded).toHaveLength(1);
		expect(loaded[0]).toBe(reviewed);
	}
});

test("lazily loaded recipes answer as the full catalog, including a journal from another engine build", async () => {
	const f = fixture();
	expect(await loadRecipes(f.engineRoot, f.stateRoot)).toEqual([]);
	expect(repairStatus({ ...f, recipes: [] })).toEqual(repairStatus({ ...f, recipes: RECIPES }));
	expect(recipeVersions(join(f.root, "missing"), f.stateRoot)).toEqual([]);
	// An OmO update during an interrupted transaction: recovery still needs the journal build's recipe.
	const reviewed = RECIPES.at(-1)!;
	const file = reviewed.files.find((entry) => entry.path.startsWith("dist/") && entry.beforeSha256 !== null)!;
	const root = realpathSync(f.engineRoot);
	mkdirSync(dirname(join(root, file.path)), { recursive: true });
	put(join(f.stateRoot, sha(root), "journal.json"), JSON.stringify({
		format: 1, root, engineVersion: reviewed.engineVersion, aiVersion: reviewed.aiVersion, id: randomUUID(), phase: "applying",
		files: [{ path: file.path, before: file.beforeSha256, after: file.afterSha256, mode: 0o644 }],
	}));
	expect(recipeVersions(f.engineRoot, f.stateRoot)).toEqual([recipe.engineVersion, reviewed.engineVersion]);
	const lazy = repairStatus({ ...f, recipes: await loadRecipes(f.engineRoot, f.stateRoot) });
	expect(lazy.state).toBe("recovery-needed");
	expect(lazy).toEqual(repairStatus({ ...f, recipes: RECIPES }));
});

test.each(["version", "dependency", "hash", "escape", "symlink", "duplicate", "output", "syntax", "state"] as const)(
	"refuses %s mismatches without changing installation bytes", async (kind) => {
		const f = fixture();
		const file = recipe.files[0];
		if (!file) throw new Error("missing fixture file");
		if (kind === "version") put(join(f.engineRoot, "package.json"), JSON.stringify({ name: "@code-yeongyu/senpi", version: "unknown" }));
		if (kind === "dependency") put(join(f.engineRoot, "node_modules/@earendil-works/pi-ai/package.json"), JSON.stringify({ name: "@earendil-works/pi-ai", version: "unknown" }));
		if (kind === "hash") put(join(f.engineRoot, paths[0]), "foreign");
		if (kind === "escape") f.recipes = [{ ...recipe, files: [{ ...file, path: "../outside.js" }] }];
		if (kind === "symlink") {
			rmSync(join(f.engineRoot, paths[0]));
			put(join(f.root, "outside.js"), before);
			if (!linkFile(join(f.root, "outside.js"), join(f.engineRoot, paths[0]))) return;
		}
		if (kind === "duplicate") f.recipes = [{ ...recipe, files: [file, file] }];
		if (kind === "output") f.recipes = [{ ...recipe, files: [{ ...file, afterSha256: sha("wrong") }] }];
		if (kind === "syntax") {
			const invalid = "export const = ;";
			f.recipes = [{ ...recipe, files: [{ ...file, afterSha256: sha(invalid), edits: [{ before, after: invalid }] }] }];
		}
		if (kind === "state") f.stateRoot = join(f.engineRoot, "state");
		const original = tree(f.engineRoot);
		await expect(repair("apply", f)).rejects.toThrow();
		expect(tree(f.engineRoot)).toEqual(original);
		if (kind !== "syntax") expect(existsSync(f.stateRoot)).toBe(false);
	},
);

test("superseded postimages upgrade and revert to the prior revision", async () => {
	const f = fixture();
	await repair("apply", f);
	const newer = "export const value = 3;\n";
	f.recipes = [{
		...recipe,
		files: recipe.files.slice(0, 1).map((file) => ({
			...file, afterSha256: sha(newer),
			...(file.content === undefined ? { edits: [{ before: "value = 1", after: "value = 3" }] } : { content: newer }),
			superseded: [{ afterSha256: sha(after), edits: [{ before: "value = 2", after: "value = 3" }] }],
		})),
	}];
	expect(repairStatus(f).state).toBe("outdated");
	expect((await repair("apply", f)).state).toBe("patched");
	expect(readFileSync(join(f.engineRoot, paths[0]), "utf8")).toBe(newer);
	expect((await repair("revert", f)).state).toBe("outdated");
	expect(readFileSync(join(f.engineRoot, paths[0]), "utf8")).toBe(after);
});

test("undeclared coverage is refused and reviewed fixed hashes stay read-only", async () => {
	const f = fixture();
	const { scope: _scope, ...undeclared } = recipe;
	f.recipes = [JSON.parse(JSON.stringify(undeclared))];
	const original = tree(f.root);
	expect(repairStatus(f).state).toBe("unsupported");
	await expect(repair("apply", f)).rejects.toThrow();
	expect(tree(f.root)).toEqual(original);
	for (const path of paths) put(join(f.engineRoot, path), after);
	f.recipes = [{ ...recipe, files: recipe.files.map((file) => ({ path: file.path, beforeSha256: file.afterSha256, afterSha256: file.afterSha256, edits: [] })) }];
	f.consumers = async () => ["123 live"];
	expect(await repair("apply", f)).toMatchObject({ state: "fixed", changed: 0 });
	expect(existsSync(f.stateRoot)).toBe(false);
});

test("live consumers refuse every mutation before creating state", async () => {
	const f = fixture();
	f.consumers = async () => ["123 omo"];
	for (const action of ["apply", "recover", "revert"] as const) {
		await expect(repair(action, f)).rejects.toThrow();
		expect(existsSync(f.stateRoot)).toBe(false);
	}
});

test("a prepared transaction excludes a second writer", async () => {
	const f = fixture();
	const entered = Promise.withResolvers<void>();
	const release = Promise.withResolvers<void>();
	const first = repair("apply", { ...f, checkpoint: async (event) => {
		if (event === "prepared") { entered.resolve(); await release.promise; }
	} });
	try {
		await Promise.race([entered.promise, first.then(() => { throw new Error("missing checkpoint"); })]);
		await expect(repair("apply", f)).rejects.toThrow();
	} finally {
		release.resolve();
		await first;
	}
	expect(repairStatus(f).state).toBe("patched");
});

test("rollback preserves foreign writes and recovery refuses to overwrite them", async () => {
	const f = fixture(true);
	await expect(repair("apply", { ...f, checkpoint: (event, path) => {
		if (event === "file" && path === paths[1]) {
			put(join(f.engineRoot, paths[0]), "foreign");
			throw new Error("injected");
		}
	} })).rejects.toThrow();
	expect(readFileSync(join(f.engineRoot, paths[0]), "utf8")).toBe("foreign");
	expect(readFileSync(join(f.engineRoot, paths[1]), "utf8")).toBe(before);
	expect(repairStatus(f).state).toBe("recovery-needed");
	await expect(repair("recover", f)).rejects.toThrow();
	expect(readFileSync(join(f.engineRoot, paths[0]), "utf8")).toBe("foreign");
});

test("recovery restores a durable interrupted journal and removes staged remnants", async () => {
	const f = fixture();
	await expect(repair("apply", { ...f, checkpoint: (event) => {
		if (event === "file") throw new Error("injected interruption");
	} })).rejects.toThrow();
	const journalPath = join(f.stateRoot, sha(realpathSync(f.engineRoot)), "journal.json");
	const journal = JSON.parse(readFileSync(journalPath, "utf8"));
	journal.phase = "applying";
	put(journalPath, JSON.stringify(journal));
	put(join(f.engineRoot, paths[0]), after);
	const staged = join(f.engineRoot, `dist/.one.js.omo-repair-${journal.id}.tmp`);
	put(staged, before);
	expect(repairStatus(f).state).toBe("recovery-needed");
	expect((await repair("recover", f)).state).toBe("pristine");
	expect(existsSync(staged)).toBe(false);
	expect(readFileSync(join(f.engineRoot, paths[0]), "utf8")).toBe(before);
});

test("revert validates every backup and journal before overwriting foreign bytes", async () => {
	const f = fixture(true);
	await repair("apply", f);
	const state = join(f.stateRoot, sha(realpathSync(f.engineRoot)));
	const journalPath = join(state, "journal.json");
	const journalBytes = readFileSync(journalPath, "utf8");
	const journal = JSON.parse(journalBytes);
	const backup = join(state, journal.id, "1.before");
	for (const kind of ["backup", "journal", "foreign"]) {
		if (kind === "backup") put(backup, "corrupt");
		if (kind === "journal") { journal.files[0].after = sha("foreign"); put(journalPath, JSON.stringify(journal)); }
		if (kind === "foreign") put(join(f.engineRoot, paths[1]), "foreign");
		const original = tree(f.engineRoot);
		try {
			await expect(repair("revert", f)).rejects.toThrow();
			expect(tree(f.engineRoot)).toEqual(original);
		} finally {
			put(backup, before);
			put(journalPath, journalBytes);
			put(join(f.engineRoot, paths[1]), after);
		}
	}
});

test.each(["nested", "hoisted"] as const)("resolves %s owner, AI and TUI packages with exact versions", async (layout) => {
	const f = fixture();
	const modules = join(f.root, "node_modules");
	const omo = join(modules, "omo-ai");
	const engineRoot = layout === "nested" ? join(omo, "node_modules/@code-yeongyu/senpi") : join(modules, "@code-yeongyu/senpi");
	const dependencyBase = layout === "nested" ? engineRoot : f.root;
	const files = ["plugin/extensions/task.js", "node_modules/@earendil-works/pi-ai/dist/two.js", "node_modules/@earendil-works/pi-tui/dist/terminal.js"];
	put(join(omo, "package.json"), JSON.stringify({ name: "omo-ai", version: "5.1.24" }));
	put(join(engineRoot, "package.json"), JSON.stringify({ name: "@code-yeongyu/senpi", version: recipe.engineVersion }));
	for (const [name, version] of [["pi-ai", recipe.aiVersion], ["pi-tui", "1.0.0"]]) {
		put(join(dependencyBase, `node_modules/@earendil-works/${name}/package.json`), JSON.stringify({ name: `@earendil-works/${name}`, version }));
	}
	const target = (path: string) => join(path.startsWith("plugin/") ? omo : path.startsWith("node_modules/") ? dependencyBase : engineRoot, path);
	for (const path of files) put(target(path), before);
	f.engineRoot = engineRoot;
	f.recipes = [{ ...recipe, omoVersion: "5.1.24", tuiVersion: "1.0.0", files: files.map((path) => ({ path, beforeSha256: sha(before), afterSha256: sha(after), edits: [{ before, after }] })) }];
	const original = tree(f.root);
	f.recipes = f.recipes.map((r) => ({ ...r, tuiVersion: "wrong" }));
	await expect(repair("apply", f)).rejects.toThrow();
	expect(tree(f.root)).toEqual(original);
	f.recipes = f.recipes.map((r) => ({ ...r, tuiVersion: "1.0.0" }));
	expect((await repair("apply", f)).changed).toBe(3);
	for (const path of files) expect(readFileSync(target(path), "utf8")).toBe(after);
	expect((await repair("revert", f)).state).toBe("pristine");
	for (const path of files) expect(readFileSync(target(path), "utf8")).toBe(before);
});

test("hotfix anchors patch once, preserve unrelated bytes, and revert exactly", async () => {
	const f = fixture();
	const hotfix = HOTFIXES.find((entry) => entry.id === "bounded-monitor-deadline");
	const edit = hotfix?.edits[0];
	if (!hotfix || !edit) throw new Error("missing hotfix");
	const stock = `var ${edit.before}{};export{monitorSchema};\n`;
	const path = join(f.engineRoot, hotfix.dir, "chunk-a.js");
	put(path, stock);
	put(join(f.engineRoot, hotfix.dir, "chunk-b.js"), before);
	expect(classify(stock + stock, hotfix.edits)).toBe("conflict");
	expect(classify(before, hotfix.edits)).toBeNull();
	expect((await applyHotfix(f.engineRoot, hotfix, { stateRoot: f.stateRoot })).state).toBe("applied");
	expect(readFileSync(path, "utf8")).toBe(stock.replace(edit.before, edit.after));
	expect(readFileSync(join(f.engineRoot, hotfix.dir, "chunk-b.js"), "utf8")).toBe(before);
	expect((await applyHotfix(f.engineRoot, hotfix, { stateRoot: f.stateRoot })).state).toBe("applied");
	expect((await revertHotfix(f.engineRoot, hotfix, { stateRoot: f.stateRoot })).state).toBe("pending");
	expect(readFileSync(path, "utf8")).toBe(stock);
});

test("an oversized completed answer can move into the summary without losing the next user turn", async () => {
	const f = fixture();
	const path = join(f.engineRoot, "dist/bundle/chunks/session-worker.js");
	const stock = `function estimateCutPointTokens(message){return message.tokens}
		export function select(projectedEntries,settings){
			let cutPoint={firstKeptEntryIndex:1,turnStartIndex:0,isSplitTurn:true};
			let firstKeptEntry=projectedEntries[cutPoint.firstKeptEntryIndex]?.sourceEntry;
			return {cutPoint,firstKeptEntry}
		}`;
	put(path, stock);
	const fix = HOTFIXES.find((item) => item.id === "oversized-compaction-turn");
	if (!fix) throw new Error("missing oversized turn hotfix");
	await applyHotfix(f.engineRoot, fix, { stateRoot: f.stateRoot });
	const { select } = await import(path);
	const entry = (role: string, tokens = 1, stopReason = "stop") => ({ sourceEntry: { type: "message" }, messages: [{ role, tokens, stopReason }] });
	const history = [entry("user"), entry("assistant", 175_000), entry("user"), entry("assistant")];
	const settings = { keepRecentTokens: 20_000 };
	const selected = select(history, settings);
	expect(selected.cutPoint).toEqual({ firstKeptEntryIndex: 2, turnStartIndex: -1, isSplitTurn: false });
	expect(selected.firstKeptEntry).toBe(history[2]?.sourceEntry);
	expect(select(history.slice(0, 2), settings).cutPoint.firstKeptEntryIndex).toBe(1);
	expect(select(history, { keepRecentTokens: 175_000 }).cutPoint.firstKeptEntryIndex).toBe(1);
	for (const [answer, next] of [
		[entry("assistant", 175_000, "toolUse"), entry("toolResult")],
		[entry("assistant", 175_000, "aborted"), entry("user")],
		[entry("user", 175_000), entry("user")],
	]) {
		expect(select([entry("user"), answer, next], settings).cutPoint.firstKeptEntryIndex).toBe(1);
	}
});

test("shared bundle rollback preserves the other repair and refuses unrelated changes", async () => {
	const f = fixture();
	const watch = HOTFIXES.find((entry) => entry.id === "bounded-monitor-deadline");
	const compact = HOTFIXES.find((entry) => entry.id === "compaction-tool-refresh");
	if (!watch || !compact) throw new Error("missing bundle fixes");
	const options = { stateRoot: f.stateRoot };
	const path = join(f.engineRoot, watch.dir, "session-worker.js");
	const stock = `var DEFAULT_MONITOR_TIMEOUT_MS=3e5,MAX_MONITOR_TIMEOUT_MS=36e5,monitorSchema={};
		function refresh(){activeToolNamesChanged&&this._extensionBindingPromptReadiness===void 0&&(this.abortCompaction(),this._incrementMessageRevision())}`;
	put(path, stock);
	for (const [first, second] of [[watch, compact], [compact, watch]] as const) {
		await applyHotfix(f.engineRoot, first, options);
		await applyHotfix(f.engineRoot, second, options);
		const combined = readFileSync(path, "utf8");
		put(path, combined + "\n// independent update");
		await revertHotfix(f.engineRoot, first, options);
		expect(readFileSync(path, "utf8")).toBe(combined + "\n// independent update");
		put(path, combined);
		expect((await revertHotfix(f.engineRoot, first, options)).state).toBe("pending");
		expect(classify(readFileSync(path, "utf8"), second.edits)).toEqual({ pending: [] });
		await revertHotfix(f.engineRoot, second, options);
		expect(readFileSync(path, "utf8")).toBe(stock);
	}
});

test("bounded monitors keep their requested deadline beyond one hour without becoming persistent", async () => {
	const f = fixture();
	const path = join(f.engineRoot, "dist/bundle/chunks/monitor.js");
	const stock = `var DEFAULT_MONITOR_TIMEOUT_MS=3e5,MAX_MONITOR_TIMEOUT_MS=36e5,monitorSchema={maximum:MAX_MONITOR_TIMEOUT_MS};
		export function deadline(ms) {
			if (ms > monitorSchema.maximum) throw new RangeError();
			return Math.min(Math.max(Math.trunc(ms??DEFAULT_MONITOR_TIMEOUT_MS),1),MAX_MONITOR_TIMEOUT_MS);
		}`;
	put(path, stock);
	const fix = HOTFIXES.find((entry) => entry.id === "bounded-monitor-deadline");
	if (!fix) throw new Error("missing monitor hotfix");
	await applyHotfix(f.engineRoot, fix, { stateRoot: f.stateRoot });
	const { deadline } = await import(path);
	expect(deadline()).toBe(300_000);
	for (const ms of [1, 3_600_000, 3_600_001, 5_400_000, 7_200_000, 11_400_000, 22_200_000, 86_400_000]) {
		expect(deadline(ms)).toBe(ms);
	}
	expect(() => deadline(86_400_001)).toThrow(RangeError);
});

test("a monitor state dir removed by a racing rm no longer fails kill_bash, while real errors still surface", async () => {
	const f = fixture();
	const path = join(f.engineRoot, "dist/bundle/chunks/monitor-state.js");
	// rm5 stands in for node:fs/promises rm: each call takes the next scripted outcome.
	put(path, `export const outcomes = [];
		export const calls = [];
		async function rm5(path, options) { calls.push(path); const next = outcomes.shift(); if (next) throw Object.assign(new Error(next + ": operation not permitted, rm '" + path + "'"), { code: next }); }
		function monitorStateDir(terminalDir, monitorId) { return terminalDir + "/state/" + monitorId; }
		async function removeMonitorStateDir(terminalDir,monitorId){await rm5(monitorStateDir(terminalDir,monitorId),{recursive:!0,force:!0})}
		export { removeMonitorStateDir };`);
	const stock = await import(`${path}?stock`);
	stock.outcomes.push("EPERM");
	await expect(stock.removeMonitorStateDir("/t", "mon_A")).rejects.toMatchObject({ code: "EPERM" });
	const fix = HOTFIXES.find((entry) => entry.id === "monitor-state-dir-race");
	if (!fix) throw new Error("missing monitor state dir hotfix");
	expect((await applyHotfix(f.engineRoot, fix, { stateRoot: f.stateRoot })).state).toBe("applied");
	const fixed = await import(`${path}?fixed`);
	fixed.outcomes.push("EPERM");
	await fixed.removeMonitorStateDir("/t", "mon_A");
	expect(fixed.calls).toEqual(["/t/state/mon_A", "/t/state/mon_A"]);
	fixed.outcomes.push("EACCES");
	await expect(fixed.removeMonitorStateDir("/t", "mon_B")).rejects.toMatchObject({ code: "EACCES" });
	fixed.outcomes.push("EPERM", "EPERM", "EPERM", "EPERM");
	await expect(fixed.removeMonitorStateDir("/t", "mon_C")).rejects.toMatchObject({ code: "EPERM" });
});

test("hotfix CLI validates engine identity and flag positions before inspecting or writing", () => {
	const f = fixture();
	const cli = fileURLToPath(new URL("../bin/omo-mods.ts", import.meta.url));
	const run = (...args: string[]) => Bun.spawnSync([process.execPath, cli, "hotfix", ...args], {
		env: { ...process.env, HOME: f.root, USERPROFILE: f.root, OMO_CODING_AGENT_DIR: join(f.root, "agent") },
	});
	const engine = ["--engine-root", f.engineRoot];
	for (const args of [["--json", ...engine], [...engine, "--json"]]) {
		const result = run("status", ...args);
		expect(result.exitCode).toBe(0);
		expect(JSON.parse(result.stdout.toString()).engine).toBe(recipe.engineVersion);
	}
	for (const args of [["--engine-root", "--json", f.engineRoot], ["--json", "--json", ...engine]]) {
		expect(run("status", ...args).exitCode).toBe(1);
	}
	const other = join(f.root, "project");
	put(join(other, "package.json"), JSON.stringify({ name: "not-senpi", version: recipe.engineVersion }));
	const watch = HOTFIXES.find((entry) => entry.id === "bounded-monitor-deadline")!;
	put(join(other, watch.dir, "chunk.js"), `var ${watch.edits[0]!.before}{};`);
	const original = tree(other);
	for (const action of ["status", "apply", "revert"]) {
		expect(run(action, "--engine-root", other).exitCode).toBe(1);
	}
	expect(tree(other)).toEqual(original);
	const snapshot = join(f.root, "agent/runtime/other");
	put(join(snapshot, "runtime-snapshot.json"), JSON.stringify({ installPackageDir: f.engineRoot }));
	put(join(snapshot, "package.json"), JSON.stringify({ name: "not-senpi", version: recipe.engineVersion }));
	put(join(f.engineRoot, watch.dir, "chunk.js"), `var ${watch.edits[0]!.before}{};`);
	const beforeApply = tree(f.engineRoot);
	expect(run("apply", ...engine).exitCode).toBe(1);
	expect(tree(f.engineRoot)).toEqual(beforeApply);
});

test("current MCP refresh preserves running summaries and still invalidates idle snapshots", async () => {
	const f = fixture();
	const fix = HOTFIXES.find((entry) => entry.id === "compaction-tool-refresh")!;
	const path = join(f.engineRoot, fix.dir, "session-worker.js");
	const stock = `export function refresh(activeToolNamesChanged) {
		activeToolNamesChanged&&this._extensionBindingPromptReadiness===void 0&&(this._noteCompactionInvalidated(),this.abortCompaction(),this._incrementMessageRevision());
	}`;
	put(path, stock);
	expect((await hotfixStatus(f.engineRoot, fix)).state).toBe("not-applicable");
	put(join(f.engineRoot, "package.json"), JSON.stringify({ name: "@code-yeongyu/senpi", version: "2026.12.19-12" }));
	const options = { stateRoot: f.stateRoot };
	await applyHotfix(f.engineRoot, fix, options);
	const { refresh } = await import(path);
	for (const owner of ["_compactionAbortController", "_autoCompactionAbortController"]) {
		const controller = new AbortController();
		const session = {
			[owner]: controller, invalidated: false, revision: 2,
			_noteCompactionInvalidated() { this.invalidated = true; },
			abortCompaction() { controller.abort(); },
			_incrementMessageRevision() { this.revision++; },
		};
		refresh.call(session, true);
		expect([session.invalidated, controller.signal.aborted, session.revision]).toEqual([false, false, 2]);
		session.abortCompaction();
		expect(controller.signal.aborted).toBe(true);
		Reflect.deleteProperty(session, owner);
		refresh.call(session, true);
		expect([session.invalidated, session.revision]).toEqual([true, 3]);
	}
	await revertHotfix(f.engineRoot, fix, options);
	expect(readFileSync(path, "utf8")).toBe(stock);
});

test("late MCP registration cannot cancel a paused turn or stale its summary", async () => {
	const f = fixture();
	const path = join(f.engineRoot, "dist/bundle/chunks/session-worker.js");
	const stock = `export function refresh(names) {
		const activeToolNamesChanged = names.join() !== this.tools.join();
		this.tools = names;
		activeToolNamesChanged&&this._extensionBindingPromptReadiness===void 0&&(this.abortCompaction(),this._incrementMessageRevision());
	}`;
	put(path, stock);
	const fix = HOTFIXES.find((entry) => entry.id === "compaction-tool-refresh");
	if (!fix) throw new Error("missing compaction hotfix");
	await applyHotfix(f.engineRoot, fix, { stateRoot: f.stateRoot });
	const { refresh } = await import(path);
	for (const owner of ["_compactionAbortController", "_autoCompactionAbortController"]) {
		const controller = new AbortController();
		const session = {
			[owner]: controller,
			tools: ["eval"],
			revision: 42,
			abortCompaction: () => controller.abort(),
			_incrementMessageRevision() { this.revision++; },
		};
		// MCP registers the tool and then restores the original active set.
		refresh.call(session, ["eval", "late"]);
		expect(session.tools).toEqual(["eval", "late"]);
		refresh.call(session, ["eval"]);
		expect(controller.signal.aborted).toBe(false);
		expect(session.revision).toBe(42);
		session.abortCompaction();
		expect(controller.signal.aborted).toBe(true);
		Reflect.deleteProperty(session, owner);
		refresh.call(session, ["eval", "next"]);
		expect(session.revision).toBe(43);
	}
	await revertHotfix(f.engineRoot, fix, { stateRoot: f.stateRoot });
	expect(readFileSync(path, "utf8")).toBe(stock);
});

test("startup patches the install and its snapshot, and again after an update replaces the bundle", async () => {
	const fix = HOTFIXES.find((entry) => entry.id === "bounded-monitor-deadline");
	if (!fix) throw new Error("missing monitor hotfix");
	const f = fixture();
	const agent = join(f.root, "agent");
	const snapshot = join(agent, "runtime/build");
	const stock = `var ${fix.edits[0]!.before}{};\n`;
	put(join(snapshot, "package.json"), JSON.stringify({ name: "@code-yeongyu/senpi", version: recipe.engineVersion }));
	put(join(snapshot, "runtime-snapshot.json"), JSON.stringify({ installPackageDir: f.engineRoot }));
	for (const root of [f.engineRoot, snapshot]) put(join(root, fix.dir, "chunk.js"), stock);
	const start = async () => (await ensureHotfixes(f.engineRoot, join(f.root, "data"), agent, { stateRoot: f.stateRoot })).find((s) => s.id === fix.id);
	expect((await start())?.state).toBe("applied");
	for (const root of [f.engineRoot, snapshot]) expect(readFileSync(join(root, fix.dir, "chunk.js"), "utf8")).toContain(fix.edits[0]!.after);
	expect((await start())?.state).toBe("applied");
	rmSync(join(f.engineRoot, fix.dir, "chunk.js"));
	put(join(f.engineRoot, fix.dir, "chunk-new.js"), stock);
	expect((await start())?.state).toBe("applied");
	expect(readFileSync(join(f.engineRoot, fix.dir, "chunk-new.js"), "utf8")).toContain(fix.edits[0]!.after);
});

test("host-session-reclaim opens a host-held idle session here, attaches when the host refuses, and honours OMO_MODS_HOST_ATTACH", async () => {
	const hotfix = HOTFIXES.find((entry) => entry.id === "host-session-reclaim");
	const edit = hotfix?.edits[0];
	if (!hotfix || !edit) throw new Error("missing hotfix");
	const root = mkdtempSync(join(tmpdir(), "omo-host-reclaim-"));
	roots.push(root);
	const log = join(root, "calls.log");
	const cli = join(root, "host.mjs");
	// Stands in for the engine's own `host session` command: records each call and answers as the scenario says.
	writeFileSync(cli, `import { appendFileSync } from "node:fs";
const args = process.argv.slice(2);
appendFileSync(${JSON.stringify(log)}, JSON.stringify(args) + "\\n");
const scenario = process.env.RECLAIM_SCENARIO;
if (args[2] === "wait") console.log(JSON.stringify({ action: "wait", outcome: scenario === "busy" ? "session_closed" : "already_idle" }));
else if (args[2] === "unload") console.log(JSON.stringify({ action: "unload", outcome: scenario === "attached" ? "refused" : "unloaded" }));
`);
	const stock = `async function decide(socket,sessionId,admission){${edit.before}return"unpatched"}`;
	const patched = stock.replace(edit.before, edit.after);
	const decide = new Function(`${patched}; return decide;`)() as (socket: string, id: string, admission: { retake(): Promise<boolean>; release(): Promise<void> }) => Promise<unknown>;
	const saved = { cli: process.env.OMO_MODS_HOST_CLI, attach: process.env.OMO_MODS_HOST_ATTACH, scenario: process.env.RECLAIM_SCENARIO };
	const stderr = spyOn(process.stderr, "write").mockImplementation(() => true);
	let retakes = 0;
	let releases = 0;
	const admission = { retake: async () => { retakes++; return true; }, release: async () => { releases++; } };
	const calls = () => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line) as string[]) : []);
	try {
		process.env.OMO_MODS_HOST_CLI = cli;
		delete process.env.OMO_MODS_HOST_ATTACH;
		process.env.RECLAIM_SCENARIO = "idle";
		expect(await decide("/h.sock", "s-1", admission)).toBe("open");
		expect(calls()).toEqual([
			["host", "session", "wait", "s-1", "--timeout", "600000", "--socket", "/h.sock"],
			["host", "session", "unload", "s-1", "--socket", "/h.sock"],
		]);
		expect(retakes).toBe(1);
		// The host refuses a session this process still claims, so the claim is dropped before asking it.
		expect(releases).toBe(1);
		rmSync(log, { force: true });
		process.env.RECLAIM_SCENARIO = "attached";
		expect(await decide("/h.sock", "s-2", admission)).toEqual({ attach: { socket: "/h.sock", sessionId: "s-2" } });
		process.env.RECLAIM_SCENARIO = "busy";
		expect(await decide("/h.sock", "s-3", admission)).toEqual({ attach: { socket: "/h.sock", sessionId: "s-3" } });
		expect(calls().map((args) => args[2])).toEqual(["wait", "unload", "wait"]);
		expect(await decide("/h.sock", undefined as unknown as string, admission)).toBe("unpatched");
		rmSync(log, { force: true });
		process.env.OMO_MODS_HOST_ATTACH = "1";
		expect(await decide("/h.sock", "s-4", admission)).toEqual({ attach: { socket: "/h.sock", sessionId: "s-4" } });
		expect(calls()).toEqual([]);
		expect(retakes).toBe(1);
		expect(releases).toBe(3);
	} finally {
		stderr.mockRestore();
		for (const [key, value] of [["OMO_MODS_HOST_CLI", saved.cli], ["OMO_MODS_HOST_ATTACH", saved.attach], ["RECLAIM_SCENARIO", saved.scenario]] as const) {
			if (value === undefined) delete process.env[key]; else process.env[key] = value;
		}
	}
});

test("syntaxCheck validates staged ESM with unresolved relative imports and rejects syntax errors", async () => {
	const root = mkdtempSync(join(tmpdir(), "omo-repair-syntax-"));
	roots.push(root);
	const valid = join(root, "staged.mjs");
	const broken = join(root, "broken.mjs");
	writeFileSync(valid, 'import { missing } from "./chunk-missing.js";\nexport const ok = () => missing;\n');
	writeFileSync(broken, "export const broken = (\n");
	await expect(syntaxCheck(valid)).resolves.toBeUndefined();
	await expect(syntaxCheck(broken)).rejects.toThrow();
});

test("trimAutoRepairLog bounds oversized auto.log on a clean newline boundary", () => {
	const root = mkdtempSync(join(tmpdir(), "omo-repair-log-"));
	roots.push(root);
	const log = join(root, "auto.log");
	writeFileSync(log, Array.from({ length: 200 }, (_, i) => `line-${String(i).padStart(4, "0")}\n`).join(""));
	expect(trimAutoRepairLog(log, 100, 40)).toBe(true);
	const trimmed = readFileSync(log, "utf8");
	expect(trimmed.length).toBeLessThanOrEqual(40);
	expect(trimmed.startsWith("line-")).toBe(true);
	expect(trimmed.endsWith("line-0199\n")).toBe(true);
	expect(trimAutoRepairLog(log, 100, 40)).toBe(false);
});

test("hardlinked package.json manifests (Linux bun global installs) are accepted while symlinked manifests are refused", () => {
	const f = fixture();
	const manifestPath = join(f.engineRoot, "package.json");
	const cacheCopy = join(f.root, "cache-package.json");
	linkSync(manifestPath, cacheCopy);
	expect(repairStatus(f).state).toBe("pristine");
	rmSync(manifestPath);
	if (linkFile(cacheCopy, manifestPath)) expect(repairStatus(f).state).toBe("unsupported");
});

test("engine files hard-linked to Bun's cache are repaired and reverted without changing the cache", async () => {
	const f = fixture();
	const cached = paths.slice(0, 2).map((path, index) => {
		const copy = join(f.root, `cache-${index}.js`);
		linkSync(join(f.engineRoot, path), copy);
		return copy;
	});
	expect(repairStatus(f).state).toBe("pristine");
	expect((await repair("apply", f)).state).toBe("patched");
	expect(readFileSync(join(f.engineRoot, paths[0]), "utf8")).toBe(after);
	expect(cached.map((copy) => readFileSync(copy, "utf8"))).toEqual(cached.map(() => before));
	expect((await repair("revert", f)).state).toBe("pristine");
	expect(readFileSync(join(f.engineRoot, paths[0]), "utf8")).toBe(before);
});

test("forTargets reports stale instead of applied when only an older snapshot is patched", async () => {
	const f = fixture();
	const fix = HOTFIXES.find((entry) => entry.id === "bounded-monitor-deadline");
	if (!fix) throw new Error("missing monitor hotfix");
	const currentEngine = join(f.root, "current-engine");
	const oldSnapshot = join(f.root, "old-snapshot");
	put(join(currentEngine, "package.json"), JSON.stringify({ name: "@code-yeongyu/senpi", version: "2026.12.18-4" }));
	put(join(currentEngine, fix.dir, "chunk.js"), "export const changed = true;\n");
	put(join(oldSnapshot, "package.json"), JSON.stringify({ name: "@code-yeongyu/senpi", version: "2026.12.16-1" }));
	put(join(oldSnapshot, fix.dir, "chunk.js"), `var ${fix.edits[0]!.after}{};\n`);

	const status = await forTargets([currentEngine, oldSnapshot], fix, hotfixStatus);
	expect(status.state).toBe("stale");
	expect(status.detail).toContain("install=not-applicable");
	expect(status.detail).toContain("old-snapshot=applied");
});

test("an OmO installed by root still gets its hotfix in the copy this user runs", async () => {
	const fix = HOTFIXES.find((entry) => entry.id === "bounded-monitor-deadline");
	if (!fix) throw new Error("missing monitor hotfix");
	const f = fixture();
	const snapshot = join(f.root, "agent", "runtime", "build");
	put(join(snapshot, "package.json"), JSON.stringify({ name: "@code-yeongyu/senpi", version: recipe.engineVersion }));
	put(join(snapshot, fix.dir, "chunk.js"), `var ${fix.edits[0]!.before}{};\n`);
	const refusing = async (root: string, hotfix: typeof fix) => {
		if (root === f.engineRoot) throw Object.assign(new Error("permission denied"), { code: "EACCES" });
		return applyHotfix(root, hotfix, { stateRoot: f.stateRoot });
	};
	const status = await forTargets([f.engineRoot, snapshot], fix, refusing);
	expect(status.state).toBe("applied");
	expect(status.detail).not.toContain("install=");
	expect(readFileSync(join(snapshot, fix.dir, "chunk.js"), "utf8")).toContain(fix.edits[0]!.after);
	await expect(forTargets([f.engineRoot], fix, refusing)).rejects.toThrow("without sudo");
	writeFileSync(join(snapshot, fix.dir, "chunk.js"), `var ${fix.edits[0]!.before}{};\n`);
	const partial = await forTargets([f.engineRoot, snapshot], fix, async (root) => {
		if (root === snapshot) throw Object.assign(new Error("permission denied"), { code: "EPERM" });
		return hotfixStatus(root, fix);
	});
	expect(partial.state).toBe("pending");
	await expect(forTargets([f.engineRoot, snapshot], fix, async () => { throw new Error("broken"); })).rejects.toThrow("broken");
});
