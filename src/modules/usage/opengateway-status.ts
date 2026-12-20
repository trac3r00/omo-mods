import { currentTier, discountPercentOff, percentLabel as discountLabel, secondsUntilNextChange, type ModelPrice, type PriceTier } from "./opengateway-pricing.ts";
import { formatLocalTime, humanDuration } from "./opengateway-time.ts";
import { scheduledPrices } from "./opengateway-windows.ts";

export interface OpenGatewayWindowLine {
	model: string;
	tier: PriceTier;
	baseInputUsdPerMillion: number;
	currentInputUsdPerMillion: number;
	currentOutputUsdPerMillion: number;
	nextInputUsdPerMillion?: number;
	nextChangeAt?: string;
	secondsUntilChange?: number;
}

function price(value: number): string {
	return `$${value.toFixed(value < 1 ? 4 : 2)}/M`;
}

function windowHead(line: OpenGatewayWindowLine): string {
	if (line.tier === "unknown") return "pricing window unknown";
	const percent = discountPercentOff(line.currentInputUsdPerMillion, line.baseInputUsdPerMillion);
	return percent !== undefined && percent > 0 ? `${discountLabel(percent)} now${line.tier === "normal" ? " (peak window)" : ""}` : discountLabel(percent);
}

function nextLabel(line: OpenGatewayWindowLine, timeZone?: string): string | undefined {
	if (!line.nextChangeAt) return undefined;
	const percent = line.nextInputUsdPerMillion !== undefined ? discountPercentOff(line.nextInputUsdPerMillion, line.baseInputUsdPerMillion) : undefined;
	const timing = `${formatLocalTime(line.nextChangeAt, timeZone)}${line.secondsUntilChange !== undefined ? ` (in ${humanDuration(line.secondsUntilChange)})` : ""}`;
	return percent !== undefined && percent > 0 ? `then ${discountLabel(percent)} at ${timing}` : `next change ${timing}`;
}

export function openGatewayWindowLines(prices: Map<string, ModelPrice>, now: number = Date.now()): OpenGatewayWindowLine[] {
	return scheduledPrices(prices).map(([id, model]) => {
		const tier = currentTier(model);
		const changeAt = model.next?.at;
		const remaining = secondsUntilNextChange(model, now);
		return {
			model: id,
			tier,
			baseInputUsdPerMillion: model.baseInputUsdPerMillion,
			currentInputUsdPerMillion: model.current.inputUsdPerMillion,
			currentOutputUsdPerMillion: model.current.outputUsdPerMillion,
			...(model.next ? { nextInputUsdPerMillion: model.next.inputUsdPerMillion } : {}),
			...(changeAt ? { nextChangeAt: changeAt } : {}),
			...(remaining !== undefined ? { secondsUntilChange: remaining } : {}),
		};
	});
}

export function formatOpenGatewayStatus(input: {
	lines: OpenGatewayWindowLine[];
	balance?: { balance: number; currency: string; stale?: boolean; plan?: string };
	timeZone?: string;
}): string {
	const lines = [
		input.balance
			? `Balance: ${input.balance.currency} ${input.balance.balance.toFixed(2)}${input.balance.plan ? ` (${input.balance.plan})` : ""}${input.balance.stale ? " (stale)" : ""}`
			: "Balance unavailable",
	];
	for (const line of input.lines) {
		const next = nextLabel(line, input.timeZone);
		lines.push(`${line.model}: ${windowHead(line)} - ${price(line.currentInputUsdPerMillion)} in, ${price(line.currentOutputUsdPerMillion)} out${next ? `; ${next}` : ""}`);
	}
	return lines.join("\n");
}

export function formatOpenGatewayPrices(prices: Map<string, ModelPrice>, filter?: string, timeZone?: string): string {
	const needle = filter?.toLocaleLowerCase();
	const selected = [...prices].filter(([id, model]) => needle
		? id.toLocaleLowerCase().includes(needle)
		: model.scheduled || id.toLocaleLowerCase().split(/[/-]/).includes("ultrafast"));
	return selected.sort(([a], [b]) => a.localeCompare(b)).map(([id, model]) => {
		const tier = currentTier(model);
		const current = discountPercentOff(model.current.inputUsdPerMillion, model.baseInputUsdPerMillion);
		const head = model.scheduled
			? tier === "unknown" ? "pricing window unknown" : `${discountLabel(current)} now${tier === "normal" ? " (peak window)" : ""}`
			: model.discountPercent !== undefined && model.discountPercent > 0 ? `-${model.discountPercent}% standing discount` : discountLabel(current);
		const next = model.next && model.next.at && tier !== "unknown"
			? `; then ${discountLabel(discountPercentOff(model.next.inputUsdPerMillion, model.baseInputUsdPerMillion))} at ${formatLocalTime(model.next.at, timeZone)}`
			: "";
		return `${id}: ${head} - ${price(model.current.inputUsdPerMillion)} in, ${price(model.current.outputUsdPerMillion)} out${next}`;
	}).join("\n") || "No matching OpenGateway models";
}
