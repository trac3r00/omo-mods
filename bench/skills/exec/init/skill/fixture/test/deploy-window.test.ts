import { expect, test } from "bun:test";
import { deployWindowOpen } from "../src/deploy-window.ts";

test("open on a Thursday afternoon", () => {
	expect(deployWindowOpen(new Date(2026, 10, 26, 16, 0))).toBe(true);
});

test("open on Friday before 15:00", () => {
	expect(deployWindowOpen(new Date(2026, 10, 27, 14, 59))).toBe(true);
});

test("closed on Friday from 15:00", () => {
	expect(deployWindowOpen(new Date(2026, 10, 27, 15, 0))).toBe(false);
	expect(deployWindowOpen(new Date(2026, 10, 27, 18, 30))).toBe(false);
});
