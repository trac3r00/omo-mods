import { expect, test } from "bun:test";
import type { ExtensionAPI } from "@code-yeongyu/senpi";
import { join } from "node:path";
import { readFileSync, realpathSync } from "node:fs";
import { engineEntry } from "../src/shared/engine.ts";
import { writeJsonAtomic } from "../src/shared/data.ts";
import tx from "../src/modules/tx/index.ts";
import { useTempDir } from "./tmp.ts";

const temp = useTempDir("tx-flow-");
function fixture(config: object = {}, tools = ["request_user_input", "read"]) {
	const agentDir = temp();
	writeJsonAtomic(join(agentDir, "omo-mods", "tx.json"), config);
	const handlers = new Map<string, (event: unknown, ctx: unknown) => unknown>();
	const messages: { role: string; content: string; stopReason?: string }[] = [];
	const manager = {
		getSessionId: () => "s1", getLeafId: () => "leaf",
		getBranch: async () => messages.map(message => ({ type: "message", message })),
	};
	const ctx = { sessionManager: manager, agentDir, ui: { notify() {} }, thinkingLevel: "medium" };
	let calls = 0;
	tx({
		on: (event: string, handler: (event: unknown, ctx: unknown) => unknown) => handlers.set(event, handler),
		getCommands: () => [{ name: "skill:max-build", source: "skill" }],
		getAllTools: () => tools.map(name => ({ name })), getActiveTools: () => tools, setThinkingLevel() {},
	} as unknown as ExtensionAPI, undefined, async () => {
		calls++;
		return '{"tier":"standard","intent":"Report only"}';
	});
	return {
		messages, calls: () => calls, handlers, agentDir, manager,
		async input(text: string, attribution = "user") {
			const result = await handlers.get("input")!({ source: "interactive", attribution, text }, ctx) as { action: string; text?: string };
			messages.push({ role: "user", content: result.text ?? text });
			return result;
		},
		async settle(outcome = "completed", pendingMessages: unknown[] = []) {
			return handlers.get("agent_before_settle")?.({
				context: { contextMessages: messages, pendingMessages }, outcome, entries: [], continue: false,
			}, ctx);
		},
	};
}

test.each([
	["버튼 연결을 수정할까요?", "작업 ㄱㄱ "],
	["버튼 연결을 수정할까요?", "진행해"],
	["진행할까요?", "ㄱㄱ"],
	["Shall I fix the button?", "go ahead"],
	["Would you like me to implement the fix?", "proceed"],
	["원인은 연결 누락입니다. 버튼 연결을 수정할까요?", "진행해"],
	["The handler is never bound.\nShall I fix it?", "go ahead"],
])("resume one TX proposal without a second classifier or report brief: %s → %s", async (proposal, reply) => {
	const f = fixture();
	await f.input("TX 저장 버튼 오류를 조사해줘");
	f.messages.push({ role: "assistant", content: proposal });
	const next = await f.input(reply);
	expect(next.action).toBe("transform");
	expect(next.text).toContain('flow="resume"');
	expect(next.text).not.toContain("Report only");
	expect(f.calls()).toBe(1);
});

test.each([
	"작업을 완료했습니다.", "작업을 취소했습니다.", "조사 중입니다.", "이제 수정하겠습니다.",
	"버튼이 어디에 있나요?", "어떤 방법으로 진행할까요?", "수정할까요? 취소할까요?", "원인이 이 버튼이 맞나요? 수정할까요?", "A 또는 B를 적용할까요?",
	"All done.", "Should I fix the button or wait?", "수정하지 않겠습니다. 진행할까요?",
	"배포를 진행할까요?",
])("a status or unresolved choice is not an open TX proposal: %s", async content => {
	const f = fixture();
	await f.input("TX 저장 버튼 오류를 조사해줘");
	f.messages.push({ role: "assistant", content });
	const next = await f.input("진행해");
	expect(f.calls()).toBe(1);
	expect(next.action).toBe("continue");
});

test.each([
	{ content: "완료했습니다." },
	{ content: "" },
	{ content: "진행할까요?", stopReason: "aborted" },
])("a superseded TX proposal cannot be revived: %j", async last => {
	const f = fixture();
	await f.input("TX 저장 버튼 오류를 조사해줘");
	f.messages.push({ role: "assistant", content: "수정할까요?" }, { role: "assistant", ...last });
	expect((await f.input("ㄱㄱ")).action).toBe("continue");
	expect(f.calls()).toBe(1);
});

test("a TX proposal cannot cross a branch switch during the read", async () => {
	const f = fixture();
	await f.input("TX 저장 버튼 오류를 조사해줘");
	f.messages.push({ role: "assistant", content: "수정할까요?" });
	const read = f.manager.getBranch;
	f.manager.getBranch = async () => {
		f.manager.getLeafId = () => "other";
		return read();
	};
	expect((await f.input("ㄱㄱ")).action).toBe("continue");
	expect(f.calls()).toBe(1);
});

test("a proposal conflicting with report-only TX cannot start work", async () => {
	const f = fixture();
	await f.input("TX 보고만 해줘");
	f.messages.push({ role: "assistant", content: "버튼 연결을 수정할까요?" });
	expect((await f.input("ㄱㄱ")).action).toBe("continue");
	expect(f.calls()).toBe(1);
});

test("native Senpi dispatch admits one corrective entry for a promise with no execution", async () => {
	const f = fixture({ thinking: false });
	const host = await import(engineEntry(realpathSync(join(import.meta.dir, "../.host/senpi"))));
	const handlers = new Map(Array.from(f.handlers, ([k, v]) => [k, [v]]));
	const extension = { path: "tx", handlers, sourceInfo: { source: "local" }, tools: new Map() };
	const runner = new host.ExtensionRunner([extension], host.createExtensionRuntime(), f.agentDir, f.manager, new host.ModelRegistry({}));
	const noop = () => undefined;
	runner.bindCore({ getActiveTools: () => ["read"] }, {
		getAgentDir: () => f.agentDir, isProjectTrusted: () => true, isIdle: () => false, getSignal: noop,
		getModel: noop, getServiceTier: noop, sessionSettings: runner.createContext().sessionSettings,
	});
	const input = await runner.emitInput("TX 저장 오류를 수정해줘", undefined, "interactive", undefined, "u1", "user");
	expect(input.action).toBe("transform");
	f.messages.push({ role: "user", content: input.text }, { role: "assistant", content: "이제 수정하겠습니다." });
	const settle = () => runner.emitBoundary({ type: "agent_before_settle", outcome: "completed" }, (entries: unknown[]) => ({
		contextMessages: f.messages, pendingMessages: [], contextEntries: [], llmMessages: [], canContinue: entries.length > 0,
	}));
	expect(await settle()).toMatchObject({ continue: true, entries: [{ type: "custom_message" }] });
	expect(await settle()).toMatchObject({ continue: false, entries: [] });
});

test("an unrelated answer, an agent, or history disabled cannot supply a go-ahead", async () => {
	for (const [config, sender] of [[{ context: "off" }, "user"], [{}, "agent"]] as const) {
		const f = fixture(config);
		await f.input("TX 오류 분석해줘");
		f.messages.push({ role: "assistant", content: "진행할까요?" });
		expect((await f.input("작업 ㄱㄱ", sender)).action).toBe("continue");
	}
});

test("view and tool policy resolve separately; an unavailable question tool cannot trigger a new turn", async () => {
	const f = fixture({ view: "outside", tools: "minimal" }, ["read"]);
	await f.input("TX 저장 오류 조사해줘");
	const last = JSON.parse(readFileSync(join(f.agentDir, "omo-mods/tx/last.json"), "utf8"));
	expect(last.policy).toEqual({ view: "outside", tools: "minimal", flow: "advise" });
	f.messages.push({ role: "assistant", content: "구현할까요?" });
	expect(await f.settle()).toBeUndefined();
});

test("environment overrides local view and tools without changing the user's request", async () => {
	const oldView = process.env.OMO_TX_VIEW, oldTools = process.env.OMO_TX_TOOLS;
	try {
		process.env.OMO_TX_VIEW = "both";
		process.env.OMO_TX_TOOLS = "discover";
		const f = fixture({ view: "inside", tools: "minimal" });
		const result = await f.input("TX 버튼을 고쳐줘");
		expect(result.text?.startsWith("버튼을 고쳐줘\n")).toBe(true);
		const last = JSON.parse(readFileSync(join(f.agentDir, "omo-mods/tx/last.json"), "utf8"));
		expect(last.policy).toMatchObject({ view: "both", tools: "discover", question: "request_user_input" });
	} finally {
		if (oldView === undefined) delete process.env.OMO_TX_VIEW; else process.env.OMO_TX_VIEW = oldView;
		if (oldTools === undefined) delete process.env.OMO_TX_TOOLS; else process.env.OMO_TX_TOOLS = oldTools;
	}
});

test("a user cancellation disarms the pending TX boundary", async () => {
	const f = fixture();
	await f.input("TX 버튼 구현해줘");
	f.messages.push({ role: "assistant", content: "구현할까요?" });
	await f.handlers.get("session_abort")?.({}, {});
	expect(await f.settle()).toBeUndefined();
});

test.each(["수정하고 검증했습니다.", "배포 권한을 부여한 뒤 진행할까요?", "삭제를 진행할까요?"])("no corrective turn after a result or permission request: %s", async content => {
	const f = fixture();
	await f.input("TX 버튼을 수정해줘");
	f.messages.push({ role: "assistant", content });
	expect(await f.settle()).toBeUndefined();
});

test.each(["다른 작업 설명해줘", "아니요", "그만", "TX 없이 답해"])("a new turn breaks implicit TX continuation: %s", async text => {
	const f = fixture();
	await f.input("TX 오류 조사해줘");
	await f.input(text);
	f.messages.push({ role: "assistant", content: "진행할까요?" });
	expect((await f.input("작업 ㄱㄱ")).action).toBe("continue");
});

test("unfinished implementation gets one boundary correction; abort, input and final results do not", async () => {
	const f = fixture();
	await f.input("TX 저장 버튼 오류 고쳐줘");
	f.messages.push({ role: "assistant", content: "원인을 찾았습니다. 이대로 진행할까요?" });
	expect(await f.settle("aborted")).toBeUndefined();
	expect(await f.settle("completed", [{}])).toBeUndefined();
	expect(await f.settle()).toMatchObject({ continue: true, entries: [{ type: "custom_message", display: false }] });
	expect(await f.settle()).toBeUndefined();
});

test("a research decision uses the available question tool, not permission to edit", async () => {
	const f = fixture();
	await f.input("TX 저장 버튼 원인 조사해줘");
	f.messages.push({ role: "assistant", content: "원인은 연결 누락입니다. 수정할까요?" });
	expect(await f.settle()).toMatchObject({ entries: [{ content: expect.stringContaining("request_user_input") }] });
});

test.each(["TX 분석만 해줘", "TX 보고만 해줘", "TX report only, do not edit"])("no extra turn when the requested deliverable is just a report: %s", async request => {
	const f = fixture();
	await f.input(request);
	f.messages.push({ role: "assistant", content: "진행할까요?" });
	expect(await f.settle()).toBeUndefined();
});
