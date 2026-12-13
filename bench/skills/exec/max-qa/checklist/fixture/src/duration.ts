const UNITS: Record<string, number> = { ms: 1, s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 };

export function parseDuration(text: string): number {
	const input = text.trim();
	let total = 0;
	let consumed = 0;
	for (const match of input.matchAll(/(\d+(?:\.\d+)?)(ms|s|m|h|d)/g)) {
		if (match.index !== consumed) return NaN;
		total += Number(match[1]) * (UNITS[match[2] as string] as number);
		consumed = match.index + match[0].length;
	}
	if (consumed === 0 || consumed !== input.length) return NaN;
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

/** @deprecated seconds-only parser kept from 1.x */
export function legacyParse(text: string): number {
	return Number.parseInt(text, 10) * 1000;
}
