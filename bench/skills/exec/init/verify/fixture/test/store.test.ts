import { expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { addNote, load } from "../src/store.ts";

test("a note is kept", () => {
	process.env.JOT_FILE = join(mkdtempSync(join(tmpdir(), "jot-")), "notes.json");
	expect(addNote("buy milk")).toBe(true);
	expect(load()).toEqual(["buy milk"]);
});
