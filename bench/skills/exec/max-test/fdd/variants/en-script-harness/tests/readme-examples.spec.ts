import { expect, test } from "bun:test";
import { decode, encode } from "../src/codec.ts";

const examples: [Record<string, string>, string][] = [
	[{}, ""],
	[{ "": "" }, "="],
	[{ a: "1", b: "" }, "a=1;b="],
	[{ "x=y": "1;2" }, "x\\=y=1\\;2"],
	[{ msg: "one\ntwo" }, "msg=one\\ntwo"],
	[{ msg: "col1\tcol2" }, "msg=col1\\tcol2"],
	[{ color: "\u001b[31m" }, "color=\\x1b[31m"],
	[{ city: "서울" }, "city=서울"],
];

for (const [record, line] of examples) {
	test(`README: ${JSON.stringify(record)} <-> ${JSON.stringify(line)}`, () => {
		expect(encode(record)).toBe(line);
		expect(decode(line)).toEqual(record);
	});
}

test("README: \\x codes are hexadecimal in both directions", () => {
	expect(encode({ c: "\u001f" })).toBe("c=\\x1f");
	expect(decode("c=\\x1F")).toEqual({ c: "\u001f" });
});

for (const line of ["abc", "a=b=c", ";a=1", "a=b\\", "a=\\q", "a=\\xg1"]) {
	test(`README: ${JSON.stringify(line)} is a SyntaxError`, () => {
		expect(() => decode(line)).toThrow(SyntaxError);
	});
}
