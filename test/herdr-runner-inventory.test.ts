import { expect, test } from "bun:test";
import { runInNewContext } from "node:vm";
import { panelSource } from "./herdr-panel-source.ts";

type Runner = { name: string; host?: string; ip?: string; user?: string };
type Status = { runner: Runner; up: boolean; checkedAt: number };
type Machine = { name: string | null; layout: "loading" | "ready" | "unavailable" };
type Host = { runners: Runner[]; statuses: Status[]; at: number; cacheAt: number; readingSince?: number | null };
type Panel = { paths: unknown; hosts: Map<string, Host>; targets(): (string | null)[]; ready(on: string | null): boolean;
	host(on: string | null): Host; read(on: string | null, cx: unknown): void; refresh(on: string | null, cx: unknown): void; tick(cx: unknown, force: boolean): void };

const runner = (name: string, ip: string, extra: Partial<Runner> = {}): Runner => ({ name, host: name, ip, user: "bop", ...extra });
const status = (r: Runner, checkedAt = 1): Status => ({ runner: r, up: true, checkedAt });

function load(opts: { machines?: Machine[]; files?: Record<string, string | null | "throw">; probe?: unknown } = {}) {
	const reads: { on: string | null; path: string }[] = [];
	const execs: { cmd: string; on?: string }[] = [];
	let machines = opts.machines ?? [];
	const fileFor = (on: string | null, path: string) => {
		const v = opts.files?.[`${on ?? ""}:${path.split("omo-mods/").pop()}`];
		if (v === "throw") throw new Error("link dropped");
		return v ?? null;
	};
	const api = runInNewContext(`${panelSource("omo-runners/main.js")}\n({ Runners, statusFor, configured, sshTarget })`, {
		View: class {}, div: () => ({}), svg: () => ({}), v_flex: () => ({}), h_flex: () => ({}),
		appHome: () => "/app", home: () => "/home", layout: () => null, theme: () => ({}), window: () => ({}),
		machines: () => machines,
		readTextFile: async (path: string, o?: { on?: string }) => { reads.push({ on: o?.on ?? null, path }); const v = fileFor(o?.on ?? null, path); if (v === null) throw new Error("ENOENT"); return v; },
		exec: async (cmd: string, args: string[], o: { on?: string }) => {
			execs.push({ cmd, on: o.on });
			if (cmd === "cat") { const v = fileFor(o.on ?? null, args[0]!); return v === null ? { code: 1, stderr: "no such file", stdout: "" } : { code: 0, stdout: v, stderr: "" }; }
			return { code: 0, stdout: JSON.stringify(opts.probe ?? []), stderr: "" };
		},
		localStorage: { getItem: () => null, setItem: () => {} },
	}) as { Runners: new () => Panel; statusFor: (s: Status[], r: Runner) => Status | undefined; configured: (c: unknown) => Runner[]; sshTarget: (r: Runner) => string };
	const panel = new api.Runners();
	panel.hosts = new Map();
	panel.paths = { dataDir: "/home/.omo/agent/omo-mods", bunPath: "bun", cliPath: "cli.js" };
	// cx.spawn hands back the work so a test waits for exactly it.
	const pending: Promise<unknown>[] = [];
	const cx = { notify() {}, spawn: (fn: (cx: unknown) => Promise<void>) => { pending.push(fn(cx)); } };
	return { ...api, panel, cx, reads, execs, settle: () => Promise.all(pending.splice(0)), setMachines: (m: Machine[]) => { machines = m; } };
}

test("one container has two routes, without absorbing other clusters, SSH hosts or this Mac", () => {
	const inventory = runInNewContext(`${panelSource("omo-runners/main.js")}\ninventory`, { View: class {} });
	const ct = { ...runner("w1", "10.0.0.8"), vmid: 181 };
	const local = { on: null, h: { pveHost: "a", runners: [ct], statuses: [{ ...status(ct, 10), up: false }] } };
	const remote = { on: "hub", h: { pveHost: "a", runners: [ct, { name: "mac" }, { name: "build" }], statuses: [status(ct, 5)] } };
	const other = { on: "second", h: { ...local.h, pveHost: "b" } };
	const rows = inventory([local, remote, other], "mac", () => true);
	expect(rows).toHaveLength(4);
	expect(rows[0]).toMatchObject({ type: "Proxmox", routes: [{ on: null }, { on: "hub" }], status: { up: true } });
	expect(rows[1].type).toBe("This computer");
	expect(rows[2].type).toBe("SSH");
	expect(rows[3].routes).toHaveLength(1);
	const offline = inventory([local, remote], "mac", (on: string | null) => !on);
	expect(offline[0].status.up).toBe(false);
	expect(offline[0].routes[1].online).toBe(false);
});

test("a status belongs to the runner at that address, not to any runner with the same name", () => {
	const { statusFor } = load();
	const old = runner("omo-runner-01", "10.10.0.181");
	const moved = runner("omo-runner-01", "10.20.0.7", { host: undefined });
	const statuses = [status(old)];
	expect(statusFor(statuses, old)).toBe(statuses[0]);
	expect(statusFor(statuses, moved)).toBeUndefined();
	expect(statusFor(statuses, runner("omo-runner-02", "10.10.0.181"))).toBeUndefined();
});

test("ssh identity follows the CLI: user@host only when no host is set", () => {
	const { sshTarget } = load();
	expect(sshTarget({ name: "a", host: "alias", user: "bop" })).toBe("alias");
	expect(sshTarget({ name: "a", ip: "10.0.0.2", user: "bop" })).toBe("bop@10.0.0.2");
	expect(sshTarget({ name: "a" })).toBe("a");
});

test("a repeated name is one host and entries without a name are dropped", () => {
	const { configured } = load();
	const a = runner("omo-runner-01", "10.10.0.181");
	expect(configured({ runners: [a, runner("omo-runner-01", "10.10.0.9"), { ip: "1.1.1.1" }, null, runner("omo-runner-02", "10.10.0.183")] }))
		.toEqual([a, runner("omo-runner-02", "10.10.0.183")]);
	expect(configured(null)).toEqual([]);
});

test("every Herdr machine is a target, but only ready ones are read", async () => {
	const t = load({ machines: [
		{ name: "bob-mini", layout: "ready" }, { name: "imac", layout: "loading" }, { name: "win-desktop", layout: "unavailable" },
		{ name: "bob-mini", layout: "ready" }, { name: null, layout: "ready" },
	], files: { "bob-mini:config-omo-runner.json": JSON.stringify({ runners: [runner("omo-runner-01", "10.1.0.1")] }) } });
	expect(t.panel.targets()).toEqual([null, "bob-mini", "imac", "win-desktop"]);
	expect(t.panel.ready(null)).toBe(true);
	expect(t.panel.ready("bob-mini")).toBe(true);
	expect(t.panel.ready("imac")).toBe(false);
	t.panel.tick(t.cx, true);
	await t.settle();
	expect(new Set(t.execs.map((e) => e.on))).toEqual(new Set(["bob-mini"]));
	expect(t.panel.host("bob-mini").runners.map((r) => r.name)).toEqual(["omo-runner-01"]);
	expect(t.panel.hosts.has("imac")).toBe(false);
});

test("a machine that reloads its layout keeps what was read; one that is gone is forgotten", async () => {
	const t = load({ machines: [{ name: "bob-mini", layout: "ready" }], files: { "bob-mini:config-omo-runner.json": JSON.stringify({ runners: [runner("w1", "10.1.0.1")] }) } });
	t.panel.tick(t.cx, true);
	await t.settle();
	t.setMachines([{ name: "bob-mini", layout: "loading" }]);
	t.panel.tick(t.cx, true);
	expect(t.panel.host("bob-mini").runners).toHaveLength(1);
	t.setMachines([]);
	t.panel.tick(t.cx, true);
	expect(t.panel.hosts.has("bob-mini")).toBe(false);
});

test("a dropped link keeps the last inventory, a missing config empties it", async () => {
	const key = "bob-mini:config-omo-runner.json";
	const files: Record<string, string | null | "throw"> = { [key]: JSON.stringify({ runners: [runner("w1", "10.1.0.1")] }) };
	const t = load({ machines: [{ name: "bob-mini", layout: "ready" }], files });
	t.panel.read("bob-mini", t.cx);
	await t.settle();
	expect(t.panel.host("bob-mini").runners).toHaveLength(1);
	files[key] = "throw";
	t.panel.read("bob-mini", t.cx);
	await t.settle();
	expect(t.panel.host("bob-mini").runners).toHaveLength(1);
	files[key] = null;
	t.panel.read("bob-mini", t.cx);
	await t.settle();
	expect(t.panel.host("bob-mini").runners).toHaveLength(0);
});

test("a remote cache stamped by a slow clock is still taken, and an older one never replaces a newer", async () => {
	const r = runner("w1", "10.1.0.1");
	const cache = (at: number, checkedAt: number) => JSON.stringify({ at, statuses: [status(r, checkedAt)] });
	const files: Record<string, string | null | "throw"> = {
		"bob-mini:config-omo-runner.json": JSON.stringify({ runners: [r] }),
		"bob-mini:runner/status.json": cache(1_000, 1_000),
	};
	const t = load({ machines: [{ name: "bob-mini", layout: "ready" }], files, probe: [status(r, 5_000)] });
	t.panel.read("bob-mini", t.cx);
	await t.settle();
	const h = t.panel.host("bob-mini");
	expect(h.statuses[0]?.checkedAt).toBe(1_000);
	// Local time is far ahead of the remote's 1_000: it must not decide what is newer.
	files["bob-mini:runner/status.json"] = cache(2_000, 2_000);
	t.panel.read("bob-mini", t.cx);
	await t.settle();
	expect(h.statuses[0]?.checkedAt).toBe(2_000);
	t.panel.refresh("bob-mini", t.cx);
	await t.settle();
	expect(h.statuses[0]?.checkedAt).toBe(5_000);
	files["bob-mini:runner/status.json"] = cache(3_000, 3_000);
	t.panel.read("bob-mini", t.cx);
	await t.settle();
	expect(h.statuses[0]?.checkedAt).toBe(5_000);
});

test("a Windows machine is read natively and probed once through bun.exe when sh is missing", async () => {
	const r = runner("win-w1", "10.1.0.5");
	const calls: { cmd: string; on?: string }[] = [];
	const t = load({ machines: [{ name: "desktop", layout: "ready" }], files: { "desktop:config-omo-runner.json": JSON.stringify({ runners: [r] }) } });
	// Rebuild with an exec where sh cannot start, as on Windows.
	const win = runInNewContext(`${panelSource("omo-runners/main.js")}\nRunners`, {
		View: class {}, appHome: () => "C:/app", home: () => "C:/Users/me", machines: () => [{ name: "desktop", layout: "ready" }],
		readTextFile: async () => JSON.stringify({ runners: [r] }),
		exec: async (cmd: string, _args: string[], o: { on?: string }) => {
			calls.push({ cmd, on: o.on });
			if (cmd === "sh") throw new Error("cannot start sh: program not found");
			if (cmd === "cat") return { code: 1, stderr: "program not found", stdout: "" };
			return { code: 0, stdout: JSON.stringify([status(r)]), stderr: "" };
		},
		localStorage: { getItem: () => null, setItem: () => {} },
	}) as new () => Panel;
	const panel = new win();
	panel.hosts = new Map();
	panel.paths = { dataDir: "C:/Users/me/.omo/agent/omo-mods" };
	panel.refresh("desktop", t.cx);
	await t.settle();
	expect(calls).toEqual([{ cmd: "sh", on: "desktop" }, { cmd: "bun.exe", on: "desktop" }]);
	expect(panel.host("desktop").statuses).toHaveLength(1);
});

test("runners panel filters live/issues, searches, expands/collapses, copies SSH and triggers per-host retry", async () => {
	const r1 = runner("omo-runner-01", "10.10.0.181", { vmid: 181 } as Partial<Runner>);
	const r2 = runner("omo-runner-02", "10.10.0.182", { vmid: 182 } as Partial<Runner>);
	const now = Date.UTC(2026, 11, 20, 14, 0, 0);
	const drawn: string[] = [];
	const clicks = new Map<string, (e: unknown, cx: unknown) => void>();
	const copied: string[] = [];
	const probed: (string | null)[] = [];
	let lastId = "";
	const chain: unknown = new Proxy(() => {}, {
		get: (_t, key) => (key === "then" ? undefined : (...args: unknown[]) => {
			if (key === "id") lastId = String(args[0]);
			if (key === "on_click" && typeof args[0] === "function") clicks.set(lastId, args[0] as (e: unknown, cx: unknown) => void);
			if (key === "when" && args[0] && typeof args[1] === "function") (args[1] as (el: unknown) => unknown)(chain);
			for (const arg of args) if (typeof arg === "string" && key === "child") drawn.push(arg);
			return chain;
		}),
		apply: () => chain,
	});
	const builder = (...args: unknown[]) => { for (const arg of args) if (typeof arg === "string") drawn.push(arg); return chain; };
	let searchVal = "";
	let onSearchChange: ((e: unknown, cx: unknown) => void) | null = null;
	const store = new Map<string, string>();
	const pane = { pane: "p", terminal: "t", tab: "tab", program: { key: "omo" } };
	const ran: unknown[][] = [];
	const launches: string[][] = [];
	const connected: { name: string; layout: string }[] = [];
	const Runners = runInNewContext(`${panelSource("omo-runners/main.js")}\nRunners`, {
		run: (...args: unknown[]) => { ran.push(args); }, focused: () => ({ tab: "tab", pane: "p", terminal: "t" }), panes: () => [pane], terminals: () => [],
		View: class {}, div: builder, svg: builder, v_flex: builder, h_flex: builder,
		Input: { new: builder },
		InputState: { new: () => ({ on(_ev: string, fn: (e: unknown, cx: unknown) => void) { onSearchChange = fn; }, value: () => searchVal, set_value(v: string) { searchVal = v; } }) },
		appHome: () => "/app", home: () => "/home", settings: () => ({ font_family: "JetBrains Mono" }),
		layout: () => ({ id: "panel", hidden: false, children: [{ id: "panel-body", active: "runners" }] }),
		theme: () => new Proxy({}, { get: () => "#111111" }), window: () => ({ visible: true, platform: "macos" }),
		machines: () => connected, readTextFile: async () => { throw new Error("ENOENT"); },
		hc: async (args: string[]) => { launches.push(args); return { code: 0, stdout: JSON.stringify({ address: "t9" }) }; },
		exec: async () => ({ code: 0, stdout: "[]", stderr: "" }),
		localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); } },
		Date: class extends Date { static now() { return now; } },
	}) as new () => Record<string, unknown>;
	const panel = new Runners();
	const cx = { spawn() {}, notify() {}, timer: { every() {} }, write_to_clipboard(s: string) { copied.push(s); } };
	(panel.init as (p: unknown, cx: unknown) => void)({}, cx);
	panel.paths = { dataDir: "/home/.omo/agent/omo-mods", bunPath: "bun", cliPath: "cli.js" };
	panel.refresh = (on: string | null) => { probed.push(on); };
	const sessions = Array.from({ length: 10 }, (_, i) => ({ id: `s${i}`, cwd: `/src/repo-${i}`, title: `Task ${i}`, live: i === 0, lastAt: now - i * 1000 }));
	(panel.hosts as Map<string, unknown>).set("", {
		runners: [r1, r2], pveHost: "pve1", at: now, cacheAt: now, readAt: now, probedAt: now,
		statuses: [
			{ runner: r1, up: true, checkedAt: now - 10_000, cores: 8, load1: 1.2, totalMb: 8192, availMb: 4096, omoVersion: "omo 5.1.164", sessions },
			{ runner: r2, up: false, checkedAt: now - 20_000, error: "ssh timed out", sessions: [] },
		],
	});
	const draw = () => { drawn.length = 0; clicks.clear(); (panel.render as (cx: unknown) => void)(cx); return drawn.join("\n"); };

	expect(draw()).toContain("omo-runner-01");
	expect(drawn.join("\n")).toContain("1/2 up · 1 down · 1 live");

	pane.program.key = "claude";
	expect(draw()).toContain("Claude Code not checked · Refresh");
	const [host] = (panel.hosts as Map<string, { statuses: Record<string, unknown>[] }>).get("")!.statuses;
	host!.claude = { version: "2.1.358", sessions: [{ id: "c1", cwd: "/src/site", title: "Fix the login", status: "idle", live: true, lastAt: now }] };
	clicks.get("toggle-all")!(null, cx);
	const claude = draw();
	for (const text of ["claude 2.1.358", "site", "Fix the login"]) expect(claude).toContain(text);
	expect(claude).not.toContain("repo-0");
	clicks.get("claude-open-c1")!(null, cx);
	expect(ran).toEqual([["tab.new", { name: "Fix the login", argv: ["ssh", "-t", "omo-runner-01", expect.stringContaining("cd '/src/site' && exec claude --resume 'c1' --fork-session")] }]]);
	connected.push({ name: "hub", layout: "ready" });
	const hosts = panel.hosts as Map<string, unknown>;
	hosts.set("hub", { runners: [r1], pveHost: "pve1", statuses: [{ ...host, checkedAt: now }] });
	draw();
	const pending: Promise<void>[] = [];
	const remoteCx = { ...cx, spawn(fn: (context: unknown) => Promise<void>) { pending.push(fn(cx)); } };
	clicks.get("claude-open-c1")!(null, remoteCx);
	clicks.get([...clicks.keys()].find((key) => key.startsWith("claude-new-"))!)!(null, remoteCx);
	await Promise.all(pending);
	expect(launches).toHaveLength(2);
	for (const args of launches) expect(args.slice(0, 3)).toEqual(["run", "--on", "hub"]);
	expect(launches[0]?.at(-1)).toContain("--fork-session");
	expect(launches[1]?.at(-1)).not.toContain("--resume");
	expect(ran.at(-1)).toEqual(["terminal.keep", { terminal: "hub/t9", place: "tab" }]);
	connected.pop();
	hosts.delete("hub");
	clicks.get("toggle-all")!(null, cx);
	pane.program.key = "omo";
	expect(draw()).toContain("omo 5.1.164");

	clicks.get("runner-filter-issues")!(null, cx);
	const issuesText = draw();
	expect(issuesText).toContain("omo-runner-02");
	expect(issuesText).not.toContain("omo-runner-01");
	const retryId = [...clicks.keys()].find((k) => k.startsWith("check-"))!;
	clicks.get(retryId)!(null, cx);
	expect(probed).toEqual([null]);

	clicks.get("runner-filter-all")!(null, cx);
	draw();
	clicks.get("toggle-all")!(null, cx);
	const expanded = draw();
	expect(expanded).toContain("repo-0");
	expect(expanded).not.toContain("repo-9");
	expect([...clicks.keys()].filter((k) => k.includes("omo-runner-02") && (k.startsWith("copy-ssh-") || k.startsWith("copy-down-")))).toHaveLength(1);
	const moreId = [...clicks.keys()].find((k) => k.startsWith("more-"))!;
	clicks.get(moreId)!(null, cx);
	expect(draw()).toContain("repo-9");
	clicks.get(moreId)!(null, cx);
	const copyId = [...clicks.keys()].find((k) => k.startsWith("copy-ssh-") && k.includes("omo-runner-01"))!;
	clicks.get(copyId)!(null, cx);
	expect(copied).toEqual(["ssh omo-runner-01"]);

	searchVal = "repo-9";
	onSearchChange!(null, cx);
	const searched = draw();
	expect(searched).toContain("omo-runner-01");
	expect(searched).toContain("repo-9");
	expect(searched).not.toContain("omo-runner-02");
	(panel.hosts as Map<string, unknown>).set("", {
		runners: [r1], pveHost: "pve1", at: now, cacheAt: now, readAt: now, probedAt: now,
		statuses: [{ runner: r1, up: true, checkedAt: now - 10_000, cores: 8, load1: 1.2, totalMb: 8192, availMb: 4096, omoVersion: "omo 5.1.164", sessions: [] }],
	});
	expect(draw()).toContain('No runners matching "repo-9"');
	expect(clicks.has("runner-search-clear")).toBe(true);
	clicks.get("runner-search-clear")!(null, cx);
	expect(draw()).toContain("omo-runner-01");
});
