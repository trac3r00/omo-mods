import { isApiProvider } from "./insights.ts";
import { CODEX_PROVIDER } from "./pool.ts";
import { CPA_PROVIDER } from "./providers/cpa.ts";
import { accountSpent, freshReading, paidCountsAsSpent, selector, subscriptionLane, type ModelRef } from "./subscription-fallback.ts";
import type { AccountUsage, UsageConfig } from "./types.ts";

interface TaskQuota {
	readonly accounts: readonly AccountUsage[];
	readonly config: Pick<UsageConfig, "pollSeconds" | "paidPolicy" | "preferSubscription">;
	readonly capped: boolean;
	readonly now: number;
}

function hubFamily(id: string): string | undefined {
	if (/^claude-/i.test(id)) return "claude-";
	if (/^(?:gpt-|codex-|o\d)/i.test(id)) return "codex-";
	return undefined;
}

function scopeMatches(scope: string | undefined, id: string): boolean {
	if (!scope) return false;
	const name = scope.toLowerCase();
	if (name === id || name.endsWith(`(${id})`)) return true;
	const slug = name.replace(/[\s.]+/g, "-");
	if (slug === id || `claude-${slug}` === id) return true;
	return /^(opus|sonnet|haiku|fable)$/.test(name) && id.startsWith(`claude-${name}-`);
}

function exhausted(model: ModelRef, quota: TaskQuota): boolean {
	const { accounts, config, now } = quota;
	const family = model.provider === CPA_PROVIDER ? hubFamily(model.id) : undefined;
	const matches = accounts.filter((a) => a.provider === model.provider &&
		(model.provider !== CPA_PROVIDER || (family !== undefined && a.account.startsWith(family))));
	const paidSpent = paidCountsAsSpent(family === "codex-" ? CODEX_PROVIDER : model.provider, config.paidPolicy);
	return matches.length > 0 && matches.every((a) => {
		if (!freshReading(a, now, config.pollSeconds * 3_000) || a.tier === "unknown") return false;
		if (accountSpent(a, now, paidSpent)) return true;
		const entry = a.models.find((m) => m.model === model.id);
		if (entry) return entry.available === false && (entry.availableAt === undefined || entry.availableAt > now);
		if (a.credits?.usable && !paidSpent) return false;
		return a.subLimits.some((w) => w.usedPercent >= 100 && (w.resetsAt === undefined || w.resetsAt > now) &&
			scopeMatches(w.scope, model.id.toLowerCase()));
	});
}

/** A per-dispatch view, not an edit to providers, credentials, or the persistent model catalog. */
export function taskQuota(models: readonly ModelRef[], quota: TaskQuota, catalog: readonly ModelRef[]) {
	const available = new Set(models.map(selector));
	const blocked = new Set<string>();
	const preferred = new Map<string, string>();
	for (const model of catalog) {
		if ((quota.capped && isApiProvider(model.provider)) || exhausted(model, quota)) blocked.add(selector(model));
	}
	if (quota.config.preferSubscription) {
		for (const model of catalog) {
			const lane = subscriptionLane(model.provider);
			if (!lane || model.provider === lane.subscription) continue;
			const twin = `${lane.subscription}/${model.id}`;
			if (available.has(twin) && !blocked.has(twin)) {
				blocked.add(selector(model));
				preferred.set(selector(model), twin);
			}
		}
	}
	return { blocked, preferred, available };
}
