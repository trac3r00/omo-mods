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
	test.skip("spaces between parts", () => expect(parseDuration("1h 30m")).toBe(5_400_000));
});

describe("formatDuration", () => {
	test("hours and minutes", () => expect(formatDuration(5_400_000)).toBe("1h30m"));
	test("whole seconds", () => expect(formatDuration(45_000)).toBe("45s"));
});
