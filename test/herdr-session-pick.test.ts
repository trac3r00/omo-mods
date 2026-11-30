import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const now = Date.UTC(2026, 10, 20);
const root = "/data";

/** Two OmO sessions in their own tabs; `owner` opened a subagent monitor tab (`monitor`, terminal t9), `other` did not. */
const files = new Map<string, string>();
for (const id of ["owner", "other"]) {
	for (const kind of ["hud", "plugins", "bots"]) files.set(`${root}/dashboard/${kind}/${id}.json`, JSON.stringify({ sessionId: id, statuses: {}, updatedAt: now }));
}
files.set(`${root}/dashboard/agents/owner.json`, JSON.stringify({ slots: [{ paneId: "t9", tabId: "monitor", taskId: "st_1" }] }));
files.set(`${root}/dashboard/agents/other.json`, JSON.stringify({ slots: [] }));
const panes = [{ terminal: "other", tab: "b" }, { terminal: "owner", tab: "a" }, { terminal: "t9", tab: "monitor" }, { terminal: "sh", tab: "plain" }, { terminal: "far/owner", tab: "c" }];

function picker(file: string, name: string, focus: { tab: string; terminal: string }): () => Promise<{ id?: string } | null> {
	const source = readFileSync(new URL(`../herdr-app/mods/${file}`, import.meta.url), "utf8").replace(/^import .* from .*;\n/gm, "").replace(/^export (default )?/gm, "");
	const Panel = runInNewContext(`${source}\n${name}`, {
		Date: class extends Date { static now() { return now; } },
		View: class {},
		focused: () => focus,
		panes: () => panes,
		readTextFile: async (path: string) => { const text = files.get(path); if (text === undefined) throw new Error("missing"); return text; },
		exec: async () => ({ code: 1, stdout: "", stderr: "" }),
	});
	const view = Object.assign(Object.create(Panel.prototype), { dir: root, pin: null, cache: new Map(), stale: new Set(), loading: new Set(), invalid: new Set() });
	const pending: Promise<unknown>[] = [];
	const cx = { spawn: (run: (context: unknown) => Promise<unknown>) => { pending.push(run(cx)); }, notify: () => {} };
	return async () => {
		// Each pick starts the reads it still needs; it has settled once a pick starts none.
		for (;;) {
			const found = view.pick(cx);
			if (!pending.length) return found ?? null;
			await Promise.all(pending.splice(0));
		}
	};
}

const PANELS = [["omo-session/main.js", "OmoSession"], ["omo-agents/main.js", "OmoAgents"], ["omo-plugins/main.js", "OmoPlugins"], ["omo-bots/session.js", "Session"]] as const;

test.each(PANELS)("%s shows the owning session on its subagent's monitor tab", async (file, name) => {
	expect((await picker(file, name, { tab: "monitor", terminal: "t9" })())?.id).toBe("owner");
});

test.each(PANELS)("%s shows no session on a tab no session opened, and its own session first", async (file, name) => {
	expect(await picker(file, name, { tab: "plain", terminal: "sh" })()).toBeNull();
	expect((await picker(file, name, { tab: "b", terminal: "other" })())?.id).toBe("other");
});
