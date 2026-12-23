import { expect, setDefaultTimeout } from "bun:test";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { useTempDir } from "./tmp.ts";
import { posixTest } from "./platform.ts";

setDefaultTimeout(60_000);
const temp = useTempDir("omo-sync-hub-");
const script = join(import.meta.dir, "../src/modules/sync/hub.py");
const entry = (device: string, text: string) => ({
	version: 1, project: "alpha", device, settings: {}, memory: [text], sessions: [], log: { sessions: 0, messagesInTails: 0 },
});
function client(root: string, device: string, project = "alpha", writer = "machine-1") {
	return (data?: unknown, revision: unknown = 0, version: unknown = 1) => {
		const r = spawnSync("python3", ["-I", script], {
			cwd: root, input: JSON.stringify({ version, project, device, data, revision, writer }), encoding: "utf8", timeout: 30_000,
		});
		if (r.status !== 0) throw new Error(r.stderr || String(r.error));
		return JSON.parse(r.stdout);
	};
}

posixTest("malformed numeric fields cannot poison another client's next fetch", () => {
	const dir = temp();
	const a = client(dir, "a");
	const row = entry("a", "unchanged");
	const session = { id: "sample", text: "hi", updated: 1, messages: 1 };
	expect(a({ ...row, version: true })).toEqual({ error: "invalid" });
	expect(a(row, false)).toEqual({ error: "invalid" });
	expect(a(row, 0, true)).toEqual({ error: "invalid" });
	for (const bad of [{ updated: true }, { messages: -1 }, { messages: false }]) {
		expect(a({ ...row, sessions: [{ ...session, ...bad }] })).toEqual({ error: "invalid" });
	}
	expect(a({ ...row, log: { sessions: 1e25, messagesInTails: 0 } })).toEqual({ error: "invalid" });
	expect(client(dir, "b")().peers).toEqual([]);
});

posixTest("hub restarts between requests, enforces revision and isolates projects", () => {
	const dir = temp();
	const a = client(dir, "a");
	const b = client(dir, "b");
	expect(a(entry("a", "first")).revision).toBe(1);
	expect(client(dir, "a", "alpha", "machine-2")(entry("a", "first"))).toEqual({ error: "conflict" });
	expect(a(entry("a", "first")).revision).toBe(1);
	expect(a(entry("a", "second"), 1).revision).toBe(2);
	expect(a().revision).toBe(2);
	expect(client(dir, "a", "alpha", "machine-2")().revision).toBe(0);
	expect(a(entry("a", "stale"), 1)).toEqual({ error: "conflict" });
	expect(b().peers).toEqual([entry("a", "second")]);
	expect(client(dir, "b", "beta")().peers).toEqual([]);
	expect(b(entry("a", "spoof"))).toEqual({ error: "invalid" });
	expect(client(dir, "../escape")()).toEqual({ error: "invalid" });
	expect(b({ ...entry("b", "hi"), auth: "private-value" })).toEqual({ error: "invalid" });
});
