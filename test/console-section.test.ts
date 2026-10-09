import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { consoleSection, type ConsoleDeps } from "../src/modules/console/section.ts";
import { parseJsonc, readSetupState, type SetupState } from "../src/modules/console/state.ts";
import type { NativeAnthropic } from "../src/modules/anthropic/native.ts";

const SECRETS = ["SECRET-ACCESS-1", "SECRET-REFRESH-2", "SECRET-KEY-3", "SECRET-APIKEY-4"];
const INFO = [
	{ id: "guard", description: "safety" },
	{ id: "usage", description: "usage" },
	{ id: "chat", description: "chat" },
];

let root: string;
let home: string;
let agentDir: string;
let dataDir: string;

function deps(extra: Partial<ConsoleDeps> = {}): ConsoleDeps {
	return { agentDir, dataDir, home, moduleInfo: () => INFO, ...extra };
}

const native = {
	catalog: [{
		id: "claude-opus-5-5",
		name: "Claude Opus 5.5",
		api: "anthropic-messages",
		provider: "anthropic",
		baseUrl: "https://api.anthropic.com",
		reasoning: true,
		contextWindow: 200_000,
		maxTokens: 32_000,
		input: ["text", "image"],
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
	} satisfies NativeAnthropic["catalog"][number]],
	streamSimple: (() => undefined) as unknown as NativeAnthropic["streamSimple"],
};

beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), "console-section-"));
	home = join(root, "home");
	agentDir = join(root, "agent");
	dataDir = join(agentDir, "omo-mods");
	mkdirSync(join(home, ".omo"), { recursive: true });
	mkdirSync(agentDir, { recursive: true });
	writeFileSync(
		join(home, ".omo", "omo.jsonc"),
		`{
	// presets
	"models": {
		"zeta": { "model": "anthropic/claude-x", "reasoning": "high", },
		/* block comment */
		"alpha": { "model": "openai/gpt-y" }, // trailing
	},
	"agents": { "build": { "models": ["alpha", "zeta",], }, "audit": { "models": ["zeta"] } },
	"categories": { "quick": { "models": ["alpha"] } },
	"note": "has // not a comment",
}`,
	);
	writeFileSync(join(agentDir, "settings.json"), JSON.stringify({ defaultProvider: "anthropic", defaultModel: "claude-x", defaultThinkingLevel: "high" }));
	writeFileSync(
		join(agentDir, "auth.json"),
		JSON.stringify({
			anthropic: {
				type: "oauth",
				pinned: "work",
				accounts: [
					{ name: "work", displayName: "Work", access: SECRETS[0], refresh: SECRETS[1], blockedUntil: Date.now() + 60_000 },
					{ name: "home", access: SECRETS[0], blockedUntil: Date.now() - 60_000 },
				],
			},
			openai: { type: "api_key", key: SECRETS[2] },
		}),
	);
	writeFileSync(join(agentDir, "models.json"), JSON.stringify({ providers: { local: { baseUrl: "http://localhost:1/v1", api: "openai-completions", apiKey: SECRETS[3], models: [{ id: "m" }] }, open: { baseUrl: "http://x", models: [] } } }));
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("setup state", () => {
	test("parses JSONC presets, agents and categories sorted by name", () => {
		const state = readSetupState({ agentDir, home, dataDir, moduleInfo: INFO });
		expect(state.errors).toEqual([]);
		expect(state.presets).toEqual([{ name: "alpha", model: "openai/gpt-y" }, { name: "zeta", model: "anthropic/claude-x", reasoning: "high" }]);
		expect(state.agents.map((a) => a.name)).toEqual(["audit", "build"]);
		expect(state.agents[1]?.models).toEqual(["alpha", "zeta"]);
		expect(state.categories).toEqual([{ name: "quick", models: ["alpha"] }]);
		expect(state.defaults).toEqual({ provider: "anthropic", model: "claude-x", thinking: "high" });
	});

	test("lists providers and accounts without leaking secrets", () => {
		const state = readSetupState({ agentDir, home, dataDir, moduleInfo: INFO });
		const anthropic = state.providers.find((p) => p.id === "anthropic");
		expect(anthropic?.pinned).toBe("work");
		expect(anthropic?.accounts).toEqual([{ name: "work", label: "Work", blocked: true }, { name: "home", blocked: false }]);
		expect(state.providers.find((p) => p.id === "openai")?.accounts).toEqual([{ name: "default", blocked: false }]);
		expect(state.customProviders.find((p) => p.id === "local")).toEqual({ id: "local", baseUrl: "http://localhost:1/v1", api: "openai-completions", models: 1, hasKey: true });
		expect(state.customProviders.find((p) => p.id === "open")?.hasKey).toBe(false);
		const json = JSON.stringify(state);
		for (const secret of SECRETS) expect(json).not.toContain(secret);
	});

	test("missing files become errors, not exceptions", () => {
		rmSync(join(agentDir, "auth.json"));
		rmSync(join(home, ".omo", "omo.jsonc"));
		const state: SetupState = readSetupState({ agentDir, home, dataDir, moduleInfo: INFO });
		expect(state.errors.length).toBe(2);
		expect(state.providers).toEqual([]);
	});

	test("reports Anthropic policy read failures in setup errors", () => {
		mkdirSync(join(dataDir, "anthropic"), { recursive: true });
		writeFileSync(join(dataDir, "anthropic", "providers.json"), "{");
		const state = readSetupState({ agentDir, home, dataDir, moduleInfo: INFO });
		expect(state.errors.some((error) => error.startsWith("Anthropic setup:"))).toBe(true);
		expect(state.anthropic).toEqual({ catalog: [], policies: [], watchdogs: {} });
	});

	test("reports a missing environment key without exposing a value", () => {
		mkdirSync(join(dataDir, "anthropic"), { recursive: true });
		writeFileSync(join(dataDir, "anthropic", "providers.json"), JSON.stringify({
			version: 1,
			providers: { "test-provider": {
				id: "test-provider",
				baseUrl: "https://api.anthropic.com",
				keyEnv: "TEST_CONSOLE_MISSING_KEY",
				models: ["claude-opus-5-5"],
				cacheRetention: "short",
				timeoutMs: 300_000,
				maxRetries: 1,
				maxRetryDelayMs: 10_000,
				serviceTier: "standard_only",
				fallbacks: [],
			} },
		}));
		delete process.env.TEST_CONSOLE_MISSING_KEY;
		const state = readSetupState({ agentDir, home, dataDir, moduleInfo: INFO });
		expect(state.anthropic.policies[0]?.keyPresent).toBe(false);
		expect(JSON.stringify(state)).not.toContain("undefined");
	});

	test("parseJsonc keeps comment markers inside strings", () => {
		expect(parseJsonc('{"a": "x // y", /* c */ "b": [1,],}')).toEqual({ a: "x // y", b: [1] });
	});

	test("exposes Anthropic catalog and managed policy without key values", async () => {
		process.env.TEST_ANTHROPIC_SECRET = "do-not-leak";
		try {
			const section = consoleSection(deps({ loadAnthropic: async () => native }));
			const result = (await section.state?.()) as SetupState;
			expect(result.anthropic.catalog).toEqual([{ id: "claude-opus-5-5", name: "Claude Opus 5.5" }]);
			expect(result.anthropic.policies).toEqual([]);
			expect(JSON.stringify(result)).not.toContain("do-not-leak");
		} finally {
			delete process.env.TEST_ANTHROPIC_SECRET;
		}
	});

	test("Anthropic save is loopback-only, validates input, and preserves unrelated settings", async () => {
		const original = {
			defaultProvider: "openai",
			defaultModel: "gpt-example",
			retry: { providers: { openai: { turn: { maxRetries: 4 } } } },
			fallbackChains: { "openai/gpt-example": ["openai/gpt-safe"] },
		};
		writeFileSync(join(agentDir, "settings.json"), JSON.stringify(original));
		const originalModels = readFileSync(join(agentDir, "models.json"), "utf8");
		const section = consoleSection(deps({ loadAnthropic: async () => native }));
		const input = { id: "team-anthropic", keyEnv: "TEST_ANTHROPIC_SECRET" };
		for (const context of [undefined, { remote: true }]) {
			await expect(section.action?.("anthropic-save", input, context)).rejects.toThrow();
			expect(JSON.parse(readFileSync(join(agentDir, "settings.json"), "utf8"))).toEqual(original);
			expect(readFileSync(join(agentDir, "models.json"), "utf8")).toBe(originalModels);
			expect(() => readFileSync(join(dataDir, "anthropic", "providers.json"), "utf8")).toThrow();
		}
		await expect(section.action?.("anthropic-save", { ...input, timeoutMs: -1 }, { remote: false })).rejects.toThrow();
		expect(JSON.parse(readFileSync(join(agentDir, "settings.json"), "utf8"))).toEqual(original);
		process.env.TEST_ANTHROPIC_SECRET = "do-not-leak";
		try {
			const result = (await section.action?.("anthropic-save", input, { remote: false })) as { state: SetupState; selector: string; note: string };
			expect(result.selector).toBe("team-anthropic/claude-opus-5-5");
			expect(result.state.anthropic.policies[0]).toMatchObject({ id: "team-anthropic", keyEnv: "TEST_ANTHROPIC_SECRET", keyPresent: true });
			const files = ["models.json", "settings.json", "omo-mods/anthropic/providers.json"]
				.map((path) => readFileSync(join(agentDir, path), "utf8"))
				.join("\n");
			expect(files).not.toContain("do-not-leak");
			expect(JSON.parse(readFileSync(join(agentDir, "settings.json"), "utf8"))).toMatchObject({
				defaultProvider: "openai",
				defaultModel: "gpt-example",
				retry: { providers: { openai: { turn: { maxRetries: 4 } }, "team-anthropic": { turn: { maxRetries: 0 } } } },
				fallbackChains: { "openai/gpt-example": ["openai/gpt-safe"], "team-anthropic/claude-opus-5-5": [] },
			});
		} finally {
			delete process.env.TEST_ANTHROPIC_SECRET;
		}
	});
});

describe("setup actions", () => {
	test("modules writes modules.json", async () => {
		const section = consoleSection(deps());
		const result = (await section.action?.("modules", { words: ["off", "chat"] }, { remote: false })) as { note: string; state: SetupState };
		expect(result.note).toContain("/mods reload");
		expect(JSON.parse(readFileSync(join(dataDir, "modules.json"), "utf8")).disabled).toEqual(["chat"]);
		expect(result.state.modules.available.find((m) => m.id === "chat")?.enabled).toBe(false);
	});

	test("import-setup and credential export refuse non-local callers", async () => {
		const section = consoleSection(
			deps({
				exportSetup: async () => ({ filename: "s.zip", data: Buffer.from("zip"), files: ["a"] }),
				importSetup: async () => ({ actions: [], applied: true }),
			}),
		);
		for (const context of [undefined, { remote: true }]) {
			await expect(section.action?.("import-setup", { base64: "AA==" }, context)).rejects.toThrow();
			await expect(section.action?.("export-setup", { withCredentials: true }, context)).rejects.toThrow("Credentials are only exported");
		}
		const plain = (await section.action?.("export-setup", {}, { remote: true })) as { base64: string; bytes: number };
		expect(plain.base64).toBe(Buffer.from("zip").toString("base64"));
		expect(plain.bytes).toBe(3);
		expect(await section.action?.("import-setup", { base64: "AA==", dryRun: true }, { remote: false })).toEqual({ actions: [], applied: true });
	});

	test("remote on/off is local only and unknown actions throw", async () => {
		const calls: string[] = [];
		const section = consoleSection(deps({ remote: () => ({ status: async () => "off", on: async () => (calls.push("on"), "on"), off: async () => "off" }) }));
		await expect(section.action?.("remote", { op: "on" })).rejects.toThrow("from this Mac");
		await expect(section.action?.("remote", { op: "on" }, { remote: true })).rejects.toThrow("from this Mac");
		expect(await section.action?.("remote", { op: "status" }, { remote: true })).toEqual({ text: "off" });
		expect(await section.action?.("remote", { op: "on" }, { remote: false })).toEqual({ text: "on" });
		expect(calls).toEqual(["on"]);
		await expect(section.action?.("nope", {}, { remote: false })).rejects.toThrow("unknown action nope");
	});
});
