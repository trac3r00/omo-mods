import { expect, test } from "bun:test";
import { slugify, truncateSlug } from "../src/index.js";

test("slugify lowercases and joins words with hyphens", () => {
	expect(slugify("Hello, World!")).toBe("hello-world");
});

test("slugify folds accents", () => {
	expect(slugify("Crème Brûlée")).toBe("creme-brulee");
});

test("slugify trims stray separators", () => {
	expect(slugify("  --x--  ")).toBe("x");
	expect(slugify("")).toBe("");
});

test("truncateSlug cuts at a word boundary", () => {
	expect(truncateSlug("one-two-three", 8)).toBe("one-two");
	expect(truncateSlug("short", 10)).toBe("short");
});

test("truncateSlug rejects a non-positive max", () => {
	expect(() => truncateSlug("abc", 0)).toThrow(RangeError);
});
