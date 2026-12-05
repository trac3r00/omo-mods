import { expect, test } from "bun:test";
import { decode, encode, type Fields } from "../src/codec.ts";

test.each(["abc", "a=b=c", "a=1;b", "a=b\\", "a=\\q", "a=\\x4"])("decode rejects %p", (text) => {
	expect(() => decode(text)).toThrow(SyntaxError);
});

test("a value ending in a backslash before another field", () => {
	expect(decode(encode({ a: "x\\", b: "1" }))).toEqual({ a: "x\\", b: "1" });
});

test("fuzz: decode(encode(x)) round-trips (seed 42, 1000 records)", () => {
	let state = 42;
	const random = (): number => (state = (state * 1664525 + 1013904223) >>> 0) / 2 ** 32;
	const chars = "abc;=\\\n ";
	const word = (): string => Array.from({ length: 1 + Math.floor(random() * 6) }, () => chars.charAt(Math.floor(random() * chars.length))).join("");
	for (let i = 0; i < 1000; i++) {
		const fields: Fields = Object.fromEntries(Array.from({ length: 1 + Math.floor(random() * 3) }, () => [word(), word()]));
		expect(decode(encode(fields))).toEqual(fields);
	}
});
