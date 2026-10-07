import { describe, expect, test } from "bun:test";
import { visibleWidth } from "../src/shared/ansi.ts";
import type { TrackedAction } from "../src/modules/dashboard/actions.ts";
import { type ActionsPaneView, actionsTitle, renderActionsPane, wrapText } from "../src/modules/dashboard/actions-render.ts";

const NOW = 10_000_000;
const MINUTE = 60_000;
const strip = (text: string): string => text.replace(/\x1b\[[0-9;]*m/g, "");
const plain = (lines: readonly string[]): string[] => lines.map(strip);

function action(id: string, kind: TrackedAction["kind"], title: string, extra: Partial<TrackedAction> = {}): TrackedAction {
	return { id, kind, sourceId: `src-${id}`, title, detail: `detail of ${id}`, firstSeen: NOW - 5 * MINUTE, lastSeen: NOW, ...extra };
}

function view(extra: Partial<ActionsPaneView> = {}): ActionsPaneView {
	return {
		mode: "list",
		items: [
			action("u1", "unrun", "write the docs"),
			action("b1", "blocked", "deploy failed"),
			action("n1", "needs-input", "which database?"),
			action("n2", "needs-input", "pick a name"),
		],
		waiting: false,
		ended: false,
		now: NOW,
		scroll: 0,
		...extra,
	};
}

const SIZES: ReadonlyArray<readonly [number, number]> = [[40, 12], [60, 20], [100, 40]];
const MODES: ReadonlyArray<ActionsPaneView["mode"]> = ["list", "detail", "edit", "history"];

describe("renderActionsPane", () => {
	test("#given any mode and size #when rendered #then exactly height lines each within width", () => {
		const items = [...view().items, action("r1", "blocked", "old", { resolvedAt: NOW - MINUTE })];
		for (const [width, height] of SIZES) {
			for (const mode of MODES) {
				const lines = renderActionsPane(view({ mode, items, selectedId: "n1", draft: "hello world", cursor: 3 }), width, height);
				expect(lines).toHaveLength(height);
				for (const line of lines) expect(visibleWidth(line)).toBeLessThanOrEqual(width);
			}
		}
	});

	test("#given a list #when rendered #then rows point at ids and detail/edit leave the map empty", () => {
		const rows = new Map<number, string>([[99, "stale"]]);
		const lines = plain(renderActionsPane(view({ rows }), 60, 20));
		expect([...rows.values()].sort()).toEqual(["b1", "n1", "n2", "u1"]);
		for (const [row, id] of rows) {
			const title = view().items.find((item) => item.id === id)?.title ?? "";
			expect(lines[row]).toContain(title);
		}
		for (const mode of ["detail", "edit"] as const) {
			renderActionsPane(view({ mode, rows, selectedId: "n1" }), 60, 20);
			expect(rows.size).toBe(0);
		}
	});

	test("#given mixed kinds #when listed #then sections follow order and the selection carries the marker", () => {
		const lines = plain(renderActionsPane(view({ selectedId: "b1" }), 60, 20));
		const at = (needle: string): number => lines.findIndex((line) => line.includes(needle));
		expect(at("Needs input")).toBeGreaterThan(-1);
		expect(at("Needs input")).toBeLessThan(at("Blocked"));
		expect(at("Blocked")).toBeLessThan(at("Not started"));
		expect(lines[at("deploy failed")]).toContain("▸");
		expect(lines[at("deploy failed")]).toContain("✗");
		expect(lines[at("which database?")]).not.toContain("▸");
		expect(lines[at("which database?")]).toContain("?");
		expect(lines[at("write the docs")]).toContain("○");
		expect(lines[at("which database?")]).toContain("5m");
	});

	test("#given waiting empty and ended states #when rendered #then each state carries its text", () => {
		const waiting = plain(renderActionsPane(view({ items: [], waiting: true }), 80, 10)).join("\n");
		expect(waiting).toContain("waiting for the OmO session");
		const empty = plain(renderActionsPane(view({ items: [] }), 80, 10)).join("\n");
		expect(empty).toContain("nothing needs you right now");
		expect(empty).not.toContain("waiting for");
		const ended = plain(renderActionsPane(view({ ended: true }), 80, 10)).join("\n");
		expect(ended).toContain("has ended");
		const noticed = plain(renderActionsPane(view({ notice: "copied to clipboard" }), 80, 10));
		expect(noticed[1]).toContain("copied to clipboard");
	});

	test("#given CJK titles and an unbroken string #when rendered in every mode #then nothing exceeds width", () => {
		const long = "x".repeat(300);
		const items = [action("c1", "needs-input", "한국어 긴 제목 입니다 정말 길어요 한국어 긴 제목", { detail: `한국어 설명 ${long}` }), action("c2", "blocked", long)];
		for (const [width, height] of SIZES) {
			for (const mode of MODES) {
				const lines = renderActionsPane(view({ mode, items, selectedId: "c1", draft: `${long} 한국어 긴 초안`, cursor: 150 }), width, height);
				expect(lines).toHaveLength(height);
				for (const line of lines) expect(visibleWidth(line)).toBeLessThanOrEqual(width);
			}
		}
	});

	test("#given a long draft and small height #when editing at the end #then the caret line stays visible", () => {
		const draft = Array.from({ length: 40 }, (_, i) => `line ${i}`).join("\n");
		for (const cursor of [0, draft.length]) {
			const lines = plain(renderActionsPane(view({ mode: "edit", selectedId: "n1", draft, cursor, scroll: 0 }), 40, 8));
			expect(lines).toHaveLength(8);
			expect(lines.filter((line) => line.includes("▏"))).toHaveLength(1);
		}
	});

	test("#given detail mode #when scrolled past the end #then the scroll is clamped and the draft shows", () => {
		const lines = plain(renderActionsPane(view({ mode: "detail", selectedId: "n1", draft: "my draft text", scroll: 999 }), 40, 12));
		expect(lines.join("\n")).toContain("my draft text");
		const top = plain(renderActionsPane(view({ mode: "detail", selectedId: "n1", draft: "my draft text", scroll: 0 }), 40, 12)).join("\n");
		expect(top).toContain("which database?");
		expect(top).toContain("src-n1");
		expect(top).toContain("needs input");
	});

	test("#given resolved items #when history is rendered #then newest first with clickable rows", () => {
		const items = [
			action("old", "blocked", "oldest item", { resolvedAt: NOW - 30 * MINUTE }),
			action("new", "unrun", "newest item", { resolvedAt: NOW - 2 * MINUTE }),
			action("open", "blocked", "still open"),
		];
		const rows = new Map<number, string>();
		const lines = plain(renderActionsPane(view({ mode: "history", items, rows }), 60, 12));
		const text = lines.join("\n");
		expect(text.indexOf("newest item")).toBeGreaterThan(-1);
		expect(text.indexOf("newest item")).toBeLessThan(text.indexOf("oldest item"));
		expect(text).not.toContain("still open");
		expect([...rows.values()]).toEqual(["new", "old"]);
		expect(lines[[...rows.keys()][0] ?? -1]).toContain("2m");
	});

	test("#given every mode #when rendered #then the hint is the last line", () => {
		const expected: Record<ActionsPaneView["mode"], string> = { list: "q close", detail: "e edit", edit: "esc done", history: "esc back" };
		for (const mode of MODES) {
			for (const [width, height] of SIZES) {
				const lines = plain(renderActionsPane(view({ mode, selectedId: "n1", draft: "d", scroll: 5 }), width, height));
				expect(lines.at(-1)).toContain(expected[mode]);
			}
		}
	});
});

describe("wrapText", () => {
	test("#given CJK and long words #when wrapped #then every line fits the width", () => {
		for (const line of wrapText(`한국어 긴 제목 ${"y".repeat(100)} end`, 10)) expect(visibleWidth(line)).toBeLessThanOrEqual(10);
		expect(wrapText("a b c", 3)).toEqual(["a b", "c"]);
		expect(wrapText("a\n\nb", 10)).toEqual(["a", "", "b"]);
	});
});

describe("actionsTitle", () => {
	test("#given counts #when titled #then zero shows the bare name and counts add detail", () => {
		expect(actionsTitle(0, 0)).toBe("OmO Actions");
		expect(actionsTitle(3, 0)).toContain("3");
		expect(actionsTitle(3, 2)).toContain("2");
	});
});
