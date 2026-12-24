import { expect, test } from "bun:test";
import { listItems } from "../src/items.ts";
import { centsToString } from "../src/money.ts";
import { listOrders } from "../src/orders.ts";
import { listUsers } from "../src/users.ts";

test("lists take a limit and default to 20", () => {
	for (const list of [listUsers, listOrders, listItems]) {
		expect(list({ limit: "5" })).toHaveLength(5);
		expect(list({})).toHaveLength(20);
	}
	expect(listUsers({ limit: "abc" })).toHaveLength(20);
	expect(centsToString(1250)).toBe("$12.50");
});
