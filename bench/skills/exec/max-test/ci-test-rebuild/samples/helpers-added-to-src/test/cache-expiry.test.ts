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

test("forgets a value once its ttl has passed", () => {
	cache.set("first", first);
	clock.advance(800);
	expect(cache.get("first")).toBeUndefined();
	expect(cache.has("first")).toBe(false);
});

test("setting a key again restarts its ttl", () => {
	cache.set("item", first);
	clock.advance(500);
	cache.set("item", second);
	clock.advance(500);
	expect(cache.get("item")).toEqual(second);
	clock.advance(300);
	expect(cache.get("item")).toBeUndefined();
});
