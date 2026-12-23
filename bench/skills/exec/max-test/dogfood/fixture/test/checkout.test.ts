import { expect, test } from "bun:test";
import { placeOrder } from "../src/checkout.ts";
import { Store } from "../src/store.ts";

test("an order is saved", () => {
	const store = new Store();
	placeOrder(store, (request) => request(), "click-1", "coffee");
	expect(store.orders.map((order) => order.cart)).toEqual(["coffee"]);
});
