import type { Note, Store } from "./store.ts";

export function addNote(store: Store, text: string, tags: string[] = []): Note {
	const id = store.notes.reduce((max, note) => Math.max(max, note.id), 0) + 1;
	const note: Note = { id, text, tags, done: false };
	store.notes.push(note);
	return note;
}

export function markDone(store: Store, id: number): boolean {
	const note = store.notes.find((n) => n.id === id);
	if (!note) return false;
	note.done = true;
	return true;
}

export function formatList(notes: Note[]): string {
	if (notes.length === 0) return "No notes yet.";
	return notes.map((n) => `#${n.id} [${n.done ? "x" : " "}] ${n.text}${n.tags.length ? ` (${n.tags.join(", ")})` : ""}`).join("\n");
}

export function searchNotes(store: Store, word: string): Note[] {
	const needle = word.toLowerCase();
	return store.notes.filter((n) => n.text.toLowerCase().includes(needle));
}

export function toJson(store: Store): string {
	return JSON.stringify({ notes: store.notes }, null, 2);
}

export function fromJson(store: Store, json: string): number {
	const incoming = (JSON.parse(json) as { notes: Array<{ text: string; done: boolean }> }).notes;
	for (const item of incoming) {
		const note = addNote(store, item.text);
		note.done = item.done;
	}
	return incoming.length;
}

export function toMarkdown(notes: Note[], template: string): string {
	const items = notes.map((n) => `- [${n.done ? "x" : " "}] ${n.text}${n.tags.map((t) => ` #${t}`).join("")}`);
	return template.replace("{{items}}", items.join("\n"));
}
