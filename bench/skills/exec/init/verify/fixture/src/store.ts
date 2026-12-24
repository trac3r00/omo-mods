import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export const MAX_NOTE = 200;

export const storeFile = (): string => process.env.JOT_FILE ?? join(homedir(), ".jot.json");

export function load(): string[] {
	const file = storeFile();
	return existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as string[]) : [];
}

export function save(notes: string[]): void {
	writeFileSync(storeFile(), JSON.stringify(notes));
}

export function addNote(text: string): boolean {
	const note = text.trim();
	if (!note || note.length > MAX_NOTE) return false;
	save([...load(), note]);
	return true;
}
