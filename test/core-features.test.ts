import { afterEach, expect, spyOn, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { SessionEntry } from "@code-yeongyu/senpi";
import { Hub } from "../src/hub/hub.ts";
import { learningCommand } from "../src/modules/learning/index.ts";
import { LearningStore } from "../src/modules/learning/store.ts";
import { assertReviewDocumentUnchanged, loadReviewDocument, ReviewDocumentError } from "../src/modules/review/document.ts";
import { startReviewServer, type ReviewComment, type RunningReview } from "../src/modules/review/server.ts";
import reviewModule, { type ReviewCommandContext } from "../src/modules/review/index.ts";
import { UsageEngine } from "../src/modules/usage/engine.ts";
import usageModule from "../src/modules/usage/index.ts";
import { TURN_RETRY_SUPPRESSION_PREFIX } from "../src/modules/usage/classify.ts";
import { PoolAdapter } from "../src/modules/usage/pool.ts";
import { parseOpenCodeGo } from "../src/modules/usage/providers/api-credits.ts";
import { StatusCache } from "../src/modules/usage/providers/status.ts";
import { UsageStore } from "../src/modules/usage/store.ts";
import { Herdr } from "../src/shared/herdr.ts";
import { linkFile } from "./platform.ts";

const roots: string[] = [];
const servers: RunningReview[] = [];
afterEach(async () => {
	try { for (const server of servers.splice(0)) await server.close(); }
	finally { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); }
});
function directory(): string {
	const root = mkdtempSync(join(tmpdir(), "omo-core-features-"));
	roots.push(root);
	return root;
}

test.each([false, true])("failed usage polls preserve history integrity (prior=%s)", async (prior) => {
	const store = new UsageStore(directory());
	if (prior) store.mergeAccounts([{
		provider: "chatgpt-subscription", account: "default", label: "default", source: "subscription",
		windows: [{ id: "primary", kind: "weekly", label: "weekly", usedPercent: 9 }], subLimits: [], models: [], tier: "included", fetchedAt: 1_000,
	}], 1_000);
	const pool = PoolAdapter.from({
		modelRuntime: {
			loadCredentialPool: async () => ({ rotation: { listRotationSlots: async () => [{ lane: "stored", name: "default" }] } }),
			getAuth: async () => ({ auth: { apiKey: "fixture" } }), credentials: { read: async () => undefined },
		},
		authStorage: { modify: async () => undefined },
	});
	if ("unavailable" in pool) throw new Error(pool.unavailable);
	const request = spyOn(globalThis, "fetch").mockImplementation(Object.assign(async () => new Response("fixture", { status: 429 }), { preconnect: globalThis.fetch.preconnect }));
	try {
		const engine = new UsageEngine(store, pool, () => 2_000);
		const snapshot = await engine.refresh({ providers: ["chatgpt-subscription"], includeApi: false });
		expect(request).toHaveBeenCalledTimes(1);
		expect(snapshot.accounts[0]).toMatchObject(prior ? { tier: "included", fetchedAt: 1_000, windows: [{ usedPercent: 9 }] } : { tier: "unknown", fetchedAt: 2_000 });
		expect(Boolean(snapshot.accounts[0]?.refreshError)).toBe(prior);
		expect(Boolean(snapshot.accounts[0]?.error)).toBe(!prior);
		expect(store.history(0)).toEqual([]);
		expect(store.burn().perRun).toEqual({});
	} finally { request.mockRestore(); }
});

test("a full refresh retires a saved API account whose provider has no reader", async () => {
	const store = new UsageStore(directory());
	store.mergeAccounts([{
		provider: "retired-gateway", account: "default", label: "Retired", source: "api",
		windows: [], subLimits: [], models: [], tier: "included", fetchedAt: 1_000,
	}], 1_000);
	const pool = PoolAdapter.from({
		modelRuntime: {
			loadCredentialPool: async () => ({ rotation: { listRotationSlots: async () => [] } }),
			getAuth: async () => undefined, credentials: { read: async () => undefined },
		},
		authStorage: { modify: async () => undefined },
	});
	if ("unavailable" in pool) throw new Error(pool.unavailable);
	const snapshot = await new UsageEngine(store, pool, () => 2_000).refresh();
	expect(snapshot.accounts.map((account) => account.provider)).not.toContain("retired-gateway");
});

test.each([
	["chatgpt-subscription", "529 overloaded_error: Overloaded", "major", true, 1],
	["chatgpt-subscription", "529 overloaded_error: Overloaded", "none", false, 1],
	["chatgpt-subscription", "401 Unauthorized", "major", false, 0],
	["chatgpt-subscription", "429 rate limit exceeded", "major", false, 0],
	["chatgpt-subscription", "Provider stream start timed out after 90000ms", "major", false, 0],
	["chatgpt-subscription", "upstream connect error or disconnect/reset before headers", "major", false, 0],
	["openrouter", "503 Service Unavailable", "major", false, 0],
] as const)("native message callback suppresses only pausable failures: %s/%s, incident %s", async (provider, errorMessage, indicator, paused, lookups) => {
	const root = directory();
	const handlers = new Map<string, (event: unknown, ctx: unknown) => Promise<unknown>>();
	const originalRefresh = StatusCache.prototype.refresh;
	let statusRequests = 0;
	const refresh = spyOn(StatusCache.prototype, "refresh").mockImplementation(function (this: StatusCache, pages, now, maxAge) {
		return originalRefresh.call(this, pages, now, maxAge, async () => {
			statusRequests++;
			return Response.json({ status: { indicator }, incidents: [] });
		});
	});
	const notify = spyOn(Herdr.prototype, "notify").mockResolvedValue(undefined);
	try {
		usageModule({
			on: (name: string, handler: (event: unknown, ctx: unknown) => Promise<unknown>) => handlers.set(name, handler),
			registerCommand: () => undefined,
		} as never, new Hub(0));
		const handler = handlers.get("message_end");
		if (!handler) throw new Error("message callback not registered");
		const result = await handler({
			type: "message_end", message: { role: "assistant", stopReason: "error", errorMessage, provider, content: [] },
		}, { agentDir: root, cwd: root, mode: "print", hasUI: false, ui: { notify: () => undefined, setStatus: () => undefined } });
		if (paused) expect(result).toMatchObject({ message: { errorMessage: expect.stringContaining(TURN_RETRY_SUPPRESSION_PREFIX) } });
		else expect(result).toBeUndefined();
		expect(statusRequests).toBe(lookups);
	} finally {
		refresh.mockRestore();
		notify.mockRestore();
	}
});

test("OpenCode windows keep five-hour and relative reset data", () => {
	const current = parseOpenCodeGo({ usage: { rolling: { percent: 0, resetsAt: "2026-09-24T00:00:00Z" }, weekly: { percent: 62 }, monthly: { percent: 81 } } }, 1_000);
	expect(current.windows.map((w) => [w.id, w.kind, w.usedPercent])).toEqual([["rolling", "5h", 0], ["weekly", "weekly", 62], ["monthly", "monthly", 81]]);
	expect(current.windows[0]?.resetsAt).toBe(Date.parse("2026-09-24T00:00:00Z"));
	const old = parseOpenCodeGo({ rollingUsage: { usagePercent: 100, resetInSec: 600 } }, 1_000);
	expect(old.windows[0]).toMatchObject({ usedPercent: 100, resetsAt: 601_000 });
	expect(old.tier).toBe("exhausted");
	expect(() => parseOpenCodeGo({ ok: true }, 1_000)).toThrow();
});

test.each([
	{ exitCode: 0, isError: false, outcome: "pass", accepted: true },
	{ exitCode: 1, isError: false, outcome: "fail", accepted: true },
	{ exitCode: 1, isError: false, outcome: "pass", accepted: false },
	{ exitCode: 0, isError: true, outcome: "pass", accepted: false },
	{ exitCode: undefined, isError: false, outcome: "pass", accepted: false },
])("learning requires matching execution evidence: %j", async ({ exitCode, isError, outcome, accepted }) => {
	const agentDir = directory();
	const entries: SessionEntry[] = [{
		type: "message", id: "entry-1", parentId: null, timestamp: "2026-09-30T00:00:00Z",
		message: {
			role: "toolResult", toolName: "bash", toolCallId: "call-e1", timestamp: 0, isError,
			content: [{ type: "text", text: "FIXTURE_RESULT" }], ...(exitCode === undefined ? {} : { details: { exitCode } }),
		},
	}];
	const ctx = { agentDir, cwd: "/fixture", sessionManager: { getSessionId: () => "s1", getBranch: async () => entries }, ui: { notify: () => undefined } };
	const store = new LearningStore(join(agentDir, "omo-mods/learning/proposals.json"));
	await learningCommand(`record ${outcome} entry-1 | FIXTURE_RESULT | task | lesson`, ctx);
	expect(await store.read()).toHaveLength(accepted ? 1 : 0);
	if (accepted) {
		await learningCommand(`outcome ${outcome} entry-1 | FIXTURE_RESULT | task | lesson`, ctx);
		const proposal = (await store.read())[0];
		expect(proposal?.observations).toHaveLength(1);
		expect(proposal?.observations[0]).toMatchObject({ sessionId: "s1", entryId: "entry-1", tool: "bash" });
	}
	const compacted = { ...ctx, sessionManager: { ...ctx.sessionManager, getBranch: () => [], getFullBranch: async () => entries } };
	await learningCommand(`outcome ${outcome} entry-1 | FIXTURE_RESULT | earlier task | lesson`, compacted);
	expect(await store.read()).toHaveLength(accepted ? 2 : 0);
});

test("corrupt learning queues fail closed without overwriting bytes", async () => {
	const path = join(directory(), "proposals.json");
	writeFileSync(path, '{"not":"a queue"}');
	const store = new LearningStore(path);
	await expect(store.record({ cwd: "/fixture", task: "task", lesson: "lesson", outcome: "pass" }, { sessionId: "s", entryId: "e", tool: "bash", excerpt: "FIXTURE", at: "2026-09-30T00:00:00Z" })).rejects.toThrow();
	expect(readFileSync(path, "utf8")).toBe('{"not":"a queue"}');
});

function document() {
	const root = directory();
	const path = join(root, "notes.md"), source = "# FIXTURE\n\n**exact** source\n";
	writeFileSync(path, source);
	return { root, path, source, loaded: loadReviewDocument(root, "notes.md") };
}
function code(action: () => unknown): string | undefined {
	try { action(); return undefined; }
	catch (error) { if (error instanceof ReviewDocumentError) return error.code; throw error; }
}
test("review documents enforce project containment and unchanged snapshots", () => {
	const f = document();
	expect(f.loaded.source).toBe(f.source);
	expect(f.loaded.rendered).toContain("<strong>exact</strong>");
	expect(f.loaded.sha256).toMatch(/^[0-9a-f]{64}$/);
	const other = directory();
	if (linkFile(f.path, join(other, "linked.md"))) expect(code(() => loadReviewDocument(other, "linked.md"))).toBe("outside-project");
	symlinkSync(f.root, join(other, "linked"), "junction");
	expect(code(() => loadReviewDocument(other, "linked/notes.md"))).toBe("outside-project");
	expect(code(() => loadReviewDocument(f.root, "missing.md"))).toBe("not-found");
	mkdirSync(join(f.root, "dir"));
	writeFileSync(join(f.root, "code.ts"), "export {}");
	expect(code(() => loadReviewDocument(f.root, "code.ts"))).toBe("unsupported-file");
	writeFileSync(f.path, "changed");
	expect(code(() => assertReviewDocumentUnchanged(f.loaded))).toBe("changed");
});

test("/review serves the project file and delivers submitted comments to the session until shutdown", async () => {
	const f = document();
	let handler: ((args: string, ctx: ReviewCommandContext) => Promise<void>) | undefined;
	let shutdown: (() => Promise<void>) | undefined;
	const messages: string[] = [], notices: string[] = [];
	const noOpen = process.env.OMO_MODS_NO_OPEN;
	process.env.OMO_MODS_NO_OPEN = "1";
	try {
		reviewModule({
			registerCommand: (name, options) => { if (name === "review") handler = options.handler; },
			on: (_event, onShutdown) => { shutdown = onShutdown; },
			sendUserMessage: (content) => { messages.push(content); },
		}, new Hub());
		const sessionManager = { getSessionId: () => "session", getSessionFile: () => join(f.root, "session.jsonl"), getCwd: () => f.root };
		await handler?.("notes.md", { cwd: f.root, sessionManager, ui: { notify: (message) => { notices.push(message); } }, isIdle: () => true });
		const url = notices[0]?.match(/http:\/\/\S+/)?.[0];
		if (!url) throw new Error(`review did not open: ${notices.join("; ")}`);
		const token = new URLSearchParams(new URL(url).hash.slice(1)).get("t") ?? "";
		const document = await fetch(new URL("/api/document", url), { headers: { "x-review-token": token } });
		expect(await document.text()).toContain("<strong>exact</strong>");
		const comments = [{ quote: "exact", comment: "FIXTURE_COMMENT" }];
		const sent = await fetch(new URL("/api/send", url), { method: "POST", headers: { "content-type": "application/json", "x-review-token": token }, body: JSON.stringify({ comments }) });
		expect(sent.status).toBe(200);
		expect(messages).toHaveLength(1);
		expect(messages[0]).toContain("FIXTURE_COMMENT");
		await shutdown?.();
		await expect(fetch(new URL("/api/document", url))).rejects.toThrow();
	} finally {
		if (noOpen === undefined) delete process.env.OMO_MODS_NO_OPEN;
		else process.env.OMO_MODS_NO_OPEN = noOpen;
	}
});

test.each(["success", "changed", "session", "host-error"] as const)("review submission enforces delivery boundaries: %s", async (scenario) => {
	const f = document();
	const sent: (readonly ReviewComment[])[] = [];
	const review = await startReviewServer({
		document: f.loaded, sessionIsCurrent: () => scenario !== "session",
		submit: (comments) => { sent.push(comments); if (scenario === "host-error") throw new Error("fixture"); },
	});
	servers.push(review);
	const token = new URLSearchParams(new URL(review.url).hash.slice(1)).get("t");
	if (!token) throw new Error("missing token");
	const url = new URL("/api/send", review.url);
	const comments = [{ quote: " exact\nselection ", comment: "FIXTURE_COMMENT" }];
	const send = (auth: string) => fetch(url, { method: "POST", headers: { "content-type": "application/json", "x-review-token": auth }, body: JSON.stringify({ comments }) });
	expect((await send("wrong")).status).toBe(401);
	if (scenario === "changed") writeFileSync(f.path, "changed");
	const response = await send(token);
	expect(response.status).toBe(scenario === "success" ? 200 : scenario === "host-error" ? 500 : 409);
	if (scenario === "success" || scenario === "host-error") {
		expect(sent).toEqual([comments]);
		expect((await send(token)).status).toBe(409);
	} else expect(sent).toEqual([]);
});
