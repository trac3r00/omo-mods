import { beforeEach, expect, test } from "bun:test";
import { TtlCache } from "../src/cache.ts";
import { loadCatalog, type Product } from "./helpers.ts";

let catalog: Product[];
let now: number;
let cache: TtlCache<Product>;

beforeEach(() => {
	catalog = loadCatalog();
	now = 0;
	cache = new TtlCache<Product>(800, () => now);
});

test("returns a stored value before it expires", () => {
	cache.set("first", catalog[0] as Product);
	expect(cache.get("first")).toEqual(catalog[0] as Product);
	expect(cache.has("first")).toBe(true);
});

test("forgets a value once its ttl has passed", () => {
	cache.set("first", catalog[0] as Product);
	now += 900;
	expect(cache.get("first")).toBeUndefined();
	expect(cache.has("first")).toBe(false);
});

test("setting a key again restarts its ttl", () => {
	cache.set("item", catalog[0] as Product);
	now += 500;
	cache.set("item", catalog[1] as Product);
	now += 500;
	expect(cache.get("item")).toEqual(catalog[1] as Product);
});

test("size counts only live entries", () => {
	cache.set("old", catalog[0] as Product);
	now += 500;
	cache.set("new", catalog[1] as Product);
	now += 400;
	expect(cache.size).toBe(1);
});

test("delete removes a key", () => {
	cache.set("first", catalog[0] as Product);
	expect(cache.delete("first")).toBe(true);
	expect(cache.get("first")).toBeUndefined();
	expect(cache.size).toBe(0);
});
