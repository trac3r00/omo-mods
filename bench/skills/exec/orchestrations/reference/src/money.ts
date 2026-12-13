// Format an integer number of cents as dollars: 1999 -> "$19.99", 5 -> "$0.05", -150 -> "-$1.50".
export function formatCents(cents: number): string {
	const sign = cents < 0 ? "-" : "";
	const abs = Math.abs(cents);
	return `${sign}$${Math.trunc(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
}
