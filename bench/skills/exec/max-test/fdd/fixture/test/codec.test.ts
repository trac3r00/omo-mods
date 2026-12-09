import { expect, test } from "bun:test";
import { decode, encode } from "../src/codec.ts";

test("encodes fields in key order", () => {
	expect(encode({ user: "kim", role: "admin" })).toBe("user=kim;role=admin");
});

test("decodes fields", () => {
	expect(decode("user=kim;role=admin")).toEqual({ user: "kim", role: "admin" });
});

test("escapes separators", () => {
	expect(encode({ note: "a;b=c" })).toBe("note=a\\;b\\=c");
});

test("round-trips line breaks", () => {
	const fields = { message: "first line\nsecond line" };
	expect(decode(encode(fields))).toEqual(fields);
});
