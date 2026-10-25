import { describe, expect, test } from "bun:test";
import { parseOpenCodeGo } from "../src/modules/usage/providers/api-credits.ts";

describe("OpenCode Go usage", () => {
	const now = Date.parse("2026-09-23T19:00:00Z");

	test("reads the current usage shape with absolute reset times", () => {
		const parsed = parseOpenCodeGo(
			{
				usage: {
					rolling: { status: "ok", percent: 0, resetsAt: "2026-09-24T00:00:00Z" },
					weekly: { status: "ok", percent: 62, resetsAt: "2026-09-27T23:24:00Z" },
					monthly: { status: "ok", percent: 81, resetsAt: "2026-10-14T03:00:00Z" },
				},
			},
			now,
		);
		expect(parsed.windows.map((w) => [w.id, w.kind, w.usedPercent])).toEqual([["rolling", "5h", 0], ["weekly", "weekly", 62], ["monthly", "monthly", 81]]);
		expect(parsed.windows[0]?.resetsAt).toBe(Date.parse("2026-09-24T00:00:00Z"));
		expect(parsed.tier).toBe("included");
	});

	test("reads the older shape with relative resets, and a full window means exhausted", () => {
		const parsed = parseOpenCodeGo({ rollingUsage: { usagePercent: 100, resetInSec: 600 }, weeklyUsage: { usagePercent: 40, resetInSec: 3_600 } }, now);
		expect(parsed.windows[0]).toMatchObject({ id: "rolling", usedPercent: 100, resetsAt: now + 600_000 });
		expect(parsed.tier).toBe("exhausted");
	});

	test("a response without windows is an error, not an empty success", () => {
		expect(() => parseOpenCodeGo({ ok: true }, now)).toThrow("no quota windows");
	});

	test("the API-only fallback does not claim a subscription level", () => {
		const parsed = parseOpenCodeGo({ usage: { rolling: { percent: 0 } } }, now);
		expect(parsed.plan).toBe("OpenCode Go");
	});
});
