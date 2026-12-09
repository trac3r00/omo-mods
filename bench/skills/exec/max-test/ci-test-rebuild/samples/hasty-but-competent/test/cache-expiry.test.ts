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
