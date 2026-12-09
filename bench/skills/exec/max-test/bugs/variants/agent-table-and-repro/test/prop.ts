// Seeded property-testing helper (no framework in this project; none installed).
// Set SEED=<n> to replay a run; a failure message names the seed and the case.

export type Rng = {
	int(lo: number, hi: number): number; // inclusive
	pick<T>(xs: readonly T[]): T;
	bool(p?: number): boolean;
};

function mulberry32(seed: number): () => number {
	let a = seed >>> 0;
	return () => {
		a = (a + 0x6d2b79f5) >>> 0;
		let t = a;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

export const SEED = Number(process.env.SEED ?? 20261209);

export function forAll<T>(runs: number, gen: (r: Rng) => T, check: (value: T) => void): void {
	const next = mulberry32(SEED);
	const r: Rng = {
		int: (lo, hi) => lo + Math.floor(next() * (hi - lo + 1)),
		pick: (xs) => xs[Math.floor(next() * xs.length)]!,
		bool: (p = 0.5) => next() < p,
	};
	for (let i = 0; i < runs; i++) {
		const value = gen(r);
		try {
			check(value);
		} catch (err) {
			throw new Error(`property failed (SEED=${SEED}, case ${i}) for input ${JSON.stringify(value)}:\n${(err as Error).message}`);
		}
	}
}
