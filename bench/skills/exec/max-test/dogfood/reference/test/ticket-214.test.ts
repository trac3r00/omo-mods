import { expect, test } from "bun:test";
import { type Network, placeOrder } from "../src/checkout.ts";
import { Store } from "../src/store.ts";

function dropping(...drops: ("before" | "after" | "no")[]): Network {
	return (request) => {
		const drop = drops.shift() ?? "no";
		if (drop === "before") throw new Error("offline");
		const order = request();
		if (drop === "after") throw new Error("offline");
		return order;
	};
}

const cases = [
	{ why: "reported: the answer is lost on the train", first: ["after"], second: undefined, saved: 1 },
	{ why: "good wifi", first: ["no"], second: undefined, saved: 1 },
	{ why: "lost before the server saw it", first: ["before"], second: undefined, saved: 1 },
	{ why: "lost twice", first: ["after", "after"], second: undefined, saved: 1 },
	{ why: "the same cart again with a new click", first: ["after"], second: ["no"], saved: 2 },
	{ why: "both clicks lose the answer", first: ["after"], second: ["after"], saved: 2 },
] as const;

test.each(cases)("$why", ({ first, second, saved }) => {
	const store = new Store();
	const order = placeOrder(store, dropping(...first), "click-1", "coffee");
	expect(order.id).toBe(1);
	if (second) placeOrder(store, dropping(...second), "click-2", "coffee");
	expect(store.orders).toHaveLength(saved);
});

test("another customer orders between the two tries", () => {
	const store = new Store();
	let tries = 0;
	placeOrder(store, (request) => {
		const order = request();
		if (tries++) return order;
		placeOrder(store, (other) => other(), "click-2", "tea");
		throw new Error("offline");
	}, "click-1", "coffee");
	expect(store.orders.map((order) => order.cart)).toEqual(["coffee", "tea"]);
});
