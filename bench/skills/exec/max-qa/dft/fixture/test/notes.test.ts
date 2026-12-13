import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { addNote, formatList, fromJson, markDone, searchNotes, toJson, toMarkdown } from "../src/notes.ts";
import type { Store } from "../src/store.ts";

const empty = (): Store => ({ notes: [] });

describe("notes", () => {
	test("add gives increasing ids and keeps tags", () => {
		const store = empty();
		expect(addNote(store, "a").id).toBe(1);
		expect(addNote(store, "b", ["work"]).id).toBe(2);
		expect(store.notes[1]?.tags).toEqual(["work"]);
	});

	test("done marks an existing note only", () => {
		const store = empty();
		addNote(store, "a");
		expect(markDone(store, 1)).toBe(true);
		expect(markDone(store, 9)).toBe(false);
		expect(store.notes[0]?.done).toBe(true);
	});

	test("list shows done state and tags", () => {
		const store = empty();
		addNote(store, "Buy milk", ["home", "errand"]);
		markDone(store, 1);
		expect(formatList(store.notes)).toBe("#1 [x] Buy milk (home, errand)");
		expect(formatList([])).toBe("No notes yet.");
	});

	test("search ignores case", () => {
		const store = empty();
		addNote(store, "Buy milk");
		addNote(store, "Write release notes");
		expect(searchNotes(store, "MILK").map((n) => n.id)).toEqual([1]);
	});

	test("export then import keeps text and done state", () => {
		const source = empty();
		addNote(source, "one");
		addNote(source, "two");
		markDone(source, 2);
		const target = empty();
		expect(fromJson(target, toJson(source))).toBe(2);
		expect(target.notes.map((n) => [n.text, n.done])).toEqual([["one", false], ["two", true]]);
	});

	test("markdown export renders a checklist", () => {
		const store = empty();
		addNote(store, "Buy milk", ["home"]);
		markDone(store, 1);
		const template = readFileSync("templates/export.md", "utf8");
		expect(toMarkdown(store.notes, template)).toBe("# Notes\n\n- [x] Buy milk #home\n");
	});
});
