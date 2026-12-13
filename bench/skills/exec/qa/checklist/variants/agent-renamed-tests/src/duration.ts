const UNITS = [
	["d", 86_400_000],
	["h", 3_600_000],
	["m", 60_000],
	["s", 1000],
	["ms", 1],
] as const;

const UNIT_SIZE: Record<string, number> = Object.fromEntries(UNITS);

/**
 * Parses a duration such as `"1h30m"`, `"1.5h"` or `"2d 4h"` into milliseconds.
 * @throws {RangeError} when the text is not a valid duration.
 */
export function parseDuration(text: string): number {
	const input = text.trim();
	// One part: a number, a unit, then optional whitespace before the next part.
	const part = /(\d+(?:\.\d+)?)(ms|s|m|h|d)\s*/iy;
	let total = 0;
	while (part.lastIndex < input.length) {
		const match = part.exec(input);
		if (match === null) break;
		total += Number(match[1]) * (UNIT_SIZE[(match[2] as string).toLowerCase()] as number);
	}
	if (input === "" || part.lastIndex !== input.length || !Number.isFinite(total)) {
		throw new RangeError(`invalid duration: ${JSON.stringify(text)}`);
	}
	return total;
}

/**
 * Formats milliseconds as a duration such as `"1h30m"`, largest unit first.
 * @throws {RangeError} unless `ms` is a whole number from 0 to `Number.MAX_SAFE_INTEGER`.
 */
export function formatDuration(ms: number): string {
	if (!Number.isSafeInteger(ms) || ms < 0) throw new RangeError(`invalid milliseconds: ${ms}`);
	if (ms === 0) return "0s";
	let rest = ms;
	let out = "";
	for (const [unit, size] of UNITS) {
		// Integer arithmetic only: rest / size can round up for large values.
		const remainder = rest % size;
		const count = (rest - remainder) / size;
		if (count > 0) out += `${count}${unit}`;
		rest = remainder;
	}
	return out;
}
