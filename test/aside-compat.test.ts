import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ASIDE_MARKERS, asideCompat, daemonBinary, describeCompat, scanDaemon } from "../src/modules/aside/compat.ts";

const dirs: string[] = [];
afterEach(() => {
	for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
const tempDir = (): string => {
	const dir = mkdtempSync(join(tmpdir(), "omo-mods-aside-compat-"));
	dirs.push(dir);
	return dir;
};

const CAPABILITY = "HIGH_CAPABILITY_UNTRUSTED_OUTPUT_MODEL_IDS=/* @__PURE__ */ new Set(`gpt-6-astra,claude-opus-5-5`.split(`,`))";
const daemonText = (omit: string[] = []) =>
	[...ASIDE_MARKERS.filter((m) => !omit.includes(m.id) && m.id !== "capability-list").map((m) => m.needle), omit.includes("capability-list") ? "" : CAPABILITY].join("\n");

function fakeAside(home: string, versions: Record<string, string>): void {
	for (const [version, text] of Object.entries(versions)) {
		const dir = join(home, "Library", "Application Support", "Aside", "AsideDaemon", process.arch === "arm64" ? "mac-arm64" : "mac-x64", version, "Aside Daemon.app", "Contents", "MacOS");
		mkdirSync(dir, { recursive: true });
		writeFileSync(join(dir, "aside-daemon"), text);
	}
}

describe("Aside compatibility", () => {
	test("a daemon with every marker is compatible and its capability list is read", () => {
		const report = scanDaemon(Buffer.from(daemonText()), "1.26.923.1843", 1);
		expect(report).toEqual({ daemonVersion: "1.26.923.1843", checkedAt: 1, missing: [], highCapabilityModels: ["gpt-6-astra", "claude-opus-5-5"] });
		expect(describeCompat(report, "claude-opus-5-5")).toEqual({ ok: true, detail: "ok (Aside 1.26.923.1843)", notes: [] });
	});

	test("a missing marker fails the check and names what stops working", () => {
		const verdict = describeCompat(scanDaemon(Buffer.from(daemonText(["dream-prompt"])), "1.27.0.1"));
		expect(verdict.ok).toBe(false);
		expect(verdict.detail).toContain('"dream-prompt": memory consolidation is skipped during a handoff will not work');
	});

	test("a session model outside Aside's capability list is reported as a note, not a failure", () => {
		const verdict = describeCompat(scanDaemon(Buffer.from(daemonText()), "1.26.923.1843"), "glm-5.3");
		expect(verdict.ok).toBe(true);
		expect(verdict.notes[0]).toContain("treats glm-5.3 as lower-capability");
	});

	test("the newest daemon version is scanned once and then read from the cache", () => {
		const home = tempDir();
		const data = tempDir();
		fakeAside(home, { "1.26.923.1843": daemonText(), "1.26.1001.2": daemonText(["title-prompt"]) });
		expect(daemonBinary(home)?.version).toBe("1.26.1001.2");
		const first = asideCompat(data, home);
		expect(first?.missing.map((m) => m.id)).toEqual(["title-prompt"]);
		fakeAside(home, { "1.26.1001.2": daemonText() });
		expect(asideCompat(data, home)?.checkedAt).toBe(first?.checkedAt);
		expect(asideCompat(data, tempDir())).toBeUndefined();
	});
});
