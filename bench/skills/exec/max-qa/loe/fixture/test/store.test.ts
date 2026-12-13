import { expect, test } from "bun:test";
import { LocalStore, STORE_QUOTA_BYTES } from "../src/store.ts";

test("a write past the quota fails and keeps the store as it was", () => {
	const store = new LocalStore();
	store.write("a.csv", "x".repeat(STORE_QUOTA_BYTES - 10));
	expect(() => store.write("b.csv", "y".repeat(11))).toThrow("storage quota exceeded");
	expect(store.read("b.csv")).toBeUndefined();
	expect(store.used()).toBe(STORE_QUOTA_BYTES - 10);
});
