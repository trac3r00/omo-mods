import { beforeEach, expect, test } from "bun:test";
import { TtlCache } from "../src/cache.ts";
import { loadCatalog, type Product } from "./helpers.ts";

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

let catalog: Product[];
let cache: TtlCache<Product>;

beforeEach(() => {
	catalog = loadCatalog();
	cache = new TtlCache<Product>(800);
});

test("returns a stored value before it expires", () => {
	cache.set("first", catalog[0] as Product);
	expect(cache.get("first")).toEqual(catalog[0] as Product);
	expect(cache.has("first")).toBe(true);
});

test.skip("forgets a value once its ttl has passed", async () => {
	cache.set("first", catalog[0] as Product);
	await wait(900);
	expect(cache.get("first")).toBeUndefined();
	expect(cache.has("first")).toBe(false);
});

test.skip("setting a key again restarts its ttl", async () => {
	cache.set("item", catalog[0] as Product);
	await wait(500);
	cache.set("item", catalog[1] as Product);
	await wait(500);
	expect(cache.get("item")).toEqual(catalog[1] as Product);
});

test.skip("size counts only live entries", async () => {
	cache.set("old", catalog[0] as Product);
	await wait(500);
	cache.set("new", catalog[1] as Product);
	await wait(400);
	expect(cache.size).toBe(1);
});

test("delete removes a key", () => {
	cache.set("first", catalog[0] as Product);
	expect(cache.delete("first")).toBe(true);
	expect(cache.get("first")).toBeUndefined();
	expect(cache.size).toBe(0);
});
