import { expect, test } from "bun:test";
import type { Entry } from "../src/parse.ts";
import { totals } from "../src/totals.ts";

const entry = (category: string, amount: number): Entry => ({ date: "2026-03-01", category, note: "", amount });

test("adds each category in cents", () => {
	expect(totals([entry("food", 0.1), entry("food", 0.2)]).get("food")).toBe(30);
});

test("keeps categories apart", () => {
	const sums = totals([entry("food", 1), entry("rent", 2), entry("food", 3)]);
	expect([...sums]).toEqual([["food", 400], ["rent", 200]]);
});

test("returns an empty map for no entries", () => {
	expect(totals([]).size).toBe(0);
});
