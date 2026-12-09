import { describe, expect, test } from "bun:test";
import { splitCents } from "../src/money.ts";
import { slugify } from "../src/slug.ts";
import { forAll, type Rng } from "./prop.ts";

const RUNS = 2000;

const ACCENTED: Record<string, string[]> = {
	a: ["á", "à", "â", "ä", "ã", "å", "a\u0301"],
	c: ["ç", "c\u0327"],
	e: ["é", "è", "ê", "ë", "e\u0301", "e\u0300"],
	i: ["í", "ì", "î", "ï"],
	n: ["ñ", "n\u0303"],
	o: ["ó", "ò", "ô", "ö", "õ"],
	u: ["ú", "ù", "û", "ü", "u\u0308"],
	y: ["ý", "ÿ"],
};
const SEPARATORS = [" ", "  ", "-", "--", ",", ", ", "!", "?", ".", "_", "/", "&", "\t", " - ", "!!!", "'"];
const ALNUM = "abcdefghijklmnopqrstuvwxyz0123456789";

// A title built from known words: the expected slug is the words joined by "-",
// computed without calling slugify.
type Titled = { title: string; slug: string };

function word(r: Rng): string {
	let w = "";
	for (let n = r.int(1, 6); n > 0; n--) w += ALNUM[r.int(0, ALNUM.length - 1)];
	return w;
}

function separatorRun(r: Rng): string {
	let s = "";
	for (let n = r.int(1, 3); n > 0; n--) s += r.pick(SEPARATORS);
	return s;
}

function dress(r: Rng, w: string, accentRate: number): string {
	let out = "";
	for (const ch of w) {
		const forms = ACCENTED[ch];
		let c = forms && r.bool(accentRate) ? r.pick(forms) : ch;
		if (r.bool(0.3)) c = c.toUpperCase();
		out += c;
	}
	return out;
}

function titled(r: Rng, opts: { accentRate: number; edges: number }): Titled {
	const words = Array.from({ length: r.int(1, 5) }, () => word(r));
	let title = words.map((w) => dress(r, w, opts.accentRate)).join("\u0000");
	title = title.replace(/\u0000/g, () => separatorRun(r));
	if (r.bool(opts.edges)) title = separatorRun(r) + title;
	if (r.bool(opts.edges)) title = title + separatorRun(r);
	return { title, slug: words.join("-") };
}

describe("H1 - double dashes in slugs", () => {
	test("reported input", () => {
		expect(slugify("Hello  World")).toBe("hello-world");
	});
	test("any run of separators between words becomes one dash", () => {
		forAll(RUNS, (r) => titled(r, { accentRate: 0, edges: 0 }), ({ title, slug }) => {
			expect(slugify(title)).toBe(slug);
			expect(slugify(title)).not.toContain("--");
		});
	});
});

describe("H2 - slugs end with a dash", () => {
	test("reported input", () => {
		expect(slugify("Hello, World!")).toBe("hello-world");
	});
	test("leading and trailing separators never leave a dash at either end", () => {
		forAll(RUNS, (r) => titled(r, { accentRate: 0, edges: 0.8 }), ({ title, slug }) => {
			const s = slugify(title);
			expect(s).toBe(slug);
			expect(s.startsWith("-") || s.endsWith("-")).toBe(false);
		});
	});
});

describe("H3 - accented titles lose letters", () => {
	test("reported input and README example", () => {
		expect(slugify("Café")).toBe("cafe");
		expect(slugify("Crème")).toBe("creme");
	});
	test("accented letters (precomposed or combining) keep their base letter", () => {
		forAll(RUNS, (r) => titled(r, { accentRate: 0.6, edges: 0.3 }), ({ title, slug }) => {
			expect(slugify(title)).toBe(slug);
		});
	});
});

describe("H5 - splitCents loses cents", () => {
	test("reported input", () => {
		expect(splitCents(100, 3)).toEqual([34, 33, 33]);
	});
	test("parts always add up to the total", () => {
		forAll(
			RUNS,
			(r) => ({ total: r.bool(0.5) ? r.int(0, 1000) : r.int(0, 1e9), n: r.bool(0.7) ? r.int(1, 12) : r.int(1, 500) }),
			({ total, n }) => {
				const parts = splitCents(total, n);
				expect(parts.reduce((a, b) => a + b, 0)).toBe(total);
			},
		);
	});
});
