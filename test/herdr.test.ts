import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chooseDirection, Herdr, inHerdr, ManagedPane, shellLine, splitRatio } from "../src/shared/herdr.ts";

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
