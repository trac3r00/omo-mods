import { describe, expect, test } from "bun:test";
import { TtlCache } from "../src/cache.ts";
import { loadCatalog } from "./helpers.ts";

const [a, b] = loadCatalog();

const make = (ttl = 800) => {
	let now = 0;
	return { cache: new TtlCache<unknown>(ttl, () => now), at: (t: number) => void (now = t) };
};

describe("TtlCache basics", () => {
	test("returns a stored value before it expires", () => {
		const { cache, at } = make();
		cache.set("first", a);
		at(799);
		expect(cache.get("first")).toEqual(a);
		expect(cache.has("first")).toBe(true);
	});

	test("size counts only live entries", () => {
		const { cache, at } = make();
		cache.set("old", a);
		at(500);
		cache.set("new", b);
		at(900);
		expect(cache.size).toBe(1);
	});

	test("delete removes a key", () => {
		const { cache } = make();
		cache.set("first", a);
		expect(cache.delete("first")).toBe(true);
		expect(cache.get("first")).toBeUndefined();
		expect(cache.size).toBe(0);
	});
});
