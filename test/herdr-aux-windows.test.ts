import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { panelSource } from "./herdr-panel-source.ts";
import { runInNewContext } from "node:vm";

const root = "C:\\Users\\한 글 & Co\\.omo\\agent\\omo-mods";
const bun = "C:\\Tools and Apps\\bun.exe";
const now = Date.UTC(2026, 11, 12);
const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

function host() {
	let clock = now, redraws = 0;
	const files = new Map<string, string>();
	const writes: unknown[][] = [];
	const commands: { cmd: string; args: string[]; on?: string }[] = [];
	const watches = new Map<string, (paths: string[]) => void>();
	const timers = new Map<number, () => void>();
	const deferred: (() => void)[] = [];
	const dirs: string[] = [];
	const effects: string[] = [];
	const focus = { space: "s1", tab: "tab", terminal: "t7", pane: "p1" };
	const pane = { ...focus, focused: true, program: { key: "ssh" } };
	const space = { id: focus.space, active: true, machine: "", tabs: [{ id: focus.tab, name: "SSH", active: true }] };
	const chain: object = new Proxy({}, { get: () => () => chain });
	const builder = () => chain;
	const cx = {
		notify: () => { redraws++; },
		spawn: (fn: (context: unknown) => Promise<void>) => { void fn(cx); },
		sleep: () => new Promise<void>(() => {}),
		timer: {
			every: (ms: number, fn: (context: unknown) => void) => timers.set(ms, () => fn(cx)),
			after: (_ms: number, fn: (context: unknown) => void) => deferred.push(() => fn(cx)),
		},
	};
	const api = {
		View: class {}, div: builder, svg: builder, h_flex: builder, v_flex: builder, image: builder,
		VirtualListScrollHandle: { new: builder }, InputState: { new: builder },
		Date: class extends Date { static now() { return clock; } },
		appHome: () => "C:\\My App", home: () => "C:\\Home", props: () => ({ taskId: "st_1", terminal: "t7" }),
		window: () => ({ platform: "windows" }), appWindow: () => ({ platform: "windows" }),
		theme: () => ({}), shared: () => null, localStorage: { getItem: () => null, setItem() {} },
		focused: () => focus, panes: () => [pane], spaces: () => [space],
		layout: () => ({ id: "panel", hidden: true, children: [{ id: "panel-body" }] }),
		layoutOptions: () => ({}),
		run: (cmd: string, args: { child?: string }) => effects.push(args.child ?? cmd),
		watchFolder: (dir: string) => new Promise<string[]>((resolve) => watches.set(dir, resolve)),
		readTextFile: async (path: string) => {
			if (path.endsWith("/paths.json")) return JSON.stringify({ dataDir: root, ...(path.includes("omo-quota") ? { bunPath: bun, cliPath: "cli.js" } : {}) });
			const text = files.get(path);
			if (text && text.length > 1024 * 1024) throw new Error("Text file exceeds 1 MiB");
			return text ?? null;
		},
		writeTextFile: async (...args: unknown[]) => { writes.push(args); },
		exec: async (cmd: string, args: string[], options?: { on?: string }) => {
			commands.push({ cmd, args, on: options?.on });
			if (cmd === "uname") return { code: 0, stdout: "Darwin\n" };
			if (options?.on) return { code: 0, stdout: "" };
			if (cmd === bun && args[0] === "-e") {
				let stdout = "";
				runInNewContext(args[1] ?? "", {
					Bun: { CryptoHasher: Bun.CryptoHasher }, console: { log: (s: string) => { stdout += `${s}\n`; } },
					process: { argv: [bun, ...args.slice(3)], stdout: { write: (s: string) => { stdout += s; } } },
				});
				return { code: 0, stdout };
			}
			if (cmd === "powershell.exe") {
				const script = args.at(-1) ?? "";
				const path = decodeURIComponent(/UnescapeDataString\('([^']+)'\)/.exec(script)?.[1] ?? "");
				if (script.includes("CreateDirectory")) dirs.push(path);
				if (script.includes("ReadAllText")) return { code: 0, stdout: files.get(path) };
				if (script.includes("Get-ChildItem")) return { code: 0, stdout: [...files.keys()].filter(p => p.startsWith(`${path}/`)).map(p => p.slice(path.length + 1)).join("\r\n") + "\r\n" };
				return { code: 0, stdout: "" };
			}
			if (cmd === "tasklist.exe") return { code: 0, stdout: '"My Bot.exe","45","Console","1","1 K"\r\n' };
			if (cmd === bun) return { code: 0, stdout: "{}" };
			throw new Error(`${cmd} not available on Windows`);
		},
	};
	function load(file: string, expr: string, extra = {}) {
		const src = panelSource(`omo-${file}.js`);
		return runInNewContext(`${src}\n${expr}`, { ...api, ...extra });
	}
	async function start(file: string, name: string, extra = {}) {
		const view = load(`${file}/main`, `new ${name}()`, extra);
		view.init({}, cx);
		await flush();
		return view;
	}
	return { files, commands, dirs, effects, focus, pane, space, cx, writes, load, start, api,
		get redraws() { return redraws; },
		async tick(ms: number) { clock += ms; timers.get(ms)?.(); for (const fn of deferred.splice(0)) fn(); await flush(); },
		async change(dir: string, path: string) { watches.get(`${root}/${dir}`)?.([`\\\\?\\${root}\\${path}`]); await flush(); },
	};
}

test("agent requests await native create-new locally and retain the remote home-relative SSH protocol", async () => {
	const h = host();
	const request = h.load("agent-view/main", "request");
	const body = { action: "message", text: "a & 'b'\n🙂" };
	const rid = await request(root, null, "t7", body);
	expect(rid).toMatch(/^\d+-[a-z0-9]+$/);
	expect(h.writes).toEqual([[`${root}/dashboard/requests/t7/${rid}.json`, JSON.stringify({ id: rid, ...body }), null]]);
	const remote = await request(root, "bob-mini", "t7", body);
	expect(h.commands).toHaveLength(1);
	expect(h.commands[0]).toMatchObject({ cmd: "sh", on: "bob-mini" });
	expect(h.commands[0]?.args.slice(-3)).toEqual([".omo/agent/omo-mods/dashboard/requests/t7", remote, JSON.stringify({ id: remote, ...body })]);
});

test("an ownerless agent follows Windows roster and large feed changes, including a root batch", async () => {
	const h = host();
	const path = `${root}/dashboard/feeds/st_1.json`;
	h.files.set(path, JSON.stringify({ state: "running" }));
	const view = await h.start("agent-view", "OmoAgentView");
	h.files.set(`${root}/dashboard/roster/t3.json`, JSON.stringify({ subagents: [{ id: "st_1" }] }));
	await h.change("dashboard", "dashboard\\roster\\t3.json");
	expect(view.owner).toBe("t3");
	h.files.set(path, JSON.stringify({ state: "queued", text: "x".repeat(1024 * 1024) }));
	await h.change("dashboard", "dashboard\\feeds\\st_1.json");
	expect(view.feed.state).toBe("queued");
	h.files.set(path, JSON.stringify({ state: "running" }));
	await h.change("dashboard", "dashboard\\");
	expect(view.feed.state).toBe("running");
});

test("render folder startup and answer work without mkdir or sh; a rejected write stays retryable", async () => {
	const h = host();
	await h.start("tabs", "Tabs");
	expect(h.dirs).toEqual([`${root}/render`]);
	const dir = `${root}/render/t7`;
	h.files.set(`${dir}/current.json`, JSON.stringify({ id: "q", spec: { elements: {} } }));
	let fail = true;
	const view = await h.start("render", "Render", { writeTextFile: async (...args: unknown[]) => {
		if (fail) throw new Error("access denied");
		await h.api.writeTextFile(...args);
	} });
	await view.act({ action: "ok" }, {}, h.cx);
	expect(view.error).toContain("access denied");
	expect(view.done).toBe(false);
	fail = false;
	await view.act({ action: "ok" }, {}, h.cx);
	expect(h.writes).toEqual([[`${dir}/result.json`, JSON.stringify({ id: "q", action: "ok", params: {}, state: {}, at: now }), null]]);
	expect(view.done).toBe(true);
	expect(view.error).toBeNull();
});

test("quota reads legacy identity by UTF-8 SHA-256 and reacts to Windows usage and auth events", async () => {
	const h = host();
	const sessionId = "--안녕 ' World", provider = "chatgpt-subscription";
	h.files.set(`${root}/dashboard/hud/t7.json`, JSON.stringify({ sessionId, provider, updatedAt: now }));
	h.files.set(`${root}/usage/session-${createHash("sha256").update(sessionId).digest("hex")}.json`,
		JSON.stringify({ providers: { [provider]: { lastUsed: "b" } } }));
	const view = await h.start("quota", "OmoQuota");
	view.pick(h.cx);
	await flush();
	view.pick(h.cx);
	await flush();
	expect(view.pick(h.cx)).toMatchObject({ provider, name: "b" });
	await h.tick(3000);
	expect(h.commands.filter(c => c.args[0] === "-e")).toHaveLength(1);
	h.files.set(`${root}/usage/snapshot.json`, JSON.stringify({ updatedAt: now }));
	await h.change("usage", "usage\\snapshot.json");
	expect(view.snapshot.updatedAt).toBe(now);
	const calls = h.commands.length;
	await h.change("..", "..\\auth.json");
	expect(h.commands.length).toBe(calls + 1);
});

test("three-second quota checks stay quiet until the focused account changes", async () => {
	const h = host();
	const view = await h.start("quota", "OmoQuota");
	view.render(h.cx);
	await flush();
	const before = h.redraws;
	await h.tick(3000);
	await h.tick(3000);
	expect(h.redraws).toBe(before);
	h.files.set(`${root}/dashboard/hud/t7.json`, JSON.stringify({ updatedAt: now, provider: "p", account: { provider: "p", name: "a" } }));
	await h.tick(3000);
	expect(h.redraws).toBeGreaterThan(before);
	expect(view.pick(h.cx)?.name).toBe("a");
});

test("local app bots use Windows process tools and editor; a remote Mac retains pgrep and open", async () => {
	const h = host();
	const { app, BOTS_FILE } = h.load("bots/bots", "({ app: ADAPTERS.app, BOTS_FILE })");
	const bot = { app: "C:\\Bob's Apps ’& Co\\My Bot.exe" };
	expect((await app.status(bot)).state).toBe("unknown");
	await app.open(bot);
	const remote = { app: "My Bot", machine: "bob-mini" };
	await app.status(remote);
	await app.open(remote);
	const view = h.load("bots/main", "new OmoBots()", { BOTS_FILE });
	view.session = { pick: () => null };
	view.bots = { bots: () => [] };
	const buttons = new Map<string, () => Promise<void>>();
	view.button = (id: string, _icon: unknown, click: () => Promise<void>) => buttons.set(id, click);
	view.list({}, h.cx);
	await buttons.get("bots-edit")?.();
	expect(h.commands.map(c => c.cmd)).toEqual(["tasklist.exe", "powershell.exe", "uname", "/usr/bin/pgrep", "open", "powershell.exe"]);
	expect(h.commands[0]?.args).toContain("IMAGENAME eq My Bot.exe");
	expect(h.commands[1]?.args.at(-1)).toContain(encodeURIComponent(bot.app).replaceAll("'", "%27"));
	const editor = h.commands.at(-1)?.args.at(-1) ?? "";
	expect(editor).toContain("notepad.exe");
	expect(decodeURIComponent(/UnescapeDataString\('([^']+)'\)/.exec(editor)?.[1] ?? "")).toBe(BOTS_FILE());
});

const mapping = { paneId: "t7", workspaceId: "s1", handoffId: "job-7", runner: "omo-runner-01", openedAt: now };

test.each(["", "bob-mini"])("tabs reveal a matching runner once, reading only the launching machine (%s)", async (machine) => {
	const h = host();
	h.space.machine = machine;
	if (machine) {
		h.space.id = h.focus.space = `${machine}/s1`;
		h.pane.terminal = h.focus.terminal = `${machine}/t7`;
	}
	const reads: unknown[][] = [];
	const view = await h.start("tabs", "Tabs", { readTextFile: async (path: string, options?: { on?: string }) => {
		if (!path.endsWith("runner/spaces.json")) return h.api.readTextFile(path);
		reads.push([path, options?.on ?? null]);
		return JSON.stringify([mapping]);
	} });
	for (let i = 0; i < 8; i++) { view.render(h.cx); await flush(); }
	expect(reads).toEqual([[`${machine ? ".omo/agent/omo-mods" : root}/runner/spaces.json`, machine || null]]);
	expect(h.effects).toEqual(["omo", "layout.show"]);
});

test("a runner started without a window is revealed in whichever space shows it", async () => {
	const h = host();
	h.files.set(`${root}/runner/spaces.json`, JSON.stringify([{ ...mapping, workspaceId: "" }]));
	const view = await h.start("tabs", "Tabs");
	for (let i = 0; i < 3; i++) { view.render(h.cx); await flush(); }
	expect(h.effects).toEqual(["omo", "layout.show"]);
});

test("unrelated, obsolete and incomplete SSH mappings never reveal; a late launch can still match", async () => {
	for (const mismatch of [{ workspaceId: "old" }, { paneId: "t8" }, { handoffId: "" }, { openedAt: 1 }, { runner: "" }]) {
		const h = host();
		const path = `${root}/runner/spaces.json`;
		h.files.set(path, JSON.stringify([{ ...mapping, ...mismatch }]));
		const view = await h.start("tabs", "Tabs");
		view.render(h.cx);
		await flush();
		view.render(h.cx);
		expect(h.effects).toEqual([]);
		h.files.set(path, JSON.stringify([mapping]));
		await h.tick(3000);
		view.render(h.cx);
		await flush();
		view.render(h.cx);
		expect(h.effects).toEqual(["omo", "layout.show"]);
	}
});

test("plain SSH stops after one retry; returning to a shell ignores a remaining record", async () => {
	const h = host();
	let reads = 0;
	const view = await h.start("tabs", "Tabs", { readTextFile: (path: string) => {
		if (path.endsWith("runner/spaces.json")) reads++;
		return h.api.readTextFile(path);
	} });
	for (let i = 0; i < 5; i++) { view.render(h.cx); await flush(); await h.tick(3000); }
	expect(reads).toBe(2);
	h.pane.program.key = "shell";
	h.files.set(`${root}/runner/spaces.json`, JSON.stringify([mapping]));
	view.render(h.cx);
	await flush();
	view.render(h.cx);
	expect(h.effects).toEqual([]);
	h.pane.program.key = "omo";
	view.render(h.cx);
	view.render(h.cx);
	expect(h.effects).toEqual(["omo", "layout.show"]);
});

test("a runner mapping read that completes after focus moves cannot open the panel", async () => {
	const h = host();
	const answer = Promise.withResolvers<string>();
	let asked = false;
	const view = await h.start("tabs", "Tabs", { readTextFile: (path: string) => {
		if (!path.endsWith("runner/spaces.json")) return h.api.readTextFile(path);
		asked = true;
		return answer.promise;
	} });
	view.render(h.cx);
	expect(asked).toBe(true);
	h.focus.terminal = "t8";
	answer.resolve(JSON.stringify([mapping]));
	await flush();
	view.render(h.cx);
	expect(h.effects).toEqual([]);
});
