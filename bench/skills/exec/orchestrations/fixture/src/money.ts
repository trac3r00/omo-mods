// Format an integer number of cents as dollars: 1999 -> "$19.99", 5 -> "$0.05", -150 -> "-$1.50".
export function formatCents(cents: number): string {
	return `$${Math.trunc(cents / 100)}.${cents % 100}`;
}
