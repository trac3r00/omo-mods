import type { ExtensionUIContext } from "@code-yeongyu/senpi";
import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { applyMcpRequest, McpQueue, parseMcpRequest } from "../src/modules/dashboard/mcp.ts";
import { applyAgentRequest, parseAgentRequest, type AgentRequestDeps } from "../src/modules/dashboard/agent-requests.ts";
import { routeTaskWidget } from "../src/modules/dashboard/task-widget.ts";
import { footerMode } from "../src/modules/dashboard/footer.ts";
import { PanelRequests } from "../src/modules/dashboard/requests.ts";
import { showAgentPane } from "../src/modules/dashboard/agents.ts";
import { nativeAgentTabs } from "../src/modules/dashboard/monitor-tab.ts";
import { pruneStaleDashboardData } from "../src/modules/dashboard/teardown.ts";
import { taskFromRecord } from "../src/modules/activity/collect.ts";
import { Herdr } from "../src/shared/herdr.ts";
import { agentPaneCommand, readSlots } from "../src/modules/dashboard/config.ts";

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });
function box(): string {
	const root = mkdtempSync(join(tmpdir(), "dashboard-actions-"));
	roots.push(root);
	return root;
}

test("MCP add preserves unrelated config, backs up exact bytes and reloads only after the receipt", async () => {
	const root = box();
	const path = join(root, "mcp.json");
	const before = '{\n\t"settings": {"nativeToolSearch": true},\n\t"mcpServers": {"retained": {"command": "retained"}}\n}\n';
	writeFileSync(path, before);
	const reloaded = Promise.withResolvers<void>();
	const channel = new PanelRequests(root, "p", async () => applyMcpRequest(parseMcpRequest({ op: "add", name: "added", config: { command: "server", args: ["arg"], env: { TOKEN: "config-secret" } } }), {
		agentDir: root, isIdle: () => true,
		requestReload: async () => {
			await channel.stop(); // Mirrors shutdown; must not deadlock behind its own drain.
			expect(JSON.parse(readFileSync(join(root, "dashboard/requests/p.result.json"), "utf8"))).toMatchObject({ id: "add", ok: true });
			reloaded.resolve();
		},
	}, ["retained"], 1234), { watch: () => ({ close() {}, on() {} }), interval: () => () => {} });
	try {
		await channel.drain();
		writeFileSync(join(channel.dir, "add.json"), '{"id":"add"}');
		await channel.drain();
		await reloaded.promise;
		expect(readFileSync(`${path}.bak-1234`, "utf8")).toBe(before);
		const config = JSON.parse(readFileSync(path, "utf8"));
		expect(config).toEqual({ settings: { nativeToolSearch: true }, mcpServers: { retained: { command: "retained" }, added: { type: "stdio", command: "server", args: ["arg"], env: { TOKEN: "config-secret" } } } });
		expect(readFileSync(path, "utf8")).toContain('\n\t"settings"');
		expect(readFileSync(join(root, "dashboard/requests/p.result.json"), "utf8")).not.toContain("config-secret");
		expect(readdirSync(root).filter((name) => name.endsWith(".tmp"))).toEqual([]);
	} finally { await channel.stop(); }
});

test("MCP remove touches only the named user entry and reconnect uses the engine reload", async () => {
	const root = box();
	const path = join(root, "mcp.json");
	writeFileSync(path, JSON.stringify({ extra: 1, mcpServers: { a: { command: "a" }, b: { url: "https://example.test" } } }));
	let reloads = 0;
	const ctx = { agentDir: root, isIdle: () => true, requestReload: async () => { reloads++; } };
	const reload = await applyMcpRequest({ action: "mcp", op: "remove", name: "a" }, ctx, ["a", "b"], 1);
	await reload();
	expect(JSON.parse(readFileSync(path, "utf8"))).toEqual({ extra: 1, mcpServers: { b: { url: "https://example.test" } } });
	await (await applyMcpRequest({ action: "mcp", op: "reconnect", name: "b" }, ctx, ["b"]))();
	await expect(applyMcpRequest({ action: "mcp", op: "remove", name: "extension" }, ctx, ["extension"])).rejects.toThrow("not the user's");
	await expect(applyMcpRequest({ action: "mcp", op: "reconnect", name: "missing" }, ctx, [])).rejects.toThrow("Unknown");
	await expect(applyMcpRequest({ action: "mcp", op: "remove", name: "b" }, { ...ctx, isIdle: () => false }, ["b"])).rejects.toThrow("idle");
	expect(reloads).toBe(2);
});

test("MCP changes asked for mid-turn wait for idle, apply in order with the latest per server, then reload once", async () => {
	const root = box();
	const path = join(root, "mcp.json");
	writeFileSync(path, JSON.stringify({ mcpServers: { a: { command: "a" }, b: { command: "b" } } }));
	let reloads = 0;
	let idle = false;
	const ctx = { agentDir: root, isIdle: () => idle, requestReload: async () => { reloads++; } };
	const queue = new McpQueue();
	queue.add({ action: "mcp", op: "reconnect", name: "a" }, "r1");
	queue.add({ action: "mcp", op: "remove", name: "b" }, "r2");
	queue.add({ action: "mcp", op: "remove", name: "a" }, "r3"); // replaces the reconnect of a
	const apply = (request: Parameters<typeof applyMcpRequest>[0], index: number) => applyMcpRequest(request, ctx, ["a", "b"], 1 + index);
	expect(await queue.flush(ctx, apply)).toEqual([]);
	expect(JSON.parse(readFileSync(path, "utf8")).mcpServers).toEqual({ a: { command: "a" }, b: { command: "b" } });
	idle = true;
	expect(await queue.flush(ctx, apply)).toEqual([{ id: "r3", ok: true }, { id: "r2", ok: true }]);
	expect(JSON.parse(readFileSync(path, "utf8")).mcpServers).toEqual({});
	expect(reloads).toBe(1);
	expect(await queue.flush(ctx, apply)).toEqual([]);
	expect(reloads).toBe(1);
});

test("every answer to a queued MCP change stays readable by request id, including one replaced by a newer change", async () => {
	const root = box();
	const channel = new PanelRequests(root, "p", async () => undefined, { watch: () => ({ close() {}, on() {} }), interval: () => () => {} });
	try {
		const queue = new McpQueue();
		expect(queue.add({ action: "mcp", op: "reconnect", name: "a" }, "first")).toBeUndefined();
		const replaced = queue.add({ action: "mcp", op: "remove", name: "a" }, "second");
		expect(replaced).toBe("first");
		channel.report({ id: replaced as string, ok: false, error: "replaced by a newer change to a" });
		for (const outcome of [{ id: "second", ok: true }, { id: "third", ok: true }, { id: "fourth", ok: false, error: "Unknown MCP server" }]) channel.report(outcome);
		const written = JSON.parse(readFileSync(join(root, "dashboard/requests/p.result.json"), "utf8"));
		expect(written).toMatchObject({ id: "fourth", ok: false });
		// The panel looks a request id up in `recent` too, so the earlier answers are not lost to the last write.
		expect(written.recent.map((r: { id: string; ok: boolean }) => [r.id, r.ok])).toEqual([["first", false], ["second", true], ["third", true], ["fourth", false]]);
	} finally { await channel.stop(); }
	// The session reloads after a queued change: the new channel keeps the answers written before it.
	const reloaded = new PanelRequests(root, "p", async () => undefined, { watch: () => ({ close() {}, on() {} }), interval: () => () => {} });
	try {
		reloaded.report({ id: "fifth", ok: true });
		const after = JSON.parse(readFileSync(join(root, "dashboard/requests/p.result.json"), "utf8"));
		expect(after.recent.map((r: { id: string }) => r.id)).toEqual(["first", "second", "third", "fourth", "fifth"]);
	} finally { await reloaded.stop(); }
});

test("queued MCP answers published by the retiring channel after a reload survive the new channel's next answer", async () => {
	const root = box();
	writeFileSync(join(root, "mcp.json"), JSON.stringify({ mcpServers: { a: { command: "a" }, b: { command: "b" } } }));
	const queue = new McpQueue();
	const schedule = { watch: () => ({ close() {}, on() {} }), interval: () => () => {} };
	// As the dashboard does: MCP changes are queued during a turn, anything else is answered at once.
	const handle = async (raw: unknown) => {
		const request = raw as { id: string; action: string; op?: string; name?: string };
		if (request.action !== "mcp") return undefined;
		queue.add(parseMcpRequest(request as unknown as Record<string, unknown>), request.id);
		return { data: { queued: true } };
	};
	const retiring = new PanelRequests(root, "p", handle, schedule);
	let replacement: PanelRequests | undefined;
	try {
		for (const name of ["a", "b"]) writeFileSync(join(retiring.dir, `${name}.json`), JSON.stringify({ id: name, action: "mcp", op: "reconnect", name }));
		await retiring.drain();
		// The reload stops the old channel and starts the new one before the queue returns its outcomes.
		const ctx = { agentDir: root, isIdle: () => true, requestReload: async () => {
			await retiring.stop();
			replacement = new PanelRequests(root, "p", handle, schedule);
			await replacement.drain();
		} };
		const outcomes = await queue.flush(ctx, (request, index) => applyMcpRequest(request, ctx, ["a", "b"], 1 + index));
		for (const outcome of outcomes) retiring.report(outcome);
		writeFileSync(join((replacement as PanelRequests).dir, "next.json"), JSON.stringify({ id: "next", action: "paste" }));
		await (replacement as PanelRequests).drain();
		const written = JSON.parse(readFileSync(join(root, "dashboard/requests/p.result.json"), "utf8"));
		expect(written.id).toBe("next");
		// What the Plugins panel looks up for each pending id: an answer that is not the queued receipt.
		const final = (id: string) => [written, ...written.recent].find((r: { id: string; data?: { queued?: boolean } }) => r.id === id && !r.data?.queued);
		expect(final("a")).toMatchObject({ ok: true });
		expect(final("b")).toMatchObject({ ok: true });
	} finally {
		await retiring.stop();
		await replacement?.stop();
	}
});

test("a reload veto keeps queued MCP changes; a failing one gets its own failed answer while the rest still apply", async () => {
	const root = box();
	const path = join(root, "mcp.json");
	writeFileSync(path, JSON.stringify({ mcpServers: { a: { command: "a" } } }));
	let reloads = 0;
	let vetoed = true;
	const ctx = { agentDir: root, isIdle: () => true, checkReloadVeto: async () => ({ cancelled: vetoed }), requestReload: async () => { reloads++; } };
	const queue = new McpQueue();
	queue.add({ action: "mcp", op: "reconnect", name: "missing" }, "bad");
	queue.add({ action: "mcp", op: "remove", name: "a" }, "good");
	const apply = (request: Parameters<typeof applyMcpRequest>[0], index: number) => applyMcpRequest(request, { ...ctx, checkReloadVeto: undefined }, ["a"], 1 + index);
	expect(await queue.flush(ctx, apply)).toEqual([]);
	expect(reloads).toBe(0);
	vetoed = false;
	expect(await queue.flush(ctx, apply)).toEqual([{ id: "good", ok: true }, { id: "bad", ok: false, error: "Unknown MCP server" }]);
	expect(JSON.parse(readFileSync(path, "utf8")).mcpServers).toEqual({});
	expect(reloads).toBe(1);
});

test.each([
	{ op: "add", name: "ok", config: { type: "http", url: "file:///secret" } },
	{ op: "add", name: "ok", config: { command: "x", env: { TOKEN: 1 } } },
	{ op: "add", name: "ok", config: { command: "x", args: [2] } },
	{ op: "add", name: "ok", config: { command: "x", type: "http", url: "https://example.test" } },
	{ op: "add", name: "__proto__", config: { command: "x" } },
	{ op: "add", name: "x", config: { command: "x", unexpected: true } },
	{ op: "remove", name: "../other" }, { op: "invalid", name: "x" },
])("MCP rejects malformed boundary request %#", (raw) => { expect(() => parseMcpRequest(raw)).toThrow(); });

test.each(["http", "sse"])("MCP accepts %s without publishing connection credentials", (type) => {
	expect(parseMcpRequest({ op: "add", name: "remote", config: { type, url: "https://example.test/private", headers: { Authorization: "secret" } } })).toEqual({ action: "mcp", op: "add", name: "remote", config: { type, url: "https://example.test/private", headers: { Authorization: "secret" } } });
});

test("panel launch uses the native background task only for the requested parent", async () => {
	const calls: unknown[] = [];
	const deps: AgentRequestDeps = {
		ownerSessionId: "parent", task: () => undefined,
		open: async () => {}, viaSession: async () => {},
		executeTool: async (name, params) => { calls.push({ name, params }); return { content: [] }; },
	};
	const request = parseAgentRequest({ op: "spawn", text: " Inspect this diff ", sessionId: "parent" });
	await expect(applyAgentRequest(request, { ...deps, ownerSessionId: "other" })).rejects.toThrow();
	expect(() => parseAgentRequest({ op: "spawn", text: " ", sessionId: "parent" })).toThrow();
	expect(() => parseAgentRequest({ op: "spawn", text: "work" })).toThrow();
	await applyAgentRequest(request, deps);
	expect(calls).toEqual([{ name: "task", params: { category: "unspecified-low", prompt: "Inspect this diff", task_summary: "Inspect this diff", run_in_background: true } }]);
	await expect(applyAgentRequest(request, { ...deps, executeTool: async () => ({ content: [], isError: true }) })).rejects.toThrow();
});

test("agent actions deliver to the live epoch, relay finished work and cancel only the owned live run", async () => {
	const sent: unknown[] = [];
	const opened: string[] = [];
	const resumed: string[] = [];
	const cancelled: unknown[] = [];
	let live = true;
	const deps: AgentRequestDeps = {
		ownerSessionId: "owner",
		task: (id) => id === "st_owned" ? { name: "worker", live, runEpoch: 7 } : undefined,
		open: async (id) => { opened.push(id); },
		viaSession: async (text) => { resumed.push(text); },
		sender: { send: async (ref, text, owner) => { sent.push({ ref, text, owner }); } },
		host: { cancel: async (ref, owner) => { cancelled.push({ ref, owner }); return { ref, cancelled: true, phase: "cancelled" }; } },
		now: () => 100,
	};
	await applyAgentRequest(parseAgentRequest({ op: "open", taskId: "st_owned" }), deps);
	await applyAgentRequest(parseAgentRequest({ op: "message", taskId: "st_owned", text: "exact message" }), deps);
	await applyAgentRequest(parseAgentRequest({ op: "cancel", taskId: "st_owned" }), deps);
	expect(opened).toEqual(["st_owned"]);
	expect(sent).toEqual([{ ref: { kind: "agent", id: "st_owned", run_epoch: 7 }, text: "exact message", owner: { ownerSessionId: "owner" } }]);
	expect(cancelled).toEqual([{ ref: { kind: "agent", id: "st_owned", run_epoch: 7 }, owner: { ownerSessionId: "owner" } }]);
	live = false;
	await applyAgentRequest(parseAgentRequest({ op: "message", taskId: "st_owned", text: "resume message" }), deps);
	expect(resumed).toHaveLength(1);
	expect(resumed[0]).toContain("st_owned");
	expect(resumed[0]).toContain("resume message");
	await expect(applyAgentRequest({ action: "agent", op: "cancel", taskId: "st_owned" }, deps)).rejects.toThrow("not running");
	await expect(applyAgentRequest({ action: "agent", op: "open", taskId: "foreign" }, deps)).rejects.toThrow("not owned");
	live = true;
	await expect(applyAgentRequest({ action: "agent", op: "cancel", taskId: "st_owned" }, { ...deps, host: undefined })).rejects.toThrow("does not expose");
	expect(() => parseAgentRequest({ op: "message", taskId: "../foreign", text: "x" })).toThrow();
	expect(() => parseAgentRequest({ op: "message", taskId: "st_owned", text: " " })).toThrow();
});

test("native task and DAG widgets stay cleared behind app panels and restore latest content on opt-out or disposal", () => {
	const visible = new Map<string, unknown>();
	const ui: Pick<ExtensionUIContext, "setWidget"> = { setWidget: (key: string, content: unknown) => { visible.set(key, content); } };
	const original = ui.setWidget;
	const route = routeTaskWidget(ui);
	try {
		ui.setWidget("omo-task", ["initial"], { placement: "belowEditor" });
		route.setHidden(footerMode({ subagentPane: true, maxAgentPanes: 6, mouse: false }, true) === "hidden");
		ui.setWidget("omo-task", ["live team agents"]);
		ui.setWidget("omo-dag", ["live DAG"]);
		ui.setWidget("todo-sidebar", ["todo list"]);
		ui.setWidget("unrelated", ["keep"]);
		expect([...visible]).toEqual([["omo-task", undefined], ["omo-dag", undefined], ["todo-sidebar", undefined], ["unrelated", ["keep"]]]);
		route.setHidden(footerMode({ subagentPane: true, maxAgentPanes: 6, mouse: false, footer: "native" }, true) === "hidden");
		expect(visible.get("omo-task")).toEqual(["live team agents"]);
		expect(visible.get("omo-dag")).toEqual(["live DAG"]);
		route.setHidden(true);
		ui.setWidget("omo-task", ["latest"]);
		ui.setWidget("omo-dag", undefined);
		route.dispose();
		expect(ui.setWidget).toBe(original);
		expect(visible.get("omo-task")).toEqual(["latest"]);
		expect(visible.get("omo-dag")).toBeUndefined();
	} finally { route.dispose(); }
});

test("open agent creates one pinned live-view tab and later requests focus that tab", async () => {
	const root = box();
	const commands: string[][] = [];
	const herdr = new Herdr(async (args) => {
		commands.push(args);
		if (args[0] === "tab" && args[1] === "create") return JSON.stringify({ result: { tab: { tab_id: "tab" }, root_pane: { pane_id: "agent" } } });
		if (args[0] === "pane" && args[1] === "get") return JSON.stringify({ result: { pane: { pane_id: args[2], workspace_id: "workspace" } } });
		if (args[1] === "process-info") return JSON.stringify({ result: { process_info: { foreground_processes: [{ argv: agentPaneCommand("owner") }] } } });
		if (args[1] === "run" || args[1] === "focus") return "{}";
		throw new Error(`Unexpected Herdr command: ${args.join(" ")}`);
	}, "owner", { wait: async () => { throw new Error("Readiness must not poll"); } });
	const task = taskFromRecord({ task_id: "st_open", status: "completed", parent_session_id: "main", updated_at: new Date(1000).toISOString() }, 1000, 1000);
	if (!task) throw new Error("Missing task fixture");
	const deps = { herdr, dataDir: root, ownerPane: "owner", now: () => 1000 };
	await showAgentPane(deps, task);
	await showAgentPane(deps, task);
	expect(readSlots(root, "owner")).toEqual([{ paneId: "agent", tabId: "tab", taskId: "st_open", assignedAt: 1000, pinned: true }]);
	expect(commands.filter((args) => args[0] === "tab" && args[1] === "create")).toHaveLength(1);
	expect(commands.filter((args) => args[0] === "tab" && args[1] === "focus")).toEqual([["tab", "focus", "tab"], ["tab", "focus", "tab"]]);
});

test("pruneStaleDashboardData removes dead-owner snapshots while preserving live owners", () => {
	const root = box();
	const put = (rel: string, body: unknown) => {
		const full = join(root, "dashboard", rel);
		mkdirSync(dirname(full), { recursive: true });
		writeFileSync(full, JSON.stringify(body));
		return full;
	};
	const deadOwner = put("owners/dead1.json", { sessionId: "s-dead", pid: 999991, updatedAt: 1000 });
	const deadHud = put("hud/dead1.json", { statuses: {}, updatedAt: 1000 });
	const liveOwner = put("owners/live1.json", { sessionId: "s-live", pid: process.pid, updatedAt: 1000 });
	const liveHud = put("hud/live1.json", { statuses: {}, updatedAt: 1000 });
	const removed = pruneStaleDashboardData(root, { now: Date.now() + 2 * 3_600_000, alive: (pid) => pid === process.pid });
	expect(removed).toBeGreaterThanOrEqual(2);
	expect(existsSync(deadOwner)).toBe(false);
	expect(existsSync(deadHud)).toBe(false);
	expect(existsSync(liveOwner)).toBe(true);
	expect(existsSync(liveHud)).toBe(true);
});

test("nativeAgentTabs deduplicates open tabs by taskId and removes closed entries", async () => {
	const root = box();
	const opened: string[] = [];
	const liveTabs = new Set<string>();
	const exec = async (_bin: string, args: readonly string[]) => {
		if (args[0] === "ls") {
			return JSON.stringify({
				spaces: [{
					id: "sp1",
					tabs: [
						{ id: "tb-main", terminals: [{ terminal: "t1", pane: "p1" }] },
						...[...liveTabs].map((id) => ({ id, terminals: [] })),
					],
				}],
			});
		}
		if (args[0] === "do" && args[1] === "tab.new") {
			const id = `tb-${opened.length + 1}`;
			opened.push(id);
			liveTabs.add(id);
			return JSON.stringify({ tab: id });
		}
		if (args[0] === "do" && args[1] === "tab.close") {
			const { id } = JSON.parse(args[2] ?? "{}") as { id: string };
			liveTabs.delete(id);
			return JSON.stringify({ ok: true });
		}
		throw new Error(`unexpected ${args.join(" ")}`);
	};
	const tabs = nativeAgentTabs("t1", exec, root);
	const first = await tabs.open("st_1", "▶ task");
	const second = await tabs.open("st_1", "▶ task");
	expect(first).toBe("tb-1");
	expect(second).toBe("tb-1");
	expect(opened).toEqual(["tb-1"]);
	await tabs.close("tb-1");
	const third = await tabs.open("st_1", "▶ task");
	expect(third).toBe("tb-2");
});
