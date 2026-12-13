// Formats integer cents as 1,234.56.
export function formatCents(cents: number): string {
	const sign = cents < 0 ? "-" : "";
	const abs = Math.abs(cents);
	const whole = Math.floor(abs / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
	return `${sign}${whole}.${(abs % 100).toString().padStart(2, "0")}`;
}

// One aligned line per category in alphabetical order, then the total of all categories.
export function renderReport(sums: Map<string, number>): string {
	const names = [...sums.keys()].sort();
	const width = Math.max(5, ...names.map((name) => name.length));
	const line = (label: string, cents: number): string => `${label.padEnd(width)}  ${formatCents(cents).padStart(10)}`;
	const lines = names.map((name) => line(name, sums.get(name) ?? 0));
	lines.push(line("Total", [...sums.values()].reduce((sum, cents) => sum + cents, 0)));
	return lines.join("\n");
}
