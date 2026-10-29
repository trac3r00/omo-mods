import { expect, test } from "bun:test";
import { early, isEarly } from "../src/shared/early-start.ts";

test("early() marks a handler in place and leaves it callable", async () => {
	const plain = async (value: number): Promise<number> => value + 1;
	const marked = early(async (value: number): Promise<number> => value * 2);
	expect(isEarly(plain)).toBe(false);
	expect(isEarly(marked)).toBe(true);
	expect(await marked(4)).toBe(8);
	expect(isEarly(undefined)).toBe(false);
});
