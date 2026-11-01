import type { AccountUsage } from "./types.ts";
import { formatDuration, formatMoney } from "./util.ts";

export function consoleBudgetText(account: Pick<AccountUsage, "console">, now: number): string {
	const budget = account.console;
	if (!budget) return "";
	const parts: string[] = [];
	if (budget.available !== undefined) parts.push(`${formatMoney(budget.available, budget.currency)} available`);
	if (budget.cap !== undefined) parts.push(`${formatMoney(budget.cap, budget.currency)} cap`);
	if (budget.spent !== undefined) parts.push(`${formatMoney(budget.spent, budget.currency)} spent`);
	if (budget.percentUsed !== undefined) parts.push(`${budget.percentUsed.toFixed(1)}% used`);
	const age = budget.fetchedAt > 0 ? (now - budget.fetchedAt < 60_000 ? " · read just now" : ` · read ${formatDuration(now - budget.fetchedAt)} ago`) : "";
	const organization = budget.organization ? ` · ${budget.organization}` : "";
	return `${parts.join(" · ")}${age}${organization}`;
}

export function consoleBudgetShort(account: Pick<AccountUsage, "console">): string {
	const budget = account.console;
	if (!budget) return "";
	const parts: string[] = [];
	if (budget.available !== undefined) parts.push(`${formatMoney(budget.available, budget.currency)} avail`);
	if (budget.cap !== undefined) parts.push(`${formatMoney(budget.cap, budget.currency)} cap`);
	if (budget.percentUsed !== undefined) parts.push(`${budget.percentUsed.toFixed(1)}% used`);
	return parts.join(" · ");
}
