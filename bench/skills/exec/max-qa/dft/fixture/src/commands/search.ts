import { formatList, searchNotes } from "../notes.ts";
import { fail, register } from "../registry.ts";
import { load } from "../store.ts";

register({
	name: "search",
	options: [],
	run([word]) {
		if (!word) fail("search needs a word");
		const found = searchNotes(load(), word);
		console.log(found.length ? formatList(found) : `No notes contain "${word}".`);
	},
});
