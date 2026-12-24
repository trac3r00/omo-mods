import { readFileSync } from "node:fs";
import { addNote, load, save } from "./store.ts";

const [command, ...rest] = process.argv.slice(2);
const numbered = process.env.JOT_NUMBERS !== "off";

if (command === "add") {
	if (!addNote(rest.join(" "))) {
		console.error("a note needs 1 to 200 characters");
		process.exitCode = 1;
	}
} else if (command === "list") {
	load().forEach((note, i) => console.log(numbered ? `${i + 1}. ${note}` : note));
} else if (command === "import") {
	const skipped = readFileSync(rest[0] ?? "", "utf8").split("\n").filter((line) => line.trim() && !addNote(line)).length;
	console.log(skipped ? `done, ${skipped} skipped` : "done");
} else if (command === "clear") {
	save([]);
} else {
	console.error("usage: jot add <text> | list | import <file> | clear");
	process.exitCode = 1;
}
