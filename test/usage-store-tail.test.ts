import { afterEach, expect, spyOn, test } from "bun:test";
import * as fs from "node:fs";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { UsageStore, type UsageEvent } from "../src/modules/usage/store.ts";

let dir: string | undefined;

afterEach(() => {
	if (dir) rmSync(dir, { recursive: true, force: true });
	dir = undefined;
});

test("events reads only the tail needed for the requested history", () => {
	dir = mkdtempSync(join(tmpdir(), "omo-mods-usage-tail-"));
	const store = new UsageStore(dir);
	const rows: UsageEvent[] = Array.from({ length: 50_000 }, (_, at) => ({ at, kind: "switch", reason: `event-${at}` }));
	const file = store.path("events.jsonl");
	writeFileSync(file, `${rows.map((row) => JSON.stringify(row)).join("\n")}\n`);
	const expected = rows.slice(-100);
	const fullFileBytes = fs.statSync(file).size;
	const read = spyOn(fs, "readSync");
	try {
		expect(store.events(100)).toEqual(expected);
		const bytesRead = read.mock.calls.reduce((total, args) => total + (args[1]?.byteLength ?? 0), 0);
		expect(bytesRead).toBeLessThan(fullFileBytes);
	} finally {
		read.mockRestore();
	}
});
