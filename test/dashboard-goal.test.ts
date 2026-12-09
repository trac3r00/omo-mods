import { afterEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { followGoalHud, goalHudPath, readGoalHud, readHud, writeHud } from "../src/modules/dashboard/hud.ts";

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });
function box(): string {
	const root = mkdtempSync(join(tmpdir(), "dashboard-goal-"));
	roots.push(root);
	return root;
}

test("HUD publishes full native objectives and accounting in milliseconds, including spillover", () => {
	const root = box();
	const path = goalHudPath(root, "session/one");
	mkdirSync(dirname(path), { recursive: true });
	const objective = "Full objective, not the footer. ".repeat(200);
	writeFileSync(join(dirname(path), "session%2Fone.objective-full.txt"), objective);
	writeFileSync(path, JSON.stringify({ version: 1, goal: {
		objective: "Full objective… [truncated; full objective: session%2Fone.objective-full.txt]",
		status: "complete", createdAt: 100, updatedAt: 123, timeUsedSeconds: 23, tokensUsed: 456,
	} }));
	writeHud(root, "pane", { statuses: { goal: "Full obj… Goal achieved (23s)" }, goal: readGoalHud(root, "session/one"), updatedAt: 124000 });
	expect(readHud(root, "pane")?.goal).toEqual({ objective, status: "complete", startedAt: 100000, updatedAt: 123000, elapsedMs: 23000, tokensUsed: 456 });

	// An old sidecar must not overwrite a new, ordinary objective.
	writeFileSync(path, JSON.stringify({ goal: { objective: "New goal", status: "active", continuationStoppedAt: 125 } }));
	expect(readGoalHud(root, "session/one")).toEqual({ objective: "New goal", status: "paused" });
	writeFileSync(path, JSON.stringify({ goal: null }));
	expect(readGoalHud(root, "session/one")).toBeUndefined();
});

test.each(["active", "complete", "blocked", "paused"])("goal reader retains native %s state without a footer", (status) => {
	const root = box();
	const path = goalHudPath(root, "s");
	mkdirSync(dirname(path), { recursive: true });
	writeFileSync(path, JSON.stringify({ goal: { objective: "Complete this objective without shortening it", status } }));
	expect(readGoalHud(root, "s")).toEqual({ objective: "Complete this objective without shortening it", status });
});

test("goal subscription observes atomic creation after registration and can be disposed", async () => {
	const root = box();
	const changed = Promise.withResolvers<void>();
	const path = goalHudPath(root, "s");
	mkdirSync(dirname(path), { recursive: true });
	const stop = followGoalHud(root, "s", () => {
		if (readGoalHud(root, "s")?.objective === "Created after subscription") changed.resolve();
	});
	try {
		writeFileSync(`${path}.new`, JSON.stringify({ goal: { objective: "Created after subscription", status: "active" } }));
		renameSync(`${path}.new`, path);
		await changed.promise;
		expect(readGoalHud(root, "s")?.status).toBe("active");
	} finally { stop(); }
}, 5_000);

test("goal subscription delivers reliably under concurrent atomic creations and stops firing after disposal", async () => {
	const root = box();
	await Promise.all(Array.from({ length: 12 }, async (_, index) => {
		const sessionId = `concurrent-${index}`;
		const path = goalHudPath(root, sessionId);
		mkdirSync(dirname(path), { recursive: true });
		const seen = Promise.withResolvers<void>();
		let calls = 0;
		const stop = followGoalHud(root, sessionId, () => {
			calls++;
			if (readGoalHud(root, sessionId)?.objective === `Goal ${index}`) seen.resolve();
		}, 50);
		try {
			writeFileSync(`${path}.new`, JSON.stringify({ goal: { objective: `Goal ${index}`, status: "active" } }));
			renameSync(`${path}.new`, path);
			await seen.promise;
			expect(readGoalHud(root, sessionId)?.objective).toBe(`Goal ${index}`);
		} finally {
			stop();
		}
		const afterStop = calls;
		writeFileSync(`${path}.next`, JSON.stringify({ goal: { objective: `After stop ${index}`, status: "complete" } }));
		renameSync(`${path}.next`, path);
		expect(calls).toBe(afterStop);
	}));
}, 5_000);
