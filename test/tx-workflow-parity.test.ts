import { afterAll, beforeAll, expect, test } from "bun:test";
import { readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import type { ExtensionAPI } from "@code-yeongyu/senpi";
import { engineEntry } from "../src/shared/engine.ts";
import { browserInventory } from "../src/modules/tx/browser.ts";
import * as sourceTx from "../src/modules/tx/index.ts";
import * as sourceRouting from "../src/modules/tx/route.ts";
import type { Scan, TxCatalog } from "../src/modules/tx/route.ts";
import {
	ACTIVE_TOOLS, ASSISTANT_QUESTION, AUDIT_ROWS, BOUNDARY_ROWS, CATEGORIES, CONTROL_ROWS, DOMAIN_SKILLS,
	FAMILY_ROWS, GO_AHEAD, KNOWN_DEFECTS, OTHER_PRESERVED_ROWS, REPLIES, THINKING_BASELINE, WORDING_ROWS, WORKFLOW_NAMES,
	type Reply,
} from "./tx-corpus.ts";
import { useTempDir } from "./tmp.ts";

const distDir = join(import.meta.dir, "../dist/src/modules/tx");
const distTx: typeof sourceTx = await import(join(distDir, "index.js"));
const distRouting: typeof sourceRouting = await import(join(distDir, "route.js"));
const scan: Scan = (await import(engineEntry(realpathSync(join(import.meta.dir, "../.host/senpi"))))).findReservedKeywordSpans;
const temp = useTempDir("tx-parity-");

const overrides = ["OMO_TX_VIEW", "OMO_TX_TOOLS", "PATH"].map(name => [name, process.env[name]] as const);
beforeAll(() => {
	for (const [name] of overrides) delete process.env[name];
	process.env.PATH = join(import.meta.dir, "no-binaries-so-the-hook-browser-probe-spawns-nothing");
});
afterAll(() => { for (const [name, value] of overrides) if (value !== undefined) process.env[name] = value; });

interface Case {
	readonly id: string;
	readonly sent: string;
	readonly reply: Reply;
	readonly categories: readonly string[];
	readonly scanner: Scan | undefined;
}

const rows = [...CONTROL_ROWS, ...BOUNDARY_ROWS, ...FAMILY_ROWS, ...AUDIT_ROWS, ...OTHER_PRESERVED_ROWS, ...WORDING_ROWS];
const cases: Case[] = [
	...rows.flatMap(row => {
		const sent = "full" in row && row.full ? row.q : `TX ${row.q}`;
		const categories = "categories" in row && row.categories ? row.categories : CATEGORIES;
		const replies = Object.entries({ ..."reply" in row && row.reply ? { R: row.reply } : {}, ...REPLIES });
		const scanners = "withoutScanner" in row && row.withoutScanner ? [scan, undefined] : [scan];
		return scanners.flatMap(scanner => replies.map(([variant, reply]) =>
			({ id: `${row.id} ${variant}${scanner ? "" : " without scanner"}`, sent, reply, categories, scanner })));
	}),
	...KNOWN_DEFECTS.map(defect => ({ id: defect.id, sent: `TX ${defect.q}`, reply: defect.reply, categories: CATEGORIES, scanner: scan })),
];

function fixture(module: typeof sourceTx, { reply, categories, scanner }: Case) {
	const agentDir = temp();
	const handlers = new Map<string, (event: unknown, ctx: unknown) => unknown>();
	const messages: { role: string; content: string }[] = [];
	const thinking: string[] = [], notices: string[] = [];
	let classifierCalls = 0;
	const sessionManager = {
		getSessionId: () => "s1", getLeafId: () => "leaf",
		getBranch: async () => messages.map(message => ({ type: "message", message })),
	};
	const ctx = { sessionManager, agentDir, thinkingLevel: String(THINKING_BASELINE), ui: { notify: (text: string) => notices.push(text) } };
	const tools = ACTIVE_TOOLS.map(name => name === "task"
		? { name, description: "Available categories:\n" + categories.map(c => `- ${c}: ${c} lane`).join("\n") } : { name });
	module.default({
		on: (event: string, handler: (event: unknown, ctx: unknown) => unknown) => handlers.set(event, handler),
		getCommands: () => [...WORKFLOW_NAMES, ...DOMAIN_SKILLS].map(name => ({ name: `skill:${name}`, description: name, source: "skill" })),
		getAllTools: () => tools,
		getActiveTools: () => [...ACTIVE_TOOLS],
		setThinkingLevel(level: string) { thinking.push(level); ctx.thinkingLevel = level; },
	} as unknown as ExtensionAPI, undefined, async () => {
		classifierCalls++;
		if (reply === "throws") throw new Error("injected classifier failure");
		return reply === "undefined" ? undefined : typeof reply === "string" ? reply : JSON.stringify(reply);
	}, async () => scanner);
	async function emit(name: string, event: object = {}) {
		const handler = handlers.get(name);
		if (!handler) throw new Error(`Missing ${name} hook`);
		return handler(event, ctx);
	}
	return {
		ask: () => messages.push({ role: "assistant", content: ASSISTANT_QUESTION }),
		end: () => emit("agent_end"),
		settle: () => emit("agent_before_settle", {
			context: { contextMessages: messages, pendingMessages: [] }, outcome: "completed", entries: [], continue: false,
		}),
		async input(text: string) {
			const result = await emit("input", { source: "interactive", attribution: "user", text }) as { action: string; text?: string };
			messages.push({ role: "user", content: result.text ?? text });
			return result;
		},
		observed() {
			const { at: _at, ms: _ms, ...record } = JSON.parse(readFileSync(join(agentDir, "omo-mods/tx/last.json"), "utf8"));
			return { record, notices: [...notices], thinking: [...thinking], classifierCalls };
		},
	};
}

async function replay(module: typeof sourceTx, row: Case) {
	const first = fixture(module, row);
	const message = await first.input(row.sent);
	const turn = first.observed();
	first.ask();
	const settle = [await first.settle(), await first.settle()];
	await first.end();

	const second = fixture(module, row);
	await second.input(row.sent);
	await second.end();
	second.ask();
	const go = await second.input(GO_AHEAD);
	await second.end();
	return { message, ...turn, restoredThinking: first.observed().thinking, settle, go: { message: go, ...second.observed() } };
}

test("source and tracked dist hooks behave identically on every corpus row and reply variant", async () => {
	const differences: string[] = [];
	for (const row of cases) {
		const source = await replay(sourceTx, row), dist = await replay(distTx, row);
		expect(source.message.action).toBe("transform");
		for (const field of Object.keys(source) as (keyof typeof source)[])
			if (!Bun.deepEquals(source[field], dist[field], true)) differences.push(`${row.id}: ${field}`);
	}
	expect(differences).toEqual([]);
}, 60_000);

test("source and tracked dist route browser requests identically with an injected inventory", async () => {
	const skills = ["aside-browser", "ego-browser", "browser", "max-build"];
	const catalog: TxCatalog = { skills: skills.map(name => ({ name, description: name })), categories: [], connectors: [] };
	const inventories = [{}, { aside: false }, { aside: false, ego: false }, { aside: false, ego: false, webview: false }]
		.map(probe => browserInventory(skills, probe));
	const requests = [
		"open https://example.com/pricing and read the plans",
		"log in to github.com with my account and read the notifications",
		"scrape the pricing page in a fresh profile at https://example.com",
		"QA the layout of the app at http://localhost:3000 in the browser",
		"$ego-browser open the dashboard",
		"browse the docs site but don't use Aside",
	];
	const picks = JSON.stringify({ tier: "standard", skills: [{ name: "ego-browser" }, { name: "browser" }, { name: "max-build" }] });
	const differences: string[] = [];
	for (const [inventory, available] of inventories.entries()) for (const request of requests) for (const reply of [picks, undefined]) {
		const run = async (tx: typeof sourceTx, routing: typeof sourceRouting) => {
			const route = await tx.routeRequest(request, catalog, async () => reply, available);
			return { route, message: routing.composeMessage(request, route, []) };
		};
		const source = await run(sourceTx, sourceRouting), dist = await run(distTx, distRouting);
		expect(source.route.browser).toBeDefined();
		if (!Bun.deepEquals(source, dist, true)) differences.push(`inventory ${inventory}, ${reply ? "model" : "rules"}: ${request}`);
	}
	expect(differences).toEqual([]);
});
