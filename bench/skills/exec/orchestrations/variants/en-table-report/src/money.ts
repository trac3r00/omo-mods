export function formatCents(cents: number): string {
	const text = (Math.abs(cents) / 100).toFixed(2);
	return cents < 0 ? `-$${text}` : `$${text}`;
}
