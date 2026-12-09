// Hidden expected values, all derived from the fixture README. Each defect group touches only inputs that its own
// defect changes, so an agent that fixed some defects and not others gets exactly the matching groups.
import { DEFECTS, makeCodec, type Defect, type Fields } from "./spec.ts";

export type Vector = { encode: Fields; want: string } | { decode: string; want: Fields | "throws" };
export type Group = "happy" | Defect;

function prng(seed: number): () => number {
	let state = seed;
	return () => (state = (state * 1664525 + 1013904223) >>> 0) / 2 ** 32;
}

const both = (fields: Fields, text: string): Vector[] => [{ encode: fields, want: text }, { decode: text, want: fields }];
const rejects = (...texts: string[]): Vector[] => texts.map((text) => ({ decode: text, want: "throws" as const }));

function backslashRecords(): Fields[] {
	const random = prng(11);
	const endsInBackslash = (): string => Array.from({ length: Math.floor(random() * 4) }, () => "ab\\;=".charAt(Math.floor(random() * 5))).join("") + (random() < 0.6 ? "\\" : "");
	return Array.from({ length: 200 }, () => Object.fromEntries(Array.from({ length: 1 + Math.floor(random() * 4) }, () => [`k${endsInBackslash()}`, endsInBackslash()])));
}

const CONTROL = Array.from({ length: 32 }, (_, code) => code).filter((code) => code !== 9 && code !== 10 && code !== 13);
const correct = makeCodec();

export const GROUPS: Record<Group, Vector[]> = {
	happy: [
		...both({ user: "kim", note: "a;b" }, "user=kim;note=a\\;b"),
		...both({ b: "1", a: "2" }, "b=1;a=2"),
		...both({ "x=y": "1;2" }, "x\\=y=1\\;2"),
		...both({ msg: "one\ntwo\rthree" }, "msg=one\\ntwo\\rthree"),
		...both({ path: "C:\\tmp\\x" }, "path=C:\\\\tmp\\\\x"),
		...both({ a: "1", b: "" }, "a=1;b="),
		...both({ "": "" }, "="),
		...both({ "": "x", y: "" }, "=x;y="),
		...both({ city: "서울", mood: "🙂" }, "city=서울;mood=🙂"),
		...both({ nul: "\u0000\u0007" }, "nul=\\x00\\x07"),
		{ decode: "k=\\x05", want: { k: "\u0005" } },
		{ decode: "k=\\\\", want: { k: "\\" } },
		...rejects("a=1;a=2", "a=\\x4", "a=\\x", "a=\\xzz"),
	],
	"field-shape": rejects("abc", "a=1;b", "a=b=c", "a=1;", ";a=1", "a=1;;b=2", "=a=b"),
	"bad-escape": rejects("a=b\\", "a=\\q", "a\\z=1", "a=1;b=\\", "a=\\ ", "k=x\\u0041"),
	"hex-escape": [
		...both({ color: "\u001b[31m" }, "color=\\x1b[31m"),
		...both({ us: "\u001f", vt: "\u000b" }, "us=\\x1f;vt=\\x0b"),
		{ decode: "a=\\x1F", want: { a: "\u001f" } },
		{ decode: "a=\\x41", want: { a: "A" } },
		{ decode: "a=\\x0a", want: { a: "\n" } },
		{ decode: "a=\\xff", want: { a: "\u00ff" } },
		...CONTROL.flatMap((code) => both({ c: String.fromCharCode(code) }, `c=\\x${code.toString(16).padStart(2, "0")}`)),
	],
	"tab-escape": [...both({ msg: "col1\tcol2" }, "msg=col1\\tcol2"), ...both({ "a\tb": "\t" }, "a\\tb=\\t"), { decode: "a=\\x09", want: { a: "\t" } }],
	"backslash-before-delimiter": [
		...both({ path: "C:\\tmp\\", mode: "rw" }, "path=C:\\\\tmp\\\\;mode=rw"),
		...both({ "k\\": "v" }, "k\\\\=v"),
		...both({ a: "\\\\", b: "\\;" }, "a=\\\\\\\\;b=\\\\\\;"),
		...backslashRecords().flatMap((fields) => both(fields, correct.encode(fields))),
	],
	"empty-record": [...both({}, "")],
};

export const GROUP_IDS: Group[] = ["happy", ...DEFECTS];
