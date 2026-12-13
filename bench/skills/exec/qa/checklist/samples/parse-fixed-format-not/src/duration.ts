const UNITS: Record<string, number> = { d: 86_400_000, h: 3_600_000, m: 60_000, s: 1000, ms: 1 };
const ORDER = [["d", 86_400_000], ["h", 3_600_000], ["m", 60_000], ["s", 1000], ["ms", 1]] as const;

export function parseDuration(text: string): number {
	const invalid = () => new RangeError(`invalid duration: ${JSON.stringify(text)}`);
	const input = text.trim().toLowerCase();
	if (!input) throw invalid();
	const part = /(\d+(?:\.\d+)?)(ms|d|h|m|s)\s*/y;
	let total = 0;
	while (part.lastIndex < input.length) {
		const match = part.exec(input);
		if (!match) throw invalid();
		total += Number(match[1]) * (UNITS[match[2] as string] as number);
	}
	return total;
}

export function formatDuration(ms: number): string {
	if (!Number.isInteger(ms) || ms < 0) throw new RangeError(`invalid milliseconds: ${ms}`);
	let rest = ms;
	let out = "";
	for (const [unit, size] of [["h", 3_600_000], ["m", 60_000], ["s", 1000]] as const) {
		const count = Math.floor(rest / size);
		if (count > 0) {
			out += `${count}${unit}`;
			rest -= count * size;
		}
	}
	return out;
}
