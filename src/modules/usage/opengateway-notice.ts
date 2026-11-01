import type { ModelPrice } from "../proxy/pricing.ts";
import { currentTier, discountPercentOff, findModelPrice, type PriceTier } from "../proxy/pricing.ts";
import { formatChangeTime } from "../proxy/time.ts";
import type { WindowTransition } from "../proxy/window-monitor.ts";

export interface WindowNotice {
	message: string;
	level: "info" | "error";
	urgent: boolean;
}

export interface WindowBanner {
	badge: string;
	text: string;
	tone: "error" | "success" | "warning";
}

function percentLabel(percent: number | undefined): string {
	if (percent === undefined) return "price unknown";
	if (percent <= 0) return "list price";
	return `-${percent}%`;
}

/** Price-table keys name the serving provider ("sionic-ai/..."); the model picker shows the model name. */
function displayName(model: string): string {
	return model.slice(model.lastIndexOf("/") + 1);
}

export function formatWindowNotice(transitions: readonly WindowTransition[], timeZone?: string, now: number = Date.now()): WindowNotice | undefined {
	if (transitions.length === 0) return undefined;
	const peak = transitions.some((transition) => transition.to.tier === "normal");
	const lines = transitions.map((transition) => {
		const change = transition.ended ? "discount schedule ended" : `was ${transition.from.label}`;
		const next = transition.nextLabel && transition.nextAt
			? `; then ${transition.nextLabel} at ${formatChangeTime(transition.nextAt, now, timeZone)}`
			: "";
		return `${displayName(transition.model)}: ${transition.to.label} now (${change})${next}`;
	});
	const headline = peak ? "OpenGateway peak pricing - the deep discount is off" : "OpenGateway deep discount is on";
	return { message: [headline, ...lines].join("\n"), level: peak ? "error" : "info", urgent: peak };
}

export function formatActiveModelNotice(modelId: string, prices: Map<string, ModelPrice>, timeZone?: string, now: number = Date.now()): WindowNotice | undefined {
	const price = findModelPrice(prices, modelId);
	if (price === undefined || !price.scheduled) return undefined;
	const tier = currentTier(price);
	const label = percentLabel(discountPercentOff(price.current.inputUsdPerMillion, price.baseInputUsdPerMillion));
	const head = tier === "unknown" ? "pricing window unknown" : tier === "normal" ? `${label} now (peak window)` : `${label} now`;
	const next = price.next?.at
		? `; then ${percentLabel(discountPercentOff(price.next.inputUsdPerMillion, price.baseInputUsdPerMillion))} at ${formatChangeTime(price.next.at, now, timeZone)}`
		: "";
	const level = tier === "normal" ? "error" : "info";
	return { message: `OpenGateway ${displayName(price.key)}: ${head}${next}`, level, urgent: level === "error" };
}

/**
 * One line for the selected model's current window. It is rendered on every repaint, so a change
 * instant that has already passed promotes the published next price instead of showing the old one.
 */
export function formatWindowBanner(modelId: string, prices: Map<string, ModelPrice>, now: number = Date.now(), timeZone?: string): WindowBanner | undefined {
	const price = findModelPrice(prices, modelId);
	if (price === undefined || !price.scheduled) return undefined;
	const base = price.baseInputUsdPerMillion;
	let current = price.current;
	let next = price.next;
	let tier: PriceTier = currentTier(price);
	const nextAt = next?.at === undefined ? Number.NaN : Date.parse(next.at);
	if (next && Number.isFinite(nextAt) && nextAt <= now) {
		tier = next.inputUsdPerMillion < current.inputUsdPerMillion ? "discounted" : next.inputUsdPerMillion > current.inputUsdPerMillion ? "normal" : "unknown";
		current = next;
		next = undefined;
	}
	const label = percentLabel(discountPercentOff(current.inputUsdPerMillion, base));
	const after = next?.at ? ` until ${formatChangeTime(next.at, now, timeZone)}, then ${percentLabel(discountPercentOff(next.inputUsdPerMillion, base))}` : "";
	const text = `OpenGateway ${displayName(price.key)} ${label}${after}`;
	if (tier === "normal") return { badge: "PEAK PRICE", text, tone: "error" };
	if (tier === "discounted") return { badge: "DEEP DISCOUNT", text, tone: "success" };
	return { badge: "WINDOW UNKNOWN", text, tone: "warning" };
}
