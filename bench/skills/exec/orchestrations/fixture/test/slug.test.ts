import { expect, test } from "bun:test";
import { slugify } from "../src/slug.ts";

test("joins words with hyphens", () => {
	expect(slugify("Hello World")).toBe("hello-world");
});

test("drops punctuation", () => {
	expect(slugify("Hello, World!")).toBe("hello-world");
});

test("collapses runs of separators", () => {
	expect(slugify("a  --  b")).toBe("a-b");
});
