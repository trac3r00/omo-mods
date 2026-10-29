import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer, type Server } from "node:net";
import { chooseDirection, Herdr, inHerdr, ManagedPane, shellLine, socketCall, socketRunner, splitRatio } from "../src/shared/herdr.ts";

const dirs: string[] = [];
afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function fakeHerdr(
	rect: { width: number; height: number },
	alive: Set<string> = new Set(),
	options: { selfPane?: string; dropRuns?: number; nextId?: { value: number } } = {},
) {
	const calls: string[][] = [];
	const next = options.nextId ?? { value: 7 };
	let dropRuns = options.dropRuns ?? 0;
	const running = new Map<string, string[]>();
	const run = async (args: string[]): Promise<string> => {
		calls.push(args);
		const [group, verb] = args;
		if (group === "pane" && verb === "layout") return JSON.stringify({ result: { layout: { panes: [{ pane_id: options.selfPane ?? "w1:p1", rect }] } } });
		if (group === "pane" && verb === "split") {
			const id = `w1:p${next.value++}`;
			alive.add(id);
			return JSON.stringify({ result: { pane: { pane_id: id } } });
		}
		if (group === "pane" && verb === "run") {
			if (dropRuns > 0) dropRuns--;
			else running.set(args[2] ?? "", (args[3] ?? "").split(" "));
			return "{}";
		}
		if (group === "pane" && verb === "process-info") {
			const argv = running.get(args[3] ?? "");
			return JSON.stringify({ result: { process_info: { foreground_processes: argv ? [{ argv }] : [{ argv: ["-zsh"] }] } } });
		}
		if (group === "pane" && verb === "get") return JSON.stringify({ result: { pane: alive.has(args[2] ?? "") ? { pane_id: args[2] } : null } });
		return "{}";
	};
	const herdr = new Herdr(run, options.selfPane ?? "w1:p1", { startAttempts: 3, startPollMs: 0, wait: async () => undefined });
	return { herdr, calls, alive };
}

describe("split direction", () => {
	test("wide panes split to the right, tall or square panes split down", () => {
		expect(chooseDirection({ width: 334, height: 89 })).toBe("right");
		expect(chooseDirection({ width: 120, height: 60 })).toBe("right");
		expect(chooseDirection({ width: 100, height: 60 })).toBe("down");
		expect(chooseDirection({ width: 80, height: 70 })).toBe("down");
	});

	test("strips stay compact and bounded; side views keep a fixed share", () => {
		expect(splitRatio("down", "strip", { width: 100, height: 90 })).toBe(0.12);
		expect(splitRatio("down", "strip", { width: 100, height: 30 })).toBe(0.3);
		expect(splitRatio("right", "strip", { width: 334, height: 89 })).toBe(0.18);
		expect(splitRatio("right", "side", { width: 334, height: 89 })).toBe(0.36);
	});

	test("only inside Herdr with a known pane", () => {
		expect(inHerdr({ HERDR_ENV: "1", HERDR_PANE_ID: "w1:p1" })).toBe(true);
		expect(inHerdr({ HERDR_ENV: "1" })).toBe(false);
		expect(inHerdr({})).toBe(false);
	});

	test("quotes command lines safely", () => {
		expect(shellLine(["/usr/bin/node", "/a b/bin.ts", "timer", "--watch"])).toBe("/usr/bin/node '/a b/bin.ts' timer --watch");
		expect(shellLine(["it's"])).toBe("'it'\\''s'");
	});
});

describe("Herdr client", () => {
	test("splits beside its own pane in the direction its shape suggests, then names and starts it", async () => {
		const { herdr, calls } = fakeHerdr({ width: 90, height: 60 });
		const result = await herdr.split({ title: "OmO Timer", command: ["node", "bin.ts", "timer", "--watch"], size: "strip" });
		expect(result).toEqual({ paneId: "w1:p7", direction: "down" });
		expect(calls).toContainEqual(["pane", "layout", "--pane", "w1:p1"]);
		expect(calls).toContainEqual(["pane", "split", "--pane", "w1:p1", "--direction", "down", "--ratio", "0.85", "--no-focus"]);
		expect(calls).toContainEqual(["pane", "rename", "w1:p7", "OmO Timer"]);
		expect(calls).toContainEqual(["pane", "run", "w1:p7", "node bin.ts timer --watch"]);
	});

	test("a managed pane is reused while alive and re-created after the user closes it", async () => {
		const dir = mkdtempSync(join(tmpdir(), "omo-mods-herdr-"));
		dirs.push(dir);
		const { herdr, calls, alive } = fakeHerdr({ width: 300, height: 80 });
		const pane = new ManagedPane(herdr, join(dir, "pane.json"));
		const spec = { title: "OmO Activity", command: ["x"], size: "side" as const };
		expect(await pane.ensure(spec)).toEqual({ paneId: "w1:p7", created: true });
		expect(await pane.ensure(spec)).toEqual({ paneId: "w1:p7", created: false });
		alive.clear();
		expect(await pane.ensure(spec)).toEqual({ paneId: "w1:p8", created: true });
		expect(calls.filter((c) => c[1] === "split")).toHaveLength(2);
		expect(await pane.close()).toBe(true);
		expect(await pane.close()).toBe(false);
	});

	test("a command dropped by a fresh pane is sent again, and a pane that never starts it is an error", async () => {
		const retried = fakeHerdr({ width: 300, height: 80 }, new Set(), { dropRuns: 1 });
		await retried.herdr.split({ title: "OmO Activity", command: ["bun", "bin.ts", "activity", "--watch"], size: "side" });
		expect(retried.calls.filter((c) => c[1] === "run")).toHaveLength(2);

		const dead = fakeHerdr({ width: 300, height: 80 }, new Set(), { dropRuns: 5 });
		await expect(dead.herdr.split({ title: "OmO Activity", command: ["bun", "bin.ts", "activity", "--watch"], size: "side" })).rejects.toThrow("did not start");
	});

	test("managed panes can be split one after another while their commands start together, and a failed start surfaces on its own promise", async () => {
		const dir = mkdtempSync(join(tmpdir(), "omo-mods-herdr-"));
		dirs.push(dir);
		const { herdr, calls } = fakeHerdr({ width: 300, height: 80 }, new Set(), { dropRuns: 5 });
		const spec = { title: "OmO Clock", command: ["bun", "bin.ts", "dashboard", "clock"], size: "side" as const };
		const first = await new ManagedPane(herdr, join(dir, "a.json")).ensureLaunching(spec);
		const second = await new ManagedPane(herdr, join(dir, "b.json")).ensureLaunching({ ...spec, from: first.paneId });
		// Both splits are made before either start was confirmed: the second does not wait for the first.
		expect(calls.filter((c) => c[1] === "split")).toHaveLength(2);
		expect(second.created).toBe(true);
		await expect(Promise.all([first.started, second.started])).rejects.toThrow("did not start");
		const reused = await new ManagedPane(herdr, join(dir, "a.json")).ensureLaunching(spec);
		expect(reused).toMatchObject({ paneId: first.paneId, created: false });
		await reused.started;
	});

	test("a closing session's signal ends a pending start wait at once instead of polling on", async () => {
		const session = new AbortController();
		const calls: string[][] = [];
		const herdr = new Herdr(async (args) => {
			calls.push(args);
			if (args[1] === "process-info") session.abort();
			return JSON.stringify({ result: { process_info: { foreground_processes: [] } } });
		}, "w1:p1", { signal: session.signal });
		await expect(herdr.started("w1:p7", "bin.ts")).rejects.toThrow();
		expect(calls.filter((c) => c[1] === "process-info")).toHaveLength(1);
	});

	test("a prompt Herdr refuses as agent_not_ready is typed into the pane; other errors still fail", async () => {
		const calls: string[][] = [];
		const refusing = new Herdr(async (args) => {
			calls.push(args);
			if (args[0] === "agent") throw new Error('Command failed: herdr agent prompt\n{"error":{"code":"agent_not_ready"}}');
			return "{}";
		}, "w1:p1");
		await refusing.promptAgent("w1:p9", "/usage");
		expect(calls.slice(1)).toEqual([["pane", "send-text", "w1:p9", "/usage"], ["pane", "send-keys", "w1:p9", "enter"]]);

		const unregistered: string[][] = [];
		await new Herdr(async (args) => {
			unregistered.push(args);
			if (args[0] === "agent") throw new Error('{"error":{"code":"agent_not_found"}}');
			return "{}";
		}, "w1:p1").promptAgent("w2:p1", "hi");
		expect(unregistered.slice(1)).toEqual([["pane", "send-text", "w2:p1", "hi"], ["pane", "send-keys", "w2:p1", "enter"]]);

		const broken = new Herdr(async () => {
			throw new Error("pane_not_found");
		}, "w1:p1");
		await expect(broken.promptAgent("w1:p9", "hi")).rejects.toThrow("pane_not_found");
	});

	test("sessions in different panes keep separate managed panes in one state file", async () => {
		const dir = mkdtempSync(join(tmpdir(), "omo-mods-herdr-"));
		dirs.push(dir);
		const statePath = join(dir, "pane.json");
		const alive = new Set<string>();
		const nextId = { value: 7 };
		const a = fakeHerdr({ width: 300, height: 80 }, alive, { selfPane: "w1:p1", nextId });
		const b = fakeHerdr({ width: 300, height: 80 }, alive, { selfPane: "w2:p1", nextId });
		const spec = { title: "OmO Activity", command: ["bun", "bin.ts", "activity", "--watch"], size: "side" as const };
		const first = await new ManagedPane(a.herdr, statePath).ensure(spec);
		const second = await new ManagedPane(b.herdr, statePath).ensure(spec);
		expect(first.created && second.created).toBe(true);
		expect(first.paneId).not.toBe(second.paneId);
		expect(await new ManagedPane(b.herdr, statePath).close()).toBe(true);
		expect(await new ManagedPane(a.herdr, statePath).ensure(spec)).toEqual({ paneId: first.paneId, created: false });
	});
});

describe("pane calls over the API socket", () => {
	const servers: Server[] = [];
	afterEach(async () => {
		for (const server of servers.splice(0)) await new Promise<void>((resolve) => server.close(() => resolve()));
	});

	/** A Herdr socket that answers each method from `replies` (undefined: an error reply) and records the requests. */
	async function fakeSocket(replies: Record<string, unknown>): Promise<{ path: string; requests: Array<{ method: string; params: unknown }> }> {
		const dir = mkdtempSync(join(tmpdir(), "herdr-sock-"));
		dirs.push(dir);
		const path = join(dir, "api.sock");
		const requests: Array<{ method: string; params: unknown }> = [];
		const server = createServer((socket) => {
			let buffer = "";
			socket.on("data", (chunk) => {
				buffer += chunk.toString();
				if (!buffer.includes("\n")) return;
				const request = JSON.parse(buffer.slice(0, buffer.indexOf("\n"))) as { id: string; method: string; params: unknown };
				requests.push({ method: request.method, params: request.params });
				const result = replies[request.method];
				socket.end(`${JSON.stringify(result === undefined ? { id: request.id, error: { code: "failed", message: "no" } } : { id: request.id, result })}\n`);
			});
		});
		servers.push(server);
		await new Promise<void>((resolve) => server.listen(path, resolve));
		return { path, requests };
	}

	test("maps exactly the pane-opening command lines and leaves the rest to the CLI", () => {
		expect(socketCall(["pane", "layout", "--pane", "w1:p1"])).toEqual({ method: "pane.layout", params: { pane_id: "w1:p1" }, mutates: false });
		expect(socketCall(["pane", "split", "--pane", "w1:p1", "--direction", "down", "--ratio", "0.18", "--no-focus"])).toEqual({
			method: "pane.split", params: { target_pane_id: "w1:p1", direction: "down", ratio: 0.18, focus: false }, mutates: true,
		});
		expect(socketCall(["pane", "run", "w1:p2", "bun x.ts"])).toEqual({ method: "pane.send_input", params: { pane_id: "w1:p2", text: "bun x.ts", keys: ["enter"] }, mutates: true });
		expect(socketCall(["pane", "rename", "w1:p2", "OmO HUD"])?.method).toBe("pane.rename");
		expect(socketCall(["pane", "list"])).toBeUndefined();
		expect(socketCall(["pane", "split", "--pane", "w1:p1", "--direction", "up", "--ratio", "0.5", "--no-focus"])).toBeUndefined();
		expect(socketCall(["tab", "close", "w1:t2"])).toBeUndefined();
	});

	test("answers over the socket in the CLI's reply shape and only falls back for reads", async () => {
		const { path, requests } = await fakeSocket({ "pane.get": { type: "pane_info", pane: { pane_id: "w1:p2" } } });
		const cli: string[][] = [];
		const run = socketRunner(path, async (args) => {
			cli.push(args);
			return JSON.stringify({ result: { from: "cli" } });
		});
		expect(JSON.parse(await run(["pane", "get", "w1:p2"]))).toEqual({ result: { type: "pane_info", pane: { pane_id: "w1:p2" } } });
		expect(JSON.parse(await run(["pane", "layout", "--pane", "w1:p2"]))).toEqual({ result: { from: "cli" } });
		await expect(run(["pane", "split", "--pane", "w1:p2", "--direction", "right", "--ratio", "0.3", "--no-focus"])).rejects.toThrow("API socket");
		expect(JSON.parse(await run(["pane", "list"]))).toEqual({ result: { from: "cli" } });
		expect(requests.map((request) => request.method)).toEqual(["pane.get", "pane.layout", "pane.split"]);
		expect(cli).toEqual([["pane", "layout", "--pane", "w1:p2"], ["pane", "list"]]);
	});
});


describe("pane commands under Herdr.app", () => {
	function recorder() {
		const runs: string[] = [];
		const run = async (args: string[]): Promise<string> => {
			if (args[0] === "pane" && args[1] === "run") runs.push(args[3] ?? "");
			if (args[0] === "pane" && args[1] === "process-info") return JSON.stringify({ result: { process_info: { foreground_processes: [{ pid: 1, argv: ["bun", "dashboard"] }] } } });
			return JSON.stringify({ result: {} });
		};
		return { runs, run };
	}

	test("start from the session's own directory, since a new Herdr.app pane starts in its space's folder", async () => {
		const { runs, run } = recorder();
		await new Herdr(run, "t8", { core: true, wait: async () => undefined }).relaunch("t9", ["bun", "dashboard"]);
		expect(runs).toEqual([`cd ${shellLine([process.cwd()])} && bun dashboard`]);
	});

	test("run unchanged in terminal herdr", async () => {
		const { runs, run } = recorder();
		await new Herdr(run, "w1:p1", { core: false, wait: async () => undefined }).relaunch("w1:p2", ["bun", "dashboard"]);
		expect(runs).toEqual(["bun dashboard"]);
	});
});
