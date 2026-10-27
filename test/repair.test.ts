import { afterEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { accountRoutingRepairState, detectLiveConsumers, locateRepairEngine, repair, repairStatus, type RepairOptions } from "../src/modules/repair/engine.ts";
import type { RepairRecipe } from "../src/modules/repair/types.ts";

const roots: string[] = [];
afterEach(() => {
	for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});
const sha = (text: string): string => createHash("sha256").update(text).digest("hex");
const before = "export const value = 1;\n";
const after = "export const value = 2;\n";
const paths = ["dist/one.js", "node_modules/@earendil-works/pi-ai/dist/two.js", "dist/new.js"];
const recipe: RepairRecipe = {
	scope: "account-routing",
	engineVersion: "2026.9.23",
	aiVersion: "0.60.0",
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

function fixture(): RepairOptions & { engineRoot: string; stateRoot: string; root: string } {
	const root = mkdtempSync(join(tmpdir(), "omo-repair-"));
	roots.push(root);
	const engineRoot = join(root, "engine");
	put(join(engineRoot, "package.json"), JSON.stringify({ name: "@code-yeongyu/senpi", version: recipe.engineVersion }));
	put(join(engineRoot, "node_modules/@earendil-works/pi-ai/package.json"), JSON.stringify({ name: "@earendil-works/pi-ai", version: recipe.aiVersion }));
	for (const path of paths.slice(0, 2)) put(join(engineRoot, path), before);
	return { root, engineRoot, stateRoot: join(root, "state"), recipes: [recipe], consumers: async () => [] };
}

function tree(root: string): Record<string, string> {
	if (!existsSync(root)) return {};
	return Object.fromEntries(readdirSync(root, { recursive: true, withFileTypes: true })
		.filter((entry) => entry.isFile()).map((entry) => {
			const path = join(entry.parentPath, entry.name);
			return [path.slice(root.length), readFileSync(path).toString("base64")];
		}));
}

describe("offline repair", () => {
	test("scoped native mods apply and revert without claiming full account routing", async () => {
		const f = fixture();
		f.recipes = [{ ...recipe, scope: "account-management" }];
		expect(repairStatus(f)).toMatchObject({ state: "pristine", scope: "account-management" });
		const applied = await repair("apply", f);
		expect(applied).toMatchObject({ state: "patched", scope: "account-management" });
		expect(accountRoutingRepairState(applied)).toBe("unsupported");
		expect((await repair("apply", f)).changed).toBe(0);
		expect(await repair("revert", f)).toMatchObject({ state: "pristine", scope: "account-management" });
	});

	test("missing coverage cannot certify patched or upstream-fixed routing", () => {
		for (const state of ["patched", "fixed"] as const) {
			const status = { engineRoot: "/fixture", state, changed: 0, detail: "" };
			expect(accountRoutingRepairState(status)).toBe("unsupported");
			expect(accountRoutingRepairState({ ...status, scope: "account-management" })).toBe("unsupported");
			expect(accountRoutingRepairState({ ...status, scope: "account-routing" })).toBe(state);
		}
	});

	test("an undeclared recipe is refused before any runtime or transaction write", async () => {
		const f = fixture();
		const { scope: _scope, ...undeclared } = recipe;
		f.recipes = [JSON.parse(JSON.stringify(undeclared))];
		const original = tree(f.root);
		expect(repairStatus(f).state).toBe("unsupported");
		await expect(repair("apply", f)).rejects.toThrow("coverage");
		expect(tree(f.root)).toEqual(original);
	});

	test("an OmO update past a removed recipe leaves a finished journal that no longer blocks status or apply", async () => {
		const f = fixture();
		expect((await repair("apply", f)).state).toBe("patched");
		const updated: RepairRecipe = { ...recipe, engineVersion: "2026.10.7" };
		put(join(f.engineRoot, "package.json"), JSON.stringify({ name: "@code-yeongyu/senpi", version: updated.engineVersion }));
		for (const path of paths.slice(0, 2)) put(join(f.engineRoot, path), before);
		rmSync(join(f.engineRoot, paths[2]!));
		f.recipes = [updated];
		expect(repairStatus(f).state).toBe("pristine");
		expect((await repair("apply", f)).state).toBe("patched");
		expect(repairStatus(f).state).toBe("patched");
	});

	test("journals remain usable when another OmO recipe shares the engine version", async () => {
		const f = fixture();
		const sibling: RepairRecipe = {
			...recipe,
			omoVersion: "5.1.5",
			files: recipe.files.map((file) => ({ ...file, afterSha256: sha("different reviewed postimage") })),
		};
		expect((await repair("apply", f)).state).toBe("patched");
		f.recipes = [sibling, recipe];
		expect(repairStatus(f).state).toBe("patched");
		expect((await repair("revert", f)).state).toBe("pristine");
	});

	test("status is read-only; pristine -> patched -> noop -> reverted", async () => {
		const f = fixture();
		expect(repairStatus(f).state).toBe("pristine");
		expect(existsSync(f.stateRoot)).toBe(false);
		expect((await repair("apply", f)).state).toBe("patched");
		for (const path of paths) expect(readFileSync(join(f.engineRoot, path), "utf8")).toBe(after);
		const snapshot = tree(f.root);
		expect((await repair("apply", f)).changed).toBe(0);
		// A no-op must not create another journal or even acquire a lock.
		expect(tree(f.root)).toEqual(snapshot);
		expect((await repair("revert", f)).state).toBe("pristine");
		expect(existsSync(join(f.engineRoot, paths[2]!))).toBe(false);
		expect(readFileSync(join(f.engineRoot, paths[0]!), "utf8")).toBe(before);
	});

	test("a superseded recipe revision upgrades in place, and revert returns exactly the previous bytes", async () => {
		const newer = "export const value = 3;\n";
		const revised: RepairRecipe = {
			...recipe,
			files: recipe.files.map((file) => ({
				...file,
				afterSha256: sha(newer),
				...(file.content === undefined ? { edits: [{ before: "value = 1", after: "value = 3" }] } : { content: newer }),
				superseded: [{ afterSha256: sha(after), edits: [{ before: "value = 2", after: "value = 3" }] }],
			})),
		};
		// Patched by hand or by an earlier tool, so there is no transaction to roll back.
		const handPatched = fixture();
		for (const path of paths) put(join(handPatched.engineRoot, path), after);
		// Patched through an earlier revision of this recipe, leaving its transaction journal behind.
		const earlierRevision = fixture();
		expect((await repair("apply", earlierRevision)).state).toBe("patched");
		for (const f of [handPatched, earlierRevision]) {
			f.recipes = [revised];
			expect(repairStatus(f).state).toBe("outdated");
			expect((await repair("apply", f)).state).toBe("patched");
			for (const path of paths) expect(readFileSync(join(f.engineRoot, path), "utf8")).toBe(newer);
			expect((await repair("revert", f)).state).toBe("outdated");
			for (const path of paths) expect(readFileSync(join(f.engineRoot, path), "utf8")).toBe(after);
		}
	});

	test("plugin files resolve against the omo-ai package that owns the engine, at its exact version", async () => {
		const plugin = "plugin/extensions/task.js";
		const withPlugin = (omoVersion: string): RepairRecipe => ({
			...recipe,
			omoVersion,
			files: [...recipe.files, { path: plugin, beforeSha256: sha(before), afterSha256: sha(after), edits: [{ before: "value = 1", after: "value = 2" }] }],
		});
		for (const layout of ["nested", "hoisted"] as const) {
			const root = mkdtempSync(join(tmpdir(), "omo-repair-plugin-"));
			roots.push(root);
			const omo = join(root, "node_modules/omo-ai");
			const engineRoot = layout === "nested" ? join(omo, "node_modules/@code-yeongyu/senpi") : join(root, "node_modules/@code-yeongyu/senpi");
			put(join(omo, "package.json"), JSON.stringify({ name: "omo-ai", version: "5.0.0-0.beta.99" }));
			put(join(omo, plugin), before);
			put(join(engineRoot, "package.json"), JSON.stringify({ name: "@code-yeongyu/senpi", version: recipe.engineVersion }));
			put(join(engineRoot, "node_modules/@earendil-works/pi-ai/package.json"), JSON.stringify({ name: "@earendil-works/pi-ai", version: recipe.aiVersion }));
			for (const path of paths.slice(0, 2)) put(join(engineRoot, path), before);
			const f = { engineRoot, stateRoot: join(root, "state"), recipes: [withPlugin("5.0.0-0.beta.98")], consumers: async () => [] };

			const snapshot = tree(root);
			expect(repairStatus(f).state).toBe("unsupported");
			await expect(repair("apply", f)).rejects.toThrow();
			expect(tree(root)).toEqual(snapshot);

			f.recipes = [withPlugin("5.0.0-0.beta.99")];
			expect((await repair("apply", f)).state).toBe("patched");
			expect(readFileSync(join(omo, plugin), "utf8")).toBe(after);
			expect((await repair("revert", f)).state).toBe("pristine");
			expect(readFileSync(join(omo, plugin), "utf8")).toBe(before);

			const escape = { ...withPlugin("5.0.0-0.beta.99"), files: [{ ...withPlugin("5.0.0-0.beta.99").files.at(-1)!, path: "plugin/../escape.js" }] };
			await expect(repair("apply", { ...f, stateRoot: join(root, "state-escape"), recipes: [escape] })).rejects.toThrow(/unsafe/i);
		}
	});

	test("pi-ai files resolve where the engine loads pi-ai: bundled inside it or hoisted beside it", async () => {
		for (const layout of ["nested", "hoisted"] as const) {
			const root = mkdtempSync(join(tmpdir(), "omo-repair-ai-"));
			roots.push(root);
			const engineRoot = join(root, "node_modules/@code-yeongyu/senpi");
			const nested = join(engineRoot, "node_modules/@earendil-works/pi-ai");
			const hoisted = join(root, "node_modules/@earendil-works/pi-ai");
			put(join(engineRoot, "package.json"), JSON.stringify({ name: "@code-yeongyu/senpi", version: recipe.engineVersion }));
			put(join(engineRoot, paths[0]!), before);
			// Hoisted is Senpi's fork installed through an npm alias; while a bundled copy exists, Node loads that one instead.
			put(join(hoisted, "package.json"), JSON.stringify({ name: "@code-yeongyu/senpi-ai", version: layout === "hoisted" ? recipe.aiVersion : "0.0.0-other" }));
			put(join(hoisted, "dist/two.js"), before);
			if (layout === "nested") {
				put(join(nested, "package.json"), JSON.stringify({ name: "@earendil-works/pi-ai", version: recipe.aiVersion }));
				put(join(nested, "dist/two.js"), before);
			}
			const loaded = layout === "nested" ? nested : hoisted;
			const f = { engineRoot, stateRoot: join(root, "state"), recipes: [recipe], consumers: async () => [] };

			expect(repairStatus(f).state).toBe("pristine");
			expect((await repair("apply", f)).state).toBe("patched");
			expect(readFileSync(join(loaded, "dist/two.js"), "utf8")).toBe(after);
			expect(readFileSync(join(hoisted, "dist/two.js"), "utf8")).toBe(layout === "hoisted" ? after : before);
			expect((await repair("revert", f)).state).toBe("pristine");
			expect(readFileSync(join(loaded, "dist/two.js"), "utf8")).toBe(before);

			if (layout === "hoisted") {
				renameSync(hoisted, join(root, "elsewhere"));
				symlinkSync(join(root, "elsewhere"), hoisted);
				const snapshot = tree(root);
				expect(repairStatus(f).state).toBe("unsupported");
				await expect(repair("apply", { ...f, stateRoot: join(root, "state-symlink") })).rejects.toThrow(/layout/i);
				expect(tree(root)).toEqual(snapshot);
			}
		}
	});

	test("reviewed fixed hashes and already patched installations are no-ops without backups", async () => {
		for (const fixed of [false, true]) {
			const f = fixture();
			for (const path of paths) put(join(f.engineRoot, path), after);
			if (fixed) f.recipes = [{ ...recipe, files: recipe.files.map((file) => ({ ...file, beforeSha256: file.afterSha256, edits: [], content: undefined })) }];
			f.consumers = async () => ["123 live consumer"];
			const result = await repair("apply", f);
			expect(result.changed).toBe(0);
			expect(result.state).toBe(fixed ? "fixed" : "patched");
			expect(existsSync(f.stateRoot)).toBe(false);
		}
	});

	test("unknown versions, dependency versions and file hashes make zero writes", async () => {
		for (const kind of ["version", "dependency", "hash"]) {
			const f = fixture();
			if (kind === "version") put(join(f.engineRoot, "package.json"), JSON.stringify({ name: "@code-yeongyu/senpi", version: "unknown" }));
			if (kind === "dependency") put(join(f.engineRoot, "node_modules/@earendil-works/pi-ai/package.json"), JSON.stringify({ name: "@earendil-works/pi-ai", version: "unknown" }));
			if (kind === "hash") put(join(f.engineRoot, paths[1]!), "export const foreign = true;");
			const snapshot = tree(f.root);
			expect(repairStatus(f).state).toBe("unsupported");
			await expect(repair("apply", f)).rejects.toThrow();
			expect(tree(f.root)).toEqual(snapshot);
		}
	});

	test("rejects unsafe paths, symlinks, duplicate edits and output hash mismatch before writes", async () => {
		for (const kind of ["escape", "symlink", "duplicate", "output"]) {
			const f = fixture();
			if (kind === "escape") f.recipes = [{ ...recipe, files: [{ ...recipe.files[0]!, path: "../outside.js" }] }];
			if (kind === "symlink") {
				rmSync(join(f.engineRoot, paths[0]!));
				put(join(f.root, "outside.js"), before);
				symlinkSync(join(f.root, "outside.js"), join(f.engineRoot, paths[0]!));
			}
			if (kind === "duplicate") f.recipes = [{ ...recipe, files: [{ ...recipe.files[0]!, edits: [{ before: " ", after: "" }] }] }];
			if (kind === "output") f.recipes = [{ ...recipe, files: [{ ...recipe.files[0]!, afterSha256: sha("wrong") }] }];
			const snapshot = tree(f.root);
			await expect(repair("apply", f)).rejects.toThrow();
			expect(tree(f.root)).toEqual(snapshot);
		}
	});

	test("syntax-checks staged output without executing it before installation writes", async () => {
		const f = fixture();
		const invalid = "export const = ;";
		f.recipes = [{ ...recipe, files: [{ ...recipe.files[0]!, afterSha256: sha(invalid), edits: [{ before, after: invalid }] }] }];
		const snapshot = tree(f.engineRoot);
		await expect(repair("apply", f)).rejects.toThrow(/syntax/i);
		expect(tree(f.engineRoot)).toEqual(snapshot);
	});

	test("live consumers refuse all mutation commands before creating state", async () => {
		const f = fixture();
		f.consumers = async () => ["123 omo"];
		for (const action of ["apply", "recover", "revert"] as const) {
			await expect(repair(action, f)).rejects.toThrow(/live consumer/i);
			expect(existsSync(f.stateRoot)).toBe(false);
		}
	});

	test("a launch running from this install's runtime snapshot is a live consumer", async () => {
		const f = fixture();
		const root = realpathSync(f.engineRoot);
		// senpi 2026.9.29-3+ runs `<agentDir>/runtime/<build>-<install>/dist/...`, <install> hashing the engine's real path.
		const scripts = [sha(root), sha("another install")].map((install) => join(f.root, `agent/runtime/594829a1ea03ebaf-${install.slice(0, 12)}/dist/cli-main.js`));
		const children = scripts.map((script) => Bun.spawn([process.execPath, "-e", "console.log('ready'); setInterval(() => {}, 1e6)", script], { stdout: "pipe" }));
		try {
			for (const child of children) await child.stdout.getReader().read();
			const pids = (await detectLiveConsumers(root)).map((line) => Number(line.split(" ", 1)[0]));
			expect(pids).toContain(children[0]!.pid);
			expect(pids).not.toContain(children[1]!.pid);
		} finally {
			for (const child of children) child.kill();
		}
	});

	test("cooperative lock excludes a second writer without timing assumptions", async () => {
		const f = fixture();
		const entered = Promise.withResolvers<void>();
		const release = Promise.withResolvers<void>();
		const first = repair("apply", { ...f, checkpoint: async (event) => {
			if (event === "prepared") { entered.resolve(); await release.promise; }
		} });
		await entered.promise;
		try {
			await expect(repair("apply", f)).rejects.toThrow(/locked/i);
		} finally {
			release.resolve();
		}
		await first;
	});

	test("ordinary failure rolls back only owned bytes and preserves foreign mutations", async () => {
		const f = fixture();
		await expect(repair("apply", { ...f, checkpoint: (event, path) => {
			if (event === "file" && path === paths[1]) {
				put(join(f.engineRoot, paths[0]!), "foreign");
				throw new Error("injected failure");
			}
		} })).rejects.toThrow();
		expect(readFileSync(join(f.engineRoot, paths[0]!), "utf8")).toBe("foreign");
		expect(readFileSync(join(f.engineRoot, paths[1]!), "utf8")).toBe(before);
		expect(repairStatus(f).state).toBe("recovery-needed");
		await expect(repair("recover", f)).rejects.toThrow(/foreign/i);
		expect(readFileSync(join(f.engineRoot, paths[0]!), "utf8")).toBe("foreign");
	});

	test("SIGKILL after a rename is recovered from durable journal and dead-owner lock", async () => {
		const f = fixture();
		const module = resolve(import.meta.dir, "../src/modules/repair/engine.ts");
		const child = Bun.spawn([process.execPath, "-e", `
			import { repair } from ${JSON.stringify(module)};
			await repair("apply", {
				engineRoot: ${JSON.stringify(f.engineRoot)}, stateRoot: ${JSON.stringify(f.stateRoot)},
				recipes: ${JSON.stringify([recipe])}, consumers: async () => [],
				checkpoint(event) { if (event === "file") process.kill(process.pid, "SIGKILL"); },
			});
		`], { stdout: "pipe", stderr: "pipe" });
		expect(await child.exited).not.toBe(0);
		expect(readFileSync(join(f.engineRoot, paths[0]!), "utf8")).toBe(after);
		expect(repairStatus(f).state).toBe("recovery-needed");
		expect((await repair("recover", f)).state).toBe("pristine");
		expect(readFileSync(join(f.engineRoot, paths[0]!), "utf8")).toBe(before);
		expect((await repair("apply", f)).state).toBe("patched");
	});

	test("revert validates every backup and refuses to overwrite foreign bytes", async () => {
		const f = fixture();
		await repair("apply", f);
		put(join(f.engineRoot, paths[1]!), "foreign");
		const snapshot = tree(f.engineRoot);
		await expect(repair("revert", f)).rejects.toThrow(/foreign/i);
		expect(tree(f.engineRoot)).toEqual(snapshot);
	});

	test("engine locator resolves omo's actual hoisted dependency, not .host", () => {
		const f = fixture();
		const omo = join(f.root, "node_modules/omo-ai");
		const engine = join(f.root, "node_modules/@code-yeongyu/senpi");
		put(join(omo, "package.json"), JSON.stringify({ name: "omo-ai", dependencies: { "@code-yeongyu/senpi": "*" } }));
		put(join(omo, "bin/omo.js"), "");
		mkdirSync(dirname(engine), { recursive: true });
		symlinkSync(f.engineRoot, engine);
		expect(locateRepairEngine(join(omo, "bin/omo.js"))).toBe(realpathSync(f.engineRoot));
		expect(() => locateRepairEngine(join(f.root, ".host/senpi/dist/index.js"))).toThrow();
	});

	test("invalid backup or journal hashes prevent every revert write", async () => {
		for (const kind of ["backup", "journal"]) {
			const f = fixture();
			await repair("apply", f);
			const state = join(f.stateRoot, sha(realpathSync(f.engineRoot)));
			const journalPath = join(state, "journal.json");
			const journal = JSON.parse(readFileSync(journalPath, "utf8"));
			if (kind === "backup") put(join(state, journal.id, "1.before"), "corrupt backup");
			else {
				journal.files[0].after = sha("unreviewed bytes");
				put(journalPath, JSON.stringify(journal));
			}
			const snapshot = tree(f.engineRoot);
			await expect(repair("revert", f)).rejects.toThrow();
			expect(tree(f.engineRoot)).toEqual(snapshot);
		}
	});

	test("rejects state directories resolving into the installation", async () => {
		const f = fixture();
		mkdirSync(f.stateRoot);
		symlinkSync(f.engineRoot, join(f.stateRoot, sha(realpathSync(f.engineRoot))));
		const snapshot = tree(f.engineRoot);
		await expect(repair("apply", f)).rejects.toThrow(/external/i);
		expect(tree(f.engineRoot)).toEqual(snapshot);
	});

	test("a pre-rename temporary file from interruption does not block recovery", async () => {
		const f = fixture();
		await expect(repair("apply", { ...f, checkpoint: (event) => {
			if (event === "file") throw new Error("stop");
		} })).rejects.toThrow("stop");
		const state = join(f.stateRoot, sha(realpathSync(f.engineRoot)));
		const journalPath = join(state, "journal.json");
		const journal = JSON.parse(readFileSync(journalPath, "utf8"));
		// Recreate the durable state at the boundary just before an atomic rename.
		journal.phase = "applying";
		put(journalPath, JSON.stringify(journal));
		put(join(f.engineRoot, "dist/one.js"), after);
		put(join(f.engineRoot, `dist/.one.js.omo-repair-${journal.id}.tmp`), before);
		expect((await repair("recover", f)).state).toBe("pristine");
		expect(readdirSync(join(f.engineRoot, "dist"))).toEqual(["one.js"]);
	});

	test("lightweight CLI status works without any dashboard modules or store writes", async () => {
		const f = fixture();
		const checkout = join(f.root, "cli");
		for (const path of ["bin/omo-mods.ts", "src/modules/repair/index.ts", "src/modules/repair/engine.ts", "src/modules/repair/types.ts"]) {
			put(join(checkout, path), readFileSync(resolve(import.meta.dir, "..", path), "utf8"));
		}
		put(join(checkout, "package.json"), '{"type":"module"}');
		put(join(checkout, "src/modules/repair/catalog.ts"), `export const RECIPES = ${JSON.stringify([recipe])};`);
		const home = join(f.root, "home");
		mkdirSync(home);
		const command = Bun.spawn(["node", join(checkout, "bin/omo-mods.ts"), "repair", "status", "--engine-root", f.engineRoot], {
			env: { ...process.env, HOME: home, OMO_CODING_AGENT_DIR: join(home, "forbidden"), SENPI_CODING_AGENT_DIR: join(home, "forbidden") },
			stdout: "pipe", stderr: "pipe",
		});
		const [code, stdout, stderr] = await Promise.all([command.exited, new Response(command.stdout).text(), new Response(command.stderr).text()]);
		expect({ code, stderr }).toEqual({ code: 0, stderr: "" });
		expect(stdout).toContain("pristine:");
		expect(readdirSync(home)).toEqual([]);
	});
});
