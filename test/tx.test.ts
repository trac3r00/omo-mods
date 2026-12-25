import { expect, test } from "bun:test";
import { fileURLToPath } from "node:url";
import { detectTx, explicitSkills, findTxSpans } from "../src/modules/tx/detect.ts";
import { withTxHighlight } from "../src/modules/tx/highlight.ts";
import { composeMessage, parseRoute, ruleRoute, type SkillInfo, type TxCatalog, type TxRoute } from "../src/modules/tx/route.ts";
import txModule, { categoriesFrom, connectorsFrom, routeRequest, routerModels } from "../src/modules/tx/index.ts";

const SKILLS: SkillInfo[] = [
	{ name: "max-build", description: "Build and verify a finished deliverable end to end." },
	{ name: "max-qa", description: "QA products. Modes: dft, loe, preflight." },
	{ name: "finish-pr", description: "Commit scoped work, open a PR; cleanup mode removes worktrees." },
	{ name: "notes", description: "Look up Notion or Obsidian notes." },
	{ name: "ultrawork", description: "The binding ultrawork directive." },
];
const TOOLS = [
	{ name: "read", description: "Read a file", exposure: "direct" },
	{ name: "task", description: "Spawn a child.\n- category routes to the category worker. Available categories:\n  - quick: Trivial tasks\n  - deep: Deep lane for one goal\n  - visual-engineering: UI work" },
	{ name: "mcp__notion__search", description: "Search Notion", namespace: { name: "mcp__notion", description: "Notion workspace" }, exposure: "search" },
	{ name: "mcp__notion__fetch", description: "Fetch a page", namespace: { name: "mcp__notion", description: "Notion workspace" }, exposure: "search" },
	{ name: "media_ocr", description: "OCR an image", exposure: "search", searchGroup: "media" },
	{ name: "mcp_context7_query-docs", description: "Query library docs", exposure: "direct" },
	{ name: "mcp_context7_resolve-library-id", description: "Resolve a library", exposure: "direct" },
	{ name: "mcp_list_resources", description: "List MCP resources", exposure: "direct" },
];
const CATALOG: TxCatalog = { skills: SKILLS, categories: categoriesFrom(TOOLS), connectors: connectorsFrom(TOOLS) };
const route = (r: Partial<TxRoute>): TxRoute => ({ intent: "", skills: [], tier: "standard", delegation: [], connectors: [], reason: "", via: "model", ...r });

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

test("categories come from the task tool and connectors group MCP servers and deferred tools, not core tools", () => {
	expect(CATALOG.categories.map((c) => c.name)).toEqual(["quick", "deep", "visual-engineering"]);
	expect(CATALOG.connectors.map((c) => c.name)).toEqual(["mcp__notion", "media", "mcp_context7"]);
	expect(CATALOG.connectors[2]!.description).toBe("tools: mcp_context7_query-docs, mcp_context7_resolve-library-id");
	expect(CATALOG.connectors[0]!.description).toBe("Notion workspace tools: mcp__notion__search, mcp__notion__fetch");
});

test("rules pick specific intents before the build catch-all and size the tier", () => {
	expect(ruleRoute("이 PR 마무리하고 커밋해줘", CATALOG)).toMatchObject({ skills: [{ name: "finish-pr" }], tier: "standard", via: "rules" });
	const everyday = { skills: ["max-build", "max-qa", "finish-pr", "reorient", "init"].map((name) => ({ name, description: "" })) };
	for (const [said, skill] of [
		["로그인 오류 고쳐줘 full send", "finish-pr"], ["Fix the login redirect. Full stop.", "finish-pr"], ["babysit #42", "finish-pr"], ["modernize the stale login branch", "finish-pr"], ["take over Kim's branch", "finish-pr"], ["catch up the old login branch", "finish-pr"],
		["council this PR", "max-qa"], ["이 변경 sol loop 돌려줘", "max-qa"], ["catch me up", "reorient"],
		["write a verify skill for this repo", "init"], ["이 저장소 verify 스킬 만들어줘", "init"], ["Implement and verify the parser", "max-build"],
		["로그인 오류 고쳐줘 full stop", "finish-pr"], ["Full stop: fix the login redirect", "finish-pr"],
		["Add a full stop to the build error message", "max-build"], ["Fix the trailing full stop in the error message", "max-build"], ["Build a site for the city council", "max-build"],
	] as const) expect([said, ruleRoute(said, everyday).skills[0]?.name]).toEqual([said, skill]);
	expect(ruleRoute("워크트리 정리해줘", CATALOG)).toMatchObject({ skills: [{ name: "finish-pr", mode: "cleanup" }] });
	expect(ruleRoute("결제 모듈 전체를 새 아키텍처로 마이그레이션해줘", CATALOG)).toMatchObject({ skills: [{ name: "max-build" }], tier: "heavy" });
	expect(ruleRoute("이 함수 뭐 하는 거야?", CATALOG)).toMatchObject({ skills: [], tier: "quick" });
	expect(ruleRoute("노션에서 온보딩 문서 찾아줘", { skills: SKILLS.filter((s) => s.name !== "notes") }).skills).toEqual([]);
});

test("a model brief is validated against what is installed", () => {
	const parsed = parseRoute(JSON.stringify({
		intent: "  Ship journey QA for signup  ",
		skills: [{ name: "max-qa", mode: "dft" }, { name: "rm-rf", mode: null }, { name: "ultrawork" }, "notes", { name: "max-qa", mode: "loe" }, { name: "max-build", mode: "x; drop" }],
		tier: "standard",
		delegation: [{ part: "drive signup in the browser", category: "visual-engineering", parallel: true }, { part: "x", category: "made-up" }, { part: "", category: "quick" }],
		connectors: ["mcp__notion", "mcp__evil", "mcp__notion"],
		reason: "journey QA",
	}), CATALOG);
	expect(parsed).toEqual({
		intent: "Ship journey QA for signup",
		excluded: ["ultrawork"],
		skills: [{ name: "max-qa", mode: "dft" }, { name: "notes", mode: null }, { name: "max-build", mode: null }],
		tier: "standard",
		delegation: [{ part: "drive signup in the browser", category: "visual-engineering", parallel: true }],
		connectors: ["mcp__notion"],
		reason: "journey QA",
		via: "model",
	});
	expect(parseRoute('{"skills":[],"tier":"quick","delegation":[{"part":"a","category":"quick"}]}', CATALOG)?.delegation).toEqual([]);
	expect(parseRoute('{"skills":[],"tier":"extreme"}', CATALOG)).toBeUndefined();
	expect(parseRoute("not json", CATALOG)).toBeUndefined();
});

test("heavy work keeps domain skills and loads ultrawork only when typed", () => {
	const heavy = composeMessage("rewrite auth", route({ tier: "heavy", intent: "Rewrite auth", skills: [{ name: "max-build", mode: null }, { name: "max-qa", mode: "dft" }], delegation: [{ part: "UI flow", category: "visual-engineering", parallel: true }], connectors: ["mcp__notion"] }), []);
	expect(heavy.startsWith("$max-build $max-qa dft rewrite auth\n")).toBe(true);
	expect(heavy).not.toContain("$ultrawork");
	const typed = composeMessage("$ultrawork fix the parser", route({ tier: "heavy" }), ["ultrawork"]);
	expect(typed.split("\n")[0]).toBe("$ultrawork fix the parser");
	expect(heavy).toContain("Intent: Rewrite auth");
	expect(heavy).toContain("- UI flow -> category visual-engineering, parallel");
	expect(heavy).toContain("Connectors to use: mcp__notion");
	const quick = composeMessage("what is this?", route({ tier: "quick", via: "rules" }), []);
	expect(quick.startsWith("what is this?\n")).toBe(true);
	expect(quick).not.toContain("$ultrawork");
	expect(quick).not.toContain("Routing brief");
	const explicit = composeMessage("$notes find it", route({ tier: "quick", skills: [{ name: "notes", mode: null }], via: "explicit" }), ["notes"]);
	expect(explicit.startsWith("$notes find it\n")).toBe(true);
});

test("only heavy delivery points at the packaged compute script", () => {
	const script = fileURLToPath(new URL("../skills/orchestrations/scripts/compute.mjs", import.meta.url));
	const compose = (tier: TxRoute["tier"], flow: "deliver" | "resume" | "advise" | "answer" | "plan") =>
		composeMessage("run the suite", route({ tier }), [], { flow, view: "auto", tools: "auto" });
	for (const flow of ["deliver", "resume"] as const) expect(compose("heavy", flow)).toContain(`node "${script}" run `);
	for (const flow of ["advise", "answer", "plan"] as const) expect(compose("heavy", flow)).not.toContain("compute.mjs");
	for (const tier of ["quick", "standard"] as const) expect(compose(tier, "deliver")).not.toContain("compute.mjs");
});

test("explicit skills scope the classifier without dropping the user's task or delegation options", async () => {
	let sent = "";
	const request = "$ultrawork $notes audit the migration";
	const result = await routeRequest(request, CATALOG, async prompt => {
		sent = prompt;
		return JSON.stringify({ tier: "heavy", skills: ["max-build"], delegation: [{ part: "trace", category: "deep" }] });
	});
	expect(sent).not.toContain(SKILLS[0]!.description);
	expect(sent).toContain(SKILLS.find(s => s.name === "notes")!.description);
	expect(sent).toContain(JSON.stringify(request));
	expect(sent).toContain("deep: Deep lane");
	expect(result.delegation).toHaveLength(1);
	const body = composeMessage(request, result, explicitSkills(request));
	expect(body.split("\n")[0]).toBe(request);
	expect(body).not.toContain("$max-build");
});

test("routing falls back to rules when the classifier fails, and a skill the user named wins", async () => {
	expect(await routeRequest("테스트가 너무 느려", CATALOG, async () => { throw new Error("offline"); })).toMatchObject({ via: "rules" });
	expect(await routeRequest("QA this release", CATALOG, async () => "I think max-qa")).toMatchObject({ skills: [{ name: "max-qa" }], via: "rules" });
	expect(await routeRequest("$notes onboarding", CATALOG, async () => '{"skills":[{"name":"max-build"}],"tier":"heavy","intent":"find onboarding"}'))
		.toMatchObject({ skills: [{ name: "notes", mode: null }], tier: "heavy", intent: "find onboarding", via: "explicit" });
});

const m = (provider: string, id: string) => ({ provider, id }) as any;
const ids = (models: any[]) => models.map((x) => `${x.provider}/${x.id}`);

test("router models: same family fast model first, then other fast ones on that provider, then the session model; never another provider", () => {
	const session = m("cpa", "claude-opus-5-5");
	const available = [m("cpa", "agy/gemini-4-carbon"), m("cpa", "gemini-4-flash"), m("cpa", "claude-haiku-5-5"), m("anthropic", "claude-haiku-5"), m("cpa", "gpt-6-mini"), session];
	expect(ids(routerModels({ model: session, modelRegistry: { getAvailable: () => available } as any })))
		.toEqual(["cpa/claude-haiku-5-5", "cpa/gemini-4-flash", "cpa/gpt-6-mini", "cpa/claude-opus-5-5"]);
	expect(ids(routerModels({ model: session, modelRegistry: { getAvailable: () => available } as any }, "anthropic/claude-haiku-5"))[0]).toBe("anthropic/claude-haiku-5");
});

test("a refused router model (quota) falls through to the next one instead of dropping to rules", async () => {
	const { pi, ctx, handlers } = fakePi();
	const tried: Record<"route" | "dictionary", string[]> = { route: [], dictionary: [] };
	const session = m("cpa", "claude-opus-5-5");
	Object.assign(ctx, {
		model: session,
		modelRegistry: {
			getAvailable: () => [m("cpa", "claude-haiku-5-5"), session],
			modelRuntime: {
				completeSimple: async (model: any, context: any) => {
					const kind = context.messages[0].content[0].text.startsWith("Route only") ? "route" : "dictionary";
					tried[kind].push(model.id);
					if (model.id === "claude-haiku-5-5") return { stopReason: "error", errorMessage: "429 quota reached", content: [] };
					if (kind === "dictionary") return { stopReason: "stop", content: [{ type: "text", text: '{"terms":[{"said":"signup flow","ko":"가입 흐름","en":"sign-up journey","means":"account creation"}],"ko":"","en":"","usual":""}' }] };
					return { stopReason: "stop", content: [{ type: "text", text: '{"intent":"x","skills":[{"name":"max-qa","mode":"dft"}],"tier":"standard"}' }] };
				},
			},
		},
	});
	txModule(pi as any);
	const result = await handlers.get("input")!({ text: "TX QA the signup flow", source: "interactive", attribution: "user" }, ctx) as { text: string };
	expect(tried).toEqual({ route: ["claude-haiku-5-5", "claude-opus-5-5"], dictionary: ["claude-haiku-5-5", "claude-opus-5-5"] });
	expect(result.text).toContain('- "signup flow" = 가입 흐름 / sign-up journey: account creation');
	expect(result.text.startsWith("$max-qa dft QA the signup flow\n")).toBe(true);
});

function fakePi() {
	const handlers = new Map<string, (event: any, ctx: any) => unknown>();
	const thinking: string[] = [];
	const notes: string[] = [];
	const pi = {
		on: (event: string, handler: (event: any, ctx: any) => unknown) => handlers.set(event, handler),
		getCommands: () => SKILLS.map((s) => ({ name: `skill:${s.name}`, description: s.description, source: "skill" })).concat([{ name: "mods", description: "x", source: "extension" } as any]),
		getAllTools: () => TOOLS,
		setThinkingLevel: (level: string) => thinking.push(level),
	};
	const ctx = { agentDir: "/nonexistent-agent-dir", thinkingLevel: "medium", ui: { notify: (text: string) => notes.push(text) } };
	return { pi, ctx, handlers, thinking, notes };
}

test("the input hook rewrites a TX message with the brief, raises thinking for heavy work and restores it after the turn", async () => {
	const { pi, ctx, handlers, thinking, notes } = fakePi();
	const prompts: string[] = [];
	txModule(pi as any, undefined, async (prompt) => {
		prompts.push(prompt);
		return JSON.stringify({ intent: "New payment module", skills: [{ name: "max-build" }], tier: "heavy", delegation: [{ part: "checkout UI", category: "visual-engineering", parallel: true }, { part: "ledger service", category: "deep", parallel: true }], connectors: ["mcp__notion"], reason: "new module" });
	});
	const result = await handlers.get("input")!({ text: "TX 결제 모듈 새로 설계해서 만들어줘", source: "interactive", attribution: "user" }, ctx) as { action: string; text: string };
	expect(result.action).toBe("transform");
	expect(result.text.startsWith("$max-build 결제 모듈 새로 설계해서 만들어줘\n")).toBe(true);
	expect(result.text).not.toContain("$ultrawork");
	expect(result.text).toContain("- ledger service -> category deep, parallel");
	expect(prompts[0]).toContain("- max-build:");
	expect(prompts[0]).toContain("- visual-engineering: UI work");
	expect(prompts[0]).toContain("- mcp__notion: Notion workspace");
	expect(prompts[0]).not.toContain("- mods:");
	expect(thinking).toEqual(["high"]);
	expect(notes[0]).toBe("TX → max-build · heavy · 2 subagent parts · mcp__notion · model");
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

test("the editor rainbow marks exactly the TX that arms the message, merged with OmO's own keyword runs", () => {
	expect(findTxSpans("fix it TX")).toEqual([{ start: 7, end: 9 }]);
	expect(findTxSpans("TX 쓰지 마")).toEqual([]);
	expect(findTxSpans("`const TX = 1` and TX_ID in tx")).toEqual([]);
	const styled: string[] = [];
	const theme = withTxHighlight({ keywordHighlight: { find: (text: string) => [...text.matchAll(/ulw/g)].map((m) => ({ start: m.index!, end: m.index! + 3 })), style: (text: string, index: number, length: number) => { styled.push(`${text}@${index}/${length}`); return text; } } });
	expect(theme.keywordHighlight!.find("ulw TX ship it")).toEqual([{ start: 0, end: 3 }, { start: 4, end: 6 }]);
	expect(theme.keywordHighlight!.find("plain text")).toEqual([]);
	theme.keywordHighlight!.style("T", 0, 2);
	expect(styled).toEqual(["T@0/2"]);
	const plain = { keywordHighlight: undefined };
	expect(withTxHighlight(plain)).toBe(plain);
});

test("Heavy TX reuses only identical instructions still present in this provider request", () => {
	const { pi, handlers } = fakePi();
	txModule(pi as any);
	const transform = handlers.get("before_provider_request")!;
	const invoke = (body: string, task: string) =>
		`The user explicitly invoked the "ultrawork" skill. Follow the instructions in <skill-instruction> as binding for this request, while respecting higher-priority instructions.\n\n<skill-instruction name="ultrawork" location="/skills/ultrawork/SKILL.md">\n${body}\n</skill-instruction>\n\n<user-request>\n${task}\n<tx-mode tier="heavy" route="no skill">\nwork\n</tx-mode>\n</user-request>`;
	const rules = "Check the actual output. ".repeat(100);
	const first = { role: "user", content: invoke(rules, "first") };
	const second = { role: "user", content: invoke(rules, "second") };
	const run = (payload: object) => transform({ payload }, {}) ?? payload;
	const payload = { messages: [first, second], tools: ["sentinel"] };
	const result = run(payload) as typeof payload;
	expect(result.messages[0]).toEqual(first);
	expect(result.tools).toEqual(payload.tools);
	expect(result.messages[1]!.content).not.toContain(rules);
	expect(result.messages[1]!.content).toEndWith(second.content.slice(second.content.indexOf("<user-request>")));
	expect(second.content).toContain(rules);
	const merged = { messages: [{ role: "user", content: [first, second].map(m => ({ type: "text", text: m.content })) }] };
	const sent = run(merged) as typeof merged;
	expect(sent.messages[0]!.content[0]!.text).toBe(first.content);
	expect(sent.messages[0]!.content[1]!.text).not.toContain(rules);
	for (const messages of [[second], [{ ...first, role: "assistant" }, second],
		[first, { ...second, content: invoke(`${rules}changed`, "second") }],
		[first, { ...second, content: second.content.replace('tier="heavy"', 'tier="standard"') }],
		[first, { ...second, content: second.content.replace("/skills/", "/other/") }]]) {
		const input = { messages };
		expect(run(input)).toBe(input);
	}
	for (const key of ["input", "contents", "messages"]) {
		const field = key === "contents" ? "parts" : "content";
		const input = { [key]: [first, second].map(m => ({ role: m.role, [field]: [
			{ type: key === "input" ? "input_text" : "text", text: m.content }, { type: "image", data: "keep" },
		] })) };
		const changed = run(input) as typeof input;
		const block = changed[key]![1]![field]![0]!;
		if (typeof block === "string" || !block.text) throw new Error("missing user text");
		expect(block.text).not.toContain(rules);
		expect(changed[key]![1]![field]![1]).toEqual(input[key]![1]![field]![1]);
	}
});

test("session start swaps in an editor with the TX rainbow, keeping an editor another extension set, and skips headless runs", async () => {
	const { pi, ctx, handlers } = fakePi();
	txModule(pi as any, undefined, async () => undefined);
	let factory: ((tui: any, theme: any, keys: any) => any) | undefined;
	const seen: any[] = [];
	const previous = (_tui: any, theme: any) => { seen.push(theme); return { kind: "previous" }; };
	Object.assign(ctx, { hasUI: true, ui: { ...ctx.ui, getEditorComponent: () => previous, setEditorComponent: (f: any) => { factory = f; } } });
	await handlers.get("session_start")!({}, ctx);
	const base = { borderColor: (s: string) => s, keywordHighlight: { find: () => [], style: (s: string) => s } };
	expect(factory!({}, base, {})).toEqual({ kind: "previous" });
	expect(seen[0].keywordHighlight.find("go TX")).toEqual([{ start: 3, end: 5 }]);
	expect(seen[0].borderColor).toBe(base.borderColor);
	let oursCalls = 0;
	const ours = factory!;
	const spy = Object.assign((...args: any[]) => { oursCalls++; return (ours as any)(...args); }, ours);
	Object.assign(ctx, { ui: { ...ctx.ui, getEditorComponent: () => spy, setEditorComponent: (f: any) => { factory = f; } } });
	await handlers.get("session_start")!({}, ctx);
	seen.length = 0;
	factory!({}, base, {});
	expect(oursCalls).toBe(0);
	expect(seen).toHaveLength(1);
	expect(seen[0].keywordHighlight.find("go TX")).toEqual([{ start: 3, end: 5 }]);
	let set = false;
	Object.assign(ctx, { hasUI: false, ui: { ...ctx.ui, setEditorComponent: () => { set = true; } } });
	await handlers.get("session_start")!({}, ctx);
	expect(set).toBe(false);
});

test("TX removes only its keyword and keeps the spacing of the user's text", () => {
	const code = "explain `a  b`\n```py\nif x:\n    return  1\n```";
	expect(detectTx(`TX ${code}`)?.request).toBe(code);
	expect(detectTx(`TX: ${code}\nTX`)?.request).toBe(code);
});

test("TX looks for browsers only for browser work and restates only a request that keeps it", async () => {
	const { pi, ctx, handlers } = fakePi();
	const calls = { probe: 0, restate: 0 };
	txModule(pi as any, undefined, async () => '{"intent":"x","skills":[],"tier":"standard"}', undefined,
		async () => { calls.restate++; return undefined; }, () => { calls.probe++; return {}; });
	const send = async (text: string) => {
		Object.assign(calls, { probe: 0, restate: 0 });
		await handlers.get("input")!({ text, source: "interactive", attribution: "user" }, ctx);
		return { ...calls };
	};
	expect(await send("TX rename the billing helper and update every caller")).toEqual({ probe: 0, restate: 1 });
	expect(await send("TX take a screenshot of the website and check the header")).toEqual({ probe: 1, restate: 1 });
	expect(await send("TX $ulw-plan design the billing migration in detail")).toEqual({ probe: 0, restate: 0 });
});
