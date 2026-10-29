import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { registeredCopies, setupOmoMods, type SetupDeps } from "../src/modules/setup.ts";

function sandbox(): { readonly path: string; [Symbol.dispose](): void } {
	const path = realpathSync(mkdtempSync(join(tmpdir(), "omo-setup-")));
	return { path, [Symbol.dispose]: () => rmSync(path, { recursive: true, force: true }) };
}
function copy(base: string, name: string, packageName = "omo-mods"): string {
	const root = join(base, name);
	mkdirSync(root, { recursive: true });
	writeFileSync(join(root, "package.json"), JSON.stringify({ name: packageName }));
	return root;
}
function deps(base: string, root: string, packages: unknown[]): SetupDeps & { calls: string[]; out: string[] } {
	const agentDir = join(base, "agent");
	mkdirSync(agentDir, { recursive: true });
	writeFileSync(join(agentDir, "settings.json"), JSON.stringify({ packages }));
	const calls: string[] = [];
	const out: string[] = [];
	return { calls, out, root, agentDir, omo: async (args) => { calls.push(args.join(" ")); return 0; }, write: (text) => out.push(text) };
}

describe("omo-mods setup", () => {
	test("registers the installed copy with omo install when OmO does not know it yet", async () => {
		using box = sandbox();
		const root = copy(box.path, "global/node_modules/omo-mods");
		const d = deps(box.path, root, ["npm:unrelated"]);
		expect(await setupOmoMods([], d)).toBe(0);
		expect(d.calls).toEqual([`install ${root}`]);
	});

	test("does nothing when the same copy is already registered by a relative path", async () => {
		using box = sandbox();
		const root = copy(box.path, "global/node_modules/omo-mods");
		const d = deps(box.path, root, ["../global/node_modules/omo-mods"]);
		expect(await setupOmoMods([], d)).toBe(0);
		expect(d.calls).toEqual([]);
	});

	test("registers, then reports a second copy that would load twice", async () => {
		using box = sandbox();
		const root = copy(box.path, "global/node_modules/omo-mods");
		const checkout = copy(box.path, "Developer/omo-mods");
		const other = copy(box.path, "Developer/other-package", "other-package");
		const d = deps(box.path, root, [checkout, { source: other }]);
		expect(await setupOmoMods([], d)).toBe(3);
		expect(d.calls).toEqual([`install ${root}`]);
		expect(d.out.join("")).toContain(`omo remove ${checkout}`);
		expect(d.out.join("")).not.toContain(other);
	});

	test("propagates a failed omo install without claiming success", async () => {
		using box = sandbox();
		const root = copy(box.path, "global/node_modules/omo-mods");
		const d = deps(box.path, root, []);
		d.omo = async () => 2;
		expect(await setupOmoMods([], d)).toBe(2);
		expect(d.out.join("")).not.toContain("Registered");
	});

	test("prints usage and exits 0 for --help without touching OmO", async () => {
		using box = sandbox();
		const d = deps(box.path, box.path, []);
		expect(await setupOmoMods(["--help"], d)).toBe(0);
		expect(d.calls).toEqual([]);
		expect(d.out.join("")).toContain("omo-mods setup");
	});

	test("treats a missing settings file as nothing registered", () => {
		using box = sandbox();
		expect(registeredCopies(join(box.path, "no-agent-dir"))).toEqual([]);
	});

	test("ignores registry and git sources when scanning for copies", () => {
		using box = sandbox();
		const d = deps(box.path, box.path, ["npm:omo-mods", "git:github.com/x/omo-mods"]);
		expect(registeredCopies(d.agentDir)).toEqual([]);
	});

	test("replaces npm registrations rather than loading two copies", async () => {
		using box = sandbox();
		const root = copy(box.path, "checkout");
		const d = deps(box.path, root, ["npm:omo-mods@0.7.0", "npm:unrelated"]);
		expect(await setupOmoMods(["--replace"], d)).toBe(0);
		expect(d.calls).toEqual([`install ${root}`, "remove npm:omo-mods@0.7.0"]);
	});

	test("reports registry copies when replacement was not requested", async () => {
		using box = sandbox();
		const root = copy(box.path, "checkout");
		const d = deps(box.path, root, [{ source: "npm:omo-mods" }]);
		expect(await setupOmoMods([], d)).toBe(3);
	});
});
