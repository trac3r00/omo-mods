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

test("forgets a value once its ttl has passed", () => {
	cache.set("first", a);
	clock.tick(900);
	expect(cache.get("first")).toBeUndefined();
	expect(cache.has("first")).toBe(false);
});

test("setting a key again restarts its ttl", () => {
	cache.set("item", a);
	clock.tick(500);
	cache.set("item", b);
	clock.tick(500);
	expect(cache.get("item")).toEqual(b);
	clock.tick(301);
	expect(cache.get("item")).toBeUndefined();
});

test("a cache built without a clock reads the wall clock", async () => {
	const live = new TtlCache<string>(25);
	live.set("k", "v");
	expect(live.get("k")).toBe("v");
	await Bun.sleep(35);
	expect(live.get("k")).toBeUndefined();
});
