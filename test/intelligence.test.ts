import { afterEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { BuildSystemPromptOptions, ExtensionAPI } from "@code-yeongyu/senpi";
import type { Hub } from "../src/hub/hub.ts";
import { registerIntelligence } from "../src/modules/intelligence/index.ts";
import { loadProfiles, profileFor } from "../src/modules/intelligence/profiles.ts";
import { MODULE_LOADERS } from "../src/modules/registry.ts";
import { changeModules, enabledModules, readModulesConfig, writeModulesConfig } from "../src/shared/modules-config.ts";
import type { Presets } from "../src/shared/prompt.ts";

const dirs: string[] = [];
afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
function directory() {
	const dir = mkdtempSync(join(tmpdir(), "intelligence-"));
	dirs.push(dir);
	return dir;
}

test("a fresh agent enables Intelligence and a saved opt-out survives reload", () => {
	const dir = directory();
	const ids = ["gemini", "intelligence"];
	const fresh = readModulesConfig(dir);
	expect(enabledModules(ids, fresh, "")).toContain("intelligence");
	writeModulesConfig(dir, changeModules(fresh, ["off", "intelligence"], ids));
	expect([...enabledModules(ids, readModulesConfig(dir), "")]).toEqual(["gemini"]);
});

test.each(["full", "lite"] as const)("Intelligence follows the %s profile and respects explicit overrides", (profile) => {
	const ids = ["gemini", "intelligence"];
	const initial = { profile, enabled: [], disabled: [] };
	expect(enabledModules(ids, initial, "").has("intelligence")).toBe(profile === "full");
	expect(enabledModules(ids, initial, "intelligence")).not.toContain("intelligence");
	const on = changeModules(initial, ["on", "intelligence"], ids);
	expect(enabledModules(ids, on, "")).toContain("intelligence");
	expect(enabledModules(ids, on, "intelligence")).not.toContain("intelligence");
	expect(enabledModules(ids, changeModules(on, ["off", "intelligence"], ids), "")).not.toContain("intelligence");
});

test("profiles follow provider aliases and reject neighboring versions", () => {
	expect(profileFor({ id: "cpa/Claude-Opus-5.5" })).toBe("claude-opus-5-5");
	expect(profileFor({ id: "proxy", upstreamModelId: "gpt-6.3-astra-fast" })).toBe("gpt-6.3-astra");
	expect(profileFor({ id: "proxy", upstreamModelId: "openai/gpt-5.3-codex" })).toBe("codex");
	expect(profileFor({ id: "codex-mini-latest" })).toBe("codex");
	expect(profileFor({ id: "not-codex", provider: "openai-codex" })).toBeUndefined();
	expect(profileFor({ id: "google/gemini-4-neon" })).toBe("gemini-4-neon");
	expect(profileFor({ id: "anthropic/claude-fable-5.2" })).toBe("claude-fable-5-2");
	expect(profileFor({ id: "proxy", upstreamModelId: "claude-mythos-5-2-20261201" })).toBe("claude-fable-5-2");
	expect(profileFor({ id: "anthropic/Claude-Sonnet-5.5" })).toBe("claude-sonnet-5-5");
	expect(profileFor({ id: "proxy", upstreamModelId: "claude-haiku-5-5-20261007" })).toBe("claude-haiku-5-5");
	expect(profileFor({ id: "claude-fable-5-1" })).toBe("claude-fable-5-1");
	expect(profileFor({ id: "cpa/gpt-6.2-sol" })).toBe("gpt-6.2-sol");
	expect(profileFor({ id: "gpt-6.3-astra", upstreamModelId: "vendor/claude-fable-5.1-20261201" })).toBe("claude-fable-5-1");
	for (const id of ["claude-sonnet-5", "claude-haiku-4-5", "claude-haiku-5-50", "claude-fable-5-10", "claude-mythos-5-1", "claude-mythos-5-20", "claude-fable-5", "claude-opus-5-50", "gpt-6-astra", "gpt-6.2-astra", "gpt-6.2-solar", "gemini-4-neonatal", "gemini-4-carbon", ""]) {
		expect(profileFor({ id })).toBeUndefined();
	}
	expect(profileFor(undefined)).toBeUndefined();
});

test.each(["opus", "sonnet"] as const)("Claude %s 5.6 selects its own layer only for exact versions", (family) => {
	const id = `claude-${family}-5-6` as const;
	expect(profileFor({ id: `cpa/Claude-${family}-5.6` })).toBe(id);
	expect(profileFor({ id: "claude-opus-5-5", upstreamModelId: `bedrock/global.anthropic.${id}` })).toBe(id);
	for (const other of [`${id}0`, `${id}-latest`, `${id}-20261221`, `other.${id}`]) {
		expect(profileFor({ id: other })).toBeUndefined();
	}
});

test("Ember and Flash 1214 aliases select only the requested variant", () => {
	expect(profileFor({ id: "meta/Muse-Ember-1.1" })).toBe("muse-ember-1.1");
	expect(profileFor({ id: "deepseek-ai/DeepSeek-V4.1-Flash-1214-Fast" })).toBe("deepseek-v4.1-flash-fast");
	for (const id of ["deepseek-v4.1-flash", "deepseek-v4.1-flash-fast"] as const) {
		expect(profileFor({ id: `proxy/${id} (1214)` })).toBe(id);
		expect(profileFor({ id: "proxy", upstreamModelId: `${id}-1214` })).toBe(id);
		expect(profileFor({ id: `${id}-1017` })).toBeUndefined();
	}
	for (const id of ["muse-ember-1.10", "deepseek-v4.1-flash-ultrafast", "deepseek-v4.1-flash-fastest"]) {
		expect(profileFor({ id })).toBeUndefined();
	}
});

test("common and per-model Markdown replace only their own layers on reload", () => {
	const dir = directory();
	const defaults = loadProfiles(dir);
	mkdirSync(join(dir, "intelligence"));
	writeFileSync(join(dir, "intelligence/common.md"), "  공통 지침  ");
	writeFileSync(join(dir, "intelligence/gemini-4-neon.md"), "Neon only");
	writeFileSync(join(dir, "intelligence/claude-sonnet-5-6.md"), "Sonnet override");
	const next = loadProfiles(dir);
	expect(next.get("claude-sonnet-5-6")).toContain("\n공통 지침\n\nSonnet override\n</omo-mods-intelligence>");
	expect(next.get("claude-opus-5-6")).not.toContain("Sonnet override");
	expect(next.get("gemini-4-neon")).toContain("\n공통 지침\n\nNeon only\n</omo-mods-intelligence>");
	expect(next.get("claude-opus-5-5")).not.toContain("Neon only");
	expect(next.get("gpt-6.3-astra")).toContain("공통 지침");
	writeFileSync(join(dir, "intelligence/common.md"), "\n");
	expect(loadProfiles(dir).get("claude-opus-5-5")).toEqual(defaults.get("claude-opus-5-5"));
	expect(next.get("claude-opus-5-5")).toContain("공통 지침");
});

test("supplemental Gemini notes respect forced and explicitly empty custom prompts", async () => {
	const load = MODULE_LOADERS.gemini;
	if (!load) throw new Error("missing Gemini module");
	for (const enabled of [new Set(["gemini"]), new Set(["intelligence", "gemini"])]) {
		const handlers = new Map<string, Hook>();
		const pi = { on: (name: string, hook: Hook) => handlers.set(name, hook) } as unknown as ExtensionAPI;
		await (await load(enabled)).default(pi, {} as Hub);
		const model = { id: "gemini-4-hydrogen" };
		for (const name of ["before_agent_start", "model_select"]) {
			const handler = handlers.get(name);
			if (!handler) throw new Error(`missing ${name}`);
			for (const override of [{ forceSystemPrompt: "review only" }, { customPrompt: "" }]) {
				expect(await handler({ model, systemPromptOptions: { ...options, ...override }, systemPrompt: "role" }, { model })).toBeUndefined();
			}
		}
	}
});

test("a Gemini display alias cannot attach a second profile to an upstream Intelligence model", async () => {
	const gemini = MODULE_LOADERS.gemini;
	if (!gemini) throw new Error("missing Gemini module");
	const model = { id: "proxy/gemini-4-carbon", upstreamModelId: "gemini-4-neon" };
	expect(profileFor(model)).toBe("gemini-4-neon");
	for (const enabled of [true, false]) {
		const handlers = new Map<string, Hook>();
		const pi = { on: (name: string, hook: Hook) => handlers.set(name, hook) } as unknown as ExtensionAPI;
		const module = await gemini(new Set(enabled ? ["gemini", "intelligence"] : ["gemini"]));
		await module.default(pi, {} as Hub);
		for (const name of ["before_agent_start", "model_select"]) {
			const handler = handlers.get(name);
			if (!handler) throw new Error(`missing ${name}`);
			const result = await handler({ model, systemPromptOptions: options, systemPrompt: "base" }, { model });
			if (enabled) expect(result).toBeUndefined();
			else expect(result).toBeDefined();
		}
	}
});

type Event = { model: { id: string }; systemPromptOptions: BuildSystemPromptOptions; systemPrompt: string; source?: string; preview?: boolean };
type Hook = (event: Event, ctx: { model: Event["model"] }) => Promise<{ systemPrompt: string; systemPromptName?: string; systemPromptCache?: string } | undefined>;
function hooks(presets: Presets | undefined, maximum?: number) {
	const handlers = new Map<string, Hook>();
	const pi = { getAllTools: () => [{ name: "monitor", parameters: { properties: { timeout_ms: { maximum } } } }], on: (name: string, hook: Hook, options?: { previewSafe: boolean }) => {
		if (name === "before_agent_start") expect(options?.previewSafe).toBe(true);
		handlers.set(name, hook);
	} } as unknown as ExtensionAPI;
	registerIntelligence(pi, loadProfiles(directory()), async () => presets);
	return (name: string, event: Event) => {
		const handler = handlers.get(name);
		if (!handler) throw new Error(`missing ${name}`);
		return handler(event, { model: event.model });
	};
}

const options = {
	cwd: "/fixture", selectedTools: ["read", "eval", "apply_patch"],
	toolSnippets: { read: "read fixture", eval: "batch fixture", apply_patch: "edit fixture" },
	promptGuidelines: ["Keep tool instructions"], contextFiles: [{ path: "/fixture/AGENTS.md", content: "PROJECT_RULE" }],
	skills: [], appendSystemPrompt: "USER_APPEND",
};

test("Eval receives the active monitor limit rather than another session's limit", async () => {
	const native: Presets = await import(join(import.meta.dir, "../.host/senpi/dist/bundle/prompt-presets.js"));
	const event = { model: { id: "gpt-6.3-astra" }, systemPromptOptions: options, systemPrompt: "" };
	for (const maximum of [3600000, 86400000, 1234567]) {
		const rendered = await hooks(native, maximum)("model_select", event);
		expect(rendered?.systemPrompt).toContain(String(maximum));
	}
	const noEval = { ...event, systemPromptOptions: { ...options, selectedTools: ["read"] } };
	expect((await hooks(native, 1234567)("model_select", noEval))?.systemPrompt).not.toContain("1234567");
});

test("live OmO renderer preserves the suffix across preview, fallback, revert and fresh turns", async () => {
	const path = join(import.meta.dir, "../.host/senpi/dist/bundle/prompt-presets.js");
	const native: Presets = await import(path);
	const run = hooks(native);
	let previous = "unrelated previous prompt";
	for (const [id, source] of [
		["claude-opus-5-5", "set"], ["gpt-6.3-astra", "fallback"], ["gemini-4-neon", "fallback"],
		["claude-opus-5-6", "fallback"], ["claude-sonnet-5-6", "fallback"],
		["claude-fable-5-1", "fallback"], ["gpt-6.2-sol", "fallback"],
		["muse-ember-1.1", "fallback"], ["deepseek-v4.1-flash", "fallback"],
		["deepseek-v4.1-flash-fast", "fallback"], ["claude-opus-5-5", "fallback-revert"],
	] as const) {
		const model = { id };
		const event = { model, systemPromptOptions: options, systemPrompt: previous, source };
		const switched = await run("model_select", event);
		expect(switched?.systemPromptName).toBe(`omo-mods:${id}`);
		expect(switched?.systemPrompt.split("USER_APPEND")).toHaveLength(2);
		const name = native.resolvePresetName({ modelID: id, providerID: "fixture" });
		let core = "";
		const nativeOptions = { ...options, onParts: (parts: { text: string }[]) => { core = parts[0]?.text ?? ""; } };
		const prompt = name ? native.buildPreset(name, nativeOptions).prompt : native.buildDynamicSystemPrompt(nativeOptions);
		expect(core.length).toBeGreaterThan(0);
		const live = `${prompt}\n\n<role>review only</role>\n\n<mcp>fixture</mcp>`;
		const turn = { ...event, systemPrompt: live };
		const result = await run("before_agent_start", turn);
		expect(result?.systemPromptCache).toBe("stable");
		expect(result?.systemPrompt.endsWith(live.slice(core.length))).toBe(true);
		expect(result?.systemPrompt).toContain(`model="${id}"`);
		expect(result?.systemPrompt).not.toContain(core);
		expect(result?.systemPrompt).toContain("Keep tool instructions");
		expect(result?.systemPrompt).toContain("read fixture");
		for (const snippet of [options.toolSnippets.eval, options.toolSnippets.apply_patch]) {
			expect(switched?.systemPrompt.split(snippet)).toHaveLength(2);
			expect(result?.systemPrompt.split(snippet)).toHaveLength(2);
		}
		expect(result?.systemPrompt.split("PROJECT_RULE")).toHaveLength(2);
		expect(result?.systemPrompt.split("<omo-mods-intelligence ")).toHaveLength(2);
		expect(await run("before_agent_start", { ...turn, preview: true })).toEqual(result);
		previous = result?.systemPrompt ?? "";
		expect(await run("before_agent_start", { ...turn, systemPrompt: previous })).toBeUndefined();
	}
});

test("untuned models get only the shared layer on selection and on the next turn", async () => {
	const native: Presets = await import(join(import.meta.dir, "../.host/senpi/dist/bundle/prompt-presets.js"));
	const run = hooks(native);
	const common = loadProfiles(directory()).get("common");
	expect(common).toBeTruthy();
	for (const id of ["gpt-6-astra", "gpt-6.2-astra", "gpt-6.1-sol", "gemini-4-carbon", "vendor/unknown"]) {
		const event = { model: { id }, systemPrompt: native.buildDynamicSystemPrompt(options), systemPromptOptions: options };
		for (const hook of ["model_select", "before_agent_start"]) {
			const result = await run(hook, event);
			expect(result?.systemPrompt.startsWith(`${common}\n`)).toBe(true);
			expect(result?.systemPrompt.split("<omo-mods-intelligence ")).toHaveLength(2);
			expect(result?.systemPrompt.split("PROJECT_RULE")).toHaveLength(2);
			expect(await run(hook, { ...event, systemPromptOptions: { ...options, customPrompt: "role" } })).toBeUndefined();
		}
	}
});

test("custom roles, forced prompts, foreign cores and absent renderers are left alone", async () => {
	const event = { model: { id: "gemini-4-neon" }, systemPrompt: "child role", systemPromptOptions: options };
	const unavailable = hooks(undefined);
	expect(await unavailable("model_select", event)).toBeUndefined();
	const run = hooks({
		resolvePresetName: () => undefined,
		buildPreset: () => { throw new Error("unexpected preset"); },
		buildDynamicSystemPrompt: () => "unsupported renderer",
	});
	expect(await run("before_agent_start", event)).toBeUndefined();
	const native: Presets = await import(join(import.meta.dir, "../.host/senpi/dist/bundle/prompt-presets.js"));
	const supported = hooks(native);
	expect(await supported("before_agent_start", event)).toBeUndefined();
	expect(await supported("model_select", { ...event, model: { id: "" } })).toBeUndefined();
	for (const override of [{ customPrompt: "review only" }, { forceSystemPrompt: "do not replace" }]) {
		const custom = { ...event, systemPrompt: native.buildDynamicSystemPrompt(options), systemPromptOptions: { ...options, ...override } };
		expect(await supported("model_select", custom)).toBeUndefined();
		expect(await supported("before_agent_start", custom)).toBeUndefined();
	}
});
