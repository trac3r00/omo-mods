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
