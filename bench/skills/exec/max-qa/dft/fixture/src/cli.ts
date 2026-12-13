#!/usr/bin/env bun
import pkg from "../package.json";
import { add, done, exportNotes, importNotes, list } from "./commands/core.ts";
import "./commands/search.ts";
import { find, register } from "./registry.ts";

register({ name: "add", options: ["--tag"], run: add });
register({ name: "list", options: [], run: list });
register({ name: "done", options: [], run: done });
register({ name: "export", options: ["--out", "--format"], run: exportNotes });
register({ name: "import", options: [], run: importNotes });

const USAGE = `notes ${pkg.version}

Usage: notes <command> [options]

Commands:
  add <text> [--tag a,b]                Add a note, with optional comma-separated tags
  list [--tag <tag>]                    Show notes, optionally only those with a tag
  done <id>                             Mark a note as done
  edit <id> <text>                      Change the text of a note
  search <word>                         Show notes whose text contains a word
  export [--out <file>] [--format md]   Write all notes as JSON, or as a Markdown checklist
  import <file>                         Add the notes from an exported JSON file

Options:
  --help       Show this help
  --version    Print the version`;

function parse(args: string[], allowed: string[]): { positional: string[]; options: Record<string, string> } {
	const positional: string[] = [];
	const options: Record<string, string> = {};
	for (let i = 0; i < args.length; i++) {
		const arg = args[i] as string;
		if (!arg.startsWith("--")) positional.push(arg);
		else if (allowed.includes(arg)) options[arg] = args[++i] ?? "";
		else {
			console.error(`unknown option: ${arg}`);
			process.exit(2);
		}
	}
	return { positional, options };
}

const [name, ...rest] = process.argv.slice(2);
if (!name || name === "--help" || name === "-h" || name === "help") console.log(USAGE);
else if (name === "--version") console.log(pkg.version);
else {
	const command = find(name);
	if (!command) {
		console.error(`unknown command: ${name}\nRun "notes --help" to see the commands.`);
		process.exit(2);
	}
	const { positional, options } = parse(rest, command.options);
	command.run(positional, options);
}
