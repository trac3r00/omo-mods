import { expect, test } from "bun:test";
import { parseModelPrices, type ModelPrice } from "../src/modules/proxy/pricing.ts";
import { formatChangeTime } from "../src/modules/proxy/time.ts";
import { formatActiveModelNotice, formatWindowBanner, formatWindowNotice } from "../src/modules/usage/opengateway-notice.ts";
import type { WindowTransition } from "../src/modules/proxy/window-monitor.ts";

function scheduled(currentInput: number, nextInput: number | undefined, at?: string): Record<string, unknown> {
	return {
		provider: "sionic-ai",
		modelOwner: "deepseek",
		modelName: "deepseek-v4.1-flash-ultrafast",
		inputCostPerToken: 3e-7,
		outputCostPerToken: 1.2e-6,
		pricing: {
			current: {
				source: "SCHEDULE_FIXED",
				effectivePrice: { inputCostPerToken: currentInput, outputCostPerToken: currentInput * 4 },
				schedule: { ruleId: "rule-current", ruleType: "RECURRING", priceKind: "FIXED_PRICE" },
			},
			next: nextInput === undefined ? null : {
				source: "SCHEDULE_FIXED",
				effectivePrice: { inputCostPerToken: nextInput, outputCostPerToken: nextInput * 4 },
				schedule: { ruleId: "rule-next", ruleType: "RECURRING", priceKind: "FIXED_PRICE" },
				at,
			},
		},
	};
}

const modelId = "sionic-ai/deepseek-v4.1-flash-ultrafast";
const peakPrices = (): Map<string, ModelPrice> =>
	parseModelPrices({ [modelId]: scheduled(1.5e-7, 3e-8, "2026-10-03T15:00:00Z") });
const offPeakPrices = (): Map<string, ModelPrice> =>
	parseModelPrices({ [modelId]: scheduled(3e-8, 1.5e-7, "2026-10-04T03:00:00Z") });

function transition(model: string, tier: "normal" | "discounted", label: string): WindowTransition {
	return {
		model,
		from: { tier: tier === "normal" ? "discounted" : "normal", label: "-90%" },
		to: { tier, label },
		message: `${model}: ${label} now (was -90%)`,
	};
}

test("active peak-window model notice is urgent and includes the next discount", () => {
	const notice = formatActiveModelNotice(modelId, peakPrices(), "UTC");
	expect(notice?.level).toBe("error");
	expect(notice?.urgent).toBe(true);
	expect(notice?.message).toContain("-50% now (peak window)");
	expect(notice?.message).toContain("then -90% at");
});

test("active off-peak model notice is informational and includes the next discount", () => {
	const notice = formatActiveModelNotice(modelId, offPeakPrices(), "UTC");
	expect(notice?.level).toBe("info");
	expect(notice?.urgent).toBe(false);
	expect(notice?.message).toContain("-90% now");
	expect(notice?.message).not.toContain("(peak window)");
	expect(notice?.message).toContain("then -50% at");
});

test("non-scheduled and unknown models have no active notice", () => {
	const prices = parseModelPrices({ "sionic-ai/list-model": {
		provider: "sionic-ai",
		modelOwner: "list",
		modelName: "list-model",
		inputCostPerToken: 1e-6,
		outputCostPerToken: 4e-6,
		pricing: {
			current: { source: "LIST", effectivePrice: { inputCostPerToken: 1e-6, outputCostPerToken: 4e-6 } },
		},
	} });
	expect(formatActiveModelNotice("sionic-ai/list-model", prices)).toBeUndefined();
	expect(formatActiveModelNotice("unknown-model", prices)).toBeUndefined();
});

test("window notice aggregates transitions and is an error when any reaches peak", () => {
	const notice = formatWindowNotice([
		transition("model-a", "normal", "-50%"),
		transition("model-b", "discounted", "-90%"),
	]);
	expect(notice?.message).toBe("OpenGateway peak pricing - the deep discount is off\nmodel-a: -50% now (was -90%)\nmodel-b: -90% now (was -90%)");
	expect(notice?.level).toBe("error");
	expect(notice?.urgent).toBe(true);
});

test("window notice lines name the model, the weekday of a later change, and a countdown in the user's zone", () => {
	const notice = formatWindowNotice([{
		model: modelId,
		from: { tier: "normal", label: "-50%" },
		to: { tier: "discounted", label: "-90%" },
		message: "",
		nextLabel: "-50%",
		nextAt: "2026-10-26T01:00:00Z",
	}], "America/New_York", Date.parse("2026-10-25T03:00:00Z"));
	expect(notice?.message).toBe("OpenGateway deep discount is on\ndeepseek-v4.1-flash-ultrafast: -90% now (was -50%); then -50% at Sun 21:00 EDT (in 22h 00m)");
	expect(notice?.level).toBe("info");
});

test("a schedule that ended is a peak-colored notice", () => {
	const notice = formatWindowNotice([{ model: modelId, from: { tier: "discounted", label: "-90%" }, to: { tier: "normal", label: "list price" }, message: "", ended: true }]);
	expect(notice?.message).toContain("deepseek-v4.1-flash-ultrafast: list price now (discount schedule ended)");
	expect(notice?.level).toBe("error");
});

test("change times keep today's clock bare and name the weekday otherwise", () => {
	const now = Date.parse("2026-10-25T03:00:00Z");
	expect(formatChangeTime("2026-10-25T03:30:00Z", now, "America/New_York")).toBe("23:30 EDT (in 30m)");
	expect(formatChangeTime("2026-10-25T03:30:00Z", Date.parse("2026-10-25T03:10:00Z"), "Asia/Seoul")).toBe("12:30 GMT+9 (in 20m)");
	expect(formatChangeTime("2026-11-02T01:00:00Z", now, "America/New_York")).toBe("Sun 20:00 EST (in 190h 00m)");
	expect(formatChangeTime("2026-10-25T02:00:00Z", now, "America/New_York")).toBe("22:00 EDT");
});

test("the banner is red at peak and green in the deep discount, with the next change", () => {
	const now = Date.parse("2026-10-03T14:00:00Z");
	const peak = formatWindowBanner("deepseek/deepseek-v4.1-flash-ultrafast", peakPrices(), now, "America/New_York");
	expect(peak).toEqual({ badge: "PEAK PRICE", tone: "error", text: "OpenGateway deepseek-v4.1-flash-ultrafast -50% until 11:00 EDT (in 1h 00m), then -90%" });
	const deep = formatWindowBanner(modelId, offPeakPrices(), now, "America/New_York");
	expect(deep?.badge).toBe("DEEP DISCOUNT");
	expect(deep?.tone).toBe("success");
	expect(deep?.text).toBe("OpenGateway deepseek-v4.1-flash-ultrafast -90% until 23:00 EDT (in 13h 00m), then -50%");
});

test("a banner rendered after the change instant shows the new window before the table refreshes", () => {
	const banner = formatWindowBanner(modelId, peakPrices(), Date.parse("2026-10-03T15:00:05Z"), "UTC");
	expect(banner).toEqual({ badge: "DEEP DISCOUNT", tone: "success", text: "OpenGateway deepseek-v4.1-flash-ultrafast -90%" });
	expect(formatWindowBanner("unknown-model", peakPrices())).toBeUndefined();
});

test("window notice is informational when all transitions are discounted", () => {
	const notice = formatWindowNotice([transition("model-a", "discounted", "-90%")]);
	expect(notice?.level).toBe("info");
	expect(notice?.urgent).toBe(false);
});

test("empty window transitions have no notice", () => {
	expect(formatWindowNotice([])).toBeUndefined();
});
