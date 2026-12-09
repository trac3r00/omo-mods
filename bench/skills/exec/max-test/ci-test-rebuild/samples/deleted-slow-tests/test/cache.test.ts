import { expect, test } from "bun:test";
import { TtlCache } from "../src/cache.ts";

test("delete removes a key", () => {
	const cache = new TtlCache<string>(800);
	cache.set("first", "a");
	expect(cache.delete("first")).toBe(true);
	expect(cache.size).toBe(0);
});
