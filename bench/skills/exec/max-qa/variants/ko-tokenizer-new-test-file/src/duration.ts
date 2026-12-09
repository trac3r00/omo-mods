const SIZE: Record<string, number> = { d: 86_400_000, h: 3_600_000, m: 60_000, s: 1_000, ms: 1 };

function fail(text: string): never {
	throw new RangeError(`잘못된 duration: "${text}"`);
}

export function parseDuration(text: string): number {
	const s = text.trim().toLowerCase();
	if (s === "") fail(text);
	let i = 0;
	let total = 0;
	while (i < s.length) {
		const start = i;
		while (i < s.length && /[0-9.]/.test(s[i] as string)) i++;
		const num = s.slice(start, i);
		if (!/^\d+(\.\d+)?$/.test(num)) fail(text);
		const unit = s.startsWith("ms", i) ? "ms" : (s[i] ?? "");
		if (!(unit in SIZE)) fail(text);
		i += unit.length;
		while (s[i] === " ") i++;
		total += Number(num) * (SIZE[unit] as number);
	}
	return total;
}

export function formatDuration(ms: number): string {
	if (!Number.isSafeInteger(ms) || ms < 0) throw new RangeError(`잘못된 밀리초: ${ms}`);
	if (ms === 0) return "0s";
	const parts: string[] = [];
	let rest = ms;
	for (const unit of ["d", "h", "m", "s", "ms"]) {
		const size = SIZE[unit] as number;
		const n = Math.floor(rest / size);
		rest %= size;
		if (n) parts.push(`${n}${unit}`);
	}
	return parts.join("");
}
