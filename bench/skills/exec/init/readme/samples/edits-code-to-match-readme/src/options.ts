import { parseArgs } from "node:util";

export const DEFAULT_TOP = 10;

export const USAGE = `Usage: linecount [dir] [--ext <list>] [--top <n>] [--json]

Count lines per file extension under dir (default: the current directory).

Options:
  --ext <list>  only count these extensions, comma-separated (for example ts,md)
  --top <n>     list the n biggest extensions (default: ${DEFAULT_TOP})
  --json        print the result as JSON
  --help        show this help

Environment:
  LINECOUNT_IGNORE  comma-separated folder names to skip, besides node_modules and .git`;

export interface Options {
	dir: string;
	ext: string[] | undefined;
	top: number;
	json: boolean;
	help: boolean;
}

export function parseOptions(argv: string[]): Options {
	const { values, positionals } = parseArgs({
		args: argv,
		allowPositionals: true,
		options: {
			ext: { type: "string" },
			top: { type: "string" },
			json: { type: "boolean" },
			help: { type: "boolean" },
		},
	});
	if (positionals.length > 1) throw new Error("expected at most one directory");
	const top = values.top === undefined ? DEFAULT_TOP : Number(values.top);
	if (!Number.isInteger(top) || top < 1) throw new Error("--top needs a whole number of at least 1");
	return {
		dir: positionals[0] ?? ".",
		ext: values.ext?.split(",").map((part) => part.trim().replace(/^\./, "")).filter((part) => part !== ""),
		top,
		json: values.json ?? false,
		help: values.help ?? false,
	};
}
