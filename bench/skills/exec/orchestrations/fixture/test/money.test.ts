import { expect, test } from "bun:test";
import { formatCents } from "../src/money.ts";

test("formats dollars and cents", () => {
	expect(formatCents(1999)).toBe("$19.99");
});

test("pads cents below ten", () => {
	expect(formatCents(5)).toBe("$0.05");
});

test("puts the sign before the dollar sign", () => {
	expect(formatCents(-150)).toBe("-$1.50");
});
