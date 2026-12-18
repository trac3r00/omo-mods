/**
 * Live OpenGateway model pricing.
 *
 * The public price table (https://opengateway.ai/api/model-prices) lists, per model, the base rate,
 * any standing percent discount, and - for models priced by a recurring schedule - the current and
 * the upcoming fixed price together with the ISO instant the next one starts. The scheduled models
 * are the "ultrafast" ones that bill the normal (higher) price during peak hours and the discounted
 * (lower) price off peak, so the current tier is derivable from the two scheduled prices alone.
 */

import { isRecord } from "../../shared/data.ts";

export const OPENGATEWAY_PRICES_URL = "https://opengateway.ai/api/model-prices";

const PER_MILLION = 1_000_000;
const EPSILON = 1e-9;

export interface ScheduledPrice {
	/** LIST | MODEL_PERCENT | SCHEDULE_FIXED | anything the gateway adds later. */
	source: string;
	inputUsdPerMillion: number;
	outputUsdPerMillion: number;
	cacheReadUsdPerMillion?: number;
	ruleId?: string;
	/** ISO instant this price takes effect (only present on the upcoming entry). */
	at?: string;
}

export interface ModelPrice {
	/** Full price-table key, e.g. "sionic-ai/deepseek-v4.1-flash-ultrafast". */
	key: string;
	provider: string;
	modelOwner: string;
	modelName: string;
	baseInputUsdPerMillion: number;
	baseOutputUsdPerMillion: number;
	discountPercent?: number;
	current: ScheduledPrice;
	/** Upcoming price change; only scheduled models have one. */
	next?: ScheduledPrice;
	/** The price is governed by a recurring schedule (peak vs off-peak fixed prices). */
	scheduled: boolean;
}

export type PriceTier = "discounted" | "normal" | "unknown";

export interface FetchPricesOptions {
	readonly url?: string;
	readonly fetchImpl?: typeof fetch;
	readonly timeoutMs?: number;
}

export interface PriceCacheOptions extends FetchPricesOptions {
	readonly ttlMs?: number;
	readonly now?: () => number;
}

export interface PriceCache {
	get(): Promise<Map<string, ModelPrice>>;
	peek(): Map<string, ModelPrice> | undefined;
}

export class PricingUnavailableError extends Error {
	readonly name = "PricingUnavailableError";
}

export function percentLabel(percent: number | undefined): string {
	if (percent === undefined) return "price unknown";
	return percent <= 0 ? "list price" : `-${percent}%`;
}

function numeric(value: unknown): number | undefined {
	return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function perMillion(perToken: number): number {
	return perToken * PER_MILLION;
}

function errorText(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

function parseScheduledPrice(pricing: unknown, which: "current" | "next"): ScheduledPrice | undefined {
	if (!isRecord(pricing)) return undefined;
	const entry = pricing[which];
	if (!isRecord(entry)) return undefined;
	const effective = isRecord(entry.effectivePrice) ? entry.effectivePrice : undefined;
	const input = effective ? numeric(effective.inputCostPerToken) : undefined;
	const output = effective ? numeric(effective.outputCostPerToken) : undefined;
	if (input === undefined || output === undefined) return undefined;
	const cacheRead = effective ? numeric(effective.cacheReadInputTokenCost) : undefined;
	const schedule = isRecord(entry.schedule) ? entry.schedule : undefined;
	const at = which === "next" && typeof entry.at === "string" ? entry.at : undefined;
	return {
		source: typeof entry.source === "string" ? entry.source : "UNKNOWN",
		inputUsdPerMillion: perMillion(input),
		outputUsdPerMillion: perMillion(output),
		...(cacheRead !== undefined ? { cacheReadUsdPerMillion: perMillion(cacheRead) } : {}),
		...(schedule && typeof schedule.ruleId === "string" ? { ruleId: schedule.ruleId } : {}),
		...(at ? { at } : {}),
	};
}

/**
 * Unwraps the table envelope the endpoint may publish around the per-model map (currently
 * `{ priceVersion, generatedAt, currency, unit, entries: { key: entry } }`); a bare
 * `key -> entry` map is already the entries map itself.
 */
function unwrapPriceTable(raw: Record<string, unknown>): Record<string, unknown> {
	return isRecord(raw.entries) ? raw.entries : raw;
}

/** Parse the price table into `key -> ModelPrice`; malformed entries are skipped, never invented. */
export function parseModelPrices(raw: unknown): Map<string, ModelPrice> {
	const prices = new Map<string, ModelPrice>();
	if (!isRecord(raw)) return prices;
	for (const [key, value] of Object.entries(unwrapPriceTable(raw))) {
		if (!isRecord(value)) continue;
		const baseInput = numeric(value.inputCostPerToken);
		const baseOutput = numeric(value.outputCostPerToken);
		const current = parseScheduledPrice(value.pricing, "current");
		if (baseInput === undefined || baseOutput === undefined || !current) continue;
		const next = parseScheduledPrice(value.pricing, "next");
		const schedule = isRecord(value.pricing) && isRecord(value.pricing.current) && isRecord(value.pricing.current.schedule)
			? value.pricing.current.schedule
			: undefined;
		const discountPercent = numeric(value.discountPercent);
		prices.set(key, {
			key,
			provider: typeof value.provider === "string" ? value.provider : "",
			modelOwner: typeof value.modelOwner === "string" ? value.modelOwner : "",
			modelName: typeof value.modelName === "string" && value.modelName.length > 0 ? value.modelName : key,
			baseInputUsdPerMillion: perMillion(baseInput),
			baseOutputUsdPerMillion: perMillion(baseOutput),
			...(discountPercent !== undefined && discountPercent > 0 ? { discountPercent } : {}),
			current,
			...(next ? { next } : {}),
			scheduled: next !== undefined || current.source === "SCHEDULE_FIXED" || schedule !== undefined,
		});
	}
	return prices;
}

/** Resolve a request model id against the price table: exact key, then owner/model or provider/model, then a unique bare name. */
export function findModelPrice(prices: Map<string, ModelPrice>, modelId: string): ModelPrice | undefined {
	const id = modelId.trim();
	if (id.length === 0) return undefined;
	const exact = prices.get(id);
	if (exact) return exact;
	const slash = id.indexOf("/");
	if (slash > 0) {
		const owner = id.slice(0, slash);
		const name = id.slice(slash + 1);
		const scoped = [...prices.values()].filter((price) => price.modelName === name && (price.modelOwner === owner || price.provider === owner));
		if (scoped.length === 1) return scoped[0];
	}
	const named = [...prices.values()].filter((price) => price.modelName === id);
	return named.length === 1 ? named[0] : undefined;
}

/** Percent off the base rate a value represents (50 means a value that is half of base), rounded. */
export function discountPercentOff(valueUsdPerMillion: number, baseUsdPerMillion: number): number | undefined {
	if (!Number.isFinite(valueUsdPerMillion) || !Number.isFinite(baseUsdPerMillion) || baseUsdPerMillion <= 0) return undefined;
	return Math.round(100 * (1 - valueUsdPerMillion / baseUsdPerMillion));
}

function cheaperThan(a: ScheduledPrice, b: ScheduledPrice): boolean {
	if (a.inputUsdPerMillion < b.inputUsdPerMillion - EPSILON) return true;
	if (Math.abs(a.inputUsdPerMillion - b.inputUsdPerMillion) > EPSILON) return false;
	return a.outputUsdPerMillion < b.outputUsdPerMillion - EPSILON;
}

/**
 * Which price the model bills right now. A scheduled model is discounted when its next change is
 * more expensive (the cheap window is open) and normal when the next change is cheaper (peak now).
 * An unschedulable model falls back to comparing against its own base rate.
 */
export function currentTier(price: ModelPrice): PriceTier {
	if (price.scheduled) {
		const next = price.next;
		if (!next) return "unknown";
		if (cheaperThan(next, price.current)) return "normal";
		if (cheaperThan(price.current, next)) return "discounted";
		return "unknown";
	}
	const base = price.baseInputUsdPerMillion;
	if (base > 0) {
		if (price.current.inputUsdPerMillion < base - EPSILON) return "discounted";
		if (price.current.inputUsdPerMillion > base + EPSILON) return "normal";
	}
	return price.discountPercent !== undefined && price.discountPercent > 0 ? "discounted" : "normal";
}

/** Seconds until the next scheduled price change; undefined when there is none or the instant already passed. */
export function secondsUntilNextChange(price: ModelPrice, now: number = Date.now()): number | undefined {
	const at = price.next?.at;
	if (!at) return undefined;
	const when = Date.parse(at);
	if (!Number.isFinite(when) || when <= now) return undefined;
	return Math.max(1, Math.ceil((when - now) / 1000));
}

/** Fetch the live price table; throws PricingUnavailableError when it cannot be read or has no usable entries. */
export async function fetchModelPrices(options: FetchPricesOptions = {}): Promise<Map<string, ModelPrice>> {
	const url = options.url ?? process.env.OMO_PROXY_PRICES_URL ?? OPENGATEWAY_PRICES_URL;
	const fetchImpl = options.fetchImpl ?? fetch;
	const timeoutMs = options.timeoutMs ?? 15_000;
	let response: Response;
	try {
		response = await fetchImpl(url, { signal: AbortSignal.timeout(timeoutMs) });
	} catch (error) {
		throw new PricingUnavailableError(`OpenGateway price table unreachable: ${url} (${errorText(error)})`);
	}
	if (!response.ok) throw new PricingUnavailableError(`OpenGateway price table returned ${response.status}: ${url}`);
	let raw: unknown;
	try {
		raw = await response.json();
	} catch (error) {
		throw new PricingUnavailableError(`OpenGateway price table returned unreadable JSON: ${url} (${errorText(error)})`);
	}
	const prices = parseModelPrices(raw);
	if (prices.size === 0) throw new PricingUnavailableError(`OpenGateway price table had no usable entries: ${url}`);
	return prices;
}

/**
 * TTL cache over fetchModelPrices; concurrent callers share one fetch and a failed fetch is retried.
 * When a refresh fails, the last table keeps serving for up to `maxStaleMs`, so a brief outage of
 * the public price endpoint does not take every proxied request down with it.
 */
export function createPriceCache(options: PriceCacheOptions & { maxStaleMs?: number } = {}): PriceCache {
	const ttlMs = options.ttlMs ?? 60_000;
	const maxStaleMs = options.maxStaleMs ?? 3_600_000;
	const now = options.now ?? Date.now;
	const { url, fetchImpl, timeoutMs } = options;
	let cached: { at: number; prices: Map<string, ModelPrice> } | undefined;
	let inflight: Promise<Map<string, ModelPrice>> | undefined;
	return {
		peek: () => cached?.prices,
		get: () => {
			if (cached && now() - cached.at < ttlMs) return Promise.resolve(cached.prices);
			if (!inflight) {
				inflight = fetchModelPrices({ url, fetchImpl, timeoutMs })
					.then((prices) => {
						cached = { at: now(), prices };
						return prices;
					}, (error: unknown) => {
						if (cached && now() - cached.at < maxStaleMs) return cached.prices;
						throw error;
					})
					.finally(() => {
						inflight = undefined;
					});
			}
			return inflight;
		},
	};
}
