import { afterAll, beforeAll, expect, test } from "bun:test";
import { readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import type { ExtensionAPI } from "@code-yeongyu/senpi";
import { engineEntry } from "../src/shared/engine.ts";
import source from "../src/modules/tx/index.ts";
import { PLAN_DIRECTIVE, type Scan } from "../src/modules/tx/route.ts";
import { ASSISTANT_QUESTION, GO_AHEAD, type Flow } from "./tx-corpus.ts";
import { useTempDir } from "./tmp.ts";

const dist: typeof source = (await import(join(import.meta.dir, "../dist/src/modules/tx/index.js"))).default;
const scan: Scan = (await import(engineEntry(realpathSync(join(import.meta.dir, "../.host/senpi"))))).findReservedKeywordSpans;
const temp = useTempDir("tx-router-");
const path = process.env.PATH;
beforeAll(() => { process.env.PATH = join(import.meta.dir, "no-browser-probes"); });
afterAll(() => { if (path === undefined) delete process.env.PATH; else process.env.PATH = path; });

interface Case {
	q: string;
	reply: "deliver" | "report" | "plan" | "DELIVER" | "missing" | "broken" | "throws";
	want: Flow;
	noScan?: boolean;
	heavy?: boolean;
	review?: boolean;
}

const cases: Case[] = [
	{ q: "tidy the logs", reply: "deliver", want: "deliver" },
	{ q: "list the fix options", reply: "report", want: "answer" },
	{ q: "review the parser", reply: "report", want: "advise" },
	{ q: "수정 금지. 고쳐줘", reply: "deliver", want: "answer" },
	{ q: "do not edit the config; update the parser", reply: "deliver", want: "answer" },
	{ q: `fix ${"x".repeat(3100)} "do not edit" ${"y".repeat(1100)}`, reply: "deliver", want: "answer" },
	{ q: "계획만 세우지 말고 구현해줘", reply: "deliver", want: "deliver" },
	{ q: "ulw-plan으로 정리해줘", reply: "plan", want: "plan" },
	{ q: "fix the parser", reply: "plan", want: "answer" },
	{ q: "ulw-plan fix the parser", reply: "plan", want: "answer", noScan: true },
	{ q: "$ulw-plan fix the parser", reply: "deliver", want: "plan" },
	{ q: "ulw-plan이 뭐야?", reply: "report", want: "advise" },
	{ q: "ulw-plan 금지, 그냥 고쳐줘", reply: "deliver", want: "deliver" },
	{ q: "ULW 로그인 버그 잡아줘", reply: "deliver", want: "deliver", heavy: true },
	{ q: "계속", reply: "deliver", want: "answer" },
	{ q: "add a cache after ultrabrain review", reply: "deliver", want: "deliver", review: true },
	{ q: "ulw-plan이 뭐야?", reply: "DELIVER", want: "plan" },
	{ q: "ulw-plan이 뭐야?", reply: "missing", want: "plan" },
	{ q: "fix the parser", reply: "broken", want: "deliver" },
	{ q: "fix the parser", reply: "throws", want: "deliver" },
];

function fixture(tx: typeof source, row: Case) {
	const agentDir = temp();
	const handlers = new Map<string, (event: object, ctx: object) => unknown>();
	const messages = [{ role: "user", content: "do not edit; ulw-plan" }];
	const sessionManager = {
		getSessionId: () => "router",
		getBranch: async () => messages.map(message => ({ type: "message", message })),
	};
	const ctx = { agentDir, sessionManager, thinkingLevel: "medium", ui: { notify() {} } };
	let calls = 0;
	const pi = {
		on: (name: string, fn: (event: object, ctx: object) => unknown) => handlers.set(name, fn),
		getCommands: () => [],
		getAllTools: () => [{ name: "task", description: "Available categories:\n- ultrabrain: review" }, { name: "request_user_input" }],
		setThinkingLevel(level: string) { ctx.thinkingLevel = level; },
	};
	tx(pi as unknown as ExtensionAPI, undefined, async () => {
		calls++;
		if (row.reply === "throws") throw new Error("router unavailable");
		if (row.reply === "broken") return '{"flow":"report"';
		return JSON.stringify({ tier: "standard", flow: row.reply === "missing" ? undefined : row.reply, intent: "$ulw-execute" });
	}, async () => row.noScan ? undefined : scan);
	function emit(name: string, event: object = {}) {
		const handler = handlers.get(name);
		if (!handler) throw new Error(`Missing ${name}`);
		return handler(event, ctx);
	}
	return {
		calls: () => calls,
		record: () => JSON.parse(readFileSync(join(agentDir, "omo-mods/tx/last.json"), "utf8")),
		async input(text: string) {
			const result = await emit("input", { source: "interactive", attribution: "user", text });
			if (!result || typeof result !== "object" || !("text" in result) || typeof result.text !== "string")
				throw new Error("Expected transformed input");
			messages.push({ role: "user", content: result.text }, { role: "assistant", content: ASSISTANT_QUESTION });
			return result.text;
		},
		abort: () => emit("session_abort"),
		settle: () => emit("agent_before_settle", {
			context: { contextMessages: messages, pendingMessages: [] }, outcome: "completed", entries: [], continue: false,
		}),
	};
}

for (const [surface, tx] of Object.entries({ source, dist })) {
	for (const row of cases) test(`${surface}: ${row.reply} → ${row.want}: ${row.q.slice(0, 50)}`, async () => {
		const f = fixture(tx, row);
		const text = await f.input(`TX ${row.q}`);
		expect(text).toContain(`flow="${row.want}"`);
		expect(text.includes(PLAN_DIRECTIVE)).toBe(row.want === "plan");
		expect(text).not.toContain("$ulw-execute");
		const { route, policy, historyTurns } = f.record();
		expect(historyTurns).toBe(1);
		expect(route.flow).toBe(["deliver", "report", "plan"].includes(row.reply) ? row.reply : undefined);
		expect(route.via).toBe(row.q.startsWith("$") ? "explicit" : ["broken", "throws"].includes(row.reply) ? "rules" : "model");
		if (row.heavy) expect(route.tier).toBe("heavy");
		if (row.review) expect(policy.review).toEqual({ name: "ultrabrain", available: true });
		const first = await f.settle();
		if (row.want === "advise") expect(first).toMatchObject({ entries: [{ content: expect.stringContaining("request_user_input") }] });
		else if (row.want === "deliver" && !row.review) expect(first).toMatchObject({ continue: true });
		else expect(first).toBeUndefined();
		expect(await f.settle()).toBeUndefined();
		if (row.q === "ulw-plan 금지, 그냥 고쳐줘") expect(await f.input(GO_AHEAD)).toContain('flow="resume"');
		expect(f.calls()).toBe(1);
	});

	test(`${surface}: repeated aborts clear a routed delivery`, async () => {
		const f = fixture(tx, { q: "tidy the logs", reply: "deliver", want: "deliver" });
		expect(await f.input("TX tidy the logs")).toContain('flow="deliver"');
		await f.abort();
		await f.abort();
		expect(await f.settle()).toBeUndefined();
	});
}
