import { afterEach, expect, test } from "bun:test";
import { copyFileSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { collectDoctor } from "../src/modules/doctor.ts";
import { CONTRACT } from "../src/modules/guard/contract.ts";
import { classifyInstall, installCommand, upgradeOmo, type UpgradeDeps } from "../src/modules/repair/upgrade.ts";
import { registeredCopies, setupOmoMods } from "../src/modules/setup.ts";
import { collectStatus, renderStatus } from "../src/modules/status.ts";

test("status never suggests going back to an older OmO, and a scoped recipe reads as present", () => {
	const report = (omo: Record<string, unknown>) => renderStatus({
		extension: { version: "0.8.1", root: "/repo", registered: true, otherCopies: [] }, problems: 1,
		omo: { version: "5.1.90", engine: "2026.11.30-3", tested: false, reviewed: false, accountRouting: "unsupported", repairDetail: "", ...omo } as never,
	}).join("\n");
	const scoped = report({ repair: "pristine", repairScope: "account-management" });
	expect(scoped).not.toContain("no reviewed runtime repairs");
	expect(scoped).toContain("runtime repairs pristine; re-applied automatically");
	const none = report({ repair: "unsupported" });
	expect(none).toContain("no reviewed runtime repairs for this OmO (unsupported)");
	for (const text of [scoped, none]) expect(text).not.toContain("upgrade reviewed");
	expect(scoped).toContain("full Codex/Claude account-routing repairs are not covered");
	const native = report({ repair: "pristine", repairScope: "account-management", nativeRouting: true });
	expect(native).not.toContain("account-routing repairs are not covered");
	expect(native).toContain("account routing runs through OmO's own account order");
	for (const [repair, repairDetail] of [["recovery-needed", "stop OmO; run repair recover"], ["unsupported", "Invalid repair journal"]] as const) {
		const failure = report({ repair, repairDetail });
		expect(failure).toContain(repairDetail);
		expect(failure).not.toContain("stock OmO remains usable");
	}
});
import { updateExtension } from "../src/modules/update.ts";
import { posixTest, windows } from "./platform.ts";

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

test("help aliases work without dashboard modules and unknown commands still fail", () => {
	const root = mkdtempSync(join(tmpdir(), "omo-help-"));
	roots.push(root);
	const entry = join(root, "cli.ts");
	copyFileSync(new URL("../bin/omo-mods.ts", import.meta.url), entry);
	let help: string | undefined;
	for (const args of [[], ["--help"], ["help"], ["not-a-command"]]) {
		const result = Bun.spawnSync([process.execPath, entry, ...args]);
		expect(result.stderr.toString()).toBe("");
		expect(result.exitCode).toBe(args[0] === "not-a-command" ? 1 : 0);
		help ??= result.stdout.toString();
		expect(help).toContain("omo-mods doctor");
		expect(result.stdout.toString()).toBe(help);
	}
});

function fixture() {
	const base = mkdtempSync(join(tmpdir(), "omo-core-cli-"));
	roots.push(base);
	const root = join(base, "extension"), agentDir = join(base, "agent");
	const omo = join(base, "node_modules/omo-ai");
	const engine = join(base, "node_modules/@code-yeongyu/senpi");
	for (const path of [root, agentDir, omo, engine]) mkdirSync(path, { recursive: true });
	writeFileSync(join(root, "package.json"), JSON.stringify({ name: "omo-mods", version: "0.4.1", omoMods: { testedWith: ["2026.10.10-6"] } }));
	writeFileSync(join(omo, "package.json"), JSON.stringify({ name: "omo-ai", version: "5.1.24" }));
	writeFileSync(join(engine, "package.json"), JSON.stringify({ name: "@code-yeongyu/senpi", version: "2026.10.10-6" }));
	return { root: realpathSync(root), agentDir, engine };
}

test.each([
	{ entries: [], replace: false, code: 0, calls: ["install"] },
	{ entries: ["../extension"], replace: false, code: 0, calls: [] },
	{ entries: ["npm:omo-mods@0.3.0"], replace: false, code: 3, calls: ["install"] },
	{ entries: ["npm:omo-mods@0.3.0"], replace: true, code: 0, calls: ["install", "remove"] },
])("setup resolves registrations and replacement: %j", async ({ entries, replace, code, calls }) => {
	const f = fixture();
	writeFileSync(join(f.agentDir, "settings.json"), JSON.stringify({ packages: entries }));
	const seen: string[][] = [];
	const result = await setupOmoMods(replace ? ["--replace"] : [], {
		...f, omo: async (args) => { seen.push([...args]); return 0; }, write: () => undefined,
	});
	expect(result).toBe(code);
	expect(seen.map((args) => args[0])).toEqual([...calls]);
	if (calls.some((call) => call === "install")) expect(seen[0]).toEqual(["install", f.root]);
	if (calls.some((call) => call === "remove")) expect(seen.at(-1)).toEqual(["remove", "npm:omo-mods@0.3.0"]);
	expect(registeredCopies(f.agentDir)).toEqual(entries.some((entry) => entry === "../extension") ? [f.root] : []);
});

test("setup propagates installer failure without removing another registration", async () => {
	const f = fixture();
	writeFileSync(join(f.agentDir, "settings.json"), JSON.stringify({ packages: ["npm:omo-mods"] }));
	const calls: string[][] = [];
	expect(await setupOmoMods(["--replace"], { ...f, omo: async (args) => { calls.push([...args]); return 7; }, write: () => undefined })).toBe(7);
	expect(calls).toEqual([["install", f.root]]);
});

test.each([
	{ scope: "account-routing", state: "patched", packages: true, problems: 0 },
	{ scope: "account-management", state: "patched", packages: true, problems: 0 },
	{ scope: "account-routing", state: "pristine", packages: false, problems: 2 },
] as const)("status reports data for $scope/$state", async ({ scope, state, packages, problems }) => {
	const f = fixture();
	if (packages) writeFileSync(join(f.agentDir, "settings.json"), JSON.stringify({ packages: [f.root] }));
	const report = await collectStatus({
		...f, engineRoot: () => f.engine,
		repair: (engineRoot) => ({ engineRoot, state, scope, changed: 0, detail: "" }),
		latest: async () => ({ version: "0.4.2", registry: "fixture" }),
	});
	expect(report.problems).toBe(problems);
	expect(report.extension.registered).toBe(packages);
	expect(report.latest).toEqual({ version: "0.4.2", registry: "fixture", newer: true });
	expect(report.omo).toMatchObject({ engine: "2026.10.10-6", tested: true, repair: state, repairScope: scope, accountRouting: scope === "account-management" ? "unsupported" : state });
	expect(report.omo).toMatchObject({ reviewed: true });
});

test("doctor checks the same installation through a link even when the next lookup would differ", async () => {
	const f = fixture();
	const link = join(f.root, "linked-engine");
	symlinkSync(f.engine, link, "junction");
	const bin = join(f.engine, "../../omo-ai/bin");
	mkdirSync(bin);
	writeFileSync(join(bin, "omo.js"), "");
	let next = link;
	const report = await collectDoctor({
		...f, engineRoot: () => next,
		repair: (engineRoot) => {
			next = join(f.root, "missing");
			return { engineRoot, state: "patched", scope: "account-routing", changed: 0, detail: "" };
		},
	});
	expect(report.status.omo).toMatchObject({ version: "5.1.24", reviewed: true });
	expect(report.checks.find((check) => check.id === "path:omo-bin")?.ok).toBe(true);
});

test("doctor reports a missing engine once instead of probing every contract", async () => {
	const f = fixture();
	const missing = join(f.root, "absent");
	const report = await collectDoctor({ ...f, engineRoot: () => missing,
		repair: (engineRoot) => ({ engineRoot, state: "unsupported", changed: 0, detail: "" }),
	});
	expect(report.status.omo).toMatchObject({ error: expect.stringContaining(missing) });
	expect(report.checks).toEqual([]);
});

test("status contains corrupt registration and missing engine errors", async () => {
	const f = fixture();
	writeFileSync(join(f.agentDir, "settings.json"), "{");
	const report = await collectStatus({
		...f, engineRoot: () => { throw new Error("fixture missing"); },
		repair: () => { throw new Error("must not run"); }, latest: async () => { throw new Error("offline"); },
	});
	expect(report.extension.registrationError).toBeDefined();
	expect(report.omo).toEqual({ error: "fixture missing" });
	expect(report.latest).toEqual({ error: "offline" });
	expect(report.problems).toBe(3);
});

test("doctor evaluates file contracts for an unreviewed fixture", async () => {
	const f = fixture();
	writeFileSync(join(f.engine, "package.json"), JSON.stringify({ name: "@code-yeongyu/senpi", version: "2099.1.1" }));
	writeFileSync(join(f.agentDir, "settings.json"), JSON.stringify({ packages: [f.root] }));
	const report = await collectDoctor({
		...f, engineRoot: () => f.engine,
		repair: (engineRoot) => ({ engineRoot, state: "unsupported", changed: 0, detail: "" }),
	});
	expect(report.status.omo).toMatchObject({ tested: false, reviewed: false, repair: "unsupported" });
	expect(report.checks).toHaveLength(CONTRACT.filter((item) => item.kind !== "recipe" && item.file !== undefined).length);
	expect(report.checks.every((check) => !check.ok)).toBe(true);
	expect(report.problems).toBe(report.checks.length + 1);
});

test.each([0, 1])("extension update reloads only after successful checkout update (%i)", async (code) => {
	const { root } = fixture();
	mkdirSync(join(root, ".git"));
	const calls: string[] = [];
	await updateExtension({
		root, version: () => "0.4.1",
		gitUpdate: async (path) => { calls.push(path); return { code, output: "" }; },
		reload: async () => { calls.push("reload"); }, notify: () => undefined,
	});
	expect(calls).toEqual(code === 0 ? [root, "reload"] : [root]);
});

test.each([["win32", ["update", "reload"]], ["linux", ["reload"]]] as const)("/mods update of a copy without Git on %s", async (platform, expected) => {
	const { root } = fixture();
	const calls: string[] = [];
	await updateExtension({
		root, version: () => "1.5.0",
		gitUpdate: async () => { calls.push("update"); return { code: 0, output: "" }; },
		reload: async () => { calls.push("reload"); }, notify: () => undefined,
	}, platform);
	expect(calls).toEqual([...expected]);
});

function upgrade(overrides: Partial<UpgradeDeps> = {}) {
	const calls: string[] = [];
	const deps: UpgradeDeps = {
		reviewedVersions: ["5.1.9", "5.1.24"], maintainableVersions: ["5.1.9", "5.1.24", "5.1.45"],
		resolveVersion: async (spec) => spec === "latest" ? "5.1.24" : spec,
		current: () => ({ version: "5.1.9", prefix: "/fixture", manager: "npm" }),
		consumers: async () => [],
		install: async (_target, version) => { calls.push(`install ${version}`); },
		apply: async () => { calls.push("apply"); return { engineRoot: "/fixture", state: "patched", scope: "account-routing", changed: 1, detail: "" }; },
		wait: async () => { throw new Error("unexpected wait"); },
		supervisor: async () => ({ parent: "fixture" }), pauseJob: () => { calls.push("pause"); },
		restoreJob: () => { calls.push("restore"); }, stopServices: async () => { calls.push("stop"); },
		terminate: async (pids) => { calls.push(`terminate ${pids.join(",")}`); return []; },
		ownAncestry: async () => new Set([1]), write: () => undefined, ...overrides,
	};
	return { deps, calls };
}

test.each([
	{ args: [], code: 0, calls: ["install 5.1.24", "apply"] },
	{ args: ["5.1.45"], code: 2, calls: [] },
	{ args: ["5.1.45", "--allow-unreviewed"], code: 0, calls: ["install 5.1.45"] },
	{ args: ["installed"], code: 0, calls: ["apply"] },
	{ args: ["reviewed"], code: 0, calls: ["install 5.1.24", "apply"] },
])("upgrade selects and qualifies versions: %j", async ({ args, code, calls }) => {
	const h = upgrade(args.some((arg) => arg === "reviewed") ? { resolveVersion: async () => { throw new Error("remote lookup forbidden"); } } : {});
	expect(await upgradeOmo(args, h.deps)).toBe(code);
	expect(h.calls).toEqual([...calls]);
});

test("a standalone OmO is left to its own updater, whatever was asked for", async () => {
	for (const args of [[], ["latest", "--allow-unreviewed"], ["reviewed", "--force"], ["installed", "--when-idle"]]) {
		let shown = "";
		const h = upgrade({ standalone: () => ({ command: "/fixture/omo", version: "5.1.184" }), write: (text) => { shown += text; }, resolveVersion: async () => { throw new Error("remote lookup forbidden"); } });
		expect(await upgradeOmo(args, h.deps)).toBe(2);
		expect(h.calls).toEqual([]);
		expect(shown).toContain("omo update");
	}
});

test("scoped maintenance is allowed only for the installed version", async () => {
	const h = upgrade({
		current: () => ({ version: "5.1.45", prefix: "/fixture", manager: "npm" }),
		apply: async () => { h.calls.push("apply"); return { engineRoot: "/fixture", state: "patched", scope: "account-management", changed: 1, detail: "" }; },
	});
	expect(await upgradeOmo(["installed", "--when-idle"], h.deps)).toBe(0);
	expect(h.calls).toEqual(["apply"]);
});

test.each([["--force", "--no-wait"], ["--when-idle", "--allow-unreviewed"], ["--when-idle", "--force"]])(
	"conflicting upgrade flags reject before mutation: %j", async (first, second) => {
		const h = upgrade();
		await expect(upgradeOmo([first, second], h.deps)).rejects.toThrow();
		expect(h.calls).toEqual([]);
	},
);

test("busy no-wait and force-own-session upgrades refuse mutation", async () => {
	for (const args of [["--no-wait"], ["--force"]]) {
		const h = upgrade({ consumers: async () => ["1 omo"] });
		expect(await upgradeOmo(args, h.deps)).toBe(1);
		expect(h.calls).toEqual([]);
	}
});

test.each([["works", (): void => undefined], ["fails too", (): void => { throw new Error("restore"); }]] as const)("a failed installation is what gets reported when restoring the paused supervisor %s", async (_, restored) => {
	let consumers = 0;
	const h = upgrade({
		consumers: async () => consumers++ === 0 ? ["42 omo --mode rpc"] : [],
		supervisor: async () => ({ parent: "fixture", job: { label: "fixture", plistPath: "/fixture/job.plist" } }),
		install: async () => { throw new Error("injected"); },
		restoreJob: () => { h.calls.push("restore"); restored(); },
	});
	await expect(upgradeOmo([], h.deps)).rejects.toThrow("injected");
	expect(h.calls).toEqual(["pause", "stop", "restore"]);
});

posixTest("Ctrl-C while paused supervisors are being restored still restores all of them", () => {
	const script = `
		import { upgradeOmo } from ${JSON.stringify(join(import.meta.dir, "../src/modules/repair/upgrade.ts"))};
		let asked = 0;
		await upgradeOmo([], {
			reviewedVersions: ["5.1.24"], maintainableVersions: ["5.1.24"], resolveVersion: async () => "5.1.24",
			current: () => ({ version: "5.1.9", prefix: "/fixture", manager: "npm" }),
			consumers: async () => asked++ === 0 ? ["41 omo --mode rpc", "42 omo --mode rpc"] : [],
			supervisor: async (pid) => ({ parent: "fixture", job: { label: "job" + pid, plistPath: "/fixture/job.plist" } }),
			pauseJob: () => {}, stopServices: async () => {}, install: async () => {}, write: () => {},
			apply: async () => ({ engineRoot: "/fixture", state: "patched", changed: 1, detail: "" }),
			restoreJob: (job) => { console.log(job.label); process.kill(process.pid, "SIGINT"); },
		});`;
	const child = Bun.spawnSync([process.execPath, "-e", script], { timeout: 20_000 });
	expect(child.stdout.toString().trim().split("\n")).toEqual(["job42", "job41"]);
});

test.each([
	["/fixture/install/global/node_modules/omo-ai", "bun", "/fixture"],
	["/fixture/lib/node_modules/omo-ai", "npm", "/fixture"],
] as const)("install classification preserves ownership for %s", (path, manager, prefix) => {
	const target = classifyInstall(path, "5.1.9");
	const owner = resolve(prefix);
	expect(target).toEqual({ version: "5.1.9", manager, prefix: owner });
	const command = installCommand(target, "5.1.24");
	if (!windows || manager === "bun") expect(command.command).toBe(manager);
	expect(command.args).toContain("omo-ai@5.1.24");
	if (manager === "bun") expect(command.env.BUN_INSTALL).toBe(owner);
	else expect(command.args).toContain(owner);
	expect(() => classifyInstall("/unknown/omo-ai", "1")).toThrow();
});
