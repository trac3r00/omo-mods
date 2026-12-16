import type { AccountUsage, CreditsInfo, UsageWindow, WindowKind } from "../types.ts";
import { isRecord, num } from "../../../shared/data.ts";

export const CURSOR_PROVIDER = "cursor";
export const CURSOR_USAGE_URL = "https://api2.cursor.sh/aiserver.v1.DashboardService/GetCurrentPeriodUsage";
export const CURSOR_PLAN_URL = "https://api2.cursor.sh/aiserver.v1.DashboardService/GetPlanInfo";

type Reading = Omit<AccountUsage, "provider" | "account" | "label" | "source" | "fetchedAt">;

function epochMs(value: unknown): number | undefined {
	if (typeof value === "number" && Number.isFinite(value)) return value > 1e12 ? value : value > 1e9 ? value * 1_000 : undefined;
	if (typeof value !== "string" || !value.trim()) return undefined;
	if (/^\d+(?:\.\d+)?$/.test(value.trim())) return epochMs(Number(value));
	const parsed = Date.parse(value);
	return Number.isFinite(parsed) ? parsed : undefined;
}

/** Cursor reports cycle bounds as RFC 3339; a short cycle is the weekly X subscription, a long one the legacy monthly plan. */
function cycleKind(start: number | undefined, end: number | undefined): WindowKind {
	if (start === undefined || end === undefined || end <= start) return "monthly";
	return end - start <= 10 * 86_400_000 ? "weekly" : "monthly";
}

function cycleLabel(kind: WindowKind): string {
	return kind === "weekly" ? "Plan (week)" : "Plan (month)";
}

function dollars(cents: number | undefined): number | undefined {
	return cents === undefined ? undefined : cents / 100;
}

const PLAN_LABELS: Record<string, string> = { free: "Free", pro: "Pro", plus: "Plus", business: "Business", teams: "Teams", enterprise: "Enterprise", ultra: "Ultra" };

function planName(plan: unknown): string | undefined {
	if (!isRecord(plan)) return undefined;
	const info = isRecord(plan.planInfo) ? plan.planInfo : plan;
	const nested = isRecord(info.plan) ? info.plan : undefined;
	const candidates = [info.planName, typeof info.plan === "string" ? info.plan : nested?.name, info.tier, info.membershipType];
	const raw = candidates.find((value) => typeof value === "string" && value.trim().length > 0);
	if (typeof raw !== "string") return undefined;
	const name = raw.trim();
	if (name.length > 40) return undefined;
	return PLAN_LABELS[name.toLowerCase()] ?? name;
}

function includedCents(plan: unknown): number | undefined {
	if (!isRecord(plan)) return undefined;
	const info = isRecord(plan.planInfo) ? plan.planInfo : plan;
	return num(info.includedAmountCents) ?? num(info.included_amount_cents);
}

function percent(value: unknown): number | undefined {
	const parsed = num(value);
	if (parsed === undefined) return undefined;
	// Cursor's dashboard reports 0..100. A malformed provider value must not become a fake bar.
	return parsed >= 0 && parsed <= 1_000 ? parsed : undefined;
}

/**
 * Cursor's dashboard API reports the current billing cycle in cents. `totalPercentUsed` is already
 * normalized to the account's plan, so it is shown as-is; we never multiply it by a guessed plan
 * weight. Extra usage comes from `spendLimitUsage`, the same pool Cursor shows on Billing.
 */
export function parseCursorUsage(period: unknown, plan: unknown): Reading {
	if (!isRecord(period)) throw new Error("Cursor usage response was not an object");
	const usage = isRecord(period.planUsage) ? period.planUsage : isRecord(period.plan_usage) ? period.plan_usage : undefined;
	if (!usage) throw new Error("Cursor usage response had no planUsage block");
	const start = epochMs(period.billingCycleStart ?? period.billing_cycle_start);
	const end = epochMs(period.billingCycleEnd ?? period.billing_cycle_end) ?? epochMs(isRecord(plan) && isRecord(plan.planInfo) ? plan.planInfo.billingCycleEnd : undefined);
	const kind = cycleKind(start, end);
	const totalSpendCents = num(usage.totalSpend) ?? num(usage.total_spend);
	const includedSpendCents = num(usage.includedSpend) ?? num(usage.included_spend);
	const bonusSpendCents = num(usage.bonusSpend) ?? num(usage.bonus_spend);
	const limitCents = num(usage.limit) ?? includedCents(plan);
	const reported = percent(usage.totalPercentUsed ?? usage.total_percent_used);
	const derived = reported === undefined && limitCents !== undefined && limitCents > 0 && totalSpendCents !== undefined
		? Math.max(0, (totalSpendCents / limitCents) * 100)
		: undefined;
	const usedPercent = reported ?? derived;
	if (usedPercent === undefined) throw new Error("Cursor usage response had no percentage or spend limit");

	const windows: UsageWindow[] = [{
		id: "plan",
		label: cycleLabel(kind),
		kind,
		usedPercent,
		...(end === undefined ? {} : { resetsAt: end }),
		...(start !== undefined && end !== undefined ? { windowSeconds: Math.max(0, Math.round((end - start) / 1_000)) } : {}),
	}];
	const subLimits: UsageWindow[] = [];
	const apiPercent = percent(usage.apiPercentUsed ?? usage.api_percent_used);
	if (apiPercent !== undefined && apiPercent > 0) {
		subLimits.push({ id: "api", label: "API", kind: "other", usedPercent: apiPercent, scope: "api", ...(end === undefined ? {} : { resetsAt: end }) });
	}

	const spendLimit = isRecord(period.spendLimitUsage) ? period.spendLimitUsage : isRecord(period.spend_limit_usage) ? period.spend_limit_usage : undefined;
	const pooledLimit = num(spendLimit?.pooledLimit ?? spendLimit?.pooled_limit);
	const pooledUsed = num(spendLimit?.pooledUsed ?? spendLimit?.pooled_used);
	const pooledRemaining = num(spendLimit?.pooledRemaining ?? spendLimit?.pooled_remaining);
	const credits: CreditsInfo | undefined = pooledLimit !== undefined && pooledLimit > 0
		? {
				kind: "extra-usage",
				enabled: true,
				usable: (pooledRemaining ?? pooledLimit - (pooledUsed ?? 0)) > 0,
				...(dollars(pooledUsed) === undefined ? {} : { used: dollars(pooledUsed) }),
				...(dollars(pooledLimit) === undefined ? {} : { limit: dollars(pooledLimit) }),
				...(dollars(pooledRemaining) === undefined ? {} : { balance: dollars(pooledRemaining) }),
				currency: "USD",
			}
		: undefined;

	const exhausted = usedPercent >= 100;
	const tier: AccountUsage["tier"] = exhausted ? (credits?.usable ? "paid" : "exhausted") : "included";
	const name = planName(plan);
	return {
		windows,
		subLimits,
		...(credits ? { credits } : {}),
		...(dollars(totalSpendCents) === undefined && dollars(includedSpendCents) === undefined && dollars(bonusSpendCents) === undefined
			? {}
			: {
					spend: {
						...(dollars(totalSpendCents) === undefined ? {} : { monthly: dollars(totalSpendCents) }),
						currency: "USD",
					},
				}),
		models: [],
		tier,
		...(name ? { plan: name } : {}),
	};
}

async function connectJson(url: string, accessToken: string, signal?: AbortSignal): Promise<unknown> {
	const response = await fetch(url, {
		method: "POST",
		headers: {
			Authorization: `Bearer ${accessToken}`,
			"Content-Type": "application/json",
			"Connect-Protocol-Version": "1",
			Accept: "application/json",
		},
		body: "{}",
		...(signal ? { signal } : {}),
	});
	if (!response.ok) throw new Error(`Cursor usage endpoint returned HTTP ${response.status}`);
	return response.json();
}

export async function readCursorUsage(accessToken: string, signal?: AbortSignal): Promise<Reading> {
	const [period, plan] = await Promise.all([
		connectJson(CURSOR_USAGE_URL, accessToken, signal),
		connectJson(CURSOR_PLAN_URL, accessToken, signal).catch(() => undefined),
	]);
	return parseCursorUsage(period, plan);
}
