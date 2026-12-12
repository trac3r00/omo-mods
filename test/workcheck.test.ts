import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import handoff from "../src/modules/handoff/index.ts";

const message = (id: string, data: object) => ({ type: "message", id, message: data });
const shell = (command: string, exitCode?: number, cancelled = false) =>
	message("shell1", { role: "bashExecution", command, exitCode, cancelled, output: "PRIVATE_OUTPUT" });
const edit = message("patch1", { role: "toolResult", toolName: "apply_patch", isError: false });
const ask = (requestId: string) => ({ type: "custom", customType: "ask-user:question", data: { requestId, headers: [requestId] } });
const todos = { type: "custom", customType: "senpi.todo-state", data: { phases: [{ name: "Build", tasks: [
	{ content: "Old task", status: "completed" }, { content: "Dropped", status: "cancelled" },
	{ content: "Next task", status: "pending" }, { content: "Now task", status: "in_progress" },
] }] } };

async function run(entries: unknown[], options: { manager?: object; context?: object; args?: string } = {}) {
	let handler: ((args: string, ctx: unknown) => Promise<void>) | undefined;
	handoff({
		on() {},
		registerCommand(name: string, command: { handler: typeof handler }) {
			if (name === "workcheck") handler = command.handler;
		},
	} as never, undefined as never);
	if (!handler) throw new Error("No /workcheck command registered");
	const output: string[] = [];
	await handler(options.args ?? "", {
		sessionManager: { getSessionId: () => "local", getSessionDir: () => undefined, getBranch: async () => entries, ...options.manager },
		getContextUsage: () => options.context,
		ui: { notify: (text: string) => output.push(text) },
	});
	expect(output).toHaveLength(1);
	return output.join("");
}

test("workcheck restores only unfinished work and unsettled questions from the full current path", async () => {
	const entries = [todos, ask("answered"), ask("pending-choice"), { type: "compaction" },
		{ type: "custom", customType: "ask-user:settlement", data: { requestId: "answered" } }];
	const out = await run([ask("wrong-path")], { manager: { getFullBranch: async () => entries } });
	expect(out).toContain("pending-choice");
	expect(out).toMatch(/Now task[\s\S]*Next task/);
	expect(out).not.toMatch(/Old task|Dropped|answered|wrong-path/);
});

test("workcheck reads the session goal without replaying terminal controls", async () => {
	const dir = mkdtempSync(join(tmpdir(), "workcheck-"));
	try {
		const goals = join(dir, "extensions", "goal");
		mkdirSync(goals, { recursive: true });
		writeFileSync(join(goals, "local.json"), JSON.stringify({ goal: { status: "active", objective: "원래 목표\u001b[31m \n한 줄" } }));
		const out = await run([], { manager: { getSessionDir: () => dir }, context: { tokens: 900, contextWindow: 1000, percent: 90 } });
		expect(out).toContain("Goal (active): 원래 목표 한 줄");
		expect(out).toContain("consider /compact");
		expect(out).not.toContain("\u001b");
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("workcheck distinguishes an exit receipt from a later edit and a failed rerun", async () => {
	const passed = shell("bun test", 0);
	expect(await run([passed])).toContain("bun test · exit 0");
	expect(await run([passed, edit])).toContain("rerun");
	expect(await run([passed, { ...edit, message: { ...edit.message, isError: true } }])).not.toContain("rerun");
	const failed = await run([passed, edit, shell("bun test", 1), shell("echo ok", 0)]);
	expect(failed).toContain("bun test · exit 1");
	expect(failed).not.toMatch(/exit 0|PRIVATE_OUTPUT/);
});

test.each(["echo bun test", "bun test || true", "bun test --help", "bun test --help=true", "bun test; echo ok", "bun test | head", "bun test\ntrue"])("not evidence: %s", async command => {
	expect(await run([shell(command, 0)])).not.toContain("exit 0");
});

test("quoted test names replace earlier receipts without exposing arguments or accepting shell chains", async () => {
	const entries = [shell("bun test", 0), shell('bun test -t "login flow"', 1)];
	const out = await run(entries);
	expect(out).toContain("bun test · exit 1");
	expect(out).not.toContain("login flow");
	expect(await run([...entries, shell("bun test -t '로그인 확인' || true", 0)])).toContain("exit 1");
	expect(await run([...entries, shell('bun "test login"', 0)])).toContain("exit 1");
	expect(await run([shell("bun test -t '로그인 확인'", 1)])).toContain("exit 1");
});

test("collection-only pytest cannot hide the preceding failure", async () => {
	expect(await run([shell("pytest", 1), shell("pytest --co", 0)])).toContain("pytest · exit 1");
});

test("missing exit, cancellation and a check overlapping an edit cannot imply fresh success", async () => {
	for (const entry of [shell("bun test"), shell("bun test", 0, true)]) {
		expect(await run([shell("bun test", 0), entry])).toContain("unconfirmed");
	}
	const call = message("call1", { role: "assistant", content: [{ type: "toolCall", name: "bash", id: "t", arguments: { command: "bun test ./private.ts" } }] });
	const result = message("result1", { role: "toolResult", toolName: "bash", toolCallId: "t", details: { exitCode: 0 } });
	const out = await run([call, result]);
	expect(out).toContain("bun test · exit 0");
	expect(out).toContain("result1");
	expect(out).not.toContain("private.ts");
	expect(await run([call, edit, result])).toContain("rerun");
	expect(await run([call, { ...result, message: { ...result.message, isError: true } }])).not.toContain("exit 0");
});

test("receipt totals, cache share and live context cannot be confused with each other", async () => {
	const receipt = message("usage", { role: "assistant", usage: { input: 20, cacheRead: 80, cacheWrite: 0, output: 7 }, content: [] });
	const out = await run([receipt, { type: "compaction" }], { context: { tokens: null, contextWindow: 1000, percent: null } });
	expect(out).toContain("20 input");
	expect(out).toContain("7 output");
	expect(out).toContain("80% cache");
	expect(out).toContain("Context: unknown");
	expect(await run([], { context: { tokens: 900, contextWindow: 1000, percent: 90 } })).toContain("900/1000");
	expect(await run([])).toContain("Tokens: unknown");
});

test("empty, malformed, long and unavailable histories stay bounded without leaking exceptions", async () => {
	const out = await run([null, {}, ask("test\u001b[2J\nFake".repeat(200)), ...Array.from({ length: 40 }, (_, i) => ask("pending" + i))]);
	expect(out.length).toBeLessThan(1200);
	expect(out).not.toMatch(/\u001b|\nFake/);
	const error = await run([], { manager: { getBranch: async () => { throw new Error("PRIVATE_ERROR"); } } });
	expect(error).toContain("unavailable");
	expect(error).not.toContain("PRIVATE_ERROR");
});

test("question identifiers are data, even when they match object properties", async () => {
	for (const id of ["constructor", "__proto__"]) {
		expect(await run([ask(id)])).toContain(`Waiting (1): ${id}`);
		expect(await run([ask(id), { type: "custom", customType: "ask-user:settlement", data: { requestId: id } }])).not.toContain("Waiting");
	}
});

test("switching branches while history loads never shows a stale work list", async () => {
	let leaf = "before";
	const out = await run([], { manager: {
		getLeafId: () => leaf,
		getFullBranch: async () => { leaf = "after"; return [todos]; },
	} });
	expect(out).toContain("unavailable");
	expect(out).not.toContain("Now task");
});
