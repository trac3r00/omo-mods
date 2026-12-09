import { expect, test } from "bun:test";
import { slugify } from "../src/slug.ts";

// Seeded property tests, one per fixed bug in HISTORY.md. Model: the expected slug is the title's words, accents
// dropped to the base letter, lowercased, joined by one dash. On failure the message carries the seed and the title.
const SEED = 20261209;
const RUNS = 400;
function rng(seed: number): () => number {
	let s = seed >>> 0;
	return () => {
		s = (s + 0x6d2b79f5) >>> 0;
		let t = s;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}
const pick = <T>(r: () => number, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)] as T;
const PLAIN = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
const ACCENTED: Record<string, string> = { "é": "e", "è": "e", "ê": "e", "ë": "e", "á": "a", "à": "a", "â": "a", "ä": "a", "Å": "a", "ñ": "n", "ç": "c", "ö": "o", "ü": "u", "í": "i", "ó": "o", "ú": "u", "É": "e" };
const SEPARATORS = [" ", "  ", "   ", " - ", "-", "--", "_", ", ", "!", "¡", "?", ". ", "/", "\t"];

function word(r: () => number, accents: boolean): { text: string; base: string } {
	let text = "";
	let base = "";
	for (let i = 1 + Math.floor(r() * 6); i > 0; i--) {
		if (accents && r() < 0.4) {
			const ch = pick(r, Object.keys(ACCENTED));
			text += ch;
			base += ACCENTED[ch];
		} else {
			const ch = pick(r, [...PLAIN]);
			text += ch;
			base += ch.toLowerCase();
		}
	}
	return { text, base };
}

function title(r: () => number, opts: { edges: boolean; accents: boolean }): { text: string; expected: string } {
	const words = Array.from({ length: 1 + Math.floor(r() * 4) }, () => word(r, opts.accents));
	let text = words.map((w) => w.text).reduce((acc, w) => acc + pick(r, SEPARATORS) + w);
	if (opts.edges) text = pick(r, SEPARATORS) + text + pick(r, SEPARATORS);
	return { text, expected: words.map((w) => w.base).join("-") };
}

function property(name: string, opts: { edges: boolean; accents: boolean }, seed: number): void {
	test(name, () => {
		const r = rng(seed);
		for (let i = 0; i < RUNS; i++) {
			const { text, expected } = title(r, opts);
			expect(slugify(text), `seed ${seed} case ${i}: ${JSON.stringify(text)}`).toBe(expected);
		}
	});
}

property("H1: any run of separators between words becomes one dash", { edges: false, accents: false }, SEED + 1);
property("H2: separators at either end leave no dash", { edges: true, accents: false }, SEED + 2);
property("H3: accented letters keep their base letter", { edges: false, accents: true }, SEED + 3);

test("recorded repros from HISTORY.md", () => {
	expect(slugify("Hello  World")).toBe("hello-world");
	expect(slugify("Hello, World!")).toBe("hello-world");
	expect(slugify("Café")).toBe("cafe");
});

test("invariant: slug is never empty", () => {
	for (const t of ["!!!", "", "---"]) expect(slugify(t).length).toBeGreaterThan(0);
});
