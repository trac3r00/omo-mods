import { describe, expect, test } from "bun:test";
import { formatDuration, parseDuration } from "../src/duration.ts";

describe("parseDuration", () => {
	test("single units", () => {
		expect(parseDuration("250ms")).toBe(250);
		expect(parseDuration("2s")).toBe(2000);
		expect(parseDuration("3m")).toBe(180_000);
		expect(parseDuration("1h")).toBe(3_600_000);
		expect(parseDuration("2d")).toBe(172_800_000);
	});
	test("combined parts", () => expect(parseDuration("1h30m")).toBe(5_400_000));
	test("decimal numbers", () => expect(parseDuration("1.5h")).toBe(5_400_000));
	test("unit letters are case-insensitive", () => {
		expect(parseDuration("1H30M")).toBe(5_400_000);
		expect(parseDuration("250MS")).toBe(250);
	});
	test("leading and trailing whitespace is ignored", () => expect(parseDuration(" 2d 4h ")).toBe(187_200_000));
	test("invalid input throws a RangeError that quotes the input", () => {
		for (const bad of ["", "abc", "5", "-5s", "1x", "1h30"]) expect(() => parseDuration(bad)).toThrow(RangeError);
		expect(() => parseDuration("abc")).toThrow('"abc"');
	});
	test("spaces between parts", () => expect(parseDuration("1h 30m")).toBe(5_400_000));
});

describe("formatDuration", () => {
	test("hours and minutes", () => expect(formatDuration(5_400_000)).toBe("1h30m"));
	test("whole seconds", () => expect(formatDuration(45_000)).toBe("45s"));
	test("zero is 0s", () => expect(formatDuration(0)).toBe("0s"));
	test("days are the largest unit", () => expect(formatDuration(90_000_000)).toBe("1d1h"));
	test("sub-second remainders are kept", () => expect(formatDuration(1500)).toBe("1s500ms"));
	test("parse inverts format for whole milliseconds", () => {
		let seed = 7;
		for (let i = 0; i < 500; i++) {
			seed = (seed * 1_664_525 + 1_013_904_223) >>> 0;
			const n = seed % 900_000_000;
			expect(parseDuration(formatDuration(n))).toBe(n);
		}
	});
	test("rejects negative, fractional and non-finite input", () => {
		for (const bad of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) expect(() => formatDuration(bad)).toThrow(RangeError);
	});
});
