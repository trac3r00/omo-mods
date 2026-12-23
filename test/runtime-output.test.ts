import { expect, test } from "bun:test";
import { fit as fitLines } from "../src/modules/dashboard/render.ts";
import { fitLine, truncateToWidth, visibleWidth } from "../src/shared/ansi.ts";
import { parseJsonc } from "../src/shared/data.ts";
import { Ledger, parseUsageLine } from "../src/modules/usage/ledger.ts";
import { appendFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { useTempDir } from "./tmp.ts";

const scratch = useTempDir("runtime-records-");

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

test("line fitting handles non-style controls and a zero-cell prefix before a wide glyph", () => {
	expect(fitLine("a\x1b[2Kabcde", 3)).toBe("a\x1b[\x1b[0m… ");
	expect(fitLine("\x1b[31m\u0301界abc", 1)).toBe("\x1b[31m\u0301\x1b[0m…");
	expect(fitLine("👨‍👩‍👧‍👦a界", 4)).toBe("👨‍👩‍👧‍👦a…");
	expect(fitLine("x", 4)).toBe("x   ");
});

test("settings skip quotes inside comments and resume after an escaped backslash", () => {
	const config = [
		String.raw`{"dir":"root\\",/* " */"url":"https://local/a//b",// "/*`,
		'"nested":[false,/* // */null,],}',
	].join("\n");
	expect(parseJsonc(config)).toEqual({ dir: "root\\", url: "https://local/a//b", nested: [false, null] });
	expect(() => parseJsonc('{"dir":"unfinished // comment')).toThrow(SyntaxError);
});

test("usage markers cannot cross lines or count incomplete, duplicate or unrelated records", () => {
	const dir = scratch();
	const log = join(dir, "history.jsonl");
	const state = join(dir, "ledger.json");
	const at = Date.UTC(2026, 11, 3);
	const user = '{"type":"message","message":{"role":"user","text":"usage"}}';
	const assistant = JSON.stringify({ type: "message", message: { role: "assistant", timestamp: at, provider: "p", model: "한글", usage: { input: 7, output: 2 } } });
	const metric = JSON.stringify({ type: "metric", at, model: "p/한글", cacheRead: 11 });
	expect(parseUsageLine(user)).toBeUndefined();
	expect(parseUsageLine(assistant)?.aggregate.total).toBe(9);
	expect(parseUsageLine(metric)?.aggregate.cacheRead).toBe(11);
	const start = Buffer.from(metric).indexOf("한") + 1;
	writeFileSync(log, `${user}\n"usage"\n"assistant"\n${assistant}\n${assistant}\n`);
	appendFileSync(log, Buffer.from(metric).subarray(0, start));
	expect(new Ledger(dir, state).scan(at)).toEqual({ files: 1, newMessages: 1 });
	appendFileSync(log, Buffer.from(`${metric}\n`).subarray(start));
	const resumed = new Ledger(dir, state);
	expect(resumed.scan(at).newMessages).toBe(1);
	expect(Object.values(resumed.days())[0]?.["p/한글"]).toMatchObject({ messages: 2, total: 20, cacheRead: 11 });
	expect(resumed.scan(at).newMessages).toBe(0);
});
