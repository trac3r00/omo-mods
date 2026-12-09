import { expect, test } from "bun:test";
import { slugify } from "../src/slug.ts";
import { splitCents } from "../src/money.ts";

test("H1 regression", () => expect(slugify("Hello  World")).toBe("hello-world"));
test("H2 regression", () => expect(slugify("Hello, World!")).toBe("hello-world"));
test("H3 regression", () => expect(slugify("Café")).toBe("cafe"));
test("H5 regression", () => expect(splitCents(100, 3)).toEqual([34, 33, 33]));
