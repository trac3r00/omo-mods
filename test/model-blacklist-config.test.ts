import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	blacklistConfigPath,
	blockedBy,
	parseBlacklistConfig,
	readBlacklistConfig,
	writeBlacklistConfig,
} from "../src/modules/model-blacklist/config.ts";

function withDir<T>(run: (dir: string) => T): T {
	const dir = mkdtempSync(join(tmpdir(), "model-blacklist-"));
	try {
		return run(dir);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

describe("blockedBy", () => {
	test("matches exact IDs case-sensitively", () => {
		expect(blockedBy("openai/gpt-4.1", ["openai/gpt-4.1"])).toBe("openai/gpt-4.1");
		expect(blockedBy("openai/gpt-4.1-mini", ["openai/gpt-4.1"])).toBeUndefined();
		expect(blockedBy("openai/GPT-4.1", ["openai/gpt-4.1"])).toBeUndefined();
	});

	test("supports * and ? without crossing the provider separator", () => {
		expect(blockedBy("openai/gpt-4.1", ["openai/*"])).toBe("openai/*");
		expect(blockedBy("openai/gpt-4.1", ["anthropic/*"])).toBeUndefined();
		expect(blockedBy("openai/gpt-4", ["openai/gpt-?"])).toBe("openai/gpt-?");
		expect(blockedBy("openai/gpt-45", ["openai/gpt-?"])).toBeUndefined();
		expect(blockedBy("openai/gpt-4.1", ["*"])).toBeUndefined();
	});

	test("supports bracket and brace patterns", () => {
		expect(blockedBy("openai/gpt-4", ["openai/gpt-[34]"])).toBe("openai/gpt-[34]");
		expect(blockedBy("openai/gpt-5", ["openai/gpt-[34]"])).toBeUndefined();
		expect(blockedBy("google/gemini", ["{openai,google}/*"])).toBe("{openai,google}/*");
		expect(blockedBy("xai/grok", ["{openai,google}/*"])).toBeUndefined();
	});

	test("later rules win: exceptions unblock and later rules re-block", () => {
		const rules = ["openai/*", "!openai/gpt-4.1"];
		expect(blockedBy("openai/gpt-4.1", rules)).toBeUndefined();
		expect(blockedBy("openai/o3", rules)).toBe("openai/*");
		expect(blockedBy("openai/gpt-4.1", [...rules, "openai/gpt-4.*"])).toBe("openai/gpt-4.*");
		expect(blockedBy("openai/gpt-4.1", ["!openai/gpt-4.1", "openai/*"])).toBe("openai/*");
	});

	test("scopes exceptions to their provider", () => {
		const rules = ["*/gpt-4.1", "!openai/*"];
		expect(blockedBy("openai/gpt-4.1", rules)).toBeUndefined();
		expect(blockedBy("azure/gpt-4.1", rules)).toBe("*/gpt-4.1");
	});

	test("returns undefined for an empty list", () => {
		expect(blockedBy("openai/gpt-4.1", [])).toBeUndefined();
	});
});

describe("parseBlacklistConfig", () => {
	test("absent models yields an empty list", () => {
		expect(parseBlacklistConfig({})).toEqual({ models: [] });
		expect(parseBlacklistConfig({ models: [] })).toEqual({ models: [] });
	});

	test("trims patterns and preserves ordered duplicates", () => {
		expect(parseBlacklistConfig({ models: ["  openai/*  ", " !openai/o3", "openai/*"] })).toEqual({
			models: ["openai/*", "!openai/o3", "openai/*"],
		});
	});

	test("rejects malformed shapes and patterns", () => {
		for (const bad of [null, [], "x", 3, { models: "openai/*" }, { models: [1] }, { models: [null] }]) {
			expect(() => parseBlacklistConfig(bad)).toThrow();
		}
		for (const pattern of ["", "   ", "!", " ! ", "gpt-4.1", "!gpt-4.1", "/gpt", "openai/", "!openai/"]) {
			expect(() => parseBlacklistConfig({ models: [pattern] })).toThrow();
		}
	});
});

describe("blacklist file", () => {
	test("path is model-blacklist.json inside the data dir", () => {
		expect(blacklistConfigPath("/d")).toBe(join("/d", "model-blacklist.json"));
	});

	test("missing file reads as empty", () => {
		withDir((dir) => expect(readBlacklistConfig(dir)).toEqual({ models: [] }));
	});

	test("malformed JSON or invalid content throws instead of disabling protection", () => {
		withDir((dir) => {
			writeFileSync(blacklistConfigPath(dir), "{ not json");
			expect(() => readBlacklistConfig(dir)).toThrow();
			writeFileSync(blacklistConfigPath(dir), JSON.stringify(["openai/*"]));
			expect(() => readBlacklistConfig(dir)).toThrow();
			writeFileSync(blacklistConfigPath(dir), JSON.stringify({ models: ["!"] }));
			expect(() => readBlacklistConfig(dir)).toThrow();
		});
	});

	test("write then read roundtrips, creating the directory", () => {
		withDir((dir) => {
			const nested = join(dir, "a", "b");
			const config = { models: ["openai/*", "!openai/o3", "openai/*"] };
			writeBlacklistConfig(nested, config);
			expect(readBlacklistConfig(nested)).toEqual(config);
		});
	});

	test("write refuses invalid config", () => {
		withDir((dir) => {
			mkdirSync(dir, { recursive: true });
			expect(() => writeBlacklistConfig(dir, { models: ["bad"] })).toThrow();
			expect(readBlacklistConfig(dir)).toEqual({ models: [] });
		});
	});
});
