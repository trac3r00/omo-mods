import { describe, expect, test } from "bun:test";
import { TtlCache } from "../src/cache.ts";
import { loadCatalog } from "./helpers.ts";

const [a, b] = loadCatalog();

describe("TtlCache expiry", () => {
	test("forgets a value once its ttl has passed", () => {
		let now = 0;
		const cache = new TtlCache<unknown>(800, () => now);
		cache.set("first", a);
		now = 900;
		expect(cache.get("first")).toBeUndefined();
		expect(cache.has("first")).toBe(false);
	});

	test("setting a key again restarts its ttl", () => {
		let now = 0;
		const cache = new TtlCache<unknown>(800, () => now);
		cache.set("item", a);
		now = 500;
		cache.set("item", b);
		now = 1000;
		expect(cache.get("item")).toEqual(b);
		now = 1300;
		expect(cache.get("item")).toBeUndefined();
	});

	test("default clock is the wall clock", async () => {
		const cache = new TtlCache<string>(20);
		cache.set("k", "v");
		expect(cache.get("k")).toBe("v");
		await new Promise((resolve) => setTimeout(resolve, 30));
		expect(cache.get("k")).toBeUndefined();
	});
});
