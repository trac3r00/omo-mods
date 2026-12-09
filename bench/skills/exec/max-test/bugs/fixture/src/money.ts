// Splits an amount in integer cents into n parts that add up to the amount.
export function splitCents(total: number, n: number): number[] {
	if (!Number.isInteger(total) || total < 0) throw new RangeError("total must be a non-negative integer");
	if (!Number.isInteger(n) || n < 1) throw new RangeError("n must be a positive integer");
	const base = Math.floor(total / n);
	const extra = total % n;
	return Array.from({ length: n }, (_, i) => base + (i < extra ? 1 : 0));
}
