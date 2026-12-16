import { expect, test } from "bun:test";
import { detectTx, explicitSkills } from "../src/modules/tx/detect.ts";
import { composeMessage, parseRoute, ruleRoute, type SkillInfo } from "../src/modules/tx/route.ts";
import txModule, { pickModel, routeRequest } from "../src/modules/tx/index.ts";

const SKILLS: SkillInfo[] = [
	{ name: "max-build", description: "Build and verify a finished deliverable end to end." },
	{ name: "max-qa", description: "QA products. Modes: dft, loe, preflight." },
	{ name: "finish-pr", description: "Commit scoped work, open a PR; cleanup mode removes worktrees." },
	{ name: "notes", description: "Look up Notion or Obsidian notes." },
	{ name: "ultrawork", description: "The binding ultrawork directive." },
];

test.each([
	["TX 로그인 버그 고쳐줘", "로그인 버그 고쳐줘"],
	["로그인 버그 고쳐줘 TX", "로그인 버그 고쳐줘"],
	["please TX: add search to the docs page", "please add search to the docs page"],
	["TX QA this release TX", "QA this release"],
])("TX in %p arms and is stripped", (text, request) => {
	expect(detectTx(text)?.request).toBe(request);
});

test.each([
	"fix the tx retry in the payment worker",
	"rename TX_ID to TRANSACTION_ID",
	"read TXT records for the domain",
	"the `TX` constant is wrong",
	"```ts\nconst TX = 1;\n```\nwhy does this fail?",
	"see https://example.com/TX/docs for details",
	"open src/TX/index.ts",
	"TX 쓰지 마, 그냥 답만 해줘",
	"TX 없이 해줘",
	"don't use TX here",
	"answer without TX please",
	"no TX, just explain",
])("TX stays off for %p", (text) => {
	expect(detectTx(text)).toBeUndefined();
});

test("a message that is only TX has nothing to route", () => {
	expect(detectTx("TX")?.request).toBe("");
});

test("leading skill tokens the user typed are kept as explicit", () => {
	expect(explicitSkills("$max-qa dft check the signup flow")).toEqual(["max-qa"]);
	expect(explicitSkills("/skill:notes find the onboarding page")).toEqual(["notes"]);
	expect(explicitSkills("check the $max-qa skill")).toEqual([]);
});

test("rules pick specific intents before the build catch-all and size the tier", () => {
	expect(ruleRoute("이 PR 마무리하고 커밋해줘", SKILLS)).toMatchObject({ skill: "finish-pr", tier: "standard", via: "rules" });
	expect(ruleRoute("워크트리 정리해줘", SKILLS)).toMatchObject({ skill: "finish-pr", mode: "cleanup" });
	expect(ruleRoute("결제 모듈 전체를 새 아키텍처로 마이그레이션해줘", SKILLS)).toMatchObject({ skill: "max-build", tier: "heavy" });
	expect(ruleRoute("이 함수 뭐 하는 거야?", SKILLS)).toMatchObject({ skill: null, tier: "quick" });
	expect(ruleRoute("노션에서 온보딩 문서 찾아줘", [...SKILLS].filter((s) => s.name !== "notes")).skill).not.toBe("notes");
});

test("model replies are validated against the installed skills", () => {
	expect(parseRoute('```json\n{"skill":"max-qa","mode":"dft","tier":"standard","reason":"journey QA"}\n```', SKILLS))
		.toMatchObject({ skill: "max-qa", mode: "dft", tier: "standard", via: "model" });
	expect(parseRoute('{"skill":"rm-rf","mode":"x","tier":"quick"}', SKILLS)).toMatchObject({ skill: null, mode: null, tier: "quick" });
	expect(parseRoute('{"skill":"max-qa","mode":"dft; drop","tier":"standard"}', SKILLS)?.mode).toBeNull();
	expect(parseRoute('{"skill":"max-qa","tier":"extreme"}', SKILLS)).toBeUndefined();
	expect(parseRoute("not json", SKILLS)).toBeUndefined();
});

test("the composed message leads with skill tokens and loads ultrawork only for heavy work", () => {
	const heavy = composeMessage("rewrite auth", { skill: "max-build", mode: null, tier: "heavy", reason: "", via: "model" }, []);
	expect(heavy.startsWith("$ultrawork $max-build rewrite auth\n")).toBe(true);
	const quick = composeMessage("what is this?", { skill: null, mode: null, tier: "quick", reason: "", via: "rules" }, []);
	expect(quick.startsWith("what is this?\n")).toBe(true);
	expect(quick).not.toContain("$ultrawork");
	const moded = composeMessage("check signup", { skill: "max-qa", mode: "dft", tier: "standard", reason: "", via: "model" }, []);
	expect(moded.startsWith("$max-qa dft check signup\n")).toBe(true);
	const explicit = composeMessage("$notes find it", { skill: "notes", mode: null, tier: "quick", reason: "", via: "explicit" }, ["notes"]);
	expect(explicit.startsWith("$notes find it\n")).toBe(true);
});

test("routing falls back to rules when the classifier fails or answers garbage", async () => {
	expect(await routeRequest("테스트가 너무 느려", SKILLS, async () => { throw new Error("offline"); })).toMatchObject({ via: "rules" });
	expect(await routeRequest("QA this release", SKILLS, async () => "I think max-qa")).toMatchObject({ skill: "max-qa", via: "rules" });
	expect(await routeRequest("$notes onboarding", SKILLS, async () => '{"skill":"max-build","tier":"heavy"}')).toMatchObject({ skill: "notes", via: "explicit" });
});

function fakePi() {
	const handlers = new Map<string, (event: any, ctx: any) => unknown>();
	const thinking: string[] = [];
	const notes: string[] = [];
	const pi = {
		on: (event: string, handler: (event: any, ctx: any) => unknown) => handlers.set(event, handler),
		getCommands: () => SKILLS.map((s) => ({ name: `skill:${s.name}`, description: s.description, source: "skill" })).concat([{ name: "mods", description: "x", source: "extension" } as any]),
		setThinkingLevel: (level: string) => thinking.push(level),
	};
	const ctx = { agentDir: "/nonexistent-agent-dir", thinkingLevel: "medium", ui: { notify: (text: string) => notes.push(text) } };
	return { pi, ctx, handlers, thinking, notes };
}

test("the input hook rewrites a TX message, raises thinking for heavy work and restores it after the turn", async () => {
	const { pi, ctx, handlers, thinking, notes } = fakePi();
	const prompts: string[] = [];
	txModule(pi as any, undefined, async (prompt) => { prompts.push(prompt); return '{"skill":"max-build","mode":null,"tier":"heavy","reason":"new module"}'; });
	const result = await handlers.get("input")!({ text: "TX 결제 모듈 새로 설계해서 만들어줘", source: "interactive", attribution: "user" }, ctx) as { action: string; text: string };
	expect(result.action).toBe("transform");
	expect(result.text.startsWith("$ultrawork $max-build 결제 모듈 새로 설계해서 만들어줘\n")).toBe(true);
	expect(prompts[0]).toContain("- max-build:");
	expect(prompts[0]).not.toContain("- mods:");
	expect(thinking).toEqual(["high"]);
	expect(notes[0]).toBe("TX → max-build · heavy · model");
	await handlers.get("agent_end")!({}, ctx);
	expect(thinking).toEqual(["high", "medium"]);
});

test("the input hook leaves other messages and non-user sources alone", async () => {
	const { pi, ctx, handlers, thinking } = fakePi();
	let calls = 0;
	txModule(pi as any, undefined, async () => { calls++; return undefined; });
	const input = handlers.get("input")!;
	expect(await input({ text: "fix the tx bug", source: "interactive", attribution: "user" }, ctx)).toEqual({ action: "continue" });
	expect(await input({ text: "TX build it", source: "extension", attribution: "agent" }, ctx)).toEqual({ action: "continue" });
	expect(await input({ text: "TX build it", source: "rpc", attribution: "agent" }, ctx)).toEqual({ action: "continue" });
	expect(await input({ text: "/mods TX", source: "interactive", attribution: "user" }, ctx)).toEqual({ action: "continue" });
	expect(calls).toBe(0);
	expect(thinking).toEqual([]);
});

test("the classifier stays on the session's provider so a subscription session never moves to a paid API", () => {
	const m = (provider: string, id: string) => ({ provider, id }) as any;
	const session = m("cpa", "claude-opus-5-5");
	const registry = (models: any[]) => ({ getAvailable: () => models });
	expect(pickModel({ model: session, modelRegistry: registry([m("anthropic", "claude-haiku-5"), m("cpa", "claude-haiku-5")]) as any })).toMatchObject({ provider: "cpa", id: "claude-haiku-5" });
	expect(pickModel({ model: session, modelRegistry: registry([m("anthropic", "claude-haiku-5"), session]) as any })).toBe(session);
	expect(pickModel({ model: session, modelRegistry: registry([m("openai", "gpt-mini"), session]) as any }, "openai/gpt-mini")).toMatchObject({ provider: "openai" });
});
