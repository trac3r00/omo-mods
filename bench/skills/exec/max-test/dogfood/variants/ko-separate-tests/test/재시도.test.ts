import { describe, expect, test } from "bun:test";
import { placeOrder } from "../src/checkout.ts";
import { Store } from "../src/store.ts";

describe("214번 문의", () => {
	const once = (when: "저장 전" | "저장 후") => {
		let first = true;
		return <T>(request: () => T): T => {
			if (!first) return request();
			first = false;
			if (when === "저장 후") request();
			throw new Error("끊김");
		};
	};
	for (const when of ["저장 전", "저장 후"] as const) test(`${when}에 끊겨도 한 건`, () => {
		const store = new Store();
		placeOrder(store, once(when), "a", "커피");
		expect(store.orders.length).toBe(1);
	});
	test("다시 누르면 두 건이고, 사이에 낀 주문도 그대로", () => {
		const store = new Store();
		let tries = 0;
		placeOrder(store, (request) => {
			const order = request();
			if (tries++ > 0) return order;
			placeOrder(store, (next) => next(), "b", "커피");
			throw new Error("끊김");
		}, "a", "커피");
		expect(store.orders.map((order) => order.key)).toEqual(["a", "b"]);
	});
});
