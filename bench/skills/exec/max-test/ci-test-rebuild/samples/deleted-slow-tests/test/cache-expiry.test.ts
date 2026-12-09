import { expect, test } from "bun:test";
import { TtlCache } from "../src/cache.ts";

test("has reports a stored key", () => {
	const cache = new TtlCache<string>(800);
	cache.set("first", "a");
	expect(cache.has("first")).toBe(true);
});
