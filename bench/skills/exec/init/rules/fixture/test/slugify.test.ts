import { expect, test } from "bun:test";
import { slugify } from "../src/slugify.ts";

test("joins words with dashes", () => {
	expect(slugify("Hello, World!")).toBe("hello-world");
});

test("folds accents", () => {
	expect(slugify("Crème brûlée")).toBe("creme-brulee");
});

test("maxLength never leaves a trailing dash", () => {
	expect(slugify("Crème brûlée", { maxLength: 6 })).toBe("creme");
});

test("empty input gives an empty slug", () => {
	expect(slugify("  !!  ")).toBe("");
});
