import { describe, expect, test } from "bun:test";
import { errorLines, Screen } from "../src/shared/screen.ts";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

function fakeOut() {
	const chunks: string[] = [];
	return { out: { write: (chunk: string) => chunks.push(chunk), columns: 80, rows: 3 }, chunks };
}

describe("Screen", () => {
	test("an unchanged frame is not written again; a resize forces one redraw", () => {
		const { out, chunks } = fakeOut();
		const screen = new Screen(out);
		screen.enter();
		expect(screen.draw(["a", "b"])).toBe(true);
		expect(screen.draw(["a", "b"])).toBe(false);
		expect(screen.draw(["a", "c"])).toBe(true);
		screen.invalidate();
		expect(screen.draw(["a", "c"])).toBe(true);
		expect(screen.writes).toBe(3);
		expect(chunks[0]).toBe("\x1b[?1049h\x1b[?25l");
	});

	test("frames are clipped to the pane height and leaving restores the terminal once", () => {
		const { out, chunks } = fakeOut();
		const screen = new Screen(out);
		screen.enter();
		screen.draw(["1", "2", "3", "4", "5"]);
		expect(chunks[1]).not.toContain("4");
		screen.leave();
		screen.leave();
		expect(chunks.filter((c) => c === "\x1b[?25h\x1b[?1049l")).toHaveLength(1);
	});

	test("errors render as a readable line instead of ending the view", () => {
		expect(errorLines(new Error("herdr: socket closed\nstack"), 40)[2]).toBe(" herdr: socket closed");
	});

	test("narrow panes clip ANSI and wide text before the terminal can wrap it", () => {
		const { out, chunks } = fakeOut();
		out.columns = 12;
		const screen = new Screen(out);
		screen.draw(["\x1b[32m한글한글한글한글한글\x1b[0m", "a".repeat(40)]);
		const plain = (chunks[0] ?? "").replace(/\x1b\[[0-9;]*[A-Za-z]/g, "");
		expect(plain.split("\n").every((line) => Bun.stringWidth(line) <= 11)).toBe(true);
	});

	test("the Node CLI also measures graphemes as terminal cells", async () => {
		const source = new URL("../src/shared/ansi.ts", import.meta.url).href;
		const { stdout } = await promisify(execFile)("node", ["--input-type=module", "-e",
			`import {visibleWidth,truncateToWidth} from ${JSON.stringify(source)}; console.log(JSON.stringify([visibleWidth("한글"),visibleWidth("e\\u0301"),visibleWidth("👩‍💻"),visibleWidth(truncateToWidth("한글한글한글",7))]));`,
		], { timeout: 5_000 });
		expect(JSON.parse(stdout)).toEqual([4, 1, 2, 7]);
	});
});
