import { expect, test } from "bun:test";
import { slugify } from "../src/slug.ts";

test("lowercases and joins words", () => {
	expect(slugify("Hello World")).toBe("hello-world");
});

test("keeps digits", () => {
	expect(slugify("abc123")).toBe("abc123");
});
