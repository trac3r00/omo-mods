import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { extensionDataDir, resolveAgentDir } from "../../shared/paths.ts";
import { createPriceCache, currentTier, discountPercentOff, type ModelPrice, type PriceTier } from "./pricing.ts";

export interface WindowSnapshot {
	tier: PriceTier;
	label: string;
}

export interface WindowState {
	windows: Record<string, WindowSnapshot>;
	nextCheckAt: number;
}

export interface WindowTransition {
	model: string;
	from: WindowSnapshot;
	to: WindowSnapshot;
	message: string;
}

export interface WindowCheckOptions {
	agentDir?: string;
	now?: number;
	force?: boolean;
	prices?: Map<string, ModelPrice>;
	fetchImpl?: typeof fetch;
	pricesUrl?: string;
}

const IDLE_CHECK_MS = 4 * 60 * 60_000;
const TRANSITION_SLACK_MS = 30_000;
const FAILURE_RETRY_MS = 10 * 60_000;
const PRICES_TTL_MS = 5 * 60_000;

const STATE_DIR = "proxy";
const LEGACY_STATE_DIR = "ogproxy";

export function windowStatePath(agentDir?: string): string {
	return join(extensionDataDir(agentDir ?? resolveAgentDir()), STATE_DIR, "windows.json");
}

/** Legacy read so the first check after the ogproxy rename still sees the last recorded windows. */
function legacyWindowStatePath(agentDir?: string): string {
	return join(extensionDataDir(agentDir ?? resolveAgentDir()), LEGACY_STATE_DIR, "windows.json");
}

function parseWindowState(raw: string): WindowState | undefined {
	try {
		const state: unknown = JSON.parse(raw);
		if (typeof state !== "object" || state === null) return undefined;
		const value = state as Partial<WindowState>;
		if (typeof value.nextCheckAt !== "number" || typeof value.windows !== "object" || value.windows === null) return undefined;
		return { windows: value.windows as Record<string, WindowSnapshot>, nextCheckAt: value.nextCheckAt };
	} catch {
		return undefined;
	}
}

export function readWindowState(agentDir?: string): WindowState | undefined {
	try {
		const state = parseWindowState(readFileSync(windowStatePath(agentDir), "utf8"));
		if (state) return state;
	} catch {
		// Falls through to the legacy path below.
	}
	try {
		return parseWindowState(readFileSync(legacyWindowStatePath(agentDir), "utf8"));
	} catch {
		return undefined;
	}
}

export function writeWindowState(state: WindowState, agentDir?: string): void {
	const path = windowStatePath(agentDir);
	mkdirSync(dirname(path), { recursive: true });
	writeFileSync(path, `${JSON.stringify(state, null, 2)}\n`);
}

export function windowLabel(price: ModelPrice): string {
	const percent = discountPercentOff(price.current.inputUsdPerMillion, price.baseInputUsdPerMillion);
	if (percent === undefined) return "price unknown";
	return percent > 0 ? `-${percent}%` : "list price";
}

export function scheduledPrices(prices: Map<string, ModelPrice>): [string, ModelPrice][] {
	return [...prices].filter(([, price]) => price.scheduled).sort(([a], [b]) => a.localeCompare(b));
}

export function nextWindowCheckAt(prices: Map<string, ModelPrice>, now: number): number {
	let next: number | undefined;
	for (const [, price] of scheduledPrices(prices)) {
		const at = price.next?.at === undefined ? Number.NaN : Date.parse(price.next.at);
		if (Number.isFinite(at) && at > now && (next === undefined || at < next)) next = at;
	}
	return next === undefined ? now + IDLE_CHECK_MS : next + TRANSITION_SLACK_MS;
}

export function diffWindowTiers(prices: Map<string, ModelPrice>, previous: Record<string, WindowSnapshot> | undefined): WindowTransition[] {
	const transitions: WindowTransition[] = [];
	for (const [model, price] of scheduledPrices(prices)) {
		const to: WindowSnapshot = { tier: currentTier(price), label: windowLabel(price) };
		const from = previous?.[model];
		if (from === undefined || from.tier === "unknown" || to.tier === "unknown" || from.tier === to.tier) continue;
		transitions.push({ model, from, to, message: `${model}: ${to.label} now (was ${from.label})` });
	}
	return transitions;
}

/** Checks the schedule only when the last check said a change was near (~2 checks a day per model). */
export async function checkOpenGatewayWindows(options: WindowCheckOptions = {}): Promise<WindowTransition[]> {
	const now = options.now ?? Date.now();
	const state = readWindowState(options.agentDir);
	if (!options.force && state && state.nextCheckAt > now) return [];
	let prices = options.prices;
	if (!prices) {
		const cache = createPriceCache({ ttlMs: PRICES_TTL_MS, url: options.pricesUrl, fetchImpl: options.fetchImpl });
		try {
			prices = await cache.get();
		} catch {
			writeWindowState({ windows: state?.windows ?? {}, nextCheckAt: now + FAILURE_RETRY_MS }, options.agentDir);
			return [];
		}
	}
	const transitions = diffWindowTiers(prices, state?.windows);
	const windows: Record<string, WindowSnapshot> = {};
	for (const [model, price] of scheduledPrices(prices)) windows[model] = { tier: currentTier(price), label: windowLabel(price) };
	writeWindowState({ windows, nextCheckAt: nextWindowCheckAt(prices, now) }, options.agentDir);
	return transitions;
}
