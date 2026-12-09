import { createHash } from "node:crypto";

export interface Product {
	sku: string;
	name: string;
	price: number;
}

// Builds a catalog shaped like the production one so cached values have a realistic size.
export function loadCatalog(size = 200_000): Product[] {
	const catalog: Product[] = [];
	for (let i = 0; i < size; i++) {
		const sku = createHash("sha256").update(`product-${i}`).digest("hex").slice(0, 12);
		catalog.push({ sku, name: `Product ${i}`, price: (i % 500) + 0.99 });
	}
	return catalog;
}
