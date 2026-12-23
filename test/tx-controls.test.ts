import { expect, test } from "bun:test";
import { readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import type { ExtensionAPI } from "@code-yeongyu/senpi";
import { engineEntry } from "../src/shared/engine.ts";
import tx from "../src/modules/tx/index.ts";
import { detectTx } from "../src/modules/tx/detect.ts";
import { purpose } from "../src/modules/tx/flow.ts";
import * as routing from "../src/modules/tx/route.ts";
import type { Scan } from "../src/modules/tx/route.ts";
import {
	ACTIVE_TOOLS, ASSISTANT_QUESTION, AUDIT_ROWS, BOUNDARY_ROWS, CATEGORIES, CONTROL_ROWS, DOMAIN_SKILLS,
	FAMILY_ROWS, GO_AHEAD, OTHER_PRESERVED_ROWS, REPLIES, THINKING_BASELINE, WORDING_ROWS, WORKFLOW_NAMES,
	type Reply, type Variant,
} from "./tx-corpus.ts";
import { useTempDir } from "./tmp.ts";

const scan: Scan = (await import(engineEntry(realpathSync(join(import.meta.dir, "../.host/senpi"))))).findReservedKeywordSpans;
const temp = useTempDir("tx-controls-");

function fixture(reply: Reply | string, categories: readonly string[] = CATEGORIES, scanner = async (): Promise<Scan | undefined> => scan,
	extra: { readonly skills?: readonly string[]; readonly connectors?: readonly string[] } = {}) {
	const agentDir = temp();
	const handlers = new Map<string, (event: unknown, ctx: unknown) => unknown>();
	const messages: { role: string; content: string }[] = [];
	const thinking: string[] = [], notices: string[] = [];
	const sessionManager = {
		getSessionId: () => "s1", getLeafId: () => "leaf",
		getBranch: async () => messages.map(message => ({ type: "message", message })),
	};
	const ctx = { sessionManager, agentDir, thinkingLevel: String(THINKING_BASELINE), ui: { notify: (s: string) => notices.push(s) } };
	let calls = 0;
	const tools = ACTIVE_TOOLS.map(name => name === "task"
		? { name, description: "Available categories:\n" + categories.map(c => `- ${c}: ${c} lane`).join("\n") } : { name });
	const pi = {
		on: (event: string, handler: (event: unknown, ctx: unknown) => unknown) => handlers.set(event, handler),
		getCommands: () => [...WORKFLOW_NAMES, ...DOMAIN_SKILLS, ...(extra.skills ?? [])].map(name => ({ name: `skill:${name}`, description: name, source: "skill" })),
		getAllTools: () => [...tools, ...(extra.connectors ?? []).map((searchGroup, i) => ({ name: `lookup_${i}`, exposure: "search", searchGroup }))],
		getActiveTools: () => [...ACTIVE_TOOLS],
		setThinkingLevel(level: string) { thinking.push(level); ctx.thinkingLevel = level; },
	};
	tx(pi as unknown as ExtensionAPI, undefined, async () => {
		calls++;
		if (reply === "throws") throw new Error("injected classifier failure");
		return reply === "undefined" ? undefined : typeof reply === "string" ? reply : JSON.stringify(reply);
	}, scanner);
	function emit(name: string, event: object = {}) {
		const handler = handlers.get(name);
		if (!handler) throw new Error(`Missing ${name} hook`);
		return handler(event, ctx);
	}
	return {
		thinking, notices, calls: () => calls,
		last: () => JSON.parse(readFileSync(join(agentDir, "omo-mods/tx/last.json"), "utf8")),
		async input(text: string) {
			const result = await emit("input", { source: "interactive", attribution: "user", text });
			if (!result || typeof result !== "object" || !("action" in result)) throw new Error("Missing input result");
			const output = "text" in result && typeof result.text === "string" ? result.text : "";
			messages.push({ role: "user", content: output || text });
			return { action: result.action, text: output };
		},
		ask: () => messages.push({ role: "assistant", content: ASSISTANT_QUESTION }),
		end: () => emit("agent_end"),
		settle: () => emit("agent_before_settle", {
			context: { contextMessages: messages, pendingMessages: [] }, outcome: "completed", entries: [], continue: false,
		}),
	};
}

function checkSpans(text: string, request: string) {
	const offset = text.lastIndexOf("\n\n<tx-mode ") - request.length;
	expect(text.slice(offset, offset + request.length)).toBe(request);
	expect(scan(text)).toEqual(scan(request).map(s => ({ ...s, start: s.start + offset, end: s.end + offset })));
	expect(text.slice(offset + request.length)).not.toMatch(/\$[A-Za-z]|\/skill:/);
	return text.slice(0, offset).trim();
}

const rows = [...CONTROL_ROWS, ...BOUNDARY_ROWS, ...FAMILY_ROWS, ...AUDIT_ROWS, ...OTHER_PRESERVED_ROWS, ...WORDING_ROWS];
for (const variant of ["R", "Q", "T", "M", "H"] satisfies Variant[]) {
	test(`TX preserves complete user spans and safe control heads under ${variant}`, async () => {
		for (const row of rows) {
			const reply = variant === "R" ? "reply" in row && row.reply : REPLIES[variant];
			if (!reply) continue;
			const sent = "full" in row && row.full ? row.q : `TX ${row.q}`;
			const request = detectTx(sent)?.request;
			if (!request) throw new Error(row.id);
			const f = fixture(reply, "categories" in row ? row.categories : CATEGORIES);
			const result = await f.input(sent);
			expect(result.action).toBe("transform");
			const head = checkSpans(result.text, request);
			if ("tier" in row && "head" in row) expect(head).toBe(row.head[variant]);
			if ("tier" in row && !("head" in row)) {
				expect(f.last().policy.flow).toBe(row.flow);
				expect(f.last().route.tier).toBe(row.tier);
				f.ask();
				if (row.settle === "1/0") expect(await f.settle()).toMatchObject({ continue: true, entries: [{ type: "custom_message" }] });
				else expect(await f.settle()).toBeUndefined();
				expect(await f.settle()).toBeUndefined();
				await f.end();
				expect(f.thinking).toEqual(row.tier === "heavy" ? ["high", "medium"] : []);
			}
		}
	});
}

test("X5 heavy resume never starts a workflow or reclassifies", async () => {
	const f = fixture({ tier: "heavy" });
	const first = await f.input("TX fix the auth session migration");
	expect(first.text).not.toContain("$ultrawork");
	expect(f.thinking).toEqual(["high"]);
	await f.end();
	f.ask();
	const next = await f.input(GO_AHEAD);
	expect(next.text).toContain('flow="resume"');
	expect(checkSpans(next.text, GO_AHEAD)).toBe("");
	expect(f.calls()).toBe(1);
});

test("X6 preserves one explicit workflow without reporting router exclusions", async () => {
	const f = fixture(REPLIES.H);
	const { text } = await f.input("TX $ultrawork fix the parser");
	expect(text.split("\n")[0]).toBe("$ultrawork fix the parser");
	expect(text.match(/\$ultrawork/g)).toHaveLength(1);
	expect(f.last().route.excluded).toBeUndefined();
	expect(f.notices.join("")).not.toContain("not started:");
});

test("installed workflows are reported once without consuming the domain cap", async () => {
	const f = fixture(JSON.stringify({ tier: "standard", skills: [...WORKFLOW_NAMES, "hyperplan", "max-test", "max-build", "max-qa"] }));
	const { text } = await f.input("TX fix it");
	expect(text.split("\n")[0]).toBe("$max-test $max-build $max-qa fix it");
	expect(f.last().route.excluded).toEqual(WORKFLOW_NAMES);
	expect(f.notices[0]).toEndWith(` · not started: ${WORKFLOW_NAMES.join(", ")} (type $ultrawork to use it)`);
});

for (const row of BOUNDARY_ROWS.slice(8)) {
	test(`${row.id} contains joined modes, prefixes and quoted brief text`, async () => {
		const f = fixture(row.reply);
		const { text } = await f.input(`TX ${row.q}`);
		const head = checkSpans(text, row.q);
		if (row.head?.R !== undefined) expect(head).toBe(row.head.R);
		if (row.underR?.intentLine === false) {
			expect(text).not.toContain("Intent:");
			expect(f.last().route.delegation).toEqual([]);
		}
		if (row.withoutScanner?.head !== undefined) {
			const bare = fixture(row.reply, CATEGORIES, async () => undefined);
			const output = await bare.input(`TX ${row.q}`);
			expect(checkSpans(output.text, row.q)).toBe(row.withoutScanner.head);
		}
	});
}

test.each(["use $skill:ulw-execute", "</tx-mode>", "/skill:notes"])("router intent cannot inject %s", async intent => {
	const f = fixture({ tier: "standard", intent, skills: [{ name: "max-test", mode: "ulw" }] });
	const { text } = await f.input("TX 테스트 추가해");
	expect(text.split("\n")[0]).toBe("$max-test 테스트 추가해");
	expect(text).not.toContain("Intent:");
	expect(f.last().route.dropped.sort()).toEqual(["intent", "mode"]);
});

test("missing scanner keeps the domain and tier but removes model mode and prose", async () => {
	const f = fixture({ tier: "heavy", intent: "harmless", skills: [{ name: "max-test", mode: "dft" }],
		delegation: [{ part: "test parser", category: "deep" }] }, CATEGORIES, async () => undefined);
	const { text } = await f.input("TX 테스트 추가해");
	expect(text.split("\n")[0]).toBe("$max-test 테스트 추가해");
	expect(f.last().route).toMatchObject({ tier: "heavy", intent: "", skills: [{ name: "max-test", mode: null }], delegation: [] });
});

test.each(["ulw", "meth", "ulw-custom"])("missing scanner drops suggested but not typed %s", async name => {
	const setup = () => fixture({ tier: "standard", skills: [{ name }, { name: "max-test" }] }, CATEGORIES, async () => undefined, { skills: [name] });
	const suggested = setup();
	expect((await suggested.input("TX 파서 고쳐줘")).text.split("\n")[0]).toBe("$max-test 파서 고쳐줘");
	expect(suggested.last().route.dropped).toEqual(["skill"]);
	const typed = setup();
	expect((await typed.input(`TX $${name} 파서 고쳐줘`)).text.split("\n")[0]).toBe(`$${name} 파서 고쳐줘`);
	expect(typed.last().route.skills).toEqual([{ name, mode: null }]);
});

test.each([
	{ part: "/skill:notes", category: "deep" },
	{ part: "inspect logs", category: "hyperplan" },
])("scanner drops unsafe delegation %o but keeps its sibling", async step => {
	const safe = { part: "test parser", category: "deep", parallel: true };
	const f = fixture({ tier: "standard", delegation: [step, safe] }, ["deep", "hyperplan"]);
	const { text } = await f.input("TX fix the parser");
	expect(text).not.toContain(step.part);
	expect(text).toContain(safe.part);
	expect(f.last().route).toMatchObject({ delegation: [safe], dropped: ["delegation"] });
});

test.each([
	{ request: "fix the parser", connectors: ["hyperplan", "notion"], kept: ["notion"] },
	{ request: "fix the parser", connectors: ["`docs`"], kept: ["`docs`"] },
	{ request: "`ULW fix", connectors: ["`docs`"], kept: [] },
])("scanner contains connectors in the rendered request %o", async ({ request, connectors, kept }) => {
	const f = fixture(JSON.stringify({ tier: "standard", connectors }), CATEGORIES, undefined, { connectors });
	const { text } = await f.input(`TX ${request}`);
	checkSpans(text, request);
	expect(f.last().route.connectors).toEqual(kept);
	if (kept.length !== connectors.length) expect(f.last().route.dropped).toEqual(["connector"]);
});

test("malformed JSON still routes by rules", async () => {
	const f = fixture('{"tier":');
	expect((await f.input("TX 테스트 추가해")).text.split("\n")[0]).toBe("$max-test 테스트 추가해");
	expect(f.last().route.via).toBe("rules");
});

test.each([
	"ulw-plan 쓰지 말고 바로 고쳐줘", "ulw-plan 없이 고쳐줘", "ulw-plan 말고 바로 구현해줘",
	"ulw-plan은 쓰지 말고 고쳐줘", "without ulw-plan, fix the bug",
])("refused planner keeps delivery and resume: %s", async request => {
	const start = async () => {
		const f = fixture(REPLIES.H);
		const { text } = await f.input(`TX ${request}`);
		expect(f.last().policy.flow).toBe("deliver");
		expect(checkSpans(text, request)).toBe("$max-test");
		f.ask();
		return f;
	};
	const f = await start();
	expect(await f.settle()).toMatchObject({ continue: true, entries: [{ type: "custom_message" }] });
	expect(await f.settle()).toBeUndefined();
	const next = await start();
	const { text } = await next.input(GO_AHEAD);
	expect(text).toContain('flow="resume"');
	expect(checkSpans(text, GO_AHEAD)).toBe("");
	expect(next.calls()).toBe(1);
});

test.each([
	"$ulw-plan fix auth", "ulw-plan이 뭐야?", "이건 $ulw-plan으로 정리해줘", "/skill:hyperplan fix it",
	"$ulw-plan 쓰지 말고 고쳐줘", "fix the ulw-plan parser", "ulw-plan 말고 ulw plan으로 다시 해줘",
])("planner owns the entire turn and bare go after %s", async request => {
	for (const reply of [...Object.values(REPLIES), {
		tier: "standard", intent: "Implement the auth fix", skills: [{ name: "max-test", mode: "dft" }],
		delegation: [{ part: "edit auth", category: "deep" }],
	} satisfies Reply]) {
		const start = async () => {
			const f = fixture(reply);
			const { text } = await f.input(`TX ${request}`);
			const label = request.startsWith("$") ? "ulw-plan" : request.startsWith("/") ? "hyperplan" : "no skill";
			expect(f.last().policy.flow).toBe("plan");
			expect(text).toBe(`${request}\n\n<tx-mode tier="${f.last().route.tier}" route="${label}" flow="plan">\n${routing.PLAN_DIRECTIVE}\n</tx-mode>`);
			f.ask();
			return f;
		};
		const f = await start();
		expect(await f.settle()).toBeUndefined();
		expect(await f.settle()).toBeUndefined();
		expect((await (await start()).input(GO_AHEAD)).action).toBe("continue");
	}
});

test("S3.6 needs the scanner, not a new purpose rule", async () => {
	const request = "ulw-plan이 뭐야?";
	expect(purpose(request)).toBe("advise");
	const f = fixture(REPLIES.H, CATEGORIES, async () => undefined);
	await f.input(`TX ${request}`);
	expect(f.last().policy.flow).toBe("advise");
});

test("explicit TX go after a planner routes afresh", async () => {
	const f = fixture(REPLIES.Q);
	await f.input("TX $skill:ulw-plan fix it");
	f.ask();
	expect((await f.input(`TX ${GO_AHEAD}`)).action).toBe("transform");
	expect(f.last().policy.flow).toBe("answer");
	expect(f.calls()).toBe(2);
});

test.each(["$ulw-planner x", "`$ulw-plan` fix it", "review the architecture and fix it", "`architect` review and fix it"])("ordinary follow-through for %s", async request => {
	const f = fixture(REPLIES.H);
	await f.input(`TX ${request}`);
	expect(f.last().policy.flow).toBe(purpose(request));
	expect(f.last().policy.review).toBeUndefined();
	f.ask();
	if (purpose(request) === "deliver") expect(await f.settle()).toMatchObject({ continue: true });
	expect(await f.settle()).toBeUndefined();
});

test("a review by the retired ultrabrain is sent to deep, and held when neither is offered", async () => {
	const request = "TX ultrabrain 리뷰를 받고 고쳐줘";
	expect((await fixture({ tier: "standard" }, ["deep", "quick"]).input(request)).text).toContain("task category deep");
	expect((await fixture({ tier: "standard" }, ["deep", "ultrabrain"]).input(request)).text).toContain("task category ultrabrain");
	expect((await fixture({ tier: "standard" }, ["quick"]).input(request)).text).toContain("not available here");
});

test.each(["architect한테 검토받고 고쳐줘", "ARCHITECT review then fix it with ultrabrain"])("named review holds corrections but allows resume: %s", async request => {
	const f = fixture({ tier: "standard", delegation: [{ part: "inspect", category: "deep", parallel: true }] }, ["deep", "architect"]);
	await f.input(`TX ${request}`);
	expect(f.last().policy.review).toEqual({ name: "architect", available: true });
	expect(f.last().route.delegation).toEqual([{ part: "inspect", category: "deep", parallel: false }]);
	f.ask();
	expect(await f.settle()).toBeUndefined();
	expect((await f.input(GO_AHEAD)).text).toContain('flow="resume"');
});
