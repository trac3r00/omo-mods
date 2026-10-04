import { expect, test } from "bun:test";
import { parseModelPrices } from "../src/modules/proxy/pricing.ts";
import { formatOpenGatewayPrices, formatOpenGatewayStatus, openGatewayWindowLines } from "../src/modules/usage/opengateway-status.ts";

function model(base: number, current: number, next: number, at: string) {
	return {
		provider: "sionic-ai",
		modelOwner: "deepseek",
		modelName: "deepseek-v4.1-flash-ultrafast",
		inputCostPerToken: base,
		outputCostPerToken: base * 4,
		discountPercent: null,
		axisPrices: {},
		pricing: {
			current: { source: "SCHEDULE_FIXED", effectivePrice: { inputCostPerToken: current, outputCostPerToken: current * 4 }, schedule: { ruleId: "daily" } },
			next: { source: "SCHEDULE_FIXED", effectivePrice: { inputCostPerToken: next, outputCostPerToken: next * 4 }, schedule: { ruleId: "daily" }, at },
		},
	};
}

const prices = parseModelPrices({
	"sionic-ai/deepseek-v4.1-flash-ultrafast": model(3e-7, 1.5e-7, 3e-8, "2026-10-03T15:00:00Z"),
	"sionic-ai/glm-5.3-flash-ultrafast": {
		...model(1.5e-7, 4.5e-8, 1.05e-7, "2026-10-04T03:00:00Z"),
		modelOwner: "z-ai",
		modelName: "glm-5.3-flash-ultrafast",
	},
	"openai/gpt-4o": {
		...model(3e-7, 3e-7, 3e-7, "2026-10-04T03:00:00Z"),
		modelOwner: "openai",
		modelName: "gpt-4o",
		pricing: { current: { source: "LIST", effectivePrice: { inputCostPerToken: 3e-7, outputCostPerToken: 6e-7 } }, next: null },
	},
});

test("status lines report each window as a discount with local transition timing", () => {
	const lines = openGatewayWindowLines(prices, ["openai/gated-model"], Date.parse("2026-10-03T14:00:00Z"));
	const peak = lines.find((line) => line.model === "sionic-ai/deepseek-v4.1-flash-ultrafast")!;
	expect(peak.tier).toBe("normal");
	expect(peak.retryAfterSeconds).toBe(3600);
	expect(peak.nextChangeAt).toBe("2026-10-03T15:00:00Z");
	const status = formatOpenGatewayStatus({ lines: [peak], timeZone: "America/New_York" });
	expect(status).toContain("-50% now (peak window)");
	expect(status).toContain("$0.1500/M in");
	expect(status).toContain("$0.6000/M out");
	expect(status).toContain("then -90% at 11:00 EDT (in 1h 00m)");
	const offPeak = lines.find((line) => line.model === "sionic-ai/glm-5.3-flash-ultrafast")!;
	expect(offPeak.tier).toBe("discounted");
	const offPeakStatus = formatOpenGatewayStatus({ lines: [offPeak], timeZone: "America/New_York" });
	expect(offPeakStatus).toContain("-70% now");
	expect(offPeakStatus).toContain("then -30% at 23:00 EDT");
});

test("price filters are case-insensitive and include all matching models", () => {
	const filtered = formatOpenGatewayPrices(prices, "DEEPSEEK", "America/New_York");
	expect(filtered).toContain("sionic-ai/deepseek-v4.1-flash-ultrafast: -50% now (peak window)");
	expect(filtered).toContain("$0.1500/M in");
	expect(filtered).toContain("$0.6000/M out");
	expect(filtered).toContain("then -90% at 11:00 EDT");
	expect(formatOpenGatewayPrices(prices, "OPENAI")).toContain("openai/gpt-4o: list price");
});

test("an unknown window is said so instead of being labelled as a price", () => {
	const unknownLines = openGatewayWindowLines(prices, ["sionic-ai/absent-model"], Date.parse("2026-10-03T14:00:00Z"));
	const status = formatOpenGatewayStatus({ lines: unknownLines });
	expect(status).toContain("sionic-ai/absent-model: pricing window unknown");
	expect(status).toContain("sionic-ai/glm-5.3-flash-ultrafast: -70% now");
});

test("status includes balance, proxy and stale balance state", () => {
	const status = formatOpenGatewayStatus({
		lines: [],
		balance: { balance: 12.5, currency: "USD", plan: "Pro", stale: true },
		proxy: { running: true, url: "http://127.0.0.1:8787" },
	});
	expect(status).toContain("Balance: USD 12.50 (Pro) (stale)");
	expect(status).toContain("Proxy: running at http://127.0.0.1:8787");
});
