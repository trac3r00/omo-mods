import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hub } from "../src/hub/hub.ts";
import artifactsModule, { temporaryArtifactPrompt } from "../src/modules/artifacts/index.ts";
import companionModule from "../src/modules/companion/index.ts";
import { companionStatePath, readCompanion, suggest, writeCompanion, type CompanionState } from "../src/modules/companion/store.ts";
import { formatRemaining, parseDuration } from "../src/modules/control/duration.ts";
import { PauseGate, replayContent, RESUME_NUDGE } from "../src/modules/control/pause-gate.ts";
import { isDue, readTimer, timerPath, writeTimer } from "../src/modules/control/timer.ts";
import geminiModule, { geminiPrompt, geminiSwitch, geminiVariant } from "../src/modules/gemini/index.ts";
import handoffModule from "../src/modules/handoff/index.ts";
import { emitAlert } from "../src/shared/alerts.ts";

const dirs: string[] = [];
const shutdowns: Array<() => Promise<unknown>> = [];
afterEach(async () => {
	try { for (const shutdown of shutdowns.splice(0)) await shutdown(); }
	finally { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); }
});
function box(): string {
	const dir = mkdtempSync(join(tmpdir(), "ui-control-"));
	dirs.push(dir);
	return dir;
}

test.each([
	["90s", 90_000], ["25", 1_500_000], ["1h30m", 5_400_000], ["1d 4h", 100_800_000], ["1.5h", 5_400_000],
] as const)("duration %s maps to %i milliseconds", (input, ms) => {
	expect(parseDuration(input)).toBe(ms);
});

test("duration bounds reject unknown, zero, oversized, and trailing input", () => {
	for (const input of ["soon", "5x", "0s", "9w", "10m later"]) expect(() => parseDuration(input)).toThrow();
	expect(formatRemaining(3_723_000)).toBe("01:02:03");
	expect(formatRemaining(-1)).toBe("00:00:00");
});

test("pause holds automation in order, preserves images, and resumes exactly once", () => {
	const gate = new PauseGate();
	gate.pause(true);
	const input = { text: "first", images: [{ type: "image" as const, data: "fixture", mimeType: "image/png" }] };
	expect(gate.decide("extension", input)).toEqual({ kind: "hold" });
	expect(gate.decide("extension", { text: "second" })).toEqual({ kind: "hold" });
	expect(gate.blockAgentStart()).toBe(true);
	const replay = gate.resume();
	expect(replay).toEqual([input, { text: "second" }]);
	expect(replay.map(replayContent)).toEqual([[{ type: "text", text: "first" }, ...input.images], "second"]);
	expect(gate.resume()).toEqual([]);
	expect(gate.heldCount).toBe(0);
	expect(gate.mode).toBe("running");
});

test.each(["paused", "stopped"])("%s: only direct input resumes, external question delivery passes through", (mode) => {
	const gate = new PauseGate();
	if (mode === "paused") gate.pause(false);
	else gate.stop();
	expect(gate.decide("session_control", { text: "yes" }).kind).toBe("pass");
	expect(gate.mode).toBe(mode);
	expect(gate.heldCount).toBe(0);
	for (const source of ["interactive", "rpc"] as const) {
		expect(gate.decide(source, { text: "계속" }).kind).toBe("resume-then-pass");
	}
});

test("stop drops pending automation while interactive input and slash commands retain their policies", () => {
	const gate = new PauseGate();
	gate.pause(false);
	expect(gate.decide("interactive", { text: "/timer 5m" }).kind).toBe("pass");
	expect(gate.mode).toBe("paused");
	expect(gate.decide("rpc", { text: "continue" }).kind).toBe("resume-then-pass");
	expect(gate.decide("extension", { text: "held" }).kind).toBe("hold");
	gate.stop();
	expect(gate.decide("extension", { text: "drop" }).kind).toBe("drop");
	expect(gate.blockAgentStart()).toBe(true);
	expect(gate.resume()).toEqual([]);
});

test("interrupted pauses nudge continuation but idle pauses do not", () => {
	const gate = new PauseGate();
	gate.pause(false);
	expect(gate.resume()).toEqual([]);
	gate.pause(true);
	expect(gate.resume()).toEqual([{ text: RESUME_NUDGE }]);
	gate.pause(false);
	gate.blockAgentStart();
	expect(gate.resume()).toEqual([{ text: RESUME_NUDGE }]);
});

test("timer state is durable, due at the boundary, and only fires once", () => {
	const path = timerPath(box());
	const state = { sessionId: "owner", pid: 42, startedAt: 0, deadline: 1000, action: "stop" as const };
	writeTimer(path, state);
	expect(readTimer(path)).toEqual(state);
	expect(isDue(state, 999)).toBe(false);
	expect(isDue(state, 1000)).toBe(true);
	expect(isDue({ ...state, firedAt: 1000 }, 2000)).toBe(false);
	writeTimer(path, undefined);
	expect(readTimer(path)).toBeUndefined();
	writeFileSync(path, '{"deadline":"invalid"}');
	expect(readTimer(path)).toBeUndefined();
});

type Handler = (event: unknown, context: unknown) => Promise<unknown>;
function companion(sessionId: string) {
	const agentDir = box();
	const handlers = new Map<string, Handler>();
	let command: ((args: string, context: unknown) => Promise<unknown>) | undefined;
	const notices: string[] = [];
	const ctx = { agentDir, cwd: agentDir, mode: "tui", hasUI: true,
		sessionManager: { getSessionId: () => sessionId, getSessionFile: () => join(agentDir, "session.jsonl"), getLeafId: () => "leaf-1" },
		ui: { notify: (text: string) => { notices.push(text); } },
	};
	companionModule({
		on: (name: string, handler: Handler) => handlers.set(name, handler),
		registerCommand: (_name: string, options: { handler: typeof command }) => { command = options.handler; },
		sendUserMessage: () => { throw new Error("Companion cannot send input"); },
	} as never, new Hub(0));
	const invoke = async (name: string, event: unknown = {}) => {
		const handler = handlers.get(name);
		if (!handler) throw new Error(`Missing lifecycle handler ${name}`);
		return handler(event, ctx);
	};
	shutdowns.push(() => invoke("session_shutdown"));
	const path = companionStatePath(agentDir, sessionId);
	return { path, notices, invoke, state: () => readCompanion(path), run: async (args: string) => {
		if (!command) throw new Error("Missing companion command");
		return command(args, ctx);
	} };
}

test("companion stays opt-in and attributes evidence only to the source session", async () => {
	const first = companion("first");
	const second = companion("second");
	await first.invoke("session_start");
	await second.invoke("session_start");
	emitAlert({ kind: "cap", title: "fixture", body: "budget", sessionId: "first" });
	expect(existsSync(first.path)).toBe(false);
	await first.run("on");
	await second.run("on");
	emitAlert({ kind: "cap", title: "fixture", body: "budget", sessionId: "second" });
	emitAlert({ kind: "cap", title: "fixture", body: "budget", sessionId: "second" });
	emitAlert({ kind: "done", title: "unattributed", body: "global" });
	expect(first.state().suggestions).toEqual([]);
	expect(second.state().suggestions).toMatchObject([{ sessionId: "second", command: "/usage", evidence: { kind: "cap", body: "budget" } }]);
	expect(second.state().seen).toHaveLength(1);
});

test("companion dismissal survives restart and snooze collects evidence without notifying", async () => {
	const app = companion("main");
	await app.invoke("session_start");
	await app.run("on");
	emitAlert({ kind: "blocked", title: "fixture", body: "question", sessionId: "main" });
	await app.run("dismiss 1");
	await app.invoke("session_shutdown");
	await app.invoke("session_start");
	emitAlert({ kind: "blocked", title: "fixture", body: "question", sessionId: "main" });
	expect(app.state().suggestions).toHaveLength(0);
	await app.run("snooze 30");
	app.notices.length = 0;
	emitAlert({ kind: "stall", title: "fixture", body: "stalled", sessionId: "main" });
	expect(app.notices).toEqual([]);
	expect(app.state().suggestions).toMatchObject([{ command: "/activity" }]);
});

test("settled tool runs create one review record but aborted or idle runs do not", async () => {
	const app = companion("main");
	await app.invoke("session_start");
	await app.run("on");
	await app.invoke("agent_end", { messages: [{ role: "assistant" }] });
	await app.invoke("agent_settled");
	await app.invoke("agent_end", { messages: [{ role: "toolResult" }], aborted: true });
	await app.invoke("agent_settled");
	expect(app.state().suggestions).toEqual([]);
	await app.invoke("agent_end", { messages: [{ role: "toolResult" }] });
	emitAlert({ kind: "done", title: "fixture", body: "done", sessionId: "main", entryId: "leaf-1" });
	await app.invoke("agent_settled");
	expect(app.state().suggestions).toMatchObject([{ evidence: { entryId: "leaf-1", sessionId: "main" } }]);
	expect(app.state().suggestions).toHaveLength(1);
});

test("companion storage bounds retained evidence and ignores malformed disk entries", () => {
	const path = companionStatePath(box(), "main");
	let state: CompanionState = { enabled: true, snoozedUntil: 0, suggestions: [], seen: [] };
	for (let i = 0; i < 70; i++) state = suggest(state, "main", { kind: "blocked", title: "fixture", body: String(i), at: i }, "next", "/usage").state;
	expect(state.suggestions).toHaveLength(20);
	expect(state.seen).toHaveLength(64);
	writeCompanion(path, state);
	expect(readCompanion(path)).toEqual(state);
	writeFileSync(path, '{"enabled":true,"suggestions":[{"id":"malformed"}],"seen":[1,"id"]}');
	expect(readCompanion(path)).toMatchObject({ enabled: true, suggestions: [], seen: ["id"] });
});

test("artifact policy appends its sentinel once without losing existing context", () => {
	const original = "SYSTEM_SENTINEL";
	const prompt = temporaryArtifactPrompt(original);
	expect(prompt.startsWith(original)).toBe(true);
	expect(prompt.match(/<omo-mods-temporary-artifacts>/g)).toHaveLength(1);
	expect(temporaryArtifactPrompt(prompt)).toBe(prompt);
});

test("gemini notes attach once to Gemini 4 Carbon, Neon and Hydrogen under any provider spelling", () => {
	const original = "SYSTEM_SENTINEL";
	const spellings = { "gemini-4-neon": "neon", "agy/gemini-4-carbon": "carbon", "google/gemini-4-hydrogen": "hydrogen", "Gemini-4-Neon-fast": "neon" } as const;
	for (const [id, variant] of Object.entries(spellings)) {
		expect(geminiVariant({ id })).toBe(variant);
		const prompt = geminiPrompt(original, { id });
		expect(prompt.startsWith(original)).toBe(true);
		expect(prompt.match(/<omo-mods-gemini>/g)).toHaveLength(1);
		expect(geminiPrompt(prompt, { id })).toBe(prompt);
	}
	expect(geminiVariant({ id: "proxy-alias", upstreamModelId: "gemini-4-neon" })).toBe("neon");
	expect(geminiVariant({ id: "gemini-4-carbon/vendor-other" })).toBeUndefined();
	expect(geminiVariant({ id: "other-gemini-4-neon" })).toBeUndefined();
	expect(new Set(["carbon", "neon", "hydrogen"].map((name) => geminiPrompt(original, { id: `gemini-4-${name}` }))).size).toBe(3);
	for (const id of ["gemini-4-argon", "gemini-pro-orchestrator-neon", "gemini-4-neonatal", "gemini-3-pro", "claude-opus-5-5"]) expect(geminiPrompt(original, { id })).toBe(original);
	expect(geminiPrompt(original, undefined)).toBe(original);
});

test("a switch to a Gemini 4 model returns a named prompt rendered by the engine's own builder", async () => {
	const neon = { id: "gemini-4-neon" };
	const rendered: unknown[] = [];
	const load = async () => (options: Record<string, unknown>) => {
		rendered.push(options);
		return "NATIVE_CORE";
	};
	const options = { cwd: "/session", selectedTools: ["read"], toolSnippets: { read: "snippet" }, promptGuidelines: ["guideline"], contextFiles: [], skills: [], surface: "terminal" };
	expect(await geminiSwitch({ model: neon, systemPromptOptions: options }, "/fallback", load)).toEqual({ systemPrompt: geminiPrompt("NATIVE_CORE", neon), systemPromptName: "gemini-4-neon" });
	expect(rendered).toEqual([options]);
	const carbon = { id: "agy/gemini-4-carbon" };
	expect(await geminiSwitch({ model: carbon, systemPromptOptions: { appendSystemPrompt: "USER_APPEND" } }, "/fallback", load)).toEqual({ systemPrompt: geminiPrompt("NATIVE_CORE\n\nUSER_APPEND", carbon), systemPromptName: "gemini-4-carbon" });
	expect(rendered[1]).toMatchObject({ cwd: "/fallback" });
	expect(await geminiSwitch({ model: neon }, "/fallback", async () => undefined)).toEqual({ systemPromptName: "gemini-4-neon" });
	expect(await geminiSwitch({ model: { id: "claude-opus-5-5" } }, "/fallback", load)).toBeUndefined();
	expect(await geminiSwitch({ model: neon, systemPromptOptions: { customPrompt: "USER_PROMPT" } }, "/fallback", load)).toBeUndefined();
	expect(rendered).toHaveLength(2);
});

function staticHooks() {
	const handlers = new Map<string, Array<{ fn: (...args: unknown[]) => unknown; opts?: unknown }>>();
	const fakePi = {
		registerCommand() {},
		on(event: string, fn: (...args: unknown[]) => unknown, opts?: unknown) {
			const list = handlers.get(event) ?? [];
			list.push({ fn, opts });
			handlers.set(event, list);
		},
	} as unknown as Parameters<typeof geminiModule>[0];
	const fakeHub = {} as Parameters<typeof geminiModule>[1];

	geminiModule(fakePi, fakeHub);
	handoffModule(fakePi, fakeHub);
	artifactsModule(fakePi, fakeHub);
	return handlers.get("before_agent_start") ?? [];
}

async function runStatic(systemPrompt: string, systemPromptOptions: Record<string, unknown>) {
	let current = systemPrompt;
	for (const { fn } of staticHooks()) {
		const result = await fn({ systemPrompt: current, systemPromptOptions }, { model: { id: "gemini-4-neon" } }) as { systemPrompt: string } | undefined;
		current = result?.systemPrompt ?? current;
	}
	return current;
}

const count = (text: string, part: string) => text.split(part).length - 1;
const blocks = (prompt: string) => [...prompt.matchAll(/<(omo-mods-(?:gemini|temporary-artifacts))>\n[\s\S]*?<\/\1>/g)].map((match) => match[0]);

test.each(["marker", "full block"])("a quoted %s in context or appended text does not suppress the real policies", async (kind) => {
	const real = blocks(await runStatic("CORE", {}));
	expect(real).toHaveLength(2);
	const quote = kind === "marker" ? "<omo-mods-gemini> <omo-mods-temporary-artifacts>" : real.join("\n\n");
	const context = `Doc:\n${quote}`;
	for (const [user, options] of [[context, { contextFiles: [{ path: "/AGENTS.md", content: context }] }], [quote, { appendSystemPrompt: quote }]] as const) {
		const input = `CORE\n\n${user}\n\nTAIL`;
		const once = await runStatic(input, options);
		expect(once.startsWith(input)).toBe(true);
		for (const block of real) expect(count(once, block)).toBe(count(input, block) + 1);
		expect(await runStatic(once, options)).toBe(once);
	}
});

test("a switch prompt keeps the Gemini note when the rendered context quotes the whole block", async () => {
	const neon = { id: "gemini-4-neon" };
	const block = blocks(geminiPrompt("CORE", neon))[0]!;
	const options = { contextFiles: [{ path: "/AGENTS.md", content: block }] };
	const result = await geminiSwitch({ model: neon, systemPromptOptions: options }, "/session", async () => () => `CORE\n${block}\nTAIL`);
	expect(count(result!.systemPrompt!, block)).toBe(2);
	expect(count(geminiPrompt(`${block}\nTAIL`, neon), block)).toBe(2);
});

test("handoff rewrites only the native template, never custom, forced or user-supplied text", async () => {
	const template = "> Ask: [the user's original request]";
	const handoff = (systemPrompt: string, systemPromptOptions: Record<string, unknown>) =>
		staticHooks()[1]!.fn({ systemPrompt, systemPromptOptions }, {}) as { systemPrompt: string } | undefined;
	for (const override of [{ customPrompt: template }, { forceSystemPrompt: template }, { customPrompt: "" }]) {
		expect(handoff(template, override)).toBeUndefined();
		const forced = await runStatic(template, override);
		expect(forced.startsWith(template)).toBe(true);
		expect(forced).toContain("<omo-mods-temporary-artifacts>");
	}
	const context = `Example:\n${template}`;
	const append = `${template}\nAPPEND`;
	const options = { contextFiles: [{ path: "/AGENTS.md", content: context }], appendSystemPrompt: append };
	expect(handoff(`${template}\n\n${context}\n\n${append}`, options)?.systemPrompt)
		.toBe(`${template.slice(2)}\n\n${context}\n\n${append}`);
});

test("static prompt modules (gemini, handoff, artifacts) declare systemPromptCache: stable and respect customPrompt", async () => {
	const beforeStart = staticHooks();
	expect(beforeStart).toHaveLength(3);
	for (const entry of beforeStart) expect(entry.opts).toEqual({ previewSafe: true });

	const base = "Base prompt\n> Ask: [the user's original request]\nEnd.";
	const ctxNeon = { model: { id: "cpa/gemini-4-neon" }, cwd: "/session" };

	// Run all 3 handlers in registry order (gemini -> handoff -> artifacts) and verify every change is cache-stable
	let current = base;
	let stableLength = base.length;
	for (const { fn } of beforeStart) {
		const res = await fn({ systemPrompt: current, systemPromptOptions: {} }, ctxNeon) as { systemPrompt?: string; systemPromptCache?: string } | undefined;
		expect(res).toBeDefined();
		expect(res?.systemPromptCache).toBe("stable");
		expect(stableLength).toBe(current.length);
		current = res!.systemPrompt!;
		stableLength = current.length;
	}
	expect(current).toContain("<omo-mods-gemini>");
	expect(current).toContain("<omo-mods-temporary-artifacts>");
	expect(current).not.toContain("> Ask: [the user's original request]");
	expect(stableLength).toBe(current.length);

	// customPrompt disables gemini before_agent_start
	const geminiBeforeStart = beforeStart[0]!.fn;
	expect(await geminiBeforeStart({ systemPrompt: base, systemPromptOptions: { customPrompt: "CUSTOM" } }, ctxNeon)).toBeUndefined();
	// non-Gemini model is a no-op
	expect(await geminiBeforeStart({ systemPrompt: base, systemPromptOptions: {} }, { model: { id: "anthropic/claude-opus-5-5" }, cwd: "/session" })).toBeUndefined();
});
