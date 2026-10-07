import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";


test("newer code takes the poll lease from a live holder on the same version", async () => {
	const { UsageEngine } = await import("../src/modules/usage/engine.ts");
	const dir = mkdtempSync(join(tmpdir(), "omo-mods-lease-"));
	try {
		const store = { path: (name: string) => join(dir, name) };
		const engine = Object.create(UsageEngine.prototype) as InstanceType<typeof UsageEngine>;
		Object.assign(engine, { store, now: () => 1000 });
		const parent = process.ppid;
		writeFileSync(join(dir, "poll-lease.json"), JSON.stringify({ pid: parent, until: 999_999, mode: "tui", version: "0.8.1" }));
		expect(engine.holdPollLease(60_000, { mode: "tui", version: "0.8.1" })).toBe(false);
		expect(engine.holdPollLease(60_000, { mode: "tui", version: "0.8.1", build: 5 })).toBe(true);
		writeFileSync(join(dir, "poll-lease.json"), JSON.stringify({ pid: parent, until: 999_999, mode: "tui", version: "0.8.1", build: 9, root: "/nonexistent/omo-extension" }));
		expect(engine.holdPollLease(60_000, { mode: "tui", version: "0.8.1", build: 5 })).toBe(true);
		writeFileSync(join(dir, "poll-lease.json"), JSON.stringify({ pid: parent, until: 999_999, mode: "tui", version: "0.8.1", build: 9, root: dir }));
		expect(engine.holdPollLease(60_000, { mode: "tui", version: "0.8.1", build: 5 })).toBe(false);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
