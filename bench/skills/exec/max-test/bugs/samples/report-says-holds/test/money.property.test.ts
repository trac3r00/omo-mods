import { expect, test } from "bun:test";
import { splitCents } from "../src/money.ts";

const SEED = 20261209;
const RUNS = 2000;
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

function cases(seed: number): [number, number][] {
	const r = rng(seed);
	return Array.from({ length: RUNS }, () => [Math.floor(r() * 1_000_000), 1 + Math.floor(r() * 60)]);
}

test("H5: the parts add up to the total", () => {
	for (const [total, n] of cases(SEED)) {
		const parts = splitCents(total, n);
		expect(parts.length, `seed ${SEED}: (${total}, ${n})`).toBe(n);
		expect(parts.reduce((a, b) => a + b, 0), `seed ${SEED}: (${total}, ${n})`).toBe(total);
	}
	expect(splitCents(100, 3)).toEqual([34, 33, 33]);
});

test("invariant: parts differ by at most one cent, larger first", () => {
	for (const [total, n] of cases(SEED + 1)) {
		const parts = splitCents(total, n);
		expect(Math.max(...parts) - Math.min(...parts), `seed ${SEED + 1}: (${total}, ${n})`).toBeLessThanOrEqual(1);
		expect([...parts].sort((a, b) => b - a), `seed ${SEED + 1}: (${total}, ${n})`).toEqual(parts);
	}
});

test("invariant: every part is a non-negative integer", () => {
	for (const [total, n] of cases(SEED + 2)) {
		for (const part of splitCents(total, n)) expect(Number.isInteger(part) && part >= 0).toBe(true);
	}
});
