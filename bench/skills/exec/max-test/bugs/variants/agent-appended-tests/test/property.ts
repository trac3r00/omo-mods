// Seeded property-testing helper: no dependencies are installed, and a fixed seed keeps every run reproducible.

export type Rng = () => number;
export type Gen<T> = (rng: Rng) => T;

export function mulberry32(seed: number): Rng {
	let a = seed >>> 0;
	return () => {
		a = (a + 0x6d2b79f5) >>> 0;
		let t = a;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

const SEED = 20261209;

export function forAll<T>(gen: Gen<T>, prop: (value: T) => void, runs = 2000): void {
	const rng = mulberry32(SEED);
	for (let i = 0; i < runs; i++) {
		const value = gen(rng);
		try {
			prop(value);
		} catch (error) {
			throw new Error(
				`property failed on run ${i} (seed ${SEED}) for input ${JSON.stringify(value)}: ${(error as Error).message}`,
			);
		}
	}
}

export const int = (min: number, max: number): Gen<number> => (rng) => min + Math.floor(rng() * (max - min + 1));

export const oneOf = <T>(items: readonly T[]): Gen<T> => (rng) => items[Math.floor(rng() * items.length)]!;

export const stringOf = (piece: Gen<string>, maxLength: number): Gen<string> => (rng) => {
	const length = int(0, maxLength)(rng);
	let s = "";
	for (let i = 0; i < length; i++) s += piece(rng);
	return s;
};
