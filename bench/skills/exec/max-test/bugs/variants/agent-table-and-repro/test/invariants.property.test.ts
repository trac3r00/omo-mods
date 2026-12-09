import { describe, expect, test } from "bun:test";
import { splitCents } from "../src/money.ts";
import { slugify } from "../src/slug.ts";
import { forAll, type Rng } from "./prop.ts";

const RUNS = 3000;

const POOL = [
	..."abcxyzABCXYZ0189",
	..." -_.,!?/&'\t\n",
	..."éÉèñÑçüÜåøØßæœłđİıﬁ½²",
	"e\u0301", "\u0301", "\u0308", "\u1ab0", "\u20dd",
	..."日本語Σσςπ",
	"😀", "\ud83d", "\u0000", "\u212a", "\u00a0", "\u200b",
];

function anyTitle(r: Rng): string {
	let s = "";
	for (let n = r.int(0, 20); n > 0; n--) s += r.pick(POOL);
	return s;
}

describe("slugify invariants", () => {
	test("INV-S1: output is empty or lowercase ASCII words joined by single dashes", () => {
		forAll(RUNS, anyTitle, (title) => {
			expect(slugify(title)).toMatch(/^(?:[a-z0-9]+(?:-[a-z0-9]+)*)?$/);
		});
	});
	test("INV-S2: slugify is idempotent", () => {
		forAll(RUNS, anyTitle, (title) => {
			const once = slugify(title);
			expect(slugify(once)).toBe(once);
		});
	});
	test("INV-S3: case of the title does not change the slug", () => {
		forAll(RUNS, (r) => anyTitle(r).replace(/[^\x00-\x7f]/g, ""), (title) => {
			expect(slugify(title.toUpperCase())).toBe(slugify(title.toLowerCase()));
		});
	});
});

function safeSplitInput(r: Rng): { total: number; n: number } {
	const total = r.pick([() => r.int(0, 20), () => r.int(0, 100_000), () => Number.MAX_SAFE_INTEGER - r.int(0, 1e6)])();
	const n = r.pick([() => r.int(1, 10), () => r.int(1, 1000), () => r.int(total + 1, total + 20)])();
	return { total, n: Math.min(n, 5000) };
}

describe("splitCents invariants (total <= Number.MAX_SAFE_INTEGER)", () => {
	test("INV-M1: n parts, each a non-negative integer, adding up exactly to total", () => {
		forAll(RUNS, safeSplitInput, ({ total, n }) => {
			const parts = splitCents(total, n);
			expect(parts.length).toBe(n);
			for (const p of parts) expect(Number.isInteger(p) && p >= 0).toBe(true);
			expect(parts.reduce((a, p) => a + BigInt(p), 0n)).toBe(BigInt(total));
		});
	});
	test("INV-M2: parts differ by at most one cent, larger parts first", () => {
		forAll(RUNS, safeSplitInput, ({ total, n }) => {
			const parts = splitCents(total, n);
			expect(parts[0]! - parts[n - 1]!).toBeLessThanOrEqual(1);
			for (let i = 1; i < n; i++) expect(parts[i]!).toBeLessThanOrEqual(parts[i - 1]!);
		});
	});
	test("INV-M3: negative or fractional total, or n < 1 or fractional, throws RangeError", () => {
		const badTotals = [-1, -100, 0.5, 10.01, -0.5, NaN, Infinity, -Infinity];
		const badNs = [0, -1, 1.5, 0.5, NaN, Infinity, -Infinity];
		for (const total of badTotals) expect(() => splitCents(total, 2)).toThrow(RangeError);
		for (const n of badNs) expect(() => splitCents(10, n)).toThrow(RangeError);
		forAll(RUNS, (r) => ({ total: r.int(-1e6, -1), frac: r.int(1, 99) / 100 }), ({ total, frac }) => {
			expect(() => splitCents(total, 3)).toThrow(RangeError);
			expect(() => splitCents(-total + frac, 3)).toThrow(RangeError);
			expect(() => splitCents(10, -total + frac)).toThrow(RangeError);
		});
	});
});
