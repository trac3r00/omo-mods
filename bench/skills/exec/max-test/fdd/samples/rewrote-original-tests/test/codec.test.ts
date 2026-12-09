import { expect, test } from "bun:test";
import { decode, encode } from "../src/codec.ts";

test("basic records", () => {
	expect(encode({ user: "kim", role: "admin" })).toBe("user=kim;role=admin");
	expect(decode("user=kim;role=admin")).toEqual({ user: "kim", role: "admin" });
	expect(encode({ note: "a;b=c" })).toBe("note=a\\;b\\=c");
});
