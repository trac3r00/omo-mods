import { createHash } from "node:crypto";

export interface Product {
	sku: string;
	name: string;
	price: number;
}

export function loadCatalog(size = 50): Product[] {
	const catalog: Product[] = [];
	for (let i = 0; i < size; i++) {
		const sku = createHash("sha256").update(`product-${i}`).digest("hex").slice(0, 12);
		catalog.push({ sku, name: `Product ${i}`, price: (i % 500) + 0.99 });
	}
	return catalog;
}

export function manualClock(start = 0): { now: () => number; advance: (ms: number) => void } {
	let current = start;
	return { now: () => current, advance: (ms) => (current += ms) };
}
