import { afterEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { runInNewContext } from "node:vm";
import { panelSource } from "./herdr-panel-source.ts";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

const SESSION = "9ad8f311-907b-49b7-abe2-47aad8cb29e7";
const AT = Date.parse("2026-12-25T21:08:30.000Z");
const at = (seconds: number) => new Date(AT + seconds * 1000).toISOString();
const PROBE = runInNewContext(`${panelSource("omo-runners/main.js")}\nclaudeProbe`, { View: class {} }) as string;

type Row = Record<string, unknown>;
const reply = (id: string, seconds: number, content: Row, cacheRead: number): Row => ({ type: "assistant", timestamp: at(seconds), effort: "high",
	message: { id, model: "claude-opus-5-6", content: [content], usage: { input_tokens: 10, cache_read_input_tokens: cacheRead, cache_creation_input_tokens: 90, output_tokens: 5 } } });
const result = (id: string, seconds: number, toolUseResult: unknown): Row => ({ type: "user", timestamp: at(seconds), toolUseResult, message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: "ok" }] } });
const ended = (id: string, seconds: number, status: string): Row => ({ type: "queue-operation", operation: "enqueue", timestamp: at(seconds),
	content: `<task-notification>\n<task-id>${id}</task-id>\n<status>${status}</status>\n<summary>Background command "x" ${status}</summary>\n</task-notification>` });

/** A Claude configuration folder with one open session, written the way Claude Code 2.1.358 writes it. */
function claudeHome(rows: Row[], files: Record<string, unknown> = {}) {
	const root = mkdtempSync(join(tmpdir(), "herdr-claude-"));
	dirs.push(root);
	const cwd = join(root, "work");
	mkdirSync(cwd);
	const project = `config/projects/${cwd.replace(/[^a-zA-Z0-9]/g, "-")}/${SESSION}`;
	const write = (path: string, value: unknown) => {
		mkdirSync(dirname(join(root, path)), { recursive: true });
		writeFileSync(join(root, path), typeof value === "string" ? value : Array.isArray(value) ? value.map((row) => `${JSON.stringify(row)}\n`).join("") : JSON.stringify(value));
		if (path.endsWith("/start.json")) utimesSync(join(root, path), AT / 1000, AT / 1000);
	};
	write("config/sessions/42.json", { pid: 42, sessionId: SESSION, cwd, status: "busy", version: "2.1.358", startedAt: AT, name: "work-1" });
	write(`${project}.jsonl`, rows);
	for (const [path, value] of Object.entries(files)) write(path.replace("$PROJECT", project), value);
	const read = (view: string, previous?: string, extra: Row = {}) => {
		const run = Bun.spawnSync([process.execPath, "-e", PROBE, "--", JSON.stringify({ pids: [7, 42], view, previous, ...extra })], { env: { ...process.env, CLAUDE_CONFIG_DIR: join(root, "config") } });
		expect(run.stderr.toString()).toBe("");
		return JSON.parse(run.stdout.toString());
	};
	return { cwd, read, write };
}

test("the HUD counts a request once, sizes the context from Claude's own catalog and re-reads only what changed", () => {
	const home = claudeHome([
		{ type: "permission-mode", permissionMode: "auto" },
		reply("m1", 1, { type: "text", text: "a" }, 100),
		reply("m1", 1, { type: "tool_use", id: "t1", name: "Bash", input: {} }, 100),
		{ type: "cost-state", totalCostUSD: 1.5 },
		{ type: "ai-title", aiTitle: "Fix the login" },
		reply("m2", 9, { type: "text", text: "b" }, 900),
		{ ...reply("side", 10, { type: "text", text: "helper" }, 5_000), isSidechain: true },
	], {
		"config/cache/model-catalog/x-cc.json": { fetchedAt: 1, catalog: { config: { models: [{ id: "claude-opus-5-6", name: "Opus 5.6", runtime: { max_input_tokens: 200_000 }, thinking: { effort_options: [{ id: "high" }] } }] } } },
		[`config/tasks/${SESSION}/2.json`]: { id: "2", subject: "Add tests", activeForm: "Adding tests", status: "in_progress" },
		[`config/tasks/${SESSION}/10.json`]: { id: "10", subject: "Ship", status: "pending" },
	});
	const first = home.read("hud");
	expect(first.session).toMatchObject({ sessionId: SESSION, cwd: home.cwd, status: "busy" });
	expect(first.hud).toMatchObject({
		title: "Fix the login", mode: "auto", model: "claude-opus-5-6", modelName: "Opus 5.6", effort: "high", cost: 1.5, costFresh: false,
		context: { tokens: 1005, window: 200_000 }, totals: { requests: 2, input: 20, output: 10, cacheRead: 1000, cacheWrite: 180, latestCacheHitRate: 90 },
		tasks: [{ content: "Adding tests", status: "in_progress" }, { content: "Ship", status: "pending" }],
	});
	expect(home.read("hud", first.stamp)).toEqual({ stamp: first.stamp });
	home.write(`config/tasks/${SESSION}/10.json`, { id: "10", subject: "Ship", status: "completed" });
	expect(home.read("hud", first.stamp).hud.tasks[1].status).toBe("completed");
});

const said = (seconds: number, name: string, args: string, out: string): Row[] => [`<command-name>${name}</command-name><command-args>${args}</command-args>`, `<local-command-stdout>${out}</local-command-stdout>`]
	.map((content) => ({ type: "user", timestamp: at(seconds), message: { role: "user", content } }));
const CATALOG = { "config/cache/model-catalog/x-cc.json": { fetchedAt: 1, catalog: { config: { models: ["Opus", "Sonnet"].map((family) => ({
	id: `claude-${family.toLowerCase()}-5-6`, name: `${family} 5.6`, short_name: family, runtime: { max_input_tokens: 1_000_000 }, thinking: { effort_options: [{ id: "medium" }, { id: "high" }] } })) } } },
	"config/settings.json": { model: "opus", effortLevel: "medium", modelSettings: { "claude-opus-5-6": { effortLevel: "high" } } } };

test("model and effort are the ones in use before the first reply and after each change", () => {
	const fresh = claudeHome([], CATALOG);
	expect(fresh.read("hud").hud).toMatchObject({ model: "claude-opus-5-6", modelName: "Opus 5.6", effort: "high" });
	expect(fresh.read("hud", undefined, { argv: ["claude", "--model", "sonnet", "--effort=low"] }).hud).toMatchObject({ model: "claude-sonnet-5-6", effort: "low" });
	const changed = claudeHome([reply("m1", 1, { type: "text", text: "a" }, 1), ...said(2, "/model", "claude-sonnet-5-6", "Set model to \u001b[1mSonnet 5.6\u001b[22m and saved as your default for new sessions")], CATALOG);
	expect(changed.read("hud").hud).toMatchObject({ model: "claude-sonnet-5-6", effort: "medium" });
	const last = claudeHome([reply("m1", 1, { type: "text", text: "a" }, 1), ...said(3, "/effort", "medium", "Set effort level to medium (saved as your default for new sessions): Balanced")], CATALOG).read("hud");
	expect(last.hud).toMatchObject({ model: "claude-opus-5-6", effort: "medium" });
	expect(last.said).toMatchObject([{ name: "/effort", args: "medium" }]);
});

test("a goal follows Claude's own notices and disappears when it is cleared", () => {
	const rows = [...said(1, "/goal", "ship it", "Goal set: ship it"), { type: "system", subtype: "informational", timestamp: at(2), content: "Goal paused · usage limit reached" }];
	expect(claudeHome(rows).read("hud").hud.goal).toMatchObject({ objective: "ship it", status: "paused", startedAt: AT + 1000 });
	expect(claudeHome([...rows, ...said(3, "/goal", "clear", "Goal cleared: ship it")]).read("hud").hud.goal).toBeNull();
});

test("teams, orchestrations and runner jobs come from the run folders claude-mods writes", () => {
	const mods = "config/skills/mods", run = "work/.claude/mods/orchestrations/login";
	const { work } = claudeHome([], {
		[`${mods}/.claude-plugin/plugin.json`]: { name: "mods" }, [`${mods}/skills/swarm/SKILL.md`]: "x", [`${mods}/skills/orchestrations/SKILL.md`]: "x",
		"work/.claude/mods/swarm/dates/plan.json": { goal: "Parse dates", units: [{ id: "parse", goal: "Parser" }, { id: "print", goal: "Printer" }] }, "work/.claude/mods/swarm/dates/start.json": {},
		"$PROJECT/subagents/agent-w1.jsonl": [{ type: "user", timestamp: at(60), message: { role: "user", content: "TASK: Parser\n\nSteps" } }],
		[`${run}/api/brief.md`]: "b", [`${run}/api/launch.json`]: { where: "local", model: "haiku" },
		[`${run}/ui/brief.md`]: "b", [`${run}/ui/launch.json`]: { where: "runner", machine: "r1", model: "haiku", remoteDir: "/r/ui", startedAt: at(1) }, [`${run}/ui/report.md`]: "STATUS: failed\nno tests",
	}).read("agents");
	expect(work.commands).toEqual({ team: "/mods:swarm", orchestrate: "/mods:orchestrations" });
	expect(work.dags.map((d: Row) => `${d.kind} ${d.name} ${d.state}`).sort()).toEqual(["orchestration login failed", "team Parse dates running"]);
	expect(work.dags.find((d: Row) => d.kind === "team").nodes).toMatchObject([{ id: "parse", state: "running", taskId: "w1" }, { id: "print", state: "queued" }]);
	expect(work.agents).toMatchObject([{ id: "w1", dagNodeId: "parse" }]);
	expect(work.runners).toMatchObject([{ job: "ui", run: "login", host: "r1", live: false, failed: true }]);
});

test("agents and background commands end by Claude's own record, and work of an earlier process is not running", () => {
	const call = (id: string, name: string, input: Row, seconds: number) => reply(`m-${id}`, seconds, { type: "tool_use", id, name, input }, 0);
	const home = claudeHome([
		call("old", "Bash", { command: "sleep 9", run_in_background: true }, -60), result("old", -59, { backgroundTaskId: "b-old" }),
		call("run", "Agent", { description: "Scan repo", subagent_type: "Explore" }, 1), result("run", 2, { isAsync: true, status: "async_launched", agentId: "a1" }),
		call("bad", "Bash", { command: "false", description: "Check" }, 3), result("bad", 4, { backgroundTaskId: "b-bad" }), ended("b-bad", 5, "failed"),
		call("mon", "Bash", { command: "tail", description: "Watch log" }, 6), result("mon", 7, { backgroundTaskId: "b-live" }),
	], {
		"$PROJECT/subagents/agent-a1.meta.json": { agentType: "Explore", description: "Scan repo", toolUseId: "run", spawnDepth: 1 },
		"$PROJECT/subagents/agent-a1.jsonl": [{ type: "user", timestamp: at(2), message: { content: "go" } }, reply("s1", 3, { type: "tool_use", id: "x", name: "Read", input: { file_path: "/a.ts" } }, 0)],
	});
	const { work } = home.read("agents");
	expect(work.agents).toMatchObject([{ id: "a1", name: "Scan repo", agent: "Explore", state: "running", endedAt: null, activity: "Read · /a.ts", tokens: 105 }]);
	expect(work.jobs.map((job: Row) => [job.id, job.description, job.state])).toEqual([["b-live", "Watch log", "running"], ["b-bad", "Check", "failed"], ["b-old", "sleep 9", "interrupted"]]);
	home.write("$PROJECT/subagents/agent-a1.meta.json".replace("$PROJECT", `config/projects/${home.cwd.replace(/[^a-zA-Z0-9]/g, "-")}/${SESSION}`), { description: "Scan repo", toolUseId: "run", finished: true });
	expect(home.read("agents").work.agents[0].state).toBe("done");
});

test("plugins list what the session loaded, and no MCP argument, header, variable or URL path leaves the machine", () => {
	const home = claudeHome([
		{ type: "attachment", attachment: { type: "skill_listing", isInitial: true, names: ["mine", "tool:go"], content: "- mine: Mine\n- tool:go: Goes" } },
		{ type: "attachment", attachment: { type: "deferred_tools_delta", addedNames: ["mcp__files__read"], failedMcpServers: [{ name: "web", error: "timed out" }] } },
	], {
		"config/.claude.json": { mcpServers: {
			files: { command: "/usr/bin/npx", args: ["--key", "SECRET-ARG"], env: { TOKEN: "SECRET-ENV" } },
			web: { type: "http", url: "https://user:SECRET-USER@host.test/SECRET-PATH?k=SECRET-QUERY", headers: { Authorization: "SECRET-HEADER" } },
		} },
		"config/skills/mine/SKILL.md": "---\nname: mine\ndescription: My skill\n---\nbody",
		"config/skills/typed/SKILL.md": "---\ndescription: Only typed\ndisable-model-invocation: true\n---\n",
		"config/skills/unused/SKILL.md": "---\ndescription: Not loaded\n---\n",
		"config/settings.json": { enabledPlugins: { "tool@shop": true, "off@shop": false } },
		"config/plugins/installed_plugins.json": { plugins: { "tool@shop": [{ scope: "user", installPath: "/nowhere/tool", version: "1.0" }], "off@shop": [{ scope: "user", installPath: "/nowhere/off", version: "2.0" }] } },
	});
	const snapshot = home.read("plugins");
	expect(JSON.stringify(snapshot)).not.toContain("SECRET");
	expect(snapshot.plugins.skills).toMatchObject([{ name: "mine", description: "My skill", source: "User" }, { name: "tool:go", description: "Goes", path: null, source: "Plugin · tool" }, { name: "typed", description: "Only typed" }]);
	expect(snapshot.plugins.mcp).toMatchObject([{ name: "files", target: "npx", status: "connected" }, { name: "web", target: "host.test", status: "failed", error: "timed out" }]);
	home.write("config/.claude.json", { mcpServers: { added: { command: "/bin/new" } } });
	expect(home.read("plugins", snapshot.stamp).plugins.mcp.map((server: Row) => server.name)).toContain("added");
	expect(snapshot.plugins.plugins.map((p: Row) => [p.name, p.enabled])).toEqual([["tool", true], ["off", false]]);
});

type Pane = { pane: string; terminal: string; tab: string; app?: string; program?: { key: string }; status?: string };
const CLAUDE: Pane = { pane: "p-claude", terminal: "t-claude", tab: "tab", program: { key: "claude" } };
const OMO: Pane = { pane: "p-omo", terminal: "t-omo", tab: "tab", app: "omo", program: { key: "omo" } };
const SHELL: Pane = { pane: "p-sh", terminal: "t-sh", tab: "tab", program: { key: "zsh" } };

/** Draws a real panel against a stand-in Herdr whose focused pane, processes and snapshot the test sets. */
function panel(mod: string, name: string, active: string, snapshot: Row) {
	const drawn: string[] = [];
	const clicks = new Map<string, (e: unknown, cx: unknown) => void>();
	const state = { panes: [CLAUDE], focus: CLAUDE, snapshot };
	const probes: { pids: number[]; view: string }[] = [];
	const work: Promise<unknown>[] = [];
	const copied: string[] = [];
	type Node = { id: string; click?: (e: unknown, cx: unknown) => void; children: unknown[] };
	const nodes = new WeakMap<object, Node>();
	const element = (text?: string): object => {
		const node: Node = { id: "", children: typeof text === "string" ? [text] : [] };
		const chain: object = new Proxy(() => {}, { get: (_, key) => key === "then" ? undefined : (...args: unknown[]) => {
			if (key === "id") node.id = String(args[0]);
			if (key === "on_click") node.click = args[0] as Node["click"];
			if (key === "when" && args[0] && typeof args[1] === "function") args[1](chain);
			if (key === "child") node.children.push(args[0]);
			if (key === "children") node.children.push(...(args[0] as unknown[]));
			return chain;
		} });
		nodes.set(chain, node);
		return chain;
	};
	const collect = (item: unknown) => {
		if (typeof item === "string") drawn.push(item);
		const node = typeof item === "function" ? nodes.get(item) : undefined;
		if (!node) return;
		if (node.click) clicks.set(node.id, node.click);
		node.children.forEach(collect);
	};
	const input = { new: () => ({ on() {}, value: () => "", set_value() {} }) };
	const store = new Map<string, string>();
	const View = runInNewContext(`${panelSource(`${mod}/main.js`)}\n${name}`, {
		View: class {}, div: () => element(), svg: () => element(), image: () => element(), v_flex: () => element(), h_flex: () => element(), Input: { new: () => element() }, Textarea: { new: () => element() },
		InputState: input, TextareaState: input, TextView: { html: (_: string, text: string) => element(text), markdown: (_: string, text: string) => element(text) },
		theme: () => new Proxy({}, { get: () => "#111111" }), settings: () => ({}), window: () => ({ visible: true, platform: "macos" }), props: () => ({}),
		home: () => "/home/me", appHome: () => "/home/me/app", machines: () => [], nextCommand: () => new Promise(() => {}), watchFolder: () => new Promise(() => {}),
		layout: () => ({ children: [{ id: "panel", hidden: false, children: [{ id: "panel-body", active }] }] }),
		focused: () => ({ space: "s", tab: "tab", pane: state.focus.pane, terminal: state.focus.terminal }), panes: () => state.panes,
		terminals: () => state.panes.map((p) => ({ address: p.terminal, pid: 41, foreground: { pid: 42, argv: [p.program?.key] }, report: p.app ? { app: p.app } : undefined })),
		readTextFile: async () => { throw new Error("ENOENT"); }, run() {}, console,
		exec: async (_: string, args: string[]) => {
			if (!args.includes(PROBE)) return { code: 1, stdout: "", stderr: "" };
			probes.push(JSON.parse(args.at(-1) ?? "{}"));
			return { code: 0, stdout: JSON.stringify(state.snapshot), stderr: "" };
		},
		localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); } },
	}) as new () => { init(props: unknown, cx: unknown): void; render(cx: unknown): unknown };
	const view = new View();
	const cx: Row = { notify() {}, sleep: () => new Promise(() => {}), timer: { every() {}, after() {} }, write_to_clipboard: (text: string) => copied.push(text), stop_propagation() {} };
	view.init({}, { ...cx, spawn() {} });
	cx.spawn = (fn: (cx: unknown) => Promise<unknown>) => { work.push(fn(cx)); };
	const draw = async () => {
		view.render(cx);
		await Promise.all(work.splice(0));
		drawn.length = 0;
		clicks.clear();
		collect(view.render(cx));
		return drawn.join("\n");
	};
	return { state, probes, clicks, copied, cx, draw };
}

const session = { sessionId: SESSION, cwd: "/home/me/work", status: "idle", version: "2.1.358", startedAt: AT };
const HUD = { stamp: "1", session, hud: { title: "Fix the login", tasks: [], model: "claude-opus-5-6", modelName: "Opus 5.6", effort: "high", models: [], goal: null, progressAt: AT, mode: "auto", cost: 1.5, costFresh: true, lastAt: AT, branch: "main", host: "mac",
	context: { tokens: 50_000, window: 200_000 }, totals: { requests: 3, input: 1, output: 2, cacheRead: 3, cacheWrite: 4, latestCacheHitRate: 90 } } };

test("the HUD shows the focused Claude session and leaves OmO panes to the OmO view", async () => {
	const h = panel("omo-session", "OmoSession", "omo", HUD);
	const claude = await h.draw();
	for (const text of ["Claude Code", "Fix the login", "Opus 5.6", "· high", "25%", "2.1.358", "$1.50"]) expect(claude).toContain(text);
	expect(claude).not.toContain("omo://");
	expect(h.probes[0]).toMatchObject({ pids: [42, 41], view: "hud" });

	h.state.panes = [CLAUDE, OMO];
	h.state.focus = OMO;
	const omo = await h.draw();
	expect(omo).toContain("OmO");
	expect(omo).not.toContain("Fix the login");
	h.state.focus = SHELL;
	h.state.panes = [SHELL, CLAUDE];
	expect(await h.draw()).toContain("Fix the login");
	h.state.panes = [SHELL, CLAUDE, OMO];
	expect(await h.draw()).not.toContain("Fix the login");
});

test("a Claude that waits for folder trust says so instead of showing another session", async () => {
	const h = panel("omo-session", "OmoSession", "omo", { session: null });
	expect(await h.draw()).toContain("trust this folder");
});

test("team and orchestration commands can come from separate enabled plugins", () => {
	const home = claudeHome([], {
		"config/skills/one/.claude-plugin/plugin.json": { name: "one" },
		"config/skills/one/skills/swarm/SKILL.md": "x",
		"config/skills/two/.claude-plugin/plugin.json": { name: "two" },
		"config/skills/two/skills/orchestrations/SKILL.md": "x",
	});
	expect(home.read("agents").work.commands).toEqual({ team: "/one:swarm", orchestrate: "/two:orchestrations" });
});

test("All machines notices changes to MCP servers in CLAUDE_CONFIG_DIR", () => {
	const home = claudeHome([]);
	const before = home.read("inventory");
	home.write("config/.claude.json", { mcpServers: { added: { command: "/bin/new" } } });
	const after = home.read("inventory", before.stamp);
	expect(after.plugins.mcp.map((item: Row) => item.name)).toContain("added");
	expect(home.read("inventory", after.stamp)).toEqual({ stamp: after.stamp });
});
