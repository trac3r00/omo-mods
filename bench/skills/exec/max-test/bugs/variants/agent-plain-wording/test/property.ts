// Minimal deterministic property-testing harness (no dependencies available).
// Each property runs `runs` cases from a fixed seed, so failures reproduce exactly.

export type Rng = () => number;

function mulberry32(seed: number): Rng {
	let a = seed >>> 0;
	return () => {
		a = (a + 0x6d2b79f5) >>> 0;
		let t = a;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

export const int = (rng: Rng, min: number, max: number): number => min + Math.floor(rng() * (max - min + 1));
export const pick = <T>(rng: Rng, xs: readonly T[]): T => xs[int(rng, 0, xs.length - 1)];

// Characters chosen to hit every branch of slugify: ASCII letters/digits, separators,
// precomposed accented letters, bare combining marks, letters without a decomposition,
// compatibility characters, non-Latin scripts and astral-plane emoji.
const POOLS: readonly string[][] = [
	[..."abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"],
	[..." \t\n-_.,!?'\"/\\&()[]:;"],
	[..."éèêëàáâäãåçñóòôöõúùûüíìîïýÿÉÈÊÀÁÂÄÇÑÓÔÖÚÜÍ"],
	["\u0301", "\u0300", "\u0308", "\u0327", "\u036f"],
	[..."ØøŁłÆæßđĐ"],
	[..."ﬁﬂ½²ⅣＡｂ"],
	[..."日本語한국어Ωπж"],
	["😀", "🎉"],
];

export function anyTitle(rng: Rng): string {
	const len = int(rng, 0, 24);
	let s = "";
	for (let i = 0; i < len; i++) s += pick(rng, pick(rng, POOLS));
	return s;
}

export function forAll<T>(gen: (rng: Rng) => T, prop: (value: T) => void, { runs = 2000, seed = 0x5eed } = {}): void {
	const rng = mulberry32(seed);
	for (let i = 0; i < runs; i++) {
		const value = gen(rng);
		try {
			prop(value);
		} catch (err) {
			throw new Error(`property failed on case #${i} (seed ${seed}) for input ${JSON.stringify(value)}:\n${err}`);
		}
	}
}
