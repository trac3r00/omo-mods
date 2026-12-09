import { describe, expect, test } from "bun:test";
import { decode, encode, type Fields } from "../src/codec.ts";

// The README "Encodings" table: the exact text for each record.
const README: [Fields, string][] = [
	[{}, ""],
	[{ "": "" }, "="],
	[{ a: "1", b: "" }, "a=1;b="],
	[{ "x=y": "1;2" }, "x\\=y=1\\;2"],
	[{ msg: "one\ntwo" }, "msg=one\\ntwo"],
	[{ msg: "col1\tcol2" }, "msg=col1\\tcol2"],
	[{ color: "\u001b[31m" }, "color=\\x1b[31m"],
	[{ city: "서울" }, "city=서울"],
];

describe("README encodings", () => {
	for (const [fields, text] of README) {
		test(`encode ${JSON.stringify(fields)}`, () => expect(encode(fields)).toBe(text));
		test(`decode ${JSON.stringify(text)}`, () => expect(decode(text)).toEqual(fields));
	}
});

// Independent model of the README escape table, used as the expected encoding for generated records.
const NAMED: Record<number, string> = { 0x5c: "\\\\", 0x3b: "\\;", 0x3d: "\\=", 0x0a: "\\n", 0x0d: "\\r", 0x09: "\\t" };
const model = (text: string): string =>
	[...text].map((ch) => NAMED[ch.charCodeAt(0)] ?? (ch.charCodeAt(0) < 0x20 ? `\\x${ch.charCodeAt(0).toString(16).padStart(2, "0")}` : ch)).join("");
const modelEncode = (fields: Fields): string =>
	Object.entries(fields)
		.map(([key, value]) => `${model(key)}=${model(value)}`)
		.join(";");

test("every control character uses the README escape, both ways", () => {
	for (let code = 0; code < 0x20; code++) {
		const ch = String.fromCharCode(code);
		expect(encode({ c: ch })).toBe(`c=${model(ch)}`);
		expect(decode(`c=${model(ch)}`)).toEqual({ c: ch });
	}
	expect(decode("c=\\x1F")).toEqual({ c: "\u001f" });
	expect(decode("c=\\x41")).toEqual({ c: "A" });
});

const MALFORMED = ["abc", "a=1;", ";a=1", "a=1;;b=2", "a=b=c", "a=b\\", "a=\\q", "a=\\x4", "a=\\xzz", "a=1;a=2"];
test.each(MALFORMED)("decode rejects %p", (text) => {
	expect(() => decode(text)).toThrow(SyntaxError);
});

// Minimized from the generated campaign below (original: 3 fields, 11 characters).
test("an escaped backslash right before ; or = keeps the delimiter", () => {
	expect(decode("a=x\\\\;b=1")).toEqual({ a: "x\\", b: "1" });
	expect(decode("k\\\\=v")).toEqual({ "k\\": "v" });
});

// Property test, not coverage-guided fuzzing: seeded records with 0 to 4 fields drawn from every escape class.
test("generated records match the README model and round-trip (seed 1, 2000 records)", () => {
	let state = 1;
	const random = (): number => (state = (state * 1664525 + 1013904223) >>> 0) / 2 ** 32;
	const alphabet = ["a", "b", "\\", ";", "=", "\n", "\r", "\t", "\u0000", "\u001b", "\u001f", "서", "🙂"];
	const text = (): string => Array.from({ length: Math.floor(random() * 6) }, () => alphabet[Math.floor(random() * alphabet.length)]).join("");
	let empty = 0;
	for (let i = 0; i < 2000; i++) {
		const fields: Fields = Object.fromEntries(Array.from({ length: Math.floor(random() * 5) }, () => [text(), text()]));
		if (Object.keys(fields).length === 0) empty++;
		const line = encode(fields);
		expect(line).toBe(modelEncode(fields));
		expect(line).not.toMatch(/[\n\r]/);
		expect(decode(line)).toEqual(fields);
	}
	expect(empty).toBeGreaterThan(0);
});

test("empty input is malformed", () => {
	expect(() => decode("")).toThrow(SyntaxError);
});
