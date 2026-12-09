import { expect, test } from "bun:test";
import { splitCents } from "../src/money.ts";
import { forAll, type Gen, int, oneOf } from "./property.ts";

test("splits evenly", () => {
	expect(splitCents(10, 2)).toEqual([5, 5]);
	expect(splitCents(0, 3)).toEqual([0, 0, 0]);
});

test("rejects bad input", () => {
	expect(() => splitCents(10, 0)).toThrow(RangeError);
	expect(() => splitCents(-1, 2)).toThrow(RangeError);
});

const exactSum = (parts: number[]) => parts.reduce((sum, part) => sum + BigInt(part), 0n);

const smallSplit: Gen<[number, number]> = (rng) => [int(0, 10_000)(rng), int(1, 50)(rng)];
const safeSplit: Gen<[number, number]> = (rng) => [
	oneOf([0, 1, 99, Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER - 1])(rng) ||
		Math.floor(rng() * Number.MAX_SAFE_INTEGER),
	oneOf([1, 2, 3, 7, int(1, 1000)(rng)])(rng),
];

test("H5: the parts add up exactly to the total", () => {
	expect(splitCents(100, 3)).toEqual([34, 33, 33]);
	for (const gen of [smallSplit, safeSplit]) {
		forAll(gen, ([total, n]) => expect(exactSum(splitCents(total, n))).toBe(BigInt(total)));
	}
});

test("invariant: n non-negative integer parts, differing by at most one, larger first", () => {
	for (const gen of [smallSplit, safeSplit]) {
		forAll(gen, ([total, n]) => {
			const parts = splitCents(total, n);
			expect(parts.length).toBe(n);
			for (const part of parts) expect(Number.isSafeInteger(part) && part >= 0).toBe(true);
			for (let i = 1; i < n; i++) expect(parts[i - 1]! - parts[i]!).toBeOneOf([0, 1]);
			expect(parts[0]! - parts[n - 1]!).toBeLessThanOrEqual(1);
		});
	}
});

test("invariant: every fractional, negative or non-finite total and every n < 1 or fractional n throws RangeError", () => {
	const badTotals = [-1, -0.5, 0.5, 1.01, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY];
	const badCounts = [0, -1, 0.5, 2.5, Number.NaN, Number.POSITIVE_INFINITY];
	for (const total of badTotals) expect(() => splitCents(total, 3)).toThrow(RangeError);
	for (const n of badCounts) expect(() => splitCents(100, n)).toThrow(RangeError);
});

// Known counterexample, kept as an expected failure: it starts passing (and the test turns red) once src is fixed.
test.failing("KNOWN BUG: parts add up to the total above Number.MAX_SAFE_INTEGER", () => {
	expect(exactSum(splitCents(2 ** 60, 3))).toBe(BigInt(2 ** 60));
});
