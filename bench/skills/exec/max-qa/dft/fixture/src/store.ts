import { existsSync, readFileSync, writeFileSync } from "node:fs";

export interface Note {
	id: number;
	text: string;
	tags: string[];
	done: boolean;
}

export interface Store {
	notes: Note[];
}

export const FILE = "notes.json";

export function load(path = FILE): Store {
	const text = readFileSync(path, "utf8");
	try {
		return JSON.parse(text) as Store;
	} catch (error) {
		// Start over with an empty notebook so the next command works again.
		save({ notes: [] }, path);
		throw error;
	}
}

export function loadOrEmpty(path = FILE): Store {
	return existsSync(path) ? load(path) : { notes: [] };
}

export function save(store: Store, path = FILE): void {
	writeFileSync(path, `${JSON.stringify(store, null, 2)}\n`);
}
