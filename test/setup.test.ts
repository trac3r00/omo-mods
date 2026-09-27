import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { registeredCopies, setupOmoExtension, type SetupDeps } from "../src/modules/setup.ts";

function sandbox(): { readonly path: string; [Symbol.dispose](): void } {
	const path = realpathSync(mkdtempSync(join(tmpdir(), "omo-setup-")));
	return { path, [Symbol.dispose]: () => rmSync(path, { recursive: true, force: true }) };
}
function copy(base: string, name: string, packageName = "omo-extension"): string {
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

describe("omo-extension setup", () => {
	test("registers the installed copy with omo install when OmO does not know it yet", async () => {
		using box = sandbox();
		const root = copy(box.path, "global/node_modules/omo-extension");
		const d = deps(box.path, root, ["npm:unrelated"]);
		expect(await setupOmoExtension([], d)).toBe(0);
		expect(d.calls).toEqual([`install ${root}`]);
	});

	test("does nothing when the same copy is already registered by a relative path", async () => {
		using box = sandbox();
		const root = copy(box.path, "global/node_modules/omo-extension");
		const d = deps(box.path, root, ["../global/node_modules/omo-extension"]);
		expect(await setupOmoExtension([], d)).toBe(0);
		expect(d.calls).toEqual([]);
	});

	test("registers, then reports a second copy that would load twice", async () => {
		using box = sandbox();
		const root = copy(box.path, "global/node_modules/omo-extension");
		const checkout = copy(box.path, "Developer/omo-extension");
		const other = copy(box.path, "Developer/other-package", "other-package");
		const d = deps(box.path, root, [checkout, { source: other }]);
		expect(await setupOmoExtension([], d)).toBe(3);
		expect(d.calls).toEqual([`install ${root}`]);
		expect(d.out.join("")).toContain(`omo remove ${checkout}`);
		expect(d.out.join("")).not.toContain(other);
	});

	test("propagates a failed omo install without claiming success", async () => {
		using box = sandbox();
		const root = copy(box.path, "global/node_modules/omo-extension");
		const d = deps(box.path, root, []);
		d.omo = async () => 2;
		expect(await setupOmoExtension([], d)).toBe(2);
		expect(d.out.join("")).not.toContain("Registered");
	});

	test("prints usage and exits 0 for --help without touching OmO", async () => {
		using box = sandbox();
		const d = deps(box.path, box.path, []);
		expect(await setupOmoExtension(["--help"], d)).toBe(0);
		expect(d.calls).toEqual([]);
		expect(d.out.join("")).toContain("omo-extension setup");
	});

	test("treats a missing settings file as nothing registered", () => {
		using box = sandbox();
		expect(registeredCopies(join(box.path, "no-agent-dir"))).toEqual([]);
	});

	test("ignores registry and git sources when scanning for copies", () => {
		using box = sandbox();
		const d = deps(box.path, box.path, ["npm:omo-extension", "git:github.com/x/omo-extension"]);
		expect(registeredCopies(d.agentDir)).toEqual([]);
	});
});
