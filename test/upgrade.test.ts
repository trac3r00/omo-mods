import { describe, expect, test } from "bun:test";
import type { RepairStatus } from "../src/modules/repair/engine.ts";
import { classifyInstall, installCommand, parseLaunchAgent, upgradeOmo, type UpgradeDeps } from "../src/modules/repair/upgrade.ts";

function deps(overrides: Partial<UpgradeDeps> & { running?: string[][] } = {}): UpgradeDeps & { calls: string[] } {
	const calls: string[] = [];
	const running = overrides.running ?? [[]];
	let polls = 0;
	return {
		calls,
		reviewedVersions: ["5.0.0-0.beta.88", "5.0.0-0.beta.90"],
		maintainableVersions: ["5.0.0-0.beta.88", "5.0.0-0.beta.90"],
		resolveVersion: async (spec) => (spec === "latest" ? "5.0.0-0.beta.90" : spec),
		current: () => ({ version: "5.0.0-0.beta.88", prefix: "/prefix", manager: "npm" }),
		consumers: async () => running[Math.min(polls++, running.length - 1)] ?? [],
		install: async (target, version) => { calls.push(`install ${target.prefix} ${version}`); },
		apply: async (): Promise<RepairStatus> => { calls.push("apply"); return { engineRoot: "/engine", state: "patched", scope: "account-routing", changed: 34, detail: "" }; },
		wait: async () => { calls.push("wait"); },
		supervisor: async () => ({ parent: "9170 /bun /src/omocat/src/cli.ts start" }),
		pauseJob: (job) => { calls.push(`pause ${job.label}`); },
		restoreJob: (job) => { calls.push(`restore ${job.label}`); },
		stopServices: async () => { calls.push("stop"); },
		terminate: async (pids) => { calls.push(`terminate ${pids.join(",")}`); return []; },
		ownAncestry: async () => new Set([1]),
		write: () => undefined,
		...overrides,
	};
}

describe("omo-mods upgrade", () => {
	test("--allow-unreviewed preserves maintenance of installed scoped mods", async () => {
		const d = deps({
			current: () => ({ version: "5.1.45", prefix: "/prefix", manager: "npm" }),
			maintainableVersions: ["5.1.45"],
			apply: async () => { d.calls.push("apply"); return { engineRoot: "/engine", state: "patched", scope: "account-management", changed: 7, detail: "" }; },
		});
		expect(await upgradeOmo(["installed", "--allow-unreviewed"], d)).toBe(0);
		expect(d.calls).toEqual(["apply"]);
	});

	test("installed scoped mods are maintained without enrolling that release for full upgrades", async () => {
		const d = deps({
			current: () => ({ version: "5.1.45", prefix: "/prefix", manager: "npm" }),
			maintainableVersions: ["5.1.45"],
			apply: async () => { d.calls.push("apply"); return { engineRoot: "/engine", state: "patched", scope: "account-management", changed: 7, detail: "" }; },
		});
		expect(await upgradeOmo(["installed", "--when-idle"], d)).toBe(0);
		expect(d.calls).toEqual(["apply"]);
		d.calls.length = 0;
		expect(await upgradeOmo(["5.1.45"], d)).toBe(2);
		expect(d.calls).toEqual([]);
	});

	test("installs the latest tag's version into the existing prefix, then applies the repair", async () => {
		const d = deps();
		expect(await upgradeOmo([], d)).toBe(0);
		expect(d.calls).toEqual(["install /prefix 5.0.0-0.beta.90", "apply"]);
	});

	test("--when-idle re-applies the installed version's repair after the user closes OmO, closing nothing itself", async () => {
		let listened = false;
		const window = "4100 /bun /omo-ai/node_modules/@code-yeongyu/senpi/dist/bundle/cli.js";
		const waits: number[] = [];
		const d = deps({ running: [[window], [window], []], listenForKeys: () => { listened = true; return undefined; }, wait: async (ms) => { waits.push(ms); d.calls.push("wait"); } });
		expect(await upgradeOmo(["installed", "--when-idle"], d)).toBe(0);
		expect(d.calls).toEqual(["wait", "wait", "apply"]);
		expect(listened).toBe(false);
		expect(waits.every((ms) => ms >= 10_000)).toBe(true);
		await expect(upgradeOmo(["--when-idle", "--force"], deps())).rejects.toThrow("upgrade");
	});

	test("refuses a version with no reviewed recipe before installing anything", async () => {
		const d = deps();
		expect(await upgradeOmo(["5.0.0-0.beta.91"], d)).toBe(2);
		expect(d.calls).toEqual([]);
	});

	test("--allow-unreviewed installs an unreviewed latest without calling repair", async () => {
		const d = deps({ resolveVersion: async () => "5.1.29" });
		expect(await upgradeOmo(["latest", "--allow-unreviewed"], d)).toBe(0);
		expect(d.calls).toEqual(["install /prefix 5.1.29"]);
	});

	test("--allow-unreviewed does not bypass repair on a reviewed release", async () => {
		const d = deps();
		expect(await upgradeOmo(["--allow-unreviewed"], d)).toBe(0);
		expect(d.calls).toEqual(["install /prefix 5.0.0-0.beta.90", "apply"]);
	});

	test("--allow-unreviewed leaves an already installed unreviewed release untouched", async () => {
		const d = deps({ current: () => ({ version: "5.1.29", prefix: "/prefix", manager: "npm" }) });
		expect(await upgradeOmo(["installed", "--allow-unreviewed"], d)).toBe(0);
		expect(d.calls).toEqual([]);
	});

	test("--allow-unreviewed cannot be used by an automatic idle job", async () => {
		const d = deps({
			resolveVersion: async () => { throw new Error("registry must not be queried"); },
			current: () => { throw new Error("installation must not be queried"); },
		});
		await expect(upgradeOmo(["installed", "--allow-unreviewed", "--when-idle"], d)).rejects.toThrow("--when-idle");
		expect(d.calls).toEqual([]);
	});

	test("an unreviewed installed version remains refused for automatic repair", async () => {
		const d = deps({ current: () => ({ version: "5.1.29", prefix: "/prefix", manager: "npm" }) });
		expect(await upgradeOmo(["installed", "--when-idle"], d)).toBe(2);
		expect(d.calls).toEqual([]);
	});

	test.each([
		[["5.1.28", "5.1.9", "5.1.24"], "5.1.28"],
		[["5.0.0-0.beta.90", "5.0.0-0.beta.88"], "5.0.0-0.beta.90"],
		[["5.1.28-beta.2", "5.1.28", "5.1.28-beta.10"], "5.1.28"],
		[["2026.10.10-10", "2026.10.10-6"], "2026.10.10-10"],
	])("reviewed selects newest from %j without registry access", async (reviewedVersions, newest) => {
		const d = deps({
			reviewedVersions,
			resolveVersion: async () => { throw new Error("registry must not be queried"); },
		});
		expect(await upgradeOmo(["reviewed"], d)).toBe(0);
		expect(d.calls).toEqual([`install /prefix ${newest}`, "apply"]);
	});

	test("reviewed with no recipes refuses before inspecting or changing the installation", async () => {
		const d = deps({
			reviewedVersions: [],
			resolveVersion: async () => { throw new Error("registry must not be queried"); },
			current: () => { throw new Error("installation must not be queried"); },
		});
		expect(await upgradeOmo(["reviewed"], d)).toBe(2);
		expect(d.calls).toEqual([]);
	});

	test("--help returns without installed or remote version resolution", async () => {
		const d = deps({
			resolveVersion: async () => { throw new Error("registry must not be queried"); },
			current: () => { throw new Error("installation must not be queried"); },
		});
		expect(await upgradeOmo(["--help"], d)).toBe(0);
		expect(d.calls).toEqual([]);
	});

	test("unreviewed manual upgrades still wait until OmO exits", async () => {
		const d = deps({ running: [["4242 omo"], []], resolveVersion: async () => "5.1.29" });
		expect(await upgradeOmo(["--allow-unreviewed"], d)).toBe(0);
		expect(d.calls).toEqual(["wait", "install /prefix 5.1.29"]);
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

	test("reports a respawned service instead of waiting forever when its parent cannot be paused", async () => {
		const oldHost = "89898 /bun /omo-ai/cli.js --mode rpc";
		const newHost = "9176 /bun /omo-ai/cli.js --mode rpc";
		let polls = 0;
		const output: string[] = [];
		const d = deps({
			consumers: async () => {
				if (++polls > 6) throw new Error("unbounded consumer polling");
				return polls === 1 ? [oldHost] : [newHost];
			},
			write: (text) => { output.push(text); },
		});
		expect(await upgradeOmo([], d)).toBe(1);
		expect(polls).toBeLessThanOrEqual(6);
		expect(d.calls).toEqual(["stop"]);
		expect(output.join("")).toContain("9170 /bun /src/omocat/src/cli.ts start");
	});

	test("pauses a supervising job before stopping a respawned host and restores it after repair", async () => {
		const job = { label: "io.omocat.agent", plistPath: "/Users/me/Library/LaunchAgents/io.omocat.agent.plist" };
		const oldHost = "89898 /bun /omo-ai/cli.js --mode rpc";
		const newHost = "9176 /bun /omo-ai/cli.js --mode rpc";
		const output: string[] = [];
		const d = deps({
			running: [[oldHost], [newHost], []],
			supervisor: async () => ({ parent: "9170 /bun omocat start", job }),
			write: (text) => { output.push(text); },
		});
		expect(await upgradeOmo([], d)).toBe(0);
		expect(d.calls).toEqual(["pause io.omocat.agent", "stop", "stop", "install /prefix 5.0.0-0.beta.90", "apply", "restore io.omocat.agent"]);
		expect(output.join("")).toContain("Paused launchd job io.omocat.agent");
		expect(output.join("")).toContain("Restored launchd job io.omocat.agent");
	});

	test("restores the paused job when installation throws", async () => {
		const job = { label: "io.omocat.agent", plistPath: "/Users/me/Library/LaunchAgents/io.omocat.agent.plist" };
		const d = deps({
			running: [["89898 /bun /omo-ai/cli.js --mode rpc"], []],
			supervisor: async () => ({ parent: "9170 /bun omocat start", job }),
			install: async () => { throw new Error("install failed"); },
		});
		await expect(upgradeOmo([], d)).rejects.toThrow("install failed");
		expect(d.calls).toEqual(["pause io.omocat.agent", "stop", "restore io.omocat.agent"]);
	});

	test("restores the paused job when repair refuses the installation", async () => {
		const job = { label: "io.omocat.agent", plistPath: "/Users/me/Library/LaunchAgents/io.omocat.agent.plist" };
		const d = deps({
			running: [["89898 /bun /omo-ai/cli.js --mode rpc"], []],
			supervisor: async () => ({ parent: "9170 /bun omocat start", job }),
			apply: async () => ({ engineRoot: "/engine", state: "unsupported", changed: 0, detail: "x" }),
		});
		expect(await upgradeOmo([], d)).toBe(2);
		expect(d.calls.at(-1)).toBe("restore io.omocat.agent");
	});

	test("prints a manual bootstrap command when restoring a paused job fails", async () => {
		const job = { label: "io.omocat.agent", plistPath: "/Users/me/Library/LaunchAgents/io.omocat.agent.plist" };
		const output: string[] = [];
		const d = deps({
			running: [["89898 /bun /omo-ai/cli.js --mode rpc"], []],
			supervisor: async () => ({ parent: "9170 /bun omocat start", job }),
			restoreJob: () => { throw new Error("bootstrap failed"); },
			write: (text) => { output.push(text); },
		});
		await expect(upgradeOmo([], d)).rejects.toThrow("could not be restored");
		expect(output.join("")).toContain("launchctl bootstrap gui/");
		expect(output.join("")).toContain("'/Users/me/Library/LaunchAgents/io.omocat.agent.plist'");
	});

	test("a stopped service that is slow to exit gets time before the upgrade names what keeps it running", async () => {
		const host = "89898 /bun /omo-ai/cli.js --mode rpc";
		let polls = 0;
		const output: string[] = [];
		const d = deps({
			consumers: async () => {
				if (++polls > 40) throw new Error("unbounded consumer polling");
				return [host];
			},
			write: (text) => { output.push(text); },
		});
		expect(await upgradeOmo([], d)).toBe(1);
		expect(polls).toBeGreaterThan(10);
		expect(d.calls.filter((call) => call === "stop")).toHaveLength(1);
		expect(output.join("")).toContain("still running under 9170 /bun /src/omocat/src/cli.ts start");
	});

	test("--force closes open windows and services instead of waiting, then upgrades", async () => {
		const window = "4242 /bun /omo-ai/node_modules/@code-yeongyu/senpi/dist/cli-main.js";
		const service = "52968 /bun /omo-ai/node_modules/@code-yeongyu/senpi/dist/cli-main.js --mode rpc --multi-session";
		const output: string[] = [];
		const d = deps({ running: [[window, service], []], write: (text) => { output.push(text); } });
		expect(await upgradeOmo(["--force"], d)).toBe(0);
		expect(d.calls).toEqual(["stop", "terminate 4242,52968", "install /prefix 5.0.0-0.beta.90", "apply"]);
		expect(output.join("")).toContain("Force-closing 2 OmO processes");
	});

	test("pressing f while the upgrade waits force-closes the windows, and the keys are released before installing", async () => {
		const window = "4242 /bun /omo-ai/node_modules/@code-yeongyu/senpi/dist/cli-main.js";
		const log: string[] = [];
		const output: string[] = [];
		let press: ((key: string) => void) | undefined;
		const d = deps({
			running: [[window], [window], []],
			listenForKeys: (onKey) => {
				press = onKey;
				log.push("keys on");
				return () => log.push("keys off");
			},
			wait: async () => {
				log.push("wait");
				press?.("f");
			},
			terminate: async (pids) => {
				log.push(`terminate ${pids.join(",")}`);
				return [4242];
			},
			install: async () => { log.push("install"); },
			write: (text) => { output.push(text); },
		});
		expect(await upgradeOmo([], d)).toBe(0);
		expect(log).toEqual(["keys on", "wait", "terminate 4242", "keys off", "install"]);
		expect(output.join("")).toContain("Press f to force-close them now.");
		expect(output.join("")).toContain("Killed with SIGKILL: 4242.");
		// Without a terminal to read keys from, the waiting line points at the flag instead.
		const plain: string[] = [];
		await upgradeOmo([], deps({ running: [[window], []], write: (text) => { plain.push(text); } }));
		expect(plain.join("")).toContain("Rerun with --force to close them now.");
	});

	test("--force never closes the OmO session the upgrade runs in", async () => {
		const output: string[] = [];
		const d = deps({ running: [["4242 /bun /omo-ai/cli-main.js"]], ownAncestry: async () => new Set([4242, 1]), write: (text) => { output.push(text); } });
		expect(await upgradeOmo(["--force"], d)).toBe(1);
		expect(d.calls).toEqual([]);
		expect(output.join("")).toContain("cannot close the OmO session this upgrade runs in");
	});

	test("--force gives up on OmO that keeps starting again instead of killing it forever", async () => {
		let pid = 5000;
		const d = deps({ consumers: async () => [`${pid++} /bun /omo-ai/cli-main.js -r`] });
		expect(await upgradeOmo(["--force"], d)).toBe(1);
		expect(d.calls.filter((call) => call.startsWith("terminate"))).toHaveLength(3);
		expect(d.calls).not.toContain("apply");
	});

	test("with --force, a session resumed while installing is closed before the repair applies", async () => {
		const d = deps({ running: [["4242 omo"], [], ["4343 omo -r"], []] });
		expect(await upgradeOmo(["--force"], d)).toBe(0);
		expect(d.calls).toEqual(["terminate 4242", "install /prefix 5.0.0-0.beta.90", "terminate 4343", "apply"]);
	});

	test("--force and --no-wait together are refused", async () => {
		await expect(upgradeOmo(["--force", "--no-wait"], deps())).rejects.toThrow("--no-wait | --force");
	});

	test("reprints the waiting list when a running window changes", async () => {
		const output: string[] = [];
		const d = deps({
			running: [["100 omo"], ["101 omo"], []],
			write: (text) => { output.push(text); },
		});
		expect(await upgradeOmo([], d)).toBe(0);
		expect(output.filter((text) => text.startsWith("Waiting for OmO to close"))).toHaveLength(2);
		expect(output.join("")).toContain("101 omo");
	});

	test("parses launchctl output but excludes GUI apps and plists outside user LaunchAgents", () => {
		const listing = "PID\tStatus\tLabel\n9170\t1\tio.omocat.agent\n1234\t0\tapplication.com.apple.Terminal.123.123";
		const printed = "gui/501/io.omocat.agent = {\n\tpath = /Users/me/Library/LaunchAgents/io.omocat.agent.plist\n\tstate = running\n\tpid = 9170\n}";
		expect(parseLaunchAgent(9170, listing, printed, "/Users/me")).toEqual({
			label: "io.omocat.agent",
			plistPath: "/Users/me/Library/LaunchAgents/io.omocat.agent.plist",
		});
		// A job last ended by a signal lists a negative status, as io.omocat.agent does after a SIGTERM.
		expect(parseLaunchAgent(9170, listing.replace("9170\t1\t", "9170\t-15\t"), printed, "/Users/me")?.label).toBe("io.omocat.agent");
		expect(parseLaunchAgent(1234, listing, printed, "/Users/me")).toBeUndefined();
		expect(parseLaunchAgent(9170, listing, printed.replace("/Users/me/Library/LaunchAgents/", "/Library/LaunchDaemons/"), "/Users/me")).toBeUndefined();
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
