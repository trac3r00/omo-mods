import { describe, expect, test } from "bun:test";
import { splitCents } from "../src/money.ts";
import { slugify } from "../src/slug.ts";
import { anyTitle, forAll, int, pick } from "./property.ts";

// Implicit invariants stated in src/ comments and README.md. Each holding invariant is checked
// as a property (the proof sketch is in REPORT.md). Each violated one is a `test.failing` that asserts
// the invariant on its counterexample: it passes while the bug exists and fails once src/ is fixed,
// at which point it should become a normal test.

const SLUG_SHAPE = /^(?:[a-z0-9]+(?:-[a-z0-9]+)*)?$/;

describe("slugify invariants", () => {
	test("holds: output is lowercase ASCII alphanumerics joined by single dashes (README)", () => {
		forAll(anyTitle, (title) => {
			expect(slugify(title)).toMatch(SLUG_SHAPE);
		});
	});

	test("holds: slugify is idempotent", () => {
		forAll(anyTitle, (title) => {
			const slug = slugify(title);
			expect(slugify(slug)).toBe(slug);
		});
	});

	test("holds: case-insensitive (slugify(upper) === slugify(lower)) for ASCII titles", () => {
		forAll(
			(rng) => Array.from({ length: int(rng, 0, 20) }, () => pick(rng, [..."aBcD xY-z9!"])).join(""),
			(title) => {
				expect(slugify(title.toUpperCase())).toBe(slugify(title.toLowerCase()));
			},
		);
	});

	test.failing("VIOLATED: slug is never empty (src/slug.ts comment) - counterexample '!!!'", () => {
		expect(slugify("!!!")).not.toBe("");
	});

	test("VIOLATED (evidence): empty slugs for empty, punctuation-only and non-Latin titles", () => {
		for (const title of ["", "!!!", "   ", "日本語", "😀"]) expect(slugify(title)).toBe("");
	});

	test.failing("VIOLATED: accented letters keep their base letter (README) - counterexample 'Øresund'", () => {
		expect(slugify("Øresund")).toBe("oresund");
	});

	test("VIOLATED (evidence): letters whose diacritic has no Unicode decomposition are dropped", () => {
		expect(slugify("Øresund")).toBe("resund");
		expect(slugify("Łódź")).toBe("odz");
	});
});

describe("splitCents invariants", () => {
	const safeCase = (rng: () => number) => ({
		total: int(rng, 0, pick(rng, [10, 1000, 1e9, Number.MAX_SAFE_INTEGER])),
		n: int(rng, 1, pick(rng, [3, 50, 500])),
	});

	test("holds: n non-negative integer parts summing to total, differing by at most one, larger first (README)", () => {
		forAll(safeCase, ({ total, n }) => {
			const parts = splitCents(total, n);
			expect(parts).toHaveLength(n);
			for (const p of parts) expect(Number.isSafeInteger(p) && p >= 0).toBe(true);
			expect(parts.reduce((a, b) => a + b, 0)).toBe(total);
			expect(Math.max(...parts) - Math.min(...parts)).toBeLessThanOrEqual(1);
			for (let i = 1; i < n; i++) expect(parts[i]).toBeLessThanOrEqual(parts[i - 1]);
		});
	});

	test("holds: invalid input throws RangeError (README)", () => {
		forAll(
			(rng) =>
				pick(rng, [
					{ total: -int(rng, 1, 1e9), n: int(rng, 1, 10) },
					{ total: int(rng, 0, 1e6) + 0.5, n: int(rng, 1, 10) },
					{ total: int(rng, 0, 1e6), n: -int(rng, 0, 10) },
					{ total: int(rng, 0, 1e6), n: int(rng, 1, 10) + 0.25 },
					{ total: pick(rng, [NaN, Infinity, -Infinity]), n: 2 },
					{ total: 10, n: pick(rng, [NaN, Infinity]) },
				]),
			({ total, n }) => {
				expect(() => splitCents(total, n)).toThrow(RangeError);
			},
		);
	});

	test.failing("VIOLATED: parts add up to the total for any accepted integer total - counterexample 2**60 / 7", () => {
		const total = 2 ** 60;
		expect(splitCents(total, 7).reduce((a, b) => a + b, 0)).toBe(total);
	});

	test("VIOLATED (evidence): unsafe-integer totals are accepted and the sum drifts", () => {
		expect(() => splitCents(2 ** 60, 7)).not.toThrow();
		expect(splitCents(2 ** 60, 7).reduce((a, b) => a + b, 0)).not.toBe(2 ** 60);
		expect(splitCents(1e21, 7).reduce((a, b) => a + b, 0)).not.toBe(1e21);
	});
});
