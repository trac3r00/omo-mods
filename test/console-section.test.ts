import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { consoleSection, type ConsoleDeps } from "../src/modules/console/section.ts";
import { parseJsonc, readSetupState, type SetupState } from "../src/modules/console/state.ts";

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

	test("parseJsonc keeps comment markers inside strings", () => {
		expect(parseJsonc('{"a": "x // y", /* c */ "b": [1,],}')).toEqual({ a: "x // y", b: [1] });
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
