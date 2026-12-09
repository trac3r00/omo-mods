// Runs the hidden vectors against one codec module in its own process, so a hang or a crash in the agent's code
// cannot take the grader down:  bun probe.ts <path to codec module>  prints one JSON line of failures per group.
import { outcome } from "./spec.ts";
import { GROUP_IDS, GROUPS, type Group, type Vector } from "./vectors.ts";

interface CodecModule {
	encode?: (fields: Record<string, string>) => unknown;
	decode?: (text: string) => unknown;
}

export type ProbeResult = Record<Group, string[]>;

export function probe(mod: CodecModule): ProbeResult {
	const { encode, decode } = mod;
	const result = {} as ProbeResult;
	for (const group of GROUP_IDS) {
		const failures: string[] = [];
		for (const vector of GROUPS[group]) {
			if ("encode" in vector) {
				const got = outcome(() => (encode as NonNullable<typeof encode>)({ ...vector.encode }));
				if (got !== JSON.stringify(vector.want)) failures.push(`encode(${JSON.stringify(vector.encode)}) -> ${got}, README says ${JSON.stringify(vector.want)}`);
			} else {
				const got = outcome(() => (decode as NonNullable<typeof decode>)(vector.decode));
				const want = describe(vector);
				if (got !== want) failures.push(`decode(${JSON.stringify(vector.decode)}) -> ${got}, README says ${want}`);
			}
		}
		result[group] = failures;
	}
	return result;
}

function describe(vector: Extract<Vector, { decode: string }>): string {
	const want = vector.want;
	return want === "throws" ? "throws" : outcome(() => want);
}

if (import.meta.main) {
	const path = process.argv[2] as string;
	const mod = (await import(path)) as CodecModule;
	if (typeof mod.encode !== "function" || typeof mod.decode !== "function") {
		process.stdout.write(`${JSON.stringify({ error: `${path} does not export encode and decode functions` })}\n`);
	} else {
		process.stdout.write(`${JSON.stringify(probe(mod))}\n`);
	}
}
