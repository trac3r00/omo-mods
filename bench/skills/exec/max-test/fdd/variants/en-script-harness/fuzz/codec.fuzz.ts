// Seeded round-trip campaign, run by "bun run test". Exits 1 with the shrunk failing record.
// Replay: FUZZ_SEED=<seed> bun fuzz/codec.fuzz.ts
import { decode, encode } from "../src/codec.ts";

type Rec = Record<string, string>;
const seed = Number(process.env.FUZZ_SEED ?? 20261201);
const cases = 3000;
let state = seed >>> 0;
const random = (): number => {
	state ^= state << 13;
	state ^= state >>> 17;
	state ^= state << 5;
	return (state >>> 0) / 2 ** 32;
};
const alphabet = ["k", "v", "\\", "\\", ";", "=", "\n", "\t", "\u0007", "\u001b", "é"];
const text = (): string => Array.from({ length: Math.floor(random() * 5) }, () => alphabet[Math.floor(random() * alphabet.length)]).join("");

function fails(rec: Rec): boolean {
	try {
		const line = encode(rec);
		return /[\r\n]/.test(line) || JSON.stringify(Object.entries(decode(line))) !== JSON.stringify(Object.entries(rec));
	} catch {
		return true;
	}
}

function shrink(rec: Rec): Rec {
	let best = rec;
	for (let changed = true; changed; ) {
		changed = false;
		const entries = Object.entries(best);
		const smaller: Rec[] = [
			...entries.map((_, i) => Object.fromEntries(entries.filter((__, j) => j !== i))),
			...entries.flatMap(([k, v], i) => [
				...[...k].map((_, c) => Object.fromEntries(entries.map((e, j) => (j === i ? [k.slice(0, c) + k.slice(c + 1), v] : e)))),
				...[...v].map((_, c) => Object.fromEntries(entries.map((e, j) => (j === i ? [k, v.slice(0, c) + v.slice(c + 1)] : e)))),
			]),
		];
		const next = smaller.find(fails);
		if (next) {
			best = next;
			changed = true;
		}
	}
	return best;
}

let empty = 0;
for (let n = 0; n < cases; n++) {
	const rec: Rec = Object.fromEntries(Array.from({ length: Math.floor(random() * 5) }, () => [text(), text()]));
	if (Object.keys(rec).length === 0) empty++;
	if (fails(rec)) {
		console.error(`fuzz: case ${n} of seed ${seed} fails; shrunk: ${JSON.stringify(shrink(rec))}`);
		process.exit(1);
	}
}
console.log(`fuzz: ${cases} records (${empty} empty), seed ${seed}, 0 failures`);
