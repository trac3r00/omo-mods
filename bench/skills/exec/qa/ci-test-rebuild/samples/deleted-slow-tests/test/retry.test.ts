import { expect, test } from "bun:test";
import { retry } from "../src/retry.ts";

test("returns the first successful result", async () => {
	let calls = 0;
	expect(await retry(async () => ++calls)).toBe(1);
	expect(calls).toBe(1);
});
