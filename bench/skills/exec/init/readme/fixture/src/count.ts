import { readdirSync, readFileSync } from "node:fs";
import { extname, join } from "node:path";

export interface Row {
	ext: string;
	files: number;
	lines: number;
}

export interface Totals {
	files: number;
	lines: number;
	rows: Row[];
}

const ALWAYS_SKIPPED = ["node_modules", ".git"];

export function countTree(root: string, only: string[] | undefined, skip: string[]): Totals {
	const skipped = new Set([...ALWAYS_SKIPPED, ...skip]);
	const byExt = new Map<string, Row>();
	const walk = (dir: string): void => {
		for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
			const path = join(dir, entry.name);
			if (entry.isDirectory()) {
				if (!skipped.has(entry.name)) walk(path);
				continue;
			}
			if (!entry.isFile()) continue;
			const ext = extname(entry.name).slice(1);
			if (only && !only.includes(ext)) continue;
			const text = readFileSync(path, "utf8");
			const lines = text === "" ? 0 : text.split("\n").length - (text.endsWith("\n") ? 1 : 0);
			const key = ext === "" ? "(none)" : `.${ext}`;
			const row = byExt.get(key) ?? { ext: key, files: 0, lines: 0 };
			row.files++;
			row.lines += lines;
			byExt.set(key, row);
		}
	};
	walk(root);
	const rows = [...byExt.values()].sort((a, b) => b.lines - a.lines || a.ext.localeCompare(b.ext));
	return { files: rows.reduce((n, row) => n + row.files, 0), lines: rows.reduce((n, row) => n + row.lines, 0), rows };
}
