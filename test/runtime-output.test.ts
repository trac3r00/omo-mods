import { expect, test } from "bun:test";
import { fit as fitLines } from "../src/modules/dashboard/render.ts";
import { truncateToWidth, visibleWidth } from "../src/shared/ansi.ts";
import { parseJsonc } from "../src/shared/data.ts";

test("clipping resets styles before the ellipsis without leaking them to the next row", () => {
	const styled = "\x1b[32mabcdef\x1b[0m";
	expect(truncateToWidth(styled, 0)).toBe("");
	expect(truncateToWidth(styled, 6)).toBe(styled);
	expect(truncateToWidth(styled, 4)).toBe("\x1b[32mabc\x1b[0m…");
	expect(truncateToWidth("aa\x1b[1mbb\x1b[0mCC", 3)).toBe("aa\x1b[1m\x1b[0m…");
	expect(fitLines([styled, "a界bcd", "ok"], 3, 4)).toEqual(["\x1b[32mab\x1b[0m…", "a… ", "ok ", "   "]);
});

test("clipping never spends the ellipsis cell on half a character", () => {
	for (const [text, width, clipped] of [
		["a界bcd", 3, "a…"],
		["a界bcd", 4, "a界…"],
		["👨‍👩‍👧‍👦👋🏻xx", 3, "👨‍👩‍👧‍👦…"],
		["e\u0301漢字", 4, "e\u0301漢…"],
		["abcde", 1, "…"],
		["a\tbcdefgh", 4, "a\tbc…"],
	] as const) {
		expect(truncateToWidth(text, width)).toBe(clipped);
		expect(visibleWidth(clipped)).toBeLessThanOrEqual(width);
	}
});

test("settings preserve escaped delimiters and ignore comments outside quoted values", () => {
	const text = String.raw`{"task":{"state_dir":"a\"//b/*c*/"}, // project
		"filters":[1,/* default */2,],}`;
	expect(parseJsonc(text)).toEqual({ task: { state_dir: 'a"//b/*c*/' }, filters: [1, 2] });
	expect(() => parseJsonc('{"task": /* interrupted')).toThrow(SyntaxError);
	expect(parseJsonc('{"task":{"state_dir":"recovered"}}')).toEqual({ task: { state_dir: "recovered" } });
});
