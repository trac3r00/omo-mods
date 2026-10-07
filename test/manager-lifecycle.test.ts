import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hub } from "../src/hub/hub.ts";
import { SkillManager, type SkillRoot } from "../src/modules/manager/skills.ts";
import managerModule from "../src/modules/manager/index.ts";

type Handler = (event: unknown, ctx: unknown) => unknown;
const handlers = new Map<string, Handler>();

const dirs: string[] = [];
afterEach(() => {
	handlers.clear();
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

test("publishes skills installed after the reload resource scan", async () => {
	// Given: no bundled skills exist when the host takes its reload snapshot.
	const root = mkdtempSync(join(tmpdir(), "omo-mods-manager-lifecycle-"));
	dirs.push(root);
	const custom = join(root, "custom");
	const roots: SkillRoot[] = [{ origin: "custom", label: "Custom", path: custom, writable: true }];
	const skills = new SkillManager(join(root, "agent"), root, roots);
	const names = ["project-management", "software-developer", "handoff", "notion", "obsidian-vault", "optimize-omo-config"];
	expect(names.some((name) => existsSync(join(custom, name, "SKILL.md")))).toBe(false);
	const pi = {
		on: (name: string, handler: Handler) => handlers.set(name, handler),
		registerCommand: () => undefined,
	};
	managerModule(pi as never, new Hub(0), () => ({ skills }));

	// When: session_start installs them after the host's snapshot, then discovery runs.
	await handlers.get("session_start")?.({ type: "session_start", reason: "reload" }, {
		agentDir: join(root, "agent"),
		cwd: root,
		mode: "tui",
		ui: { notify: () => undefined },
	});
	const discovered = await handlers.get("resources_discover")?.({ type: "resources_discover", cwd: root, reason: "reload" }, {});

	// Then: this same reload supplies the new user-scope files to the host loader.
	expect(discovered).toEqual(expect.objectContaining({
		skillPaths: expect.arrayContaining(names.map((name) => ({ path: join(custom, name), scope: "user" }))),
	}));
	expect(names.every((name) => existsSync(join(custom, name, "SKILL.md")))).toBe(true);
});

test("app-server and RPC hosts get the bundled skills without a UI; one-shot print runs do not", async () => {
	for (const [mode, expected] of [["print", false], ["app-server", true]] as const) {
		const root = mkdtempSync(join(tmpdir(), "omo-mods-manager-mode-"));
		dirs.push(root);
		const custom = join(root, "custom");
		const skills = new SkillManager(join(root, "agent"), root, [{ origin: "custom", label: "Custom", path: custom, writable: true }]);
		const pi = { on: (name: string, handler: Handler) => handlers.set(name, handler), registerCommand: () => undefined };
		managerModule(pi as never, new Hub(0), () => ({ skills }));
		await handlers.get("session_start")?.({ type: "session_start", reason: "startup" }, {
			agentDir: join(root, "agent"),
			cwd: root,
			mode,
			hasUI: false,
			ui: { notify: () => { throw new Error("no UI to notify"); } },
		});
		expect(existsSync(join(custom, "handoff", "SKILL.md"))).toBe(expected);
	}
});
