import type { ExtensionContext } from "@code-yeongyu/senpi";
import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { handlePanelRequest, PanelRequests, THINKING_LEVELS } from "../src/modules/dashboard/requests.ts";

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });
function box(): string {
	const root = mkdtempSync(join(tmpdir(), "dashboard-requests-"));
	roots.push(root);
	return root;
}

function target() {
	const selected: unknown[] = [];
	const thinking: string[] = [];
	const pasted: string[] = [];
	let editor = "existing draft";
	const model = { provider: "fixture", id: "available" };
	const pi = { setModel: async (value: unknown) => { selected.push(value); return true; }, setThinkingLevel: (level: string) => { thinking.push(level); },
		getCommands: () => [{ name: "skill:herdr", source: "skill" as const, description: "", sourceInfo: { path: "/skills/herdr/SKILL.md", source: "fixture", scope: "user" as const, origin: "top-level" as const } }],
	};
	const ctx = { modelRegistry: { getAvailable: () => [model] }, ui: { pasteToEditor: (text: string) => { pasted.push(text); }, getEditorText: () => editor, setEditorText: (text: string) => { editor = text; } } };
	return { selected, thinking, pasted, model, pi, ctx };
}
function handle(raw: unknown, t: ReturnType<typeof target>) {
	// Minimal host at the public engine boundary; registry objects are passed through unchanged.
	return handlePanelRequest(raw, t.pi, t.ctx as unknown as ExtensionContext);
}

test("a plugin request already on disk cannot act on a replacement session", async () => {
	const t = target();
	const ctx = { ...t.ctx, sessionManager: { getSessionId: () => "new" } } as unknown as ExtensionContext;
	const draft = { id: "p", action: "paste", text: "/report " };
	for (const request of [draft, { id: "s", action: "skill", name: "herdr" }, { id: "m", action: "mcp", op: "remove", name: "example" }]) {
		await expect(handlePanelRequest({ ...request, sessionId: "old" }, t.pi, ctx)).rejects.toThrow("session has changed");
	}
	expect(t.ctx.ui.getEditorText()).toBe("existing draft");
	await handlePanelRequest({ ...draft, sessionId: "new" }, t.pi, ctx);
	expect(t.pasted).toEqual(["/report "]);
});

test("panel requests select only available models and insert text without submitting", async () => {
	const t = target();
	await handle({ id: "1", action: "model", provider: "fixture", model: "available" }, t);
	for (const level of THINKING_LEVELS) await handle({ id: "2", action: "thinking", level }, t);
	await handle({ id: "3", action: "paste", text: "draft\nnot submitted" }, t);
	expect(t.selected).toEqual([t.model]);
	expect(t.thinking).toEqual([...THINKING_LEVELS]);
	expect(t.pasted).toEqual(["draft\nnot submitted"]);
});

test.each([
	null, {}, { id: 1, action: "paste", text: "" }, { id: "x", action: "submit", text: "no" },
	{ id: "x", action: "thinking", level: "turbo" }, { id: "x", action: "thinking", level: 1 },
	{ id: "x", action: "remote", op: "status" },
	{ id: "x", action: "paste", text: 3 }, { id: "x", action: "paste", text: "x".repeat(20_001) },
	{ id: "x", action: "model", provider: false, model: "available" },
	{ id: "x", action: "model", provider: "fixture", model: "unavailable" },
])("panel boundary rejects invalid or unavailable request %#", async (raw) => {
	const t = target();
	await expect(handle(raw, t)).rejects.toThrow();
	expect([t.selected, t.thinking, t.pasted]).toEqual([[], [], []]);
});

test("model selection refusal produces a request failure", async () => {
	const t = target();
	t.pi.setModel = async () => false;
	await expect(handle({ id: "m", action: "model", provider: "fixture", model: "available" }, t)).rejects.toThrow("Model selection failed");
});

test.each(["herdr", "skill:herdr"])("skill %s inserts the native leading invocation and preserves the draft", async (name) => {
	const t = target();
	await handle({ id: "s", action: "skill", name }, t);
	expect(t.ctx.ui.getEditorText()).toBe("/skill:herdr existing draft");
	expect(t.pasted).toEqual([]);
	await expect(handle({ id: "s", action: "skill", name: "missing" }, t)).rejects.toThrow("not available");
	await expect(handle({ id: "s", action: "skill", name: "herdr\nsubmit" }, t)).rejects.toThrow("Invalid skill");
	await expect(handle({ id: "s", action: "skill", name: "herdr.dot" }, t)).rejects.toThrow("Invalid skill");
	expect(t.ctx.ui.getEditorText()).toBe("/skill:herdr existing draft");
});

test("watch applies a newly dropped request immediately, including an arrival during an active drain", async () => {
	const root = box();
	const t = target();
	const outcomes = new Map<string, unknown>();
	let changed = () => {};
	let now = 10_000;
	const seen: Array<{ id: string; at: number }> = [];
	const started = Promise.withResolvers<void>();
	const release = Promise.withResolvers<void>();
	const applied = Promise.withResolvers<void>();
	const channel = new PanelRequests(root, "fast", async (raw) => {
		const request = raw as { id: string };
		const outcome = await handlePanelRequest(raw, t.pi, t.ctx as unknown as ExtensionContext, {
			mcp: async () => ({ data: { queued: true } }),
		});
		outcomes.set(request.id, outcome);
		seen.push({ id: request.id, at: now });
		if (request.id === "first") { started.resolve(); await release.promise; }
		if (request.id === "second") applied.resolve();
	}, {
		watch: (_path, fn) => { changed = fn; return { close() {}, on() {} }; },
		interval: () => () => { }, now: () => now,
	});
	try {
		await channel.drain();
		writeFileSync(join(channel.dir, "first.json"), JSON.stringify({ id: "first", action: "mcp", op: "remove", name: "first" }));
		const droppedAt = now;
		changed();
		await started.promise;
		expect((seen[0]?.at ?? -1) - droppedAt).toBe(0);
		now += 4;
		writeFileSync(join(channel.dir, "second.json"), JSON.stringify({ id: "second", action: "mcp", op: "remove", name: "second" }));
		changed();
		release.resolve();
		await applied.promise;
		await channel.drain();
		expect(seen).toEqual([{ id: "first", at: 10_000 }, { id: "second", at: 10_004 }]);
		expect(outcomes.get("first")).toEqual({ data: { queued: true } });
		const { recent, ...latest } = JSON.parse(readFileSync(join(root, "dashboard/requests/fast.result.json"), "utf8"));
		expect(latest).toEqual({ id: "second", ok: true, at: 10_004 });
		expect(recent.at(-1)).toEqual(latest);
	} finally { release.resolve(); await channel.stop(); }
});

test("panel request result includes handler data", async () => {
	const root = box();
	const channel = new PanelRequests(root, "data", async () => ({ data: { queued: true } }), {
		watch: () => ({ close() {}, on() {} }), interval: () => () => {}, now: () => 42,
	});
	try {
		await channel.drain();
		writeFileSync(join(channel.dir, "skill.json"), JSON.stringify({ id: "skill", action: "skill", name: "herdr" }));
		await channel.drain();
		const { recent, ...latest } = JSON.parse(readFileSync(join(root, "dashboard/requests/data.result.json"), "utf8"));
		expect(latest).toEqual({ id: "skill", ok: true, data: { queued: true }, at: 42 });
		expect(recent).toEqual([latest]);
	} finally { await channel.stop(); }
});

test("watch and fallback drain in filename order once and stop both subscriptions", async () => {
	const root = box();
	const t = target();
	let changed = () => {};
	let tick = () => {};
	let closed = 0;
	let cleared = 0;
	const channel = new PanelRequests(root, "pane/unsafe", (raw) => handle(raw, t), {
		watch: (_path, fn) => { changed = fn; return { close: () => { closed++; }, on: () => {} }; },
		interval: (fn) => { tick = fn; return () => { cleared++; }; },
	});
	try {
		await channel.drain();
		writeFileSync(join(channel.dir, "02.json"), JSON.stringify({ id: "second", action: "paste", text: "b" }));
		writeFileSync(join(channel.dir, "01.json"), JSON.stringify({ id: "first", action: "paste", text: "a".repeat(20_000) }));
		changed(); tick();
		await channel.drain();
		expect(t.pasted).toEqual(["a".repeat(20_000), "b"]);
		expect(readdirSync(channel.dir)).toEqual([]);
		expect(JSON.parse(readFileSync(join(root, "dashboard/requests/pane_unsafe.result.json"), "utf8"))).toMatchObject({ id: "second", ok: true, at: expect.any(Number) });
		writeFileSync(join(channel.dir, "broken.json"), "{");
		tick();
		await channel.drain();
		expect(JSON.parse(readFileSync(join(root, "dashboard/requests/pane_unsafe.result.json"), "utf8"))).toMatchObject({ id: "broken", ok: false, error: expect.any(String) });
		expect(readdirSync(channel.dir)).toEqual([]);
	} finally { await channel.stop(); }
	expect([closed, cleared]).toEqual([1, 1]);
	changed(); tick();
	await channel.drain();
	expect(t.pasted).toHaveLength(2);
});

test("native panel creates may notify before the first write; incomplete requests are retried but not forever", async () => {
	const root = box();
	const seen: unknown[] = [];
	let now = Date.now();
	const channel = new PanelRequests(root, "pane", async (raw) => { seen.push(raw); }, {
		watch: () => ({ close() {}, on() {} }), interval: () => () => {}, now: () => now,
	});
	try {
		await channel.drain();
		const path = join(channel.dir, "1797103205000-abcde.json");
		writeFileSync(path, "");
		await channel.drain();
		expect(readdirSync(channel.dir)).toHaveLength(1);
		writeFileSync(path, '{"id":"a"}');
		await channel.drain();
		expect(seen).toEqual([{ id: "a" }]);
		writeFileSync(path, "{");
		await channel.drain();
		now += 5000;
		await channel.drain();
		expect(readdirSync(channel.dir)).toEqual([]);
		expect(JSON.parse(readFileSync(join(root, "dashboard/requests/pane.result.json"), "utf8"))).toMatchObject({ ok: false, error: "Invalid request JSON" });
	} finally { await channel.stop(); }
});

test("shutdown waits for the current action and leaves unhandled files untouched", async () => {
	const root = box();
	let release: (() => void) | undefined;
	const gate = new Promise<void>((resolve) => { release = resolve; });
	const seen: unknown[] = [];
	const channel = new PanelRequests(root, "pane", async (raw) => { seen.push(raw); await gate; }, {
		watch: () => ({ close: () => {}, on: () => {} }), interval: () => () => {},
	});
	try {
		await channel.drain();
		for (const id of ["1", "2"]) writeFileSync(join(channel.dir, `${id}.json`), JSON.stringify({ id, action: "paste", text: id }));
		const running = channel.drain();
		const stopping = channel.stop();
		release?.();
		await running; await stopping;
		expect(seen).toEqual([{ id: "1", action: "paste", text: "1" }]);
		expect(readdirSync(channel.dir)).toEqual(["2.json"]);
	} finally { release?.(); await channel.stop(); }
});
