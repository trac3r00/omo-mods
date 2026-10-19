import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeOwner } from "../src/modules/dashboard/config.ts";
import { leaveWhenOwnerGone } from "../src/modules/dashboard/teardown.ts";

const dirs: string[] = [];
function box(): string {
	const dir = mkdtempSync(join(tmpdir(), "omo-mods-teardown-"));
	dirs.push(dir);
	return dir;
}
process.on("exit", () => {
	for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

describe("pane exit watch", () => {
	test("an alive owner holds the pane open through every probe", async () => {
		const dataDir = box();
		let now = 1_000;
		writeOwner(dataDir, "w1:p1", { sessionId: "s", pid: 4242, updatedAt: now });
		const leave = leaveWhenOwnerGone({ dataDir, ownerPane: "w1:p1", now: () => now, alive: (pid) => pid === 4242, graceMs: 5_000 });
		for (let i = 0; i < 5; i++) {
			expect(await leave()).toBe(false);
			now += 60_000;
		}
	});

	test("a dead owner closes the pane after the grace, and a live rewrite cancels the countdown", async () => {
		const dataDir = box();
		let now = 1_000;
		let live = false;
		const closed: string[] = [];
		writeOwner(dataDir, "w1:p1", { sessionId: "s", pid: 4242, updatedAt: now });
		const leave = leaveWhenOwnerGone({
			dataDir, ownerPane: "w1:p1", selfPane: "w1:p5", now: () => now,
			alive: () => live, graceMs: 5_000,
			herdr: { close: async (id: string) => { closed.push(id); return true; } } as never,
		});
		expect(await leave()).toBe(false);
		now += 1_000;
		expect(await leave()).toBe(false);
		live = true;
		now += 1_000;
		expect(await leave()).toBe(false);
		live = false;
		now += 1_000;
		expect(await leave()).toBe(false);
		now += 5_000;
		expect(await leave()).toBe(true);
		expect(closed).toEqual(["w1:p5"]);
	});

	test("a pointer that stays missing counts the same after the grace", async () => {
		const dataDir = box();
		let now = 1_000;
		const leave = leaveWhenOwnerGone({ dataDir, ownerPane: "nothing-here", selfPane: "w1:p5", now: () => now, alive: () => true, graceMs: 5_000, herdr: { close: async () => true } as never });
		expect(await leave()).toBe(false);
		now += 6_000;
		expect(await leave()).toBe(true);
	});

	test("a failing probe answers keep-running, never gone", async () => {
		const dataDir = box();
		let now = 1_000;
		writeOwner(dataDir, "w1:p1", { sessionId: "s", pid: 4242, updatedAt: now });
		const leave = leaveWhenOwnerGone({
			dataDir, ownerPane: "w1:p1", now: () => now, graceMs: 1,
			alive: () => {
				throw new Error("EIO: i/o error, read");
			},
		});
		expect(await leave()).toBe(false);
		now += 60_000;
		expect(await leave()).toBe(false);
	});

	test("never closes the session's own pane", async () => {
		const dataDir = box();
		let now = 1_000;
		const closed: string[] = [];
		const leave = leaveWhenOwnerGone({
			dataDir, ownerPane: "w1:p1", selfPane: "w1:p1", now: () => now, alive: () => false, graceMs: 1,
			herdr: { close: async (id: string) => { closed.push(id); return true; } } as never,
		});
		expect(await leave()).toBe(false);
		now += 1_000;
		expect(await leave()).toBe(true);
		expect(closed).toEqual([]);
	});
});
