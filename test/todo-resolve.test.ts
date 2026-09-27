import { describe, expect, test } from "bun:test";
import { fixTodoInput, latestTodos, resolveReference } from "../src/modules/todo/resolve.ts";

describe("todo reference fix", () => {
	test("near misses seen in real sessions resolve to the task OmO itself suggested", () => {
		expect(resolveReference("Verify normal desktop launch and backend startup", ["Verify normal desktop launch and backend", "Exercise terminal settings CLI and RPC"])).toBe("Verify normal desktop launch and backend");
		expect(resolveReference("Exercise Connect and Sign Out in-app", ["Exercise Connect and Sign Out in app", "Run final checks"])).toBe("Exercise Connect and Sign Out in app");
		expect(resolveReference("Implement source-control disconnect controls", ["Implement Source Control disconnect controls", "Add source control settings page"])).toBe("Implement Source Control disconnect controls");
		expect(resolveReference("Run full check.", ["Run full check", "Run full check after layout changes"])).toBe("Run full check");
	});

	test("anything that could mean a different task is left for OmO to reject", () => {
		expect(resolveReference("Run independent final code and visual review", ["Complete independent five-lane review", "Write final report"])).toBeUndefined();
		expect(resolveReference("Run full check", ["Run full check after sizing", "Run full check after layout changes"])).toBeUndefined();
		expect(resolveReference("Deliver final report with evidence", ["Fix provider sign out", "Verify restart"])).toBeUndefined();
		expect(resolveReference("Exact task", ["Exact task"])).toBeUndefined();
		expect(resolveReference("tiny", ["tiny task here", "other"])).toBeUndefined();
	});

	test("input is rewritten in place for task and phase, from the latest list on the branch", () => {
		const entries = [
			{ type: "custom", customType: "senpi.todo-state", data: { phases: [{ name: "Old", tasks: [{ content: "stale", status: "pending" }] }] } },
			{ type: "message", message: { role: "toolResult", toolName: "todo", details: { phases: [{ name: "Verification", tasks: [{ content: "Run full check after layout changes", status: "pending" }] }] } } },
		];
		const phases = latestTodos(entries);
		expect(phases.map((p) => p.name)).toEqual(["Verification"]);
		const input: Record<string, unknown> = { op: "done", task: "run full check after layout changes and sizing" };
		expect(fixTodoInput(input, phases)).toEqual([{ field: "task", from: "run full check after layout changes and sizing", to: "Run full check after layout changes" }]);
		expect(input.task).toBe("Run full check after layout changes");
		const phaseInput: Record<string, unknown> = { op: "done", phase: "verification phase" };
		fixTodoInput(phaseInput, phases);
		expect(phaseInput.phase).toBe("Verification");
	});
});
