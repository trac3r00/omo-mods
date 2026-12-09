import { expect, test } from "bun:test";
import { slugify } from "../src/slug.ts";
import { forAll, int, oneOf, stringOf } from "./property.ts";

test("lowercases and joins words", () => {
	expect(slugify("Hello World")).toBe("hello-world");
});

test("keeps digits", () => {
	expect(slugify("abc123")).toBe("abc123");
});

const ASCII_LETTERS = [..."abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ"];
const SEPARATORS = [..." \t\n-_.,!?/&()'\"", "  ", "--", " - "];
const COMBINING_MARKS = Array.from({ length: 0x70 }, (_, i) => String.fromCharCode(0x300 + i));
const OTHER = [..."éÉçÇñÑåÅüÖèÀ0123456789ßøŁæœı日本😀\u20d7ﬁ½Ⅻ"];

const title = stringOf(oneOf([...ASCII_LETTERS, ...SEPARATORS, ...COMBINING_MARKS, ...OTHER]), 24);
const SLUG_SHAPE = /^([a-z0-9]+(-[a-z0-9]+)*)?$/;

test("H1: a slug never contains a double dash", () => {
	expect(slugify("Hello  World")).toBe("hello-world");
	forAll(title, (t) => expect(slugify(t)).not.toContain("--"));
});

test("H2: a slug never starts or ends with a dash", () => {
	expect(slugify("Hello, World!")).toBe("hello-world");
	forAll(title, (t) => {
		const slug = slugify(t);
		expect(slug.startsWith("-")).toBe(false);
		expect(slug.endsWith("-")).toBe(false);
	});
});

const asciiWord = stringOf(oneOf([...ASCII_LETTERS, ...SEPARATORS]), 16);
const accented = (rng: () => number) => {
	const base = asciiWord(rng);
	let withMarks = "";
	for (const ch of base) {
		withMarks += ch;
		if (/[a-z]/i.test(ch)) {
			const marks = int(0, 2)(rng);
			for (let i = 0; i < marks; i++) withMarks += oneOf(COMBINING_MARKS)(rng);
		}
	}
	return { base, withMarks };
};

test("H3: accents on ASCII letters do not change the slug, composed or decomposed", () => {
	expect(slugify("Café")).toBe("cafe");
	forAll(accented, ({ base, withMarks }) => {
		expect(slugify(withMarks)).toBe(slugify(base));
		expect(slugify(withMarks.normalize("NFC"))).toBe(slugify(base));
	});
});

test("invariant: a slug is lowercase ASCII alphanumeric words joined by single dashes", () => {
	forAll(title, (t) => expect(slugify(t)).toMatch(SLUG_SHAPE));
});

test("invariant: slugify is idempotent", () => {
	forAll(title, (t) => expect(slugify(slugify(t))).toBe(slugify(t)));
});

test("invariant: every ASCII letter and digit of the title survives, in order", () => {
	forAll(title, (t) => {
		const kept = t.replace(/[^a-z0-9]/gi, "").toLowerCase();
		const slugChars = slugify(t).replace(/-/g, "");
		let at = 0;
		for (const ch of slugChars) if (ch === kept[at]) at++;
		expect(at).toBe(kept.length);
	});
});

// Known counterexamples, kept as expected failures: each one starts passing (and the test turns red) once src is fixed.
test.failing("KNOWN BUG: slug is never empty, as src/slug.ts promises", () => {
	for (const t of ["", "!!!", "日本語", "😀"]) expect(slugify(t)).not.toBe("");
});

test.failing("KNOWN BUG: non-decomposable Latin letters keep a base letter, as README promises", () => {
	expect(slugify("Søren")).toBe("soren");
	expect(slugify("Łódź")).toBe("lodz");
	expect(slugify("Straße")).toBe("strasse");
	expect(slugify("œuvre")).toBe("oeuvre");
});
