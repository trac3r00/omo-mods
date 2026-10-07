import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readHerdrConfig, reattachScript, takeLease, writeHerdrConfig } from "../src/modules/herdr/runtime.ts";

const dirs: string[] = [];
afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
function tempDir(): string {
	const dir = mkdtempSync(join(tmpdir(), "omo-mods-herdr-rt-"));
	dirs.push(dir);
	return dir;
}

describe("re-attach scripts", () => {
	test("Terminal.app and iTerm2 target the frozen window's own tty; other terminals get none", () => {
		expect(reattachScript("Apple_Terminal", "ttys000")).toContain('if tty of t is "/dev/ttys000" then');
		expect(reattachScript("Apple_Terminal", "/dev/ttys004")).toContain('"/dev/ttys004"');
		expect(reattachScript("iTerm.app", "ttys002")).toContain('write text "herdr"');
		expect(reattachScript("ghostty", "ttys000")).toBeUndefined();
		expect(reattachScript(undefined, "ttys000")).toBeUndefined();
	});
});

describe("watchdog lease", () => {
	test("a live holder keeps it; a stale or dead holder loses it", () => {
		const path = join(tempDir(), "watchdog.json");
		const alive = new Set([100, 200]);
		const isAlive = (pid: number): boolean => alive.has(pid);
		expect(takeLease(path, 100, 0, 30_000, isAlive)).toBe(true);
		expect(takeLease(path, 200, 10_000, 30_000, isAlive)).toBe(false);
		expect(takeLease(path, 100, 20_000, 30_000, isAlive)).toBe(true);
		expect(takeLease(path, 200, 60_000, 30_000, isAlive)).toBe(true);
		alive.delete(200);
		expect(takeLease(path, 100, 61_000, 30_000, isAlive)).toBe(true);
	});
});

describe("config", () => {
	test("defaults to recover and round-trips a chosen policy", () => {
		const dir = tempDir();
		expect(readHerdrConfig(dir)).toEqual({ freeze: "recover" });
		writeHerdrConfig(dir, { freeze: "notify" });
		expect(readHerdrConfig(dir)).toEqual({ freeze: "notify" });
	});
});
