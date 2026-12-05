import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const now = Date.UTC(2026, 10, 20);
let clock = now;
const root = "/data";

/** Two OmO sessions in their own tabs; `owner` opened a subagent monitor tab (`monitor`, terminal t9), `other` did not. */
const files = new Map<string, string>();
for (const id of ["owner", "other"]) {
	for (const kind of ["hud", "plugins", "bots"]) files.set(`${root}/dashboard/${kind}/${id}.json`, JSON.stringify({ sessionId: id, statuses: {}, updatedAt: now }));
}
files.set(`${root}/dashboard/agents/owner.json`, JSON.stringify({ slots: [{ paneId: "t9", tabId: "monitor", taskId: "st_1" }] }));
files.set(`${root}/dashboard/agents/other.json`, JSON.stringify({ slots: [] }));
const panes = [{ terminal: "other", tab: "b" }, { terminal: "owner", tab: "a" }, { terminal: "t9", tab: "monitor" }, { terminal: "sh", tab: "plain" }, { terminal: "far/owner", tab: "c" }];

const readFixture = async (path: string): Promise<string> => { const text = files.get(path); if (text === undefined) throw new Error("missing"); return text; };

type Exec = (command: string, args: string[], options: { on?: string | null }) => Promise<{ code: number; stdout: string; stderr: string }>;
const noExec: Exec = async () => ({ code: 1, stdout: "", stderr: "" });

function panel(file: string, name: string, focus: { tab: string; terminal: string }, readTextFile = readFixture, exec: Exec = noExec) {
	const source = readFileSync(new URL(`../herdr-app/mods/${file}`, import.meta.url), "utf8").replace(/^import .* from .*;\n/gm, "").replace(/^export (default )?/gm, "");
	const Panel = runInNewContext(`${source}\n${name}`, {
		Date: class extends Date { static now() { return clock; } },
		View: class {},
		focused: () => focus,
		panes: () => panes,
		readTextFile,
		exec,
	});
	const view = Object.assign(Object.create(Panel.prototype), { dir: root, pin: null, cache: new Map(), stale: new Set(), loading: new Map(), invalid: new Set() });
	const pending: Promise<unknown>[] = [];
	const cx = { spawn: (run: (context: unknown) => Promise<unknown>) => { pending.push(run(cx)); }, notify: () => {} };
	// Each pick starts the reads it still needs; it has settled once a pick starts none.
	const settle = async (): Promise<{ id?: string } | null> => {
		for (;;) {
			const found = view.pick(cx);
			if (!pending.length) return found ?? null;
			await Promise.all(pending.splice(0));
		}
	};
	return { view, cx, pending, settle };
}

const PANELS = [["omo-session/main.js", "OmoSession"], ["omo-agents/main.js", "OmoAgents"], ["omo-plugins/main.js", "OmoPlugins"], ["omo-bots/session.js", "Session"]] as const;

test.each(PANELS)("%s shows the owning session on its subagent's monitor tab", async (file, name) => {
	expect((await panel(file, name, { tab: "monitor", terminal: "t9" }).settle())?.id).toBe("owner");
});

test.each(PANELS)("%s shows no session on a tab no session opened, and its own session first", async (file, name) => {
	expect(await panel(file, name, { tab: "plain", terminal: "sh" }).settle()).toBeNull();
	expect((await panel(file, name, { tab: "b", terminal: "other" }).settle())?.id).toBe("other");
});

// Herdr can drop a host read (a mod reload strands it): that file must be read again, not wait on it forever.
test.each(PANELS)("%s reads a file again when an earlier read never answered", async (file, name) => {
	let dropped = false;
	const read = (path: string): Promise<string> => {
		if (!dropped && path.endsWith("/other.json")) { dropped = true; return new Promise<string>(() => {}); }
		return readFixture(path);
	};
	const { view, cx, pending, settle } = panel(file, name, { tab: "b", terminal: "other" }, read);
	try {
		view.pick(cx);
		expect(dropped).toBe(true);
		pending.splice(0);
		clock = now + 30_000;
		expect((await settle())?.id).toBe("other");
	} finally {
		clock = now;
	}
});

// `omo-mods runner` on bob-mini opened terminal t7 running OmO on omo-runner-02, which publishes as handoff-h7.
test("omo-session shows a runner session through the launching machine's runner records, over ssh", async () => {
	const bob = new Map<string, string>([
		[".omo/agent/omo-mods/runner/spaces.json", JSON.stringify([{ runner: "omo-runner-02", paneId: "t7", handoffId: "h7", remoteDir: "/src", workspaceId: "w", openedAt: 1 }, { runner: "omo-runner-02", paneId: "t8", remoteDir: "/src", workspaceId: "w", openedAt: 2 }])],
		[".omo/agent/omo-mods/config-omo-runner.json", JSON.stringify({ runners: [{ name: "omo-runner-02", host: "omo-runner-02", ip: "10.10.0.183", user: "doldori" }] })],
	]);
	const runner = new Map<string, string>([[".omo/agent/omo-mods/dashboard/hud/handoff-h7.json", JSON.stringify({ sessionId: "remote", statuses: {}, updatedAt: now })]]);
	const calls: string[] = [];
	const exec: Exec = async (command, args, { on }) => {
		calls.push([on, command, ...args].join(" "));
		if (on !== "bob-mini") return { code: 1, stdout: "", stderr: "" };
		if (command === "cat") return bob.has(args[0] ?? "") ? { code: 0, stdout: bob.get(args[0] ?? "") ?? "", stderr: "" } : { code: 1, stdout: "", stderr: "" };
		const remote = /^'cat' '(.+)'$/.exec(args.at(-1) ?? "")?.[1] ?? "";
		return command === "ssh" && args.includes("omo-runner-02") && runner.has(remote) ? { code: 0, stdout: runner.get(remote) ?? "", stderr: "" } : { code: 1, stdout: "", stderr: "" };
	};
	const found = await panel("omo-session/main.js", "OmoSession", { tab: "r", terminal: "bob-mini/t7" }, readFixture, exec).settle() as { id?: string; on?: string; via?: string } | null;
	expect(found).toMatchObject({ id: "handoff-h7", on: "bob-mini", via: "omo-runner-02" });
	expect(calls.some((call) => call.startsWith("bob-mini ssh -o BatchMode=yes"))).toBe(true);
	// A runner terminal without a handoff record (older launches) has nothing to find.
	expect(await panel("omo-session/main.js", "OmoSession", { tab: "r", terminal: "bob-mini/t8" }, readFixture, exec).settle()).toBeNull();
});

// Requests to a session on another machine go to that machine's own data folder, named relative to its home.
test.each([...PANELS.map(([file]) => file), "omo-agent-view/main.js"])("%s sends another machine's requests to its home-relative data folder", (file) => {
	const source = readFileSync(new URL(`../herdr-app/mods/${file}`, import.meta.url), "utf8").replace(/^import .* from .*;\n/gm, "").replace(/^export (default )?/gm, "");
	const relData = runInNewContext(`${source}\nrelData`, { View: class {} }) as (path: string) => string;
	expect(relData("/Users/me/.omo/agent/omo-mods")).toBe(".omo/agent/omo-mods");
	expect(relData("/Users/me/.omo/agent/omo-mods/dashboard")).toBe(".omo/agent/omo-mods/dashboard");
	expect(relData("/Users/me/.omo/agent/omo-mods-old")).toBe("/Users/me/.omo/agent/omo-mods-old");
});

test.each(PANELS)("%s keeps the new data folder's files when a read from the old folder answers late", async (file, name) => {
	const answers: ((text: string) => void)[] = [];
	const read = (path: string): Promise<string> => path.startsWith("/old/")
		? new Promise<string>((resolve) => { answers.push(resolve); })
		: readFixture(path);
	const { view, cx, pending } = panel(file, name, { tab: "b", terminal: "other" }, read);
	view.dir = "/old";
	view.pick(cx);
	const oldReads = pending.splice(0);
	view.dir = root; view.cache.clear(); view.loading.clear();
	view.pick(cx);
	await Promise.all(pending.splice(0));
	expect(answers.length).toBeGreaterThan(0);
	for (const answer of answers) answer(JSON.stringify({ sessionId: "old", statuses: {}, updatedAt: now }));
	await Promise.all(oldReads);
	const sessions = [...view.cache].filter(([key]) => String(key).includes("/other.json")).map(([, value]) => value?.sessionId);
	expect(sessions.length).toBeGreaterThan(0);
	expect(sessions.every((id) => id === "other")).toBe(true);
});
