import type { Entry } from "./parse.ts";

// Sums the amounts of each category in integer cents, so 0.1 + 0.2 comes out as exactly 30 cents.
export function totals(entries: Entry[]): Map<string, number> {
	const cents = new Map<string, number>();
	for (const entry of entries) {
		cents.set(entry.category, (cents.get(entry.category) ?? 0) + Math.round(entry.amount * 100));
	}
	return cents;
}
