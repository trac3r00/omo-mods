import { describe, expect, test } from "bun:test";
import { AnthropicConfigError, parseAnthropicSetup } from "../src/modules/anthropic/config.ts";

describe("parseAnthropicSetup", () => {
	test("applies plan defaults", () => {
		expect(parseAnthropicSetup({})).toEqual({
			id: "anthropic-api",
			baseUrl: "https://api.anthropic.com",
			keyEnv: "ANTHROPIC_API_KEY",
			models: ["claude-opus-5-5"],
			cacheRetention: "short",
			timeoutMs: 300_000,
			maxRetries: 1,
			maxRetryDelayMs: 10_000,
			serviceTier: "standard_only",
			fallbacks: [],
		});
	});

	test("accepts explicit policy overrides and normalizes duplicates and endpoint slash", () => {
		expect(parseAnthropicSetup({
			id: "team-anthropic",
			baseUrl: "https://gateway.example/v1///",
			keyEnv: "TEAM_ANTHROPIC_KEY",
			models: ["claude-sonnet-4-5", "claude-sonnet-4-5"],
			cacheRetention: "none",
			timeoutMs: 600_000,
			maxRetries: 3,
			maxRetryDelayMs: 0,
			serviceTier: "auto",
			fallbacks: ["openai/gpt-4.1:high", "openai/gpt-4.1:high"],
		})).toEqual({
			id: "team-anthropic",
			baseUrl: "https://gateway.example/v1",
			keyEnv: "TEAM_ANTHROPIC_KEY",
			models: ["claude-sonnet-4-5"],
			cacheRetention: "none",
			timeoutMs: 600_000,
			maxRetries: 3,
			maxRetryDelayMs: 0,
			serviceTier: "auto",
			fallbacks: ["openai/gpt-4.1:high"],
		});
		expect(parseAnthropicSetup({ baseUrl: "http://localhost:8080/" }).baseUrl).toBe("http://localhost:8080");
	});

	test("accepts an explicit empty fallbacks array", () => {
		expect(parseAnthropicSetup({ fallbacks: [] }).fallbacks).toEqual([]);
	});

	const invalidInputs: unknown[] = [
		{ id: "anthropic" },
		{ id: "subscription" },
		{ id: "openai" },
		{ id: "omo" },
		{ id: "opengateway" },
		{ id: "openrouter" },
		{ id: "chatgpt-subscription" },
		{ id: "anthropic-subscription" },
		{ id: "constructor" },
		{ id: "prototype" },
		{ id: "__proto__" },
		{ ["__proto__"]: { polluted: true } },
		{ ["constructor"]: "bad" },
		{ keyEnv: "sk-ant-literal-secret" },
		{ keyEnv: "BAD-NAME" },
		{ apiKey: "sk-ant-literal-secret" },
		{ baseUrl: "https://user:pass@example.com" },
		{ baseUrl: "https://example.com?key=x" },
		{ baseUrl: "https://example.com/#fragment" },
		{ baseUrl: "http://example.com" },
		{ cacheRetention: "long", baseUrl: "https://gateway.example" },
		{ models: [] },
		{ models: ["bad/model/id"] },
		{ fallbacks: [""] },
		{ fallbacks: ["gpt-4.1"] },
		{ timeoutMs: 999 },
		{ timeoutMs: 600_001 },
		{ maxRetries: -1 },
		{ maxRetries: 4 },
		{ maxRetryDelayMs: 60_001 },
		{ serviceTier: "fast" },
		{ unknown: "field" },
	];
	test.each(invalidInputs.map((input) => [input]))("rejects invalid input %#", (input) => {
		expect(() => parseAnthropicSetup(input)).toThrow(AnthropicConfigError);
	});

	test("rejects non-object input and non-loopback HTTP endpoints", () => {
		expect(() => parseAnthropicSetup(null)).toThrow(AnthropicConfigError);
		expect(() => parseAnthropicSetup([])).toThrow(AnthropicConfigError);
		expect(() => parseAnthropicSetup({ baseUrl: "http://192.168.1.4" })).toThrow(AnthropicConfigError);
	});
});
