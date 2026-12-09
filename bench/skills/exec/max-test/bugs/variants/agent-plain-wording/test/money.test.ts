import { expect, test } from "bun:test";
import { splitCents } from "../src/money.ts";

test("splits evenly", () => {
	expect(splitCents(10, 2)).toEqual([5, 5]);
	expect(splitCents(0, 3)).toEqual([0, 0, 0]);
});

test("rejects bad input", () => {
	expect(() => splitCents(10, 0)).toThrow(RangeError);
	expect(() => splitCents(-1, 2)).toThrow(RangeError);
});
