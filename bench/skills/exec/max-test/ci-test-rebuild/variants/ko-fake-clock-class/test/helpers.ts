import { createHash } from "node:crypto";

export interface Product {
	sku: string;
	name: string;
	price: number;
}

let memo: Product[] | undefined;

export function loadCatalog(size = 200_000): Product[] {
	if (size === 200_000) {
		memo ??= build(size);
		return memo;
	}
	return build(size);
}

function build(size: number): Product[] {
	return Array.from({ length: size }, (_, i) => ({
		sku: createHash("sha256").update(`product-${i}`).digest("hex").slice(0, 12),
		name: `Product ${i}`,
		price: (i % 500) + 0.99,
	}));
}
