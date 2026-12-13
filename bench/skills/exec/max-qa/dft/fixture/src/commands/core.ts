import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { addNote, formatList, fromJson, markDone, toJson, toMarkdown } from "../notes.ts";
import { fail } from "../registry.ts";
import { load, loadOrEmpty, save } from "../store.ts";

export function add(positional: string[], options: Record<string, string>): void {
	if (positional.length === 0) fail("add needs the text of the note");
	const store = loadOrEmpty();
	const tags = (options["--tag"] ?? "").split(",").map((t) => t.trim()).filter(Boolean);
	const note = addNote(store, positional.join(" "), tags);
	save(store);
	console.log(`Added #${note.id}`);
}

export function list(): void {
	console.log(formatList(load().notes));
}

export function done(positional: string[]): void {
	const id = Number(positional[0]);
	const store = load();
	if (!markDone(store, id)) {
		console.error(`no note with id ${positional[0]}`);
		return;
	}
	save(store);
	console.log(`Done #${id}`);
}

export function exportNotes(_positional: string[], options: Record<string, string>): void {
	const format = options["--format"] ?? "json";
	if (format !== "json" && format !== "md") fail(`unknown format: ${format} (use json or md)`);
	const store = load();
	const text = format === "md" ? toMarkdown(store.notes, readFileSync("templates/export.md", "utf8")) : toJson(store);
	const out = options["--out"];
	if (!out) {
		console.log(text);
		return;
	}
	writeFileSync(out, text.endsWith("\n") ? text : `${text}\n`);
	console.log(`Exported ${store.notes.length} notes to ${out}`);
}

export function importNotes(positional: string[]): void {
	const file = positional[0];
	if (!file || !existsSync(file)) fail(`cannot read ${file ?? "(no file given)"}`);
	const store = loadOrEmpty();
	const count = fromJson(store, readFileSync(file, "utf8"));
	save(store);
	console.log(`Imported ${count} notes`);
}
