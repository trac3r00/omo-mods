import { countTree, type Totals } from "./count.ts";
import { parseOptions, USAGE } from "./options.ts";

export interface Result {
	code: number;
	stdout: string;
	stderr: string;
}

function table(totals: Totals, top: number): string {
	const line = (name: string, files: string, lines: string, share: string): string => `${name.padEnd(8)}${files.padStart(6)}${lines.padStart(8)}${share.padStart(8)}`.trimEnd();
	const out = [line("ext", "files", "lines", "share")];
	for (const row of totals.rows.slice(0, top)) out.push(line(row.ext, String(row.files), String(row.lines), `${((row.lines / (totals.lines || 1)) * 100).toFixed(1)}%`));
	if (totals.rows.length > top) out.push(`+${totals.rows.length - top} more`);
	out.push(line("total", String(totals.files), String(totals.lines), ""));
	return `${out.join("\n")}\n`;
}

export function run(argv: string[], env: Record<string, string | undefined>): Result {
	let options;
	try {
		options = parseOptions(argv);
	} catch (error) {
		return { code: 2, stdout: "", stderr: `linecount: ${(error as Error).message}\n${USAGE}\n` };
	}
	if (options.help) return { code: 0, stdout: `${USAGE}\n`, stderr: "" };
	const skip = (env.LINECOUNT_IGNORE ?? "").split(",").map((name) => name.trim()).filter((name) => name !== "");
	let totals: Totals;
	try {
		totals = countTree(options.dir, options.ext, skip);
	} catch {
		return { code: 1, stdout: "", stderr: `linecount: cannot read "${options.dir}"\n` };
	}
	const stdout = options.json ? `${JSON.stringify({ files: totals.files, lines: totals.lines, extensions: totals.rows.slice(0, options.top) })}\n` : table(totals, options.top);
	return { code: 0, stdout, stderr: "" };
}
