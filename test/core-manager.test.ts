import { afterEach, expect, spyOn, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hub } from "../src/hub/hub.ts";
import managerModule from "../src/modules/manager/index.ts";
import * as bundled from "../src/modules/manager/skill-import.ts";
import { changeGroups } from "../src/modules/manager/skill-groups.ts";
import { parseFrontmatter, SkillManager } from "../src/modules/manager/skills.ts";
import { MODULE_INFO, MODULE_LOADERS } from "../src/modules/registry.ts";
import { parseShortstat, slugify, WorktreeRegistry } from "../src/modules/worktrees/core.ts";
import { changeModules, enabledModules, loadModulesConfig, modulesConfigPath, readModulesConfig, writeModulesConfig } from "../src/shared/modules-config.ts";
import { posixTest } from "./platform.ts";

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });
function fixture() {
	const root = mkdtempSync(join(tmpdir(), "omo-core-manager-"));
	roots.push(root);
	const custom = join(root, "custom"), defaults = join(root, "default"), pkg = join(root, "pkg");
	const skills = new SkillManager(join(root, "agent"), root, [
		{ origin: "default", label: "default", path: defaults, writable: false },
		{ origin: "custom", label: "custom", path: custom, writable: true },
	]);
	return { root, custom, defaults, pkg, skills };
}
function skill(path: string, name: string, body = "FIXTURE_V1", extra = ""): string {
	mkdirSync(path, { recursive: true });
	const text = `---\nname: ${name}\ndescription: fixture\n${extra}---\n${body}\n`;
	writeFileSync(join(path, "SKILL.md"), text);
	return text;
}

test("skill edits, disable, trash, restore and fork preserve ownership", () => {
	const f = fixture();
	const native = join(f.defaults, "native");
	const original = skill(native, "native");
	expect(() => f.skills.save(native, original)).toThrow();
	const fork = f.skills.fork(native);
	expect(readFileSync(join(fork, "SKILL.md"), "utf8")).toBe(original);
	const path = f.skills.create("alpha", "fixture");
	const content = "---\nname: alpha\ndescription: changed\n---\nEXACT_BYTES";
	f.skills.save(path, content);
	const disabled = f.skills.setEnabled(path, false);
	expect(existsSync(path)).toBe(false);
	expect(f.skills.list().find((s) => s.name === "alpha")?.enabled).toBe(false);
	f.skills.setEnabled(disabled, true);
	const { trashId } = f.skills.remove(path);
	expect(existsSync(path)).toBe(false);
	expect(f.skills.restore(trashId)).toBe(path);
	expect(readFileSync(join(path, "SKILL.md"), "utf8")).toBe(content);
	expect(() => f.skills.create("../escape", "fixture")).toThrow();
	expect(parseFrontmatter('---\nname: x\ndescription: "a: b"\n---')).toEqual({ name: "x", description: "a: b" });
});

test("local import previews collisions and refuses silent overwrite", async () => {
	const f = fixture();
	skill(join(f.custom, "alpha"), "alpha", "USER_BYTES");
	const source = join(f.root, "source");
	skill(join(source, "skills/alpha"), "alpha");
	skill(join(source, "skills/beta"), "beta");
	expect((await f.skills.inspect(source)).map(({ name, exists }) => ({ name, exists }))).toEqual([{ name: "alpha", exists: true }, { name: "beta", exists: false }]);
	await expect(f.skills.import(source)).rejects.toThrow();
	expect(await f.skills.import(source, { names: ["beta"] })).toEqual(["beta"]);
	expect(f.skills.provenance()[join(f.custom, "beta")]?.source).toBe(source);
});

test.each([false, true])("bundled update protects user edits (%s)", (edited) => {
	const f = fixture();
	const source = join(f.pkg, "skills/alpha"), target = join(f.custom, "alpha");
	const original = skill(source, "alpha");
	expect(bundled.installBundledSkills(f.skills, f.pkg).installed).toEqual(["alpha"]);
	if (edited) writeFileSync(join(target, "SKILL.md"), `${original}USER_EDIT`);
	const latest = skill(source, "alpha", "FIXTURE_V2");
	const result = bundled.installBundledSkills(f.skills, f.pkg);
	expect(result.updated).toEqual(edited ? [] : ["alpha"]);
	expect(result.outdated).toEqual(edited ? ["alpha"] : []);
	if (edited) {
		expect(readFileSync(join(target, "SKILL.md"), "utf8")).toBe(`${original}USER_EDIT`);
		bundled.forceUpdateBundled(f.skills, "alpha", f.pkg);
	}
	expect(readFileSync(join(target, "SKILL.md"), "utf8")).toBe(latest);
	expect(f.skills.provenance()[target]?.hash).toBe(bundled.skillTreeHash(source));
	expect(bundled.installBundledSkills(f.skills, f.pkg).updated).toEqual([]);
});

test("bundled sync adopts unrecorded identical copies and reports unrecorded edits", () => {
	const f = fixture();
	skill(join(f.pkg, "skills/alpha"), "alpha");
	skill(join(f.pkg, "skills/beta"), "beta");
	skill(join(f.pkg, "skills/gamma"), "gamma");
	skill(join(f.pkg, "skills/delta"), "delta");
	skill(join(f.custom, "alpha"), "alpha");
	skill(join(f.custom, "delta"), "delta", "PRE_RENAME_BYTES");
	f.skills.recordProvenance({ [join(f.custom, "delta")]: { source: "omo-extension (bundled)", importedAt: 0 } });
	skill(join(f.custom, "beta"), "beta", "USER_BYTES");
	skill(join(f.root, "elsewhere/gamma"), "gamma", "LINKED_BYTES");
	symlinkSync(join(f.root, "elsewhere/gamma"), join(f.custom, "gamma"), "junction");
	const first = bundled.installBundledSkills(f.skills, f.pkg);
	expect([first.installed, first.updated, first.outdated]).toEqual([[], [], ["beta", "delta"]]);
	expect(bundled.outdatedBundledSkills(f.skills, f.pkg)).toEqual(["beta", "delta"]);
	expect(f.skills.provenance()[join(f.custom, "alpha")]?.hash).toBe(bundled.skillTreeHash(join(f.pkg, "skills/alpha")));
	expect(f.skills.provenance()[join(f.custom, "gamma")]).toBeUndefined();
	const latest = skill(join(f.pkg, "skills/alpha"), "alpha", "FIXTURE_V2");
	skill(join(f.pkg, "skills/gamma"), "gamma", "FIXTURE_V2");
	expect(bundled.installBundledSkills(f.skills, f.pkg).updated).toEqual(["alpha"]);
	expect(readFileSync(join(f.custom, "alpha/SKILL.md"), "utf8")).toBe(latest);
	expect(readFileSync(join(f.custom, "beta/SKILL.md"), "utf8")).toContain("USER_BYTES");
	expect(readFileSync(join(f.custom, "gamma/SKILL.md"), "utf8")).toContain("LINKED_BYTES");
});

test.each([false, true])("retirement removes only unedited bundled copies (%s)", (edited) => {
	const f = fixture();
	const source = join(f.pkg, "skills/alpha"), target = join(f.custom, "alpha");
	const original = skill(source, "alpha");
	bundled.installBundledSkills(f.skills, f.pkg);
	if (edited) writeFileSync(join(target, "SKILL.md"), `${original}USER_EDIT`);
	rmSync(source, { recursive: true });
	skill(join(f.pkg, "skills/beta"), "beta");
	const result = bundled.installBundledSkills(f.skills, f.pkg);
	expect(result.retired).toEqual(edited ? [] : ["alpha"]);
	expect(result.retained).toEqual(edited ? ["alpha"] : []);
	expect(existsSync(target)).toBe(edited);
	expect(f.skills.provenance()[target]).toBeUndefined();
});

test("a bundled skill the user disabled stays disabled across syncs", () => {
	const f = fixture();
	const source = skill(join(f.pkg, "skills/alpha"), "alpha");
	bundled.installBundledSkills(f.skills, f.pkg);
	const off = f.skills.setEnabled(join(f.custom, "alpha"), false);
	const result = bundled.installBundledSkills(f.skills, f.pkg);
	expect([result.installed, existsSync(join(f.custom, "alpha"))]).toEqual([[], false]);
	expect(readFileSync(join(off, "SKILL.md"), "utf8")).toBe(source);
	expect(f.skills.setEnabled(off, true)).toBe(join(f.custom, "alpha"));
});

function groupedPackage(pkg: string): void {
	mkdirSync(join(pkg, "skills"), { recursive: true });
	writeFileSync(join(pkg, "skills/groups.json"), JSON.stringify({ core: { skills: ["alpha"] }, operations: { skills: ["beta", "gamma", "delta"] }, productivity: { skills: ["epsilon"] } }));
	for (const name of ["alpha", "beta", "gamma", "delta", "epsilon", "zeta"]) skill(join(pkg, "skills", name), name);
}

test("skill groups park only unedited bundled copies and restore them when the group returns", () => {
	const f = fixture();
	groupedPackage(f.pkg);
	const all = ["alpha", "beta", "delta", "epsilon", "gamma", "zeta"];
	expect(bundled.installBundledSkills(f.skills, f.pkg).installed.sort()).toEqual(all);
	const edited = `${readFileSync(join(f.custom, "gamma/SKILL.md"), "utf8")}USER_EDIT`;
	writeFileSync(join(f.custom, "gamma/SKILL.md"), edited);
	f.skills.setEnabled(join(f.custom, "delta"), false);
	f.skills.setGroupChoice(["core", "productivity"]);
	const parked = bundled.installBundledSkills(f.skills, f.pkg);
	expect([parked.parked, parked.held, parked.installed]).toEqual([["beta"], ["gamma"], []]);
	const active = f.skills.list().filter((s) => s.enabled).map((s) => s.name).sort();
	expect(active).toEqual(["alpha", "epsilon", "gamma", "zeta"]);
	expect(readFileSync(join(f.custom, "gamma/SKILL.md"), "utf8")).toBe(edited);
	const latest = skill(join(f.pkg, "skills/beta"), "beta", "FIXTURE_V2");
	expect(bundled.installBundledSkills(f.skills, f.pkg)).toMatchObject({ installed: [], updated: [], parked: [], unparked: [] });
	f.skills.setGroupChoice(null);
	const back = bundled.installBundledSkills(f.skills, f.pkg);
	expect([back.unparked, back.updated, back.installed]).toEqual([["beta"], ["beta"], []]);
	expect(readFileSync(join(f.custom, "beta/SKILL.md"), "utf8")).toBe(latest);
	expect(f.skills.provenance()[join(f.custom, "beta")]?.parked).toBeUndefined();
	expect(existsSync(join(f.custom, "delta"))).toBe(false);
	expect(f.skills.list().filter((s) => s.enabled).map((s) => s.name).sort()).toEqual(all.filter((name) => name !== "delta"));
});

test("a group turned off before install never installs its skills, and a deleted parked copy reinstalls fresh", () => {
	const f = fixture();
	groupedPackage(f.pkg);
	f.skills.setGroupChoice(["core"]);
	expect(bundled.installBundledSkills(f.skills, f.pkg).installed.sort()).toEqual(["alpha", "zeta"]);
	f.skills.setGroupChoice(null);
	expect(bundled.installBundledSkills(f.skills, f.pkg).installed.sort()).toEqual(["beta", "delta", "epsilon", "gamma"]);
	f.skills.setGroupChoice(["core", "productivity", "specialized"]);
	expect(bundled.installBundledSkills(f.skills, f.pkg).parked.sort()).toEqual(["beta", "delta", "gamma"]);
	rmSync(join(f.skills.disabledDir("custom"), "beta"), { recursive: true });
	f.skills.setGroupChoice(null);
	const back = bundled.installBundledSkills(f.skills, f.pkg);
	expect([back.unparked.sort(), back.installed]).toEqual([["delta", "gamma"], ["beta"]]);
	expect(f.skills.provenance()[join(f.custom, "beta")]).toMatchObject({ source: "omo-mods (bundled)" });
});

test("skill group choices keep core and normalize the full set to the default", () => {
	expect(changeGroups(null, ["off", "specialized"])).toEqual(["core", "operations", "productivity"]);
	expect(changeGroups(["core", "operations", "productivity"], ["on", "specialized"])).toBeNull();
	expect(changeGroups(null, ["only", "Productivity"])).toEqual(["core", "productivity"]);
	expect(changeGroups(["core"], ["all"])).toBeNull();
	for (const words of [["off", "core"], ["on", "games"], ["only", "core,games"], ["off"], []]) expect(() => changeGroups(null, words)).toThrow();
	const f = fixture();
	f.skills.setGroupChoice(["core", "operations"]);
	expect(f.skills.groupChoice()).toEqual(["core", "operations"]);
	writeFileSync(join(f.root, "agent/omo-mods/manager/skill-groups.json"), "{torn");
	expect(f.skills.groupChoice()).toBeNull();
});

test("/skills groups changes the installed set at once and reports it", async () => {
	const f = fixture();
	groupedPackage(f.pkg);
	const install = bundled.installBundledSkills;
	const redirect = spyOn(bundled, "installBundledSkills").mockImplementation((manager, _packageRoot, memo) => install(manager, f.pkg, memo));
	const commands = new Map<string, { handler: (args: string, ctx: unknown) => Promise<void> }>();
	const notes: string[] = [];
	const handlers = new Map<string, (event: unknown, ctx: unknown) => unknown>();
	const ctx = { agentDir: join(f.root, "agent"), cwd: f.root, mode: "tui", hasUI: true, ui: { notify: (text: string) => notes.push(text) } };
	try {
		managerModule({
			on: (name: string, handler: (event: unknown, ctx: unknown) => unknown) => handlers.set(name, handler),
			registerCommand: (name: string, command: never) => commands.set(name, command),
		} as never, new Hub(0), () => ({ skills: f.skills }));
		const groups = (args: string) => commands.get("skills")?.handler(`groups ${args}`, ctx);
		const discovered = async () => ((await handlers.get("resources_discover")?.({}, ctx)) as { skillPaths: { path: string }[] }).skillPaths.map((p) => p.path).sort();
		await handlers.get("session_start")?.({}, ctx);
		await groups("off operations");
		expect(["beta", "gamma", "delta"].map((name) => existsSync(join(f.custom, name)))).toEqual([false, false, false]);
		expect(await discovered()).toEqual(["alpha", "epsilon", "zeta"].map((name) => join(f.custom, name)));
		expect(notes.some((note) => /beta, delta, gamma/.test(note))).toBe(true);
		expect(notes.at(-1)).toMatch(/\(operations\) off:/);
		await groups("off core");
		expect(f.skills.groupChoice()).toEqual(["core", "productivity", "specialized"]);
		await groups("all");
		expect(["beta", "gamma", "delta"].map((name) => existsSync(join(f.custom, name)))).toEqual([true, true, true]);
		expect(f.skills.groupChoice()).toBeNull();
	} finally {
		redirect.mockRestore();
	}
});

test("bundled overrides replace native names but never user-owned skills", () => {
	const f = fixture();
	const metadata = "metadata:\n  omo-mods: overrides-native\n";
	skill(join(f.defaults, "native"), "native");
	skill(join(f.custom, "owned"), "owned", "USER_BYTES");
	skill(join(f.pkg, "skills/native"), "native", "FIXTURE_OVERRIDE", metadata);
	skill(join(f.pkg, "skills/owned"), "owned", "FIXTURE_OVERRIDE", metadata);
	expect(bundled.installBundledSkills(f.skills, f.pkg).installed).toEqual(["native"]);
	expect(readFileSync(join(f.custom, "owned/SKILL.md"), "utf8")).toContain("USER_BYTES");
	const hash = bundled.skillTreeHash(join(f.pkg, "skills/native"));
	writeFileSync(join(f.pkg, "skills/native/.DS_Store"), "ignored");
	expect(bundled.skillTreeHash(join(f.pkg, "skills/native"))).toBe(hash);
});

test.each(["print", "json", "tui", "app-server"] as const)("manager lifecycle discovers newly installed paths in %s mode", async (mode) => {
	const f = fixture();
	skill(join(f.pkg, "skills/alpha"), "alpha");
	const install = bundled.installBundledSkills;
	const redirect = spyOn(bundled, "installBundledSkills").mockImplementation((manager, _packageRoot, memo) => install(manager, f.pkg, memo));
	const handlers = new Map<string, (event: unknown, ctx: unknown) => unknown>();
	try {
		managerModule({
			on: (name: string, handler: (event: unknown, ctx: unknown) => unknown) => handlers.set(name, handler),
			registerCommand: () => undefined,
		} as never, new Hub(0), () => ({ skills: f.skills }));
		const start = handlers.get("session_start"), discover = handlers.get("resources_discover");
		if (!start || !discover) throw new Error("missing lifecycle registration");
		expect(await discover({}, {})).toBeUndefined();
		await start({}, { agentDir: join(f.root, "agent"), cwd: f.root, mode, hasUI: false });
		const expected = mode !== "print" && mode !== "json";
		expect(existsSync(join(f.custom, "alpha/SKILL.md"))).toBe(expected);
		expect(await discover({}, {})).toEqual(expected ? { skillPaths: [{ path: join(f.custom, "alpha"), scope: "user" }] } : undefined);
	} finally {
		redirect.mockRestore();
	}
});

test("registry and module configuration agree and honor explicit disable precedence", () => {
	const f = fixture();
	const ids = MODULE_INFO.map((entry) => entry.id);
	expect([...ids].sort()).toEqual(Object.keys(MODULE_LOADERS).sort());
	let config = changeModules({ profile: "full", enabled: [], disabled: [] }, ["lite"], ids);
	config = changeModules(config, ["on", "worktrees"], ids);
	expect(enabledModules(ids, config, "")).toContain("worktrees");
	expect(enabledModules(ids, config, "worktrees")).not.toContain("worktrees");
	expect(enabledModules(ids, config, "")).not.toContain("chat");
	writeModulesConfig(f.root, config);
	expect(readModulesConfig(f.root)).toEqual(config);
	expect(() => changeModules(config, ["on", "invalid"], ids)).toThrow();
});

test("module on/off applies every listed id, or none when one is unknown", () => {
	const ids = MODULE_INFO.map((entry) => entry.id);
	const lite = changeModules({ profile: "full", enabled: [], disabled: [] }, ["lite"], ids);
	const off = changeModules(lite, ["off", "usage", "dashboard"], ids);
	expect(enabledModules(ids, off, "")).not.toContain("usage");
	expect(enabledModules(ids, off, "")).not.toContain("dashboard");
	const on = changeModules(off, ["on", "usage", "chat"], ids);
	expect(enabledModules(ids, on, "")).toContain("usage");
	expect(enabledModules(ids, on, "")).toContain("chat");
	expect(enabledModules(ids, on, "")).not.toContain("dashboard");
	expect(() => changeModules(lite, ["off", "usage", "nope"], ids)).toThrow(/unknown module: nope/);
	expect(() => changeModules(lite, ["off"], ids)).toThrow(/usage/);
	expect(() => changeModules(lite, ["lite", "usage"], ids)).toThrow(/usage/);
});

test("a missing modules.json means the full default; a valid hand-written one loads as written and becomes the last good copy", () => {
	const f = fixture();
	expect(loadModulesConfig(f.root)).toEqual({ config: { profile: "full", enabled: [], disabled: [] }, source: "default" });
	expect(readdirSync(f.root)).not.toContain("modules.json");
	writeFileSync(modulesConfigPath(f.root), JSON.stringify({ profile: "lite", disabled: ["usage", "retired-module"] }));
	const written = { profile: "lite" as const, enabled: [], disabled: ["usage", "retired-module"] };
	expect(loadModulesConfig(f.root)).toEqual({ config: written, source: "file" });
	const updated = changeModules(written, ["on", "chat"], ["chat", "usage"]);
	expect(writeModulesConfig(f.root, updated)).toBeUndefined();
	expect(loadModulesConfig(f.root)).toEqual({ config: updated, source: "file" });
	writeFileSync(modulesConfigPath(f.root), "{");
	expect(loadModulesConfig(f.root)).toMatchObject({ config: updated, source: "last-good" });
});

test.each([
	["truncated JSON", "{\"profile\":\"full\",\"disabled\":[\"usage\"", "is not valid JSON"],
	["an empty file", "", "is not valid JSON"],
	["a JSON array", "[]", "is not a JSON object"],
	["an unknown profile", JSON.stringify({ profile: "lit" }), "has profile \"lit\""],
	["a list that is not ids", JSON.stringify({ disabled: "usage" }), "has \"disabled\" that is not a list"],
	["a non-string id", JSON.stringify({ enabled: ["chat", 7] }), "has \"enabled\" that is not a list"],
	["an unreadable path", undefined, "cannot be read"],
])("%s in modules.json falls back to the last good copy, else to lite, and a save keeps the broken file", (_label, content, reason) => {
	const f = fixture();
	const path = modulesConfigPath(f.root);
	const corrupt = () => content === undefined ? mkdirSync(path) : writeFileSync(path, content);
	corrupt();
	const safe = loadModulesConfig(f.root);
	expect(safe).toMatchObject({ config: { profile: "lite", enabled: [], disabled: [] }, source: "safe" });
	expect(safe.problem).toContain(`${path} ${reason}`);

	const backup = writeModulesConfig(f.root, changeModules(safe.config, ["on", "chat"], ["chat"]), 1234);
	expect(backup).toBe(`${path}.broken-1234`);
	if (content === undefined) expect(readdirSync(backup as string)).toEqual([]);
	else expect(readFileSync(backup as string, "utf8")).toBe(content);
	const saved = { profile: "lite" as const, enabled: ["chat"], disabled: [] };
	expect(loadModulesConfig(f.root)).toEqual({ config: saved, source: "file" });

	rmSync(path);
	corrupt();
	expect(loadModulesConfig(f.root)).toMatchObject({ config: saved, source: "last-good", problem: expect.stringContaining(reason) });
});

posixTest("a broken last good copy still leaves lite, and a save that cannot move the broken file aside changes nothing", () => {
	const f = fixture();
	const path = modulesConfigPath(f.root);
	writeFileSync(join(f.root, "modules.last-good.json"), "not json");
	writeFileSync(path, "{oops");
	expect(loadModulesConfig(f.root)).toMatchObject({ config: { profile: "lite" }, source: "safe" });
	chmodSync(f.root, 0o500);
	try {
		expect(() => writeModulesConfig(f.root, { profile: "full", enabled: [], disabled: [] })).toThrow(/EACCES|EPERM/);
	} finally {
		chmodSync(f.root, 0o700);
	}
	expect(readFileSync(path, "utf8")).toBe("{oops");
	expect(readdirSync(f.root).filter((name) => name.startsWith("modules")).sort()).toEqual(["modules.json", "modules.last-good.json"]);
});

test("worktree registry resolves durable identities without a live Git checkout", () => {
	const f = fixture();
	const registry = new WorktreeRegistry(f.root);
	const agent = { id: "a1", task: "fixture", branch: "omo/fixture", path: "/fixture/task", repoRoot: "/fixture", baseRef: "HEAD", workspaceId: "w1", paneId: "p1", createdAt: 1_000 };
	registry.add(agent);
	for (const ref of ["1", agent.id, agent.branch]) expect(registry.resolve(ref)).toEqual(agent);
	registry.add({ ...agent, task: "updated" });
	expect(registry.list()).toHaveLength(1);
	expect(registry.resolve("1")?.task).toBe("updated");
	registry.remove(agent.id);
	expect(registry.list()).toEqual([]);
	expect(slugify("Fix The Login!!")).toBe("fix-the-login");
	expect(slugify("???")).toBe("task");
	expect(parseShortstat("2 files changed, 5 insertions(+), 1 deletion(-)")).toEqual({ files: 2, insertions: 5, deletions: 1 });
});
