import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { isRecord } from "../../shared/data.ts";
import { patchTargets } from "../../shared/harness.ts";

/** `lines` gives the line of the edited file each line of `after` lands on; empty when that is not known. */
interface Edit { readonly path: string; readonly before: string; readonly after: string; readonly lines: readonly number[] }

export const readText = (path: string): string => existsSync(path) ? readFileSync(path, "utf8") : "";
const count = (text: string): number => text.split("\n").length;

function find(file: readonly string[], wanted: readonly string[], from: number): number {
	for (const same of [(text: string) => text, (text: string) => text.trimEnd(), (text: string) => text.trim()]) {
		for (let at = from; at + wanted.length <= file.length; at++) if (wanted.every((text, i) => same(text) === same(file[at + i] ?? ""))) return at;
	}
	return -1;
}

function patchedLines(body: readonly string[], source: string): number[] {
	const file = source ? source.replace(/\r?\n$/, "").split(/\r?\n/) : [];
	const hunks: { header: string; rows: string[] }[] = [{ header: "", rows: [] }];
	for (const row of body) {
		if (row.startsWith("@@")) hunks.push({ header: row.slice(2).trim(), rows: [] });
		else if (/^[ +-]/.test(row)) hunks.at(-1)?.rows.push(row);
	}
	const lines: number[] = [];
	let from = 0, shift = 0;
	for (const { header, rows } of hunks) {
		if (header) from = Math.max(from, find(file, [header], from) + 1);
		if (!rows.length) continue;
		const old = rows.filter((row) => row[0] !== "+").map((row) => row.slice(1));
		const at = old.length ? find(file, old, from) : file.length;
		if (at < 0) return [];
		let line = at + shift + 1;
		for (const row of rows) {
			if (row[0] === "+") lines.push(line);
			if (row[0] !== "-") line++;
		}
		from = at + old.length;
		shift = line - 1 - from;
	}
	return lines;
}

function replacedLines(edits: readonly { before: string; after: string }[], source: string): number[][] {
	const places = edits.map(({ before }) => before && source.indexOf(before) === source.lastIndexOf(before) ? source.indexOf(before) : -1);
	return edits.map(({ after }, i) => {
		const at = places[i] ?? -1;
		if (at < 0) return [];
		const shift = edits.reduce((sum, other, j) => {
			const place = places[j] ?? -1;
			return place >= 0 && place < at ? sum + count(other.after) - count(other.before) : sum;
		}, 0);
		return Array.from({ length: count(after) }, (_, line) => count(source.slice(0, at)) + shift + line);
	});
}

/** The text each native edit tool is about to put in each file; empty for a call this cannot read. */
export function plannedEdits(toolName: string, input: unknown, cwd: string): Edit[] {
	if (!isRecord(input)) return [];
	if (toolName === "apply_patch") {
		return patchTargets(input, cwd).map(({ path, from, body }) => {
			const side = (mark: string) => body.filter((line) => line.startsWith(mark)).map((line) => line.slice(1)).join("\n");
			return { path, before: side("-"), after: side("+"), lines: patchedLines(body, readText(from)) };
		});
	}
	if (typeof input.path !== "string" || !input.path) return [];
	const path = resolve(cwd, input.path);
	if (toolName === "write") return typeof input.content === "string" ? [{ path, before: readText(path), after: input.content, lines: [] }] : [];
	const edits = (Array.isArray(input.edits) ? input.edits : [input]).filter(isRecord).map((item) => ({ path, before: String(item.oldText ?? ""), after: String(item.newText ?? "") }));
	const lines = replacedLines(edits, readText(path));
	return edits.map((edit, i) => ({ ...edit, lines: lines[i] ?? [] }));
}
