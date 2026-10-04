import { describe, expect, test } from "bun:test";
import { EMPTY_BURN, neededPercent, noteRunStart, noteUsageReading } from "../src/modules/usage/burn.ts";
import { classifyFailure, pausedErrorMessage, TURN_RETRY_SUPPRESSION_PREFIX, type FailureClass } from "../src/modules/usage/classify.ts";

describe("classifyFailure", () => {
	test.each<[string, FailureClass]>([
		["529 {\"type\":\"error\",\"error\":{\"type\":\"overloaded_error\",\"message\":\"Overloaded\"}}", "server"],
		["502 Bad Gateway", "server"],
		["Internal server error", "server"],
		["fetch failed: ECONNRESET", "server"],
		["Idle timeout waiting for provider stream after 90000ms", "timeout"],
		["Provider stream start timed out after 90000ms (raise streamStartTimeoutMs)", "timeout"],
		["request timed out", "timeout"],
		["Gateway timeout 504", "server"],
		["WebSocket closed 1006", "server"],
		["The model is temporarily unavailable. Please try again later.", "server"],
		["429 You've hit your usage limit. Upgrade to Pro", "account"],
		["Rate limit reached for requests", "account"],
		["503 quota exceeded for this account", "account"],
		["401 Unauthorized: invalid token", "account"],
		["API Error: 400 Claude Code 2.1.278 does not support this model", "account"],
		["503 upstream account service unavailable", "server"],
		["WebSocket closed 1006", "server"],
		["WebSocket connect timeout", "server"],
		["WebSocket closed 1008: policy violation", "other"],
		["429 Too Many Requests: upstream rate limit", "account"],
		["OAuth token has expired", "account"],
		["prompt is too long: 210000 tokens > 200000 maximum", "context"],
		["tool validation failed", "other"],
	])("%s -> %s", (message, expected) => {
		expect(classifyFailure(message)).toBe(expected);
	});

	test("paused message carries the engine's no-retry marker", () => {
		expect(pausedErrorMessage("502 Bad Gateway").startsWith(TURN_RETRY_SUPPRESSION_PREFIX)).toBe(true);
	});
});

describe("compareVersions", () => {
	test("orders numerically", async () => {
		const { compareVersions } = await import("../src/modules/usage/engine.ts");
		expect(compareVersions("0.1.10", "0.1.9")).toBeGreaterThan(0);
		expect(compareVersions("0.1.0", "0.1.0")).toBe(0);
	});
});

describe("burn estimate", () => {
	test("learns percent per run and scales the needed headroom", () => {
		const reset = { resetsAt: 5 };
		let state = noteRunStart(EMPTY_BURN, "p/a", { usedPercent: 10, ...reset });
		state = noteRunStart(state, "p/a", { usedPercent: 10, ...reset });
		state = noteUsageReading(state, "p/a", { usedPercent: 14, ...reset });
		expect(state.perRun["p/a"]).toBe(2);
		expect(neededPercent(state, "p", "a", 1)).toBe(3);
		expect(neededPercent(state, "p", "a", 5)).toBe(5);
		expect(neededPercent(state, "p", "fresh-account", 1)).toBe(3);
		expect(neededPercent(state, "other", undefined, 2)).toBe(2);
	});

	test("a window reset discards the baseline instead of learning a negative cost", () => {
		let state = noteRunStart(EMPTY_BURN, "p/a", { usedPercent: 90, resetsAt: 5 });
		state = noteUsageReading(state, "p/a", { usedPercent: 2, resetsAt: 9 });
		expect(state.perRun["p/a"]).toBeUndefined();
		expect(state.baseline["p/a"]).toBeUndefined();
	});
});
