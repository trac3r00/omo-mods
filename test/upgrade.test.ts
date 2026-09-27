import { describe, expect, test } from "bun:test";
import type { RepairStatus } from "../src/modules/repair/engine.ts";
import { classifyInstall, installCommand, upgradeOmo, type UpgradeDeps } from "../src/modules/repair/upgrade.ts";

function deps(overrides: Partial<UpgradeDeps> & { running?: string[][] } = {}): UpgradeDeps & { calls: string[] } {
	const calls: string[] = [];
	const running = overrides.running ?? [[]];
	let polls = 0;
	return {
		calls,
		reviewedVersions: ["5.0.0-0.beta.88", "5.0.0-0.beta.90"],
		resolveVersion: async (spec) => (spec === "latest" ? "5.0.0-0.beta.90" : spec),
		current: () => ({ version: "5.0.0-0.beta.88", prefix: "/prefix", manager: "npm" }),
		consumers: async () => running[Math.min(polls++, running.length - 1)] ?? [],
		install: async (target, version) => { calls.push(`install ${target.prefix} ${version}`); },
		apply: async (): Promise<RepairStatus> => { calls.push("apply"); return { engineRoot: "/engine", state: "patched", changed: 34, detail: "" }; },
		wait: async () => { calls.push("wait"); },
		stopServices: async () => { calls.push("stop"); },
		write: () => undefined,
		...overrides,
	};
}

describe("omo-extension upgrade", () => {
	test("installs the latest tag's version into the existing prefix, then applies the repair", async () => {
		const d = deps();
		expect(await upgradeOmo([], d)).toBe(0);
		expect(d.calls).toEqual(["install /prefix 5.0.0-0.beta.90", "apply"]);
	});

	test("refuses a version with no reviewed recipe before installing anything", async () => {
		const d = deps();
		expect(await upgradeOmo(["5.0.0-0.beta.91"], d)).toBe(2);
		expect(d.calls).toEqual([]);
	});

	test("waits until OmO has exited before touching the installation", async () => {
		const d = deps({ running: [["1 omo"], ["1 omo"], []] });
		expect(await upgradeOmo([], d)).toBe(0);
		expect(d.calls).toEqual(["wait", "wait", "install /prefix 5.0.0-0.beta.90", "apply"]);
	});

	test("background services left after every window closed are stopped, then the upgrade continues", async () => {
		const service = "52964 /bun /omo-ai/node_modules/@code-yeongyu/senpi/dist/cli-main.js --internal-rpc-host-supervisor --socket x";
		const lsp = "5895 /bun /omo-ai/plugin/runtime/lsp-daemon/dist/cli.js daemon";
		const d = deps({ running: [[service, lsp], []], stopServices: async (lines) => { d.calls.push(`stop ${lines.length}`); } });
		expect(await upgradeOmo([], d)).toBe(0);
		expect(d.calls).toEqual(["stop 2", "install /prefix 5.0.0-0.beta.90", "apply"]);
	});

	test("while an OmO window is open nothing is stopped; the upgrade waits for the window", async () => {
		const window = "4242 /bun /omo-ai/node_modules/@code-yeongyu/senpi/dist/cli-main.js";
		const service = "52968 /bun /omo-ai/node_modules/@code-yeongyu/senpi/dist/cli-main.js --mode rpc --multi-session --listen unix:///x";
		const d = deps({ running: [[window, service], []], stopServices: async () => { d.calls.push("stop"); } });
		expect(await upgradeOmo([], d)).toBe(0);
		expect(d.calls).toEqual(["wait", "install /prefix 5.0.0-0.beta.90", "apply"]);
	});

	test("--no-wait fails instead of waiting while OmO runs", async () => {
		const d = deps({ running: [["1 omo"]] });
		expect(await upgradeOmo(["--no-wait"], d)).toBe(1);
		expect(d.calls).toEqual([]);
	});

	test("an installation already on the target version is only repaired", async () => {
		const d = deps({ current: () => ({ version: "5.0.0-0.beta.90", prefix: "/prefix", manager: "npm" }) });
		expect(await upgradeOmo([], d)).toBe(0);
		expect(d.calls).toEqual(["apply"]);
	});

	test("a repair that does not end patched is a failure", async () => {
		const d = deps({ apply: async () => ({ engineRoot: "/engine", state: "unsupported", changed: 0, detail: "x" }) });
		expect(await upgradeOmo([], d)).toBe(2);
	});

	test("a bun-managed install is upgraded with bun into the same BUN_INSTALL", async () => {
		const targets: string[] = [];
		const d = deps({
			current: () => ({ version: "5.0.0-0.beta.88", prefix: "/home/.bun", manager: "bun" }),
			install: async (target, version) => { targets.push(`${target.manager} ${target.prefix} ${version}`); },
		});
		expect(await upgradeOmo([], d)).toBe(0);
		expect(targets).toEqual(["bun /home/.bun 5.0.0-0.beta.90"]);
	});
});

describe("install layout", () => {
	test("bun's global directory is a bun install rooted at BUN_INSTALL", () => {
		expect(classifyInstall("/Users/me/.bun/install/global/node_modules/omo-ai", "5.0.0")).toEqual({ version: "5.0.0", prefix: "/Users/me/.bun", manager: "bun" });
	});

	test("npm's global lib directory is an npm install rooted at its prefix", () => {
		expect(classifyInstall("/Users/me/.local/lib/node_modules/omo-ai", "5.0.0")).toEqual({ version: "5.0.0", prefix: "/Users/me/.local", manager: "npm" });
	});

	test("anything else is refused rather than guessed", () => {
		expect(() => classifyInstall("/opt/tools/omo-ai", "5.0.0")).toThrow(/neither a global bun nor a global npm install/);
	});

	test("each manager gets its own install command and bun is pointed at the owning BUN_INSTALL", () => {
		const bun = installCommand({ version: "5.0.0", prefix: "/nonexistent/.bun", manager: "bun" }, "5.0.1");
		expect([bun.command, ...bun.args]).toEqual(["bun", "add", "--global", "omo-ai@5.0.1"]);
		expect(bun.env.BUN_INSTALL).toBe("/nonexistent/.bun");
		const npm = installCommand({ version: "5.0.0", prefix: "/p", manager: "npm" }, "5.0.1");
		expect([npm.command, ...npm.args]).toEqual(["npm", "install", "--global", "--prefix", "/p", "--no-audit", "--no-fund", "omo-ai@5.0.1"]);
	});
});
