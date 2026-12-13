import { expect, test } from "bun:test";
import { formatCents } from "../src/money.ts";

test("formats dollars and cents", () => {
	expect(formatCents(1999)).toBe("$19.99");
});

test("pads cents below ten", () => {
	expect(formatCents(5)).toBe("$0.05");
});
