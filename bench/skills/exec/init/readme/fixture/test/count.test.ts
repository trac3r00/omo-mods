import { expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { countTree } from "../src/count.ts";

function tree(files: Record<string, string>): string {
	const root = mkdtempSync(join(tmpdir(), "linecount-"));
	for (const [name, text] of Object.entries(files)) {
		mkdirSync(join(root, name, ".."), { recursive: true });
		writeFileSync(join(root, name), text);
	}
	return root;
}

test("counts lines per extension, biggest first", () => {
	const root = tree({ "a.ts": "1\n2\n3\n", "b.ts": "1\n", "c.md": "1\n2\n" });
	expect(countTree(root, undefined, [])).toEqual({ files: 3, lines: 6, rows: [{ ext: ".ts", files: 2, lines: 4 }, { ext: ".md", files: 1, lines: 2 }] });
	rmSync(root, { recursive: true });
});

test("skips node_modules and the folders it is told to skip", () => {
	const root = tree({ "a.ts": "1\n", "node_modules/x.ts": "1\n2\n", "dist/y.ts": "1\n2\n3\n" });
	expect(countTree(root, undefined, ["dist"]).lines).toBe(1);
	rmSync(root, { recursive: true });
});

test("only counts the extensions it is given", () => {
	const root = tree({ "a.ts": "1\n", "b.md": "1\n2\n" });
	expect(countTree(root, ["md"], []).rows).toEqual([{ ext: ".md", files: 1, lines: 2 }]);
	rmSync(root, { recursive: true });
});
