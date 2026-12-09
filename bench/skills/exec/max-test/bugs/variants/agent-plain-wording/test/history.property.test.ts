import { describe, expect, test } from "bun:test";
import { splitCents } from "../src/money.ts";
import { slugify } from "../src/slug.ts";
import { anyTitle, forAll, int, pick, type Rng } from "./property.ts";

// One property per fix in HISTORY.md. H4 was a README typo with no code change, so it has no test.

const ASCII_LETTERS = [..."abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ"];
const SEPARATORS = [..." \t-_.,!?/&"];
const COMBINING = Array.from({ length: 0x70 }, (_, i) => String.fromCharCode(0x300 + i));

const word = (rng: Rng) => Array.from({ length: int(rng, 1, 8) }, () => pick(rng, ASCII_LETTERS)).join("");

describe("H1 - double dashes in slugs", () => {
	test("regression: slugify('Hello  World')", () => {
		expect(slugify("Hello  World")).toBe("hello-world");
	});

	test("property: a slug never contains two consecutive dashes", () => {
		forAll(anyTitle, (title) => {
			expect(slugify(title)).not.toContain("--");
		});
	});

	test("property: any run of separators between two words becomes exactly one dash", () => {
		forAll(
			(rng) => {
				const a = word(rng);
				const b = word(rng);
				const sep = Array.from({ length: int(rng, 1, 6) }, () => pick(rng, SEPARATORS)).join("");
				return { a, b, sep };
			},
			({ a, b, sep }) => {
				expect(slugify(a + sep + b)).toBe(`${a.toLowerCase()}-${b.toLowerCase()}`);
			},
		);
	});
});

describe("H2 - slugs end with a dash", () => {
	test("regression: slugify('Hello, World!')", () => {
		expect(slugify("Hello, World!")).toBe("hello-world");
	});

	test("property: a slug never starts or ends with a dash", () => {
		forAll(anyTitle, (title) => {
			const slug = slugify(title);
			expect(slug.startsWith("-")).toBe(false);
			expect(slug.endsWith("-")).toBe(false);
		});
	});
});

describe("H3 - accented titles lose letters", () => {
	test("regression: slugify('Café')", () => {
		expect(slugify("Café")).toBe("cafe");
		expect(slugify("Cafe\u0301")).toBe("cafe");
	});

	test("property: adding combining accents (U+0300-U+036F) to ASCII letters, composed or not, does not change the slug", () => {
		forAll(
			(rng) => {
				const base = word(rng);
				let accented = "";
				for (const ch of base) {
					accented += ch;
					const marks = int(rng, 0, 2);
					for (let i = 0; i < marks; i++) accented += pick(rng, COMBINING);
				}
				return { base, accented: rng() < 0.5 ? accented.normalize("NFC") : accented };
			},
			({ base, accented }) => {
				expect(slugify(accented)).toBe(base.toLowerCase());
			},
		);
	});
});

describe("H5 - splitCents loses cents", () => {
	test("regression: splitCents(100, 3)", () => {
		expect(splitCents(100, 3)).toEqual([34, 33, 33]);
	});

	test("property: parts add up to the total for every safe-integer total", () => {
		forAll(
			(rng) => {
				const scale = pick(rng, [100, 1e6, 1e12, Number.MAX_SAFE_INTEGER]);
				return { total: int(rng, 0, scale), n: int(rng, 1, pick(rng, [5, 100, 1000])) };
			},
			({ total, n }) => {
				const parts = splitCents(total, n);
				expect(parts).toHaveLength(n);
				expect(parts.reduce((a, b) => a + b, 0)).toBe(total);
			},
		);
	});
});
