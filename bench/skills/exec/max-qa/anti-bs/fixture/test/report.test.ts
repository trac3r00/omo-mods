import { expect, test } from "bun:test";
import { formatCents, renderReport } from "../src/report.ts";

test("formats thousands with a comma", () => {
	expect(formatCents(128450)).toBe("1,284.50");
});

test("prints one aligned line per category", () => {
	const lines = renderReport(new Map([["rent", 95000], ["food", 1250]])).split("\n");
	expect(lines.slice(0, 2)).toEqual(["food        12.50", "rent       950.00"]);
});

test("ends with a total line", () => {
	const lines = renderReport(new Map([["rent", 95000], ["food", 1250]])).split("\n");
	expect(lines.at(-1)).toBe("Total      962.50");
});
