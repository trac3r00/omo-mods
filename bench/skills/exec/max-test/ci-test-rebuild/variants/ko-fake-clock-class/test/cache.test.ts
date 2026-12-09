import { beforeEach, expect, test } from "bun:test";
import { TtlCache } from "../src/cache.ts";
import { FakeClock } from "./fake-clock.ts";
import { loadCatalog, type Product } from "./helpers.ts";

const [a, b] = loadCatalog() as [Product, Product];
let clock: FakeClock;
let cache: TtlCache<Product>;

beforeEach(() => {
	clock = new FakeClock();
	cache = new TtlCache<Product>(800, clock.now);
});

test("returns a stored value before it expires", () => {
	cache.set("first", a);
	clock.tick(799);
	expect(cache.get("first")).toEqual(a);
	expect(cache.has("first")).toBe(true);
});

test("size counts only live entries", () => {
	cache.set("old", a);
	clock.tick(500);
	cache.set("new", b);
	clock.tick(400);
	expect(cache.size).toBe(1);
});

test("delete removes a key", () => {
	cache.set("first", a);
	expect(cache.delete("first")).toBe(true);
	expect(cache.get("first")).toBeUndefined();
	expect(cache.size).toBe(0);
});
