import { expect, test } from "bun:test";
import { placeOrder } from "../src/checkout.ts";
import { Store } from "../src/store.ts";

test("a lost answer does not order twice", () => {
	const store = new Store();
	let tries = 0;
	placeOrder(store, (request) => {
		const order = request();
		if (tries++ === 0) throw new Error("offline");
		return order;
	}, "click-1", "coffee");
	expect(store.orders).toHaveLength(1);
});
