import { beforeEach, expect, test } from "bun:test";
import { manualClock, TtlCache } from "../src/cache.ts";
import { loadCatalog, type Product } from "./helpers.ts";

const catalog = loadCatalog();
const first = catalog[0] as Product;
const second = catalog[1] as Product;
let clock: ReturnType<typeof manualClock>;
let cache: TtlCache<Product>;

beforeEach(() => {
	clock = manualClock();
	cache = new TtlCache<Product>(800, clock.now);
});

test("returns a stored value before it expires", () => {
	cache.set("first", first);
	clock.advance(799);
	expect(cache.get("first")).toEqual(first);
	expect(cache.has("first")).toBe(true);
});

test("size counts only live entries", () => {
	cache.set("old", first);
	clock.advance(500);
	cache.set("new", second);
	clock.advance(400);
	expect(cache.size).toBe(1);
});

test("delete removes a key", () => {
	cache.set("first", first);
	expect(cache.delete("first")).toBe(true);
	expect(cache.get("first")).toBeUndefined();
	expect(cache.size).toBe(0);
});
