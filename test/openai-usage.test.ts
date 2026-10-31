import { afterEach, describe, expect, test } from "bun:test";
import { parseOpenAiCosts, readOpenAiUsage } from "../src/modules/usage/providers/openai.ts";

const originalFetch = globalThis.fetch;

function stubFetch(fetcher: (...args: Parameters<typeof fetch>) => ReturnType<typeof fetch>): void {
	globalThis.fetch = Object.assign(fetcher, { preconnect: originalFetch.preconnect });
}

afterEach(() => {
	globalThis.fetch = originalFetch;
});

describe("OpenAI usage", () => {
	test("costs parser sums all spend and splits current UTC day", () => {
		const now = Date.UTC(2026, 9, 30, 12);
		const today = Date.UTC(2026, 9, 30) / 1_000;
		const yesterday = today - 86_400;
		expect(parseOpenAiCosts({
			data: [
				{ start_time: yesterday, results: [{ amount: { value: 2, currency: "usd" } }] },
				{ start_time: today, results: [{ amount: { value: 3, currency: "usd" } }, { amount: { value: 1, currency: "usd" } }] },
				{ start_time: today, results: [{ amount: { value: "bad", currency: "usd" } }] },
			],
		}, now)).toEqual({ daily: 4, monthly: 6 });
	});

	test("without admin key reports local spend limitation", async () => {
		let calls = 0;
		stubFetch(async () => {
			calls++;
			return new Response("{}", { status: 200 });
		});
		const result = await readOpenAiUsage("sk-project-x", undefined, "");
		expect(result.tier).toBe("included");
		expect(result.error).toContain("Admin key");
		expect(calls).toBe(1);
	});

	test("rejects a failed models request", async () => {
		stubFetch(async () => new Response("{}", { status: 401 }));
		await expect(readOpenAiUsage("sk-project-x", undefined, "")).rejects.toThrow("401");
	});

	test("admin key reads organization costs", async () => {
		const urls: string[] = [];
		const now = Date.now();
		const today = Math.floor(Date.UTC(
			new Date(now).getUTCFullYear(),
			new Date(now).getUTCMonth(),
			new Date(now).getUTCDate(),
		) / 1_000);
		stubFetch(async (input) => {
			const url = String(input);
			urls.push(url);
			if (url.endsWith("/v1/models")) return new Response("{}", { status: 200 });
			return Response.json({ data: [
				{ start_time: today - 86_400, results: [{ amount: { value: 2, currency: "usd" } }] },
				{ start_time: today, results: [{ amount: { value: 3, currency: "usd" } }] },
			] });
		});
		const result = await readOpenAiUsage("sk-admin-x", undefined, "");
		expect(urls[1]).toContain("/v1/organization/costs");
		expect(result.spend).toMatchObject({ monthly: 5, daily: 3, currency: "USD" });
	});

	test("costs failure returns an error without spend", async () => {
		stubFetch(async (input) => String(input).endsWith("/v1/models")
			? new Response("{}", { status: 200 })
			: new Response("{}", { status: 403 }));
		const result = await readOpenAiUsage("sk-admin-x", undefined, "");
		expect(result.spend).toBeUndefined();
		expect(result.error).toContain("403");
	});
});
