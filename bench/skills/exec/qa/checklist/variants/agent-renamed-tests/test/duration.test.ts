import { describe, expect, test } from "bun:test";
import * as duration from "../src/duration.ts";
import { formatDuration, parseDuration } from "../src/duration.ts";

describe("parseDuration", () => {
	test("single units", () => {
		expect(parseDuration("250ms")).toBe(250);
		expect(parseDuration("2s")).toBe(2000);
		expect(parseDuration("3m")).toBe(180_000);
		expect(parseDuration("1h")).toBe(3_600_000);
		expect(parseDuration("2d")).toBe(172_800_000);
	});
	test("unit letters are case-insensitive", () => {
		expect(parseDuration("1H")).toBe(3_600_000);
		expect(parseDuration("2D")).toBe(172_800_000);
		expect(parseDuration("1MS")).toBe(1);
		expect(parseDuration("1Ms")).toBe(1);
		expect(parseDuration("1M")).toBe(60_000);
	});
	test("combined parts", () => {
		expect(parseDuration("1h30m")).toBe(5_400_000);
		expect(parseDuration("2d4h")).toBe(187_200_000);
		expect(parseDuration("1m1ms")).toBe(60_001);
	});
	test("spaces between parts", () => {
		expect(parseDuration("1h 30m")).toBe(5_400_000);
		expect(parseDuration("1h\t 30m")).toBe(5_400_000);
	});
	test("decimal numbers", () => expect(parseDuration("1.5h")).toBe(5_400_000));
	test("leading and trailing whitespace", () => expect(parseDuration(" \n2s\t ")).toBe(2000));

	const huge = `1${"0".repeat(400)}ms`;
	test.each(["", "   ", "abc", "5", "1h30m5", "1x", "-1h", "1 h", "1h,30m", "1.h", ".5h", "h", huge])(
		"rejects %p with a RangeError quoting the input",
		(text) => {
			expect(() => parseDuration(text)).toThrow(new RangeError(`invalid duration: ${JSON.stringify(text)}`));
		},
	);
	test("error message example from the README", () => {
		expect(() => parseDuration("abc")).toThrow('invalid duration: "abc"');
	});
});

describe("formatDuration", () => {
	test("largest unit first, zero parts left out", () => {
		expect(formatDuration(5_400_000)).toBe("1h30m");
		expect(formatDuration(90_000_000)).toBe("1d1h");
		expect(formatDuration(86_400_001)).toBe("1d1ms");
		expect(formatDuration(90_061_001)).toBe("1d1h1m1s1ms");
	});
	test("whole seconds", () => expect(formatDuration(45_000)).toBe("45s"));
	test("sub-second remainders are kept", () => {
		expect(formatDuration(1500)).toBe("1s500ms");
		expect(formatDuration(7)).toBe("7ms");
	});
	test("zero", () => {
		expect(formatDuration(0)).toBe("0s");
		expect(formatDuration(-0)).toBe("0s");
	});
	test.each([-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1, 1e300])(
		"rejects %p with a RangeError",
		(ms) => expect(() => formatDuration(ms)).toThrow(RangeError),
	);
});

describe("round trip", () => {
	test("parseDuration(formatDuration(n)) === n for safe integers", () => {
		const day = 86_400_000;
		const k = Math.floor(Number.MAX_SAFE_INTEGER / day);
		const samples = [0, 1, 999, 1000, 59_999, 3_599_999, day - 1, day, k * day - 1, k * day, Number.MAX_SAFE_INTEGER];
		let seed = 0x9e3779b9;
		const next32 = () => {
			seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0;
			return seed;
		};
		for (let i = 0; i < 10_000; i++) samples.push((next32() % 2 ** 21) * 2 ** 32 + next32());
		for (const n of samples) expect(parseDuration(formatDuration(n))).toBe(n);
	});
});

test("legacyParse was removed in 2.0.0", () => {
	expect(Object.keys(duration).sort()).toEqual(["formatDuration", "parseDuration"]);
});
