import { afterEach, describe, expect, test } from "bun:test";
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { collectTasks, goalScope, sessionTasks, taskDirs, taskFromRecord } from "../src/modules/activity/collect.ts";
import { closeAgentPanes, showAgentPane, showJobPane, syncAgentPanes } from "../src/modules/dashboard/agents.ts";
import { type BackgroundJob, followJobs, JobBook, jobGlyph, jobKey, opensOwnTab, readJobs, writeJobs } from "../src/modules/dashboard/jobs.ts";
import type { WatchdogState } from "../src/modules/control/watch-state.ts";
import { agentPaneCommand, clockPaneSpec, clockPaneStatePath, hudPaneSpec, hudPaneStatePath, rosterPaneSpec, rosterPaneStatePath, todoPaneSpec, type DashboardConfig, readDashboardConfig, readOwner, readSlots, writeDashboardConfig, writeOwner, writeSlots } from "../src/modules/dashboard/config.ts";
import { closeSessionPanes, leaveWhenOwnerGone } from "../src/modules/dashboard/teardown.ts";
import { activityPaneSpec } from "../src/modules/activity/pane.ts";
import { type HudSnapshot, memoryRepoFromStatus, parseMemoryLog, slimFooterLine, writeHud } from "../src/modules/dashboard/hud.ts";
import { backgroundOutput, JOB_OUTPUT_ENTRY, emptyView, hitRate, SessionLogFollower, todoProgress, todosFromPayload, toolPreview } from "../src/modules/dashboard/log.ts";
import { AutoSizer, wantedColumnCols, wantedStripRows } from "../src/modules/dashboard/autosize.ts";
import { creditShare, hudColumnWidths, mergeAliases, pooledWindows, quotaColumnLines, type QuotaData, quotaLines, quotaSummaryLines, OMO_ROW, renderAgentPane, renderClock, renderRoster, renderStrip, stripRowsWanted, type SubagentView, todoLines } from "../src/modules/dashboard/render.ts";
import type { AccountUsage } from "../src/modules/usage/types.ts";
import { agentPaneRenderer, clickedCells, clickedRows, pointerEvents, rosterPaneRenderer, selectedQuota, sessionPaneRenderer } from "../src/modules/dashboard/watch.ts";
import type { ProviderView } from "../src/modules/usage/view.ts";
import { Herdr } from "../src/shared/herdr.ts";

const dirs: string[] = [];
afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function box(): string {
	const dir = mkdtempSync(join(tmpdir(), "omo-mods-dashboard-"));
	dirs.push(dir);
	return dir;
}

const strip = (lines: string[]): string => lines.join("\n").replace(/\x1b\[[0-9;]*m/g, "");

const line = (value: unknown): string => `${JSON.stringify(value)}\n`;

function assistant(usage: { input: number; cacheRead: number; cacheWrite: number; output: number; cost: number }, content: unknown[] = []): string {
	const { cost, ...rest } = usage;
	return line({ type: "message", message: { role: "assistant", model: "claude-opus-5-5", content, usage: { ...rest, cost: { total: cost } } } });
}

const toolResult = (id: string, name: string, text: string, isError = false): string =>
	line({ type: "message", message: { role: "toolResult", toolCallId: id, toolName: name, isError, content: [{ type: "text", text }] } });

const user = (text: string): string => line({ type: "message", message: { role: "user", content: [{ type: "text", text }] } });

const todoState = (phases: unknown): string => line({ type: "custom", customType: "senpi.todo-state", data: { schema: "v2", phases } });

const usage0 = { input: 0, cacheRead: 0, cacheWrite: 0, output: 0, cost: 0 };

describe("session log follower", () => {
	test("folds todos, usage and cache, and reads only what was appended", () => {
		const path = join(box(), "s.jsonl");
		writeFileSync(
			path,
			todoState([{ name: "Build", tasks: [{ content: "a", status: "completed" }, { content: "b", status: "in_progress" }] }]) +
				assistant({ input: 100, cacheRead: 0, cacheWrite: 900, output: 50, cost: 0.5 }, [{ type: "toolCall", id: "t1", name: "bash", arguments: { command: "git status" } }]),
		);
		const follower = new SessionLogFollower(path);
		let view = follower.refresh();
		expect(todoProgress(view.todos)).toEqual({ done: 1, total: 2, current: "b" });
		expect(view.tool).toBe("bash");
		expect(view.usage.recentHits).toEqual([0]);

		appendFileSync(path, toolResult("t1", "bash", "M src/a.ts"));
		const partial = assistant({ input: 100, cacheRead: 900, cacheWrite: 0, output: 20, cost: 0.1 }, [{ type: "text", text: "done\nmore" }]);
		appendFileSync(path, partial.slice(0, 20));
		view = follower.refresh();
		expect(view.tool).toBeUndefined();
		expect(view.usage.turns).toBe(1);

		appendFileSync(path, partial.slice(20));
		view = follower.refresh();
		expect(view.usage).toMatchObject({ turns: 2, input: 200, cacheRead: 900, cacheWrite: 900, output: 70, contextTokens: 1000, model: "claude-opus-5-5" });
		expect(view.usage.recentHits).toEqual([0, 0.9]);
		expect(hitRate(view.usage)).toBeCloseTo(0.45);
		expect(view.lastText).toBe("done");
	});

	test("the work feed pairs tool calls with their outcome and keeps steering, not the delegation brief", () => {
		const path = join(box(), "s.jsonl");
		writeFileSync(
			path,
			user("You are running as an omo senpi-task child") +
				assistant(usage0, [
					{ type: "thinking", thinking: "hidden" },
					{ type: "text", text: "Reading the repo" },
					{ type: "toolCall", id: "a", name: "read", arguments: { path: "src/index.ts" } },
					{ type: "toolCall", id: "b", name: "bash", arguments: { program: "gh", args: ["repo", "view"] } },
				]) +
				toolResult("a", "read", "export default") +
				toolResult("b", "bash", "HTTP 404\nnot found", true) +
				user("focus on the CLI"),
		);
		const feed = new SessionLogFollower(path).refresh().feed;
		expect(feed).toEqual([
			{ kind: "text", text: "Reading the repo" },
			{ kind: "tool", id: "a", name: "read", preview: "src/index.ts", status: "ok", result: "export default" },
			{ kind: "tool", id: "b", name: "bash", preview: "gh repo view", status: "error", result: "HTTP 404 not found" },
			{ kind: "user", text: "focus on the CLI" },
		]);
		expect(toolPreview({ foo: 1 })).toBe('{"foo":1}');
		expect(toolPreview(undefined)).toBe("");
	});

	test("a todo tool result replaces the list, and a rewritten file is folded again", () => {
		const path = join(box(), "s.jsonl");
		writeFileSync(path, todoState([{ name: "A", tasks: [{ content: "x", status: "pending" }] }]));
		const follower = new SessionLogFollower(path);
		expect(todoProgress(follower.refresh().todos).total).toBe(1);
		appendFileSync(path, line({ type: "message", message: { role: "toolResult", toolName: "todo", details: { phases: [{ name: "B", tasks: [{ content: "y", status: "completed" }, { content: "z", status: "cancelled" }] }] } } }));
		expect(todoProgress(follower.refresh().todos)).toEqual({ done: 2, total: 2 });
		writeFileSync(path, "");
		expect(follower.refresh().todos).toEqual([]);
	});
});

function provider(id: string, title: string, accounts: Array<{ label: string; active?: boolean; plan?: string; windows: Array<[string, "5h" | "weekly" | "monthly", number]>; blockedUntil?: number }>): ProviderView {
	return {
		id,
		title,
		lastUsed: accounts.find((a) => a.active)?.label,
		notes: [],
		accounts: accounts.map((a) => ({
			provider: id, account: a.label, label: a.label, source: "subscription", models: [], subLimits: [], tier: "included", fetchedAt: 0,
			active: a.active ?? false, blockedByUs: false, priorityRank: 0, provenance: "live",
			windows: a.windows.map(([label, kind, usedPercent]) => ({ id: label, label, kind, usedPercent, resetsAt: 3 * 3_600_000 })),
			...(a.plan ? { plan: a.plan } : {}),
			...(a.blockedUntil ? { blockedUntil: a.blockedUntil } : {}),
		})),
	} as unknown as ProviderView;
}

const PROVIDERS = [
	provider("chatgpt-subscription", "ChatGPT / Codex", [
		{ label: "default", active: true, windows: [["Weekly", "weekly", 30]] },
		{ label: "login-4", windows: [["Weekly", "weekly", 30]] },
		{ label: "login-2", windows: [["Weekly", "weekly", 1]] },
	]),
	provider("anthropic-subscription", "Claude", [{ label: "default", active: true, windows: [["Session (5h)", "5h", 2], ["Weekly", "weekly", 93]], blockedUntil: 7_200_000 }]),
];

const OPENROUTER = {
	provider: "openrouter", account: "default", label: "OpenRouter", source: "api", models: [], windows: [], subLimits: [], tier: "included", fetchedAt: 0,
	credits: { kind: "api-balance", enabled: true, usable: true, balance: 16.69, used: 263.31, limit: 280, currency: "USD" },
	spend: { weekly: 21.9, monthly: 69.81, currency: "USD" },
} as unknown as AccountUsage;

const QUOTA: QuotaData = { providers: PROVIDERS, api: [OPENROUTER] };

describe("bottom strip", () => {
	test("quota identity follows only the owning session's native selection", () => {
		const selected = { pid: 42, providers: { "chatgpt-subscription": { lastUsed: "login-2", pin: "default" } } };
		const current = selectedQuota(QUOTA, selected, 42).providers[0];
		expect(current?.accounts.find((account) => account.active)?.account).toBe("login-2");
		expect(current?.pin).toBe("default");
		expect(selectedQuota(QUOTA, selected, 43)).toBe(QUOTA);
		const missing = selectedQuota({ ...QUOTA, providers: QUOTA.providers.map((provider) => ({ ...provider, pin: "old" })) }, { pid: 42, providers: {} }, 42);
		expect(missing.providers[0]?.pin).toBe("old");
		expect(missing.providers[0]?.pinObserved).toBeUndefined();
	});

	test("narrow quota panes preserve both account identities and the switch command", () => {
		const quota = selectedQuota(QUOTA, { pid: 42, providers: { "chatgpt-subscription": { lastUsed: "login-2", pin: "default" } } }, 42);
		const summary = strip(quotaSummaryLines(quota, 48, 0)).split("\n");
		expect(summary[1]).toContain("login-2");
		expect(summary[2]).toContain("default");
		expect(summary.every((line) => line.length <= 48)).toBe(true);
		const pane = strip(quotaColumnLines({ view: emptyView(), quota, ended: false, now: 0 }, 48, 12, { rows: new Map() })).split("\n");
		expect(pane[0]).toContain("/usage account");
	});

	const bigTodo = () => {
		const tasks = Array.from({ length: 30 }, (_, i) => ({ content: `task ${i}`, status: i < 20 ? "completed" : i === 20 ? "in_progress" : "pending" }) as const);
		return {
			...emptyView(),
			todos: [{ name: "Big", tasks: [...tasks] }],
			usage: { turns: 3, input: 300, output: 90, cacheRead: 2700, cacheWrite: 0, costUsd: 1.25, recentHits: [0.5, 0.9, 1], contextTokens: 50_000 },
		};
	};

	test("a wide strip lays Todo, Session and Quota side by side, cut to its height, keeping the task in progress in view", () => {
		const lines = renderStrip({ view: bigTodo(), quota: QUOTA, contextWindow: 200_000, ended: false, now: 0 }, 200, 15);
		expect(lines).toHaveLength(15);
		expect(lines.every((line) => strip([line]).split(" │ ").length === 3)).toBe(true);
		const text = strip(lines);
		expect(text).toContain("Todo 20/30");
		expect(text).toContain("task 20");
		expect(text).toContain("$1.250");
		expect(text).toContain("CH 100.0% last");
		expect(text).toContain("ctx 50K/200K (25.0%)");
		expect(text).toContain("Quota % used");
	});

	test("quota shows every window when it fits and one line per provider when it does not, keeping blocked accounts", () => {
		const tall = strip(renderStrip({ view: emptyView(), quota: QUOTA, ended: false, now: 0 }, 200, 20));
		expect(tall).toContain("login-2");
		const short = strip(renderStrip({ view: emptyView(), quota: QUOTA, ended: false, now: 0 }, 200, 5));
		expect(short).not.toContain("login-2");
		expect(short).toMatch(/Codex\s+last default\s+week\s+█+░+ 15\.5%/);
		expect(short).toMatch(/Claude\s+last default\s+week\s+█+░* 93\.0%/);
		expect(short).toContain("default blocked 2h 0m");
		expect(short).toMatch(/OpenRouter\s+cred\s+█+░* 94\.0%/);
	});

	test("Todo takes only what it needs (at most ~30%), Session its content, Quota the rest - scaled to the window", () => {
		const widths = (w: number): number[] => strip(renderStrip({ view: bigTodo(), quota: QUOTA, ended: false, now: 0 }, w, 8)).split("\n")[0]!.split(" │ ").map((s) => s.length);
		const [todo, session, quota] = widths(220);
		expect(todo).toBeLessThanOrEqual(Math.round(214 * 0.3));
		expect(quota).toBeGreaterThan(todo!);
		expect(todo! + session! + quota!).toBe(214);
		const wide = widths(320);
		expect(wide[0]).toBeLessThanOrEqual(Math.round(314 * 0.3));
		expect(wide[2]).toBeGreaterThan(quota!);
		const shown = strip(renderStrip({ view: emptyView(), quota: QUOTA, ended: false, now: 0 }, 220, 8));
		// Every subscription keeps its week or month windows visible (only trailing reset text may shorten).
		for (const text of ["login-2", "93.0%", "week", "credit"]) expect(shown).toContain(text);
		const narrow = widths(150);
		expect(narrow).toHaveLength(3);
		expect(narrow[2]).toBeGreaterThanOrEqual(48);
		expect(widths(128)).toHaveLength(3);
		const shared = hudColumnWidths({ view: bigTodo(), quota: QUOTA, ended: false, now: 0 }, 220, 8);
		expect(shared.todo + shared.session + shared.quota).toBe(214);
		expect([shared.session, shared.quota]).toEqual([session!, quota!]);
	});

	test("a short, wide Quota column flows every account's windows into columns instead of one bar per provider", () => {
		const full = quotaLines(QUOTA, 60, 0).length;
		const lines = strip(quotaColumnLines({ view: emptyView(), quota: QUOTA, ended: false, now: 0 }, 180, Math.ceil(full / 2) + 2));
		expect(lines).toContain("login-2");
		expect(lines).toMatch(/default\s+week/);
	});

	test("narrower windows fold the strip to two columns, then one", () => {
		const two = renderStrip({ view: bigTodo(), quota: QUOTA, ended: false, now: 0 }, 110, 12);
		expect(two.every((line) => strip([line]).split(" │ ").length === 2)).toBe(true);
		const one = strip(renderStrip({ view: bigTodo(), quota: QUOTA, ended: false, now: 0 }, 70, 24));
		expect(one).not.toContain(" │ ");
		expect(one).toContain("task 20");
		expect(one).toContain("$1.250");
	});

	test("quota detail is one bar per window for every account, % used by default, % left on request", () => {
		const full = strip(quotaLines(QUOTA, 80, 0));
		expect(full).toMatch(/● default\s+week\s+█+░+ 30\.0%/);
		expect(full).toMatch(/login-2\s+week\s+░+ 1\.0%/);
		expect(full).toMatch(/week\s+█+░* 93\.0%/);
		expect(full).toContain("blocked 2h 0m");
		const left = strip(quotaLines(QUOTA, 80, 0, false, "left"));
		expect(left).toMatch(/● default\s+week\s+█+░+ 70\.0%/);
		expect(strip(renderStrip({ view: emptyView(), quota: QUOTA, quotaMode: "left", ended: false, now: 0 }, 200, 20))).toContain("Quota % left");
	});

	test("several accounts of one provider add up to a pooled total per window, each account an equal share", () => {
		const detail = strip(quotaLines(QUOTA, 90, 0));
		expect(detail).toMatch(/Σ total\s+week\s+█+░+ 15\.5%\s+· 3h 0m · 2 accts/);
		expect(detail).not.toMatch(/Claude[\s\S]*Σ total[\s\S]*OpenRouter/);
		const pools = pooledWindows([
			...(PROVIDERS[0]?.accounts ?? []).filter((a) => a.label !== "login-4"),
			{ ...(PROVIDERS[0]?.accounts[0] as ProviderView["accounts"][number]), label: "x", windows: [{ id: "w", label: "Weekly", kind: "weekly", usedPercent: 20, resetsAt: 1 }] },
		]);
		expect(pools).toEqual([{ kind: "weekly", label: "Weekly", usedPercent: 17, accounts: 3, resetsAt: 1 }]);
	});

	test("pooled windows weight each account by its plan: a 5x at 100% and two 20x at 12% and 44% are 36% used", () => {
		const base = PROVIDERS[0]?.accounts[0] as ProviderView["accounts"][number];
		const account = (label: string, plan: string, usedPercent: number): ProviderView["accounts"][number] => ({ ...base, label, plan, windows: [{ id: "primary", label: "Weekly", kind: "weekly", usedPercent, resetsAt: 1 }] });
		const pools = pooledWindows([account("default", "prolite", 100), account("login-2", "pro", 12), account("login-3", "pro", 44)]);
		expect(pools.map((p) => [p.kind, Math.round(p.usedPercent), p.accounts])).toEqual([["weekly", 36, 3]]);
	});

	test("the one-line quota summary shows a provider's weekly budget, not a 5-hour window that happens to be fuller", () => {
		const claude = provider("anthropic-subscription", "Claude", [{ label: "default", active: true, windows: [["Session (5h)", "5h", 7], ["Weekly", "weekly", 0]] }]);
		const only5h = provider("x", "Only5h", [{ label: "a", windows: [["5-hour", "5h", 40]] }]);
		const text = strip(quotaSummaryLines({ providers: [claude, only5h], api: [] }, 100, 0));
		expect(text).toMatch(/Claude\s+week\s+░+ 0\.0%/);
		expect(text).toMatch(/Only5h\s+5h\s+█+░+ 40\.0%/);
	});

	test("the strip asks only for the rows its tallest column needs, with finished phases collapsed", () => {
		const view = { ...emptyView(), todos: [{ name: "Done", tasks: [{ content: "a", status: "completed" as const }, { content: "b", status: "completed" as const }] }, { name: "Now", tasks: [{ content: "c", status: "in_progress" as const }] }] };
		const input = { view, quota: QUOTA, ended: false, now: 0 };
		expect(stripRowsWanted(input, 200)).toBe(1 + quotaSummaryLines(QUOTA, 200, 0).length);
		expect(stripRowsWanted({ ...input, view: bigTodo() }, 200)).toBe(32);
		expect(stripRowsWanted({ ...input, quota: { providers: [], api: [] } }, 200)).toBe(4);
	});

	test("a second login of the same subscription is shown once, as an alias", () => {
		const text = strip(quotaLines(QUOTA, 90, 0));
		expect(text).toContain("login-4=default · 2/2 usable");
		expect(text).not.toMatch(/^\s+login-4\s+week/m);
		expect(mergeAliases(PROVIDERS[0]?.accounts ?? []).map((m) => [m.account.label, m.aliases])).toEqual([["default", ["login-4"]], ["login-2", []]]);
	});

	test("API-key providers show their credit as a bar with its basis and spend", () => {
		const text = strip(quotaLines(QUOTA, 100, 0));
		expect(text).toContain("$16.69 left");
		expect(text).toMatch(/credit\s+█+░* 94\.0%\s+· of \$280 · wk/);
		expect(text).toContain("wk $21.90 · mo $69.81");
		const fresh = { ...OPENROUTER, label: "Vercel AI Gateway", credits: { kind: "api-balance", enabled: true, usable: true, balance: 5, used: 0 }, spend: {} } as unknown as AccountUsage;
		expect(strip(quotaLines({ providers: [], api: [fresh] }, 90, 0))).toMatch(/credit\s+░+ 0\.0%/);
	});

	test("every window is drawn shortest first, the 5h window included, and a stale reading hides its error text", () => {
		const short = provider("opencode-go", "OpenCode Go", [{ label: "default", windows: [["Session (5h)", "5h", 40]] }]);
		const stale = { ...OPENROUTER, provider: "opengateway", label: "OpenGateway", plan: "Browser: Team Personal", refreshError: "CDP pipe client closed" };
		const lines = strip(quotaLines({ providers: [...PROVIDERS, short], api: [stale] }, 90, 0)).split("\n");
		const after = (title: string): string => lines[lines.findIndex((line) => line.includes(title)) + 1] ?? "";
		const claude = lines.findIndex((line) => line.includes("Claude"));
		expect(lines[claude + 1]).toMatch(/default\s+5h\s+\S+ 2\.0%/);
		expect(lines[claude + 2]).toMatch(/^\s+week\s+\S+ 93\.0%/);
		expect(after("OpenCode Go")).toMatch(/default\s+5h/);
		expect(lines.filter((line) => /\s5h\s/.test(line))).toHaveLength(2);
		// The summary headline stays the lasting budget; the 5h reading follows it.
		expect(strip(quotaSummaryLines({ providers: PROVIDERS, api: [] }, 90, 0))).toMatch(/Claude\s+week\s+\S+ 93\.0%\s+· 3h 0m · 5h 2\.0%/);
		const text = lines.join("\n");
		expect(text).toContain("$16.69 left · stale");
		expect(text).not.toContain("CDP pipe client closed");
		expect(text).not.toContain("Browser:");
		expect(strip(quotaSummaryLines({ providers: PROVIDERS, api: [stale] }, 90, 0))).not.toContain("Browser:");
	});

	test("the default account comes first and the others keep their order, each listing 5h, then week, then the rest", () => {
		const claude = provider("anthropic-subscription", "Claude", [
			{ label: "rtcminseo", active: true, windows: [["Monthly", "monthly", 10], ["Weekly", "weekly", 4], ["Session (5h)", "5h", 11]] },
			{ label: "zeta", windows: [["Weekly", "weekly", 20]] },
			{ label: "default", windows: [["Weekly", "weekly", 79], ["Session (5h)", "5h", 100]] },
		]);
		const lines = strip(quotaLines({ providers: [claude], api: [] }, 100, 0)).split("\n");
		const row = (pattern: RegExp): number => lines.findIndex((line) => pattern.test(line));
		expect(row(/\bdefault\s+5h/)).toBeLessThan(row(/rtcminseo\s+5h/));
		expect(row(/rtcminseo\s+5h/)).toBeLessThan(row(/\bzeta\s+week/));
		const mine = row(/rtcminseo\s+5h/);
		expect(lines[mine + 1]).toMatch(/^\s+week\s/);
		expect(lines[mine + 2]).toMatch(/^\s+month\s/);
		const total = row(/Σ total/);
		expect(lines[total]).toMatch(/total\s+5h/);
		expect(lines[total + 1]).toMatch(/^\s+week\s/);
		expect(lines[total + 2]).toMatch(/^\s+month\s/);
	});

	test("a balance-only credit draws a full exhausted bar once it is empty, never a guessed share while funded, and an account's plan tier sits on its row", () => {
		const overdrawn = { ...OPENROUTER, provider: "opengateway", label: "OpenGateway", spend: {}, credits: { kind: "api-balance" as const, enabled: true, usable: false, balance: -0.04, currency: "USD" } };
		const funded = { ...overdrawn, label: "Funded", credits: { ...overdrawn.credits, usable: true, balance: 12.5 } };
		const tiered = provider("chatgpt-subscription", "ChatGPT / Codex", [{ label: "login-2", active: true, plan: "pro", windows: [["Weekly", "weekly", 49]] }]);
		expect(creditShare(overdrawn.credits)).toEqual({ percent: 100, basis: "exhausted" });
		expect(creditShare(funded.credits)).toBeUndefined();
		const lines = strip(quotaLines({ providers: [tiered], api: [overdrawn, funded] }, 90, 0)).split("\n");
		const after = (title: string): string => lines[lines.findIndex((line) => line.includes(title)) + 1] ?? "";
		expect(after("OpenGateway")).toMatch(/credit\s+█+ 100\.0%\s+· exhausted/);
		expect(after("Funded")).toMatch(/^\s+balance$/);
		expect(after("ChatGPT / Codex")).toMatch(/● login-2\s+week\s+█+░+ 49\.0%\s+· pro · 3h 0m/);
		expect(strip(quotaSummaryLines({ providers: [], api: [overdrawn] }, 90, 0))).toMatch(/cred\s+█+ 100\.0%\s+· exhausted · \$-0\.04 left/);
	});

	test("an API balance error appears in compact quota without a fabricated credit bar or lost providers", () => {
		const unavailable: AccountUsage = {
			provider: "opengateway", account: "default", label: "OpenGateway", source: "api",
			windows: [], subLimits: [], models: [], tier: "unknown", fetchedAt: 0, error: "balance unavailable",
		};
		const quota: QuotaData = { ...QUOTA, api: [...QUOTA.api, unavailable] };
		const lines = strip(quotaSummaryLines(quota, 90, 0)).split("\n");
		expect(lines.join("\n")).toContain("https://opengateway.ai/billing");
		expect(lines.find((line) => line.includes("OpenGateway"))).not.toMatch(/[█░]\s*\d+%/);
		expect(lines.join("\n")).toContain("OpenRouter");
		expect(lines.join("\n")).toContain("Claude");
		expect(strip(quotaLines(quota, 90, 0, true))).toContain("https://opengateway.ai/billing");
	});

	test("native identity remains visible when identical quota readings merge login aliases", () => {
		const aliased = {
			...provider("chatgpt-subscription", "ChatGPT / Codex", [
				{ label: "alias-a", windows: [["Weekly", "weekly", 20]] },
				{ label: "alias-b", active: true, windows: [["Weekly", "weekly", 20]] },
			]),
			lastUsed: "alias-b", pin: "alias-a", pinObserved: true,
		};
		const input = { view: emptyView(), quota: { providers: [aliased], api: [] }, ended: false, now: 0 };
		const text = strip(quotaColumnLines(input, 48, 12, {}));
		expect(text).toContain("Last used: alias-b");
		expect(text).toContain("Native pin: alias-a");
		expect(text).toContain("/usage account");
	});

	test("a compact quota pane retains the last-used and next-account names", () => {
		const scoped = {
			...provider("chatgpt-subscription", "ChatGPT / Codex", [
				{ label: "default", windows: [["Weekly", "weekly", 20]] },
				{ label: "login-2", windows: [["Weekly", "weekly", 30]] },
			]),
			lastUsed: "default", pin: "login-2", pinObserved: true,
		};
		const text = strip(quotaColumnLines({ view: emptyView(), quota: { providers: [scoped], api: [] }, ended: false, now: 0 }, 60, 4, {}));
		expect(text).toContain("default");
		expect(text).toContain("login-2");
	});

	test("finished phases collapse before the list turns into a window", () => {
		const todos = [
			{ name: "Finished", tasks: [{ content: "alpha", status: "completed" as const }, { content: "bravo", status: "completed" as const }] },
			{ name: "Now", tasks: [{ content: "three", status: "in_progress" as const }] },
		];
		const text = strip(todoLines(todos, 40, 3));
		expect(text).toContain("Finished");
		expect(text).not.toContain("alpha");
		expect(text).toContain("three");
	});

	test("a scrolled list spends a row on a more-marker only where something is hidden", () => {
		const long = [{ name: "Big", tasks: Array.from({ length: 12 }, (_, i) => ({ content: `task ${i + 1}`, status: i === 0 ? ("in_progress" as const) : ("pending" as const) })) }];
		const top = strip(todoLines(long, 40, 6)).split("\n");
		expect(top).toHaveLength(6);
		expect(top[0]).toContain("Big");
		expect(top.every((line) => line.trim() !== "")).toBe(true);
		expect(top.at(-1)).toContain("↓ 8 more");
		const middle = [{ name: "Big", tasks: long[0]!.tasks.map((t, i) => ({ ...t, status: i === 6 ? ("in_progress" as const) : ("pending" as const) })) }];
		const mid = strip(todoLines(middle, 40, 6)).split("\n");
		expect(mid[0]).toMatch(/↑ \d+ more/);
		expect(mid.at(-1)).toMatch(/↓ \d+ more/);
		expect(mid.join("\n")).toContain("task 7");
	});
});

function subagent(id: string, state: SubagentView["state"], extra: Partial<SubagentView> = {}): SubagentView {
	return { id, name: id, summary: `work ${id}`, state, updatedAt: 0, depth: 1, sessions: ["root"], ...extra };
}

describe("agent pane", () => {
	test("shows who the agent is, what it costs, and the tail of its work, scrollable", () => {
		const view = emptyView();
		view.usage = { ...view.usage, turns: 1, input: 10, output: 5, cacheRead: 90, costUsd: 0.2, recentHits: [0.9] };
		view.todos = [{ name: "P", tasks: [{ content: "step one", status: "in_progress" }] }];
		view.feed = [
			...Array.from({ length: 30 }, (_, i) => ({ kind: "text" as const, text: `thought ${i}` })),
			{ kind: "tool", id: "x", name: "bash", preview: "bun test", status: "running" },
		];
		const task = subagent("st_1", "running", { name: "librarian", model: "GPT-6 Astra", view, startedAt: 0 });
		const live = renderAgentPane({ task, now: 120_000, scroll: 0 }, 80, 12);
		const text = strip(live.lines);
		expect(live.lines.length).toBeLessThanOrEqual(12);
		expect(text).toContain("work st_1");
		expect(text).toContain("librarian · GPT-6 Astra");
		expect(text).toContain("hit 90%");
		expect(text).toContain("step one");
		expect(text).toContain("bash bun test");
		expect(text).toContain("q close");
		expect(live.lines).toHaveLength(12);
		expect(text).not.toContain("thought 0");
		const back = strip(renderAgentPane({ task, now: 120_000, scroll: live.maxScroll }, 80, 12).lines);
		expect(back).toContain("thought 0");
		expect(back).toContain("lines back");
		expect(strip(renderAgentPane({ now: 0, scroll: 0 }, 80, 12).lines)).toContain("waiting for the next subagent");
	});
});

function fakeHerdr(selfPane = "w1:p1") {
	const widths = new Map<string, number>([[selfPane, 200]]);
	const heights = new Map<string, number>([[selfPane, 40]]);
	const area = { width: 200, height: 40 };
	const alive = new Set<string>([selfPane]);
	const calls: string[][] = [];
	const started = new Map<string, string[]>();
	let next = 5;
	const run = async (args: string[]): Promise<string> => {
		calls.push(args);
		const [group, verb] = args;
		if (group === "pane" && verb === "layout") return JSON.stringify({ result: { layout: { area, panes: [...widths].map(([pane_id, width]) => ({ pane_id, rect: { width, height: heights.get(pane_id) ?? area.height } })) } } });
		if (group === "pane" && verb === "resize") {
			const id = args[args.indexOf("--pane") + 1] ?? "";
			const amount = Number(args[args.indexOf("--amount") + 1]);
			if (args.includes("right") || args.includes("left")) widths.set(id, (widths.get(id) ?? 0) + (args.includes("right") ? -1 : 1) * Math.round(amount * area.width));
			else heights.set(id, (heights.get(id) ?? 0) + (args.includes("down") ? -1 : 1) * Math.round(amount * area.height));
		}
		if (group === "pane" && verb === "split") {
			const from = args[args.indexOf("--pane") + 1] ?? selfPane;
			const keep = Number(args[args.indexOf("--ratio") + 1]);
			const id = `w1:p${next++}`;
			const width = widths.get(from) ?? 0;
			const height = heights.get(from) ?? area.height;
			if (args.includes("right")) {
				widths.set(from, Math.round(width * keep));
				widths.set(id, width - Math.round(width * keep));
				heights.set(id, height);
			} else {
				heights.set(from, Math.round(height * keep));
				heights.set(id, height - Math.round(height * keep));
				widths.set(id, width);
			}
			alive.add(id);
			return JSON.stringify({ result: { pane: { pane_id: id } } });
		}
		if (group === "pane" && verb === "run") started.set(args[2] ?? "", (args[3] ?? "").split(" "));
		if (group === "pane" && verb === "process-info") return JSON.stringify({ result: { process_info: { foreground_processes: [{ argv: started.get(args[3] ?? "") ?? [] }] } } });
		if (group === "pane" && verb === "get") return JSON.stringify({ result: { pane: alive.has(args[2] ?? "") ? { pane_id: args[2], tab_id: tabOf.get(args[2] ?? "") ?? "w1:t1", workspace_id: "w1" } : null } });
		if (group === "pane" && verb === "close") alive.delete(args[2] ?? "");
		if (group === "tab" && verb === "create") {
			const pane = `w1:p${next++}`;
			const tab = `w1:t${next++}`;
			alive.add(pane);
			tabOf.set(pane, tab);
			return JSON.stringify({ result: { tab: { tab_id: tab }, root_pane: { pane_id: pane } } });
		}
		if (group === "tab" && verb === "close") for (const [pane, tab] of tabOf) if (tab === args[2]) alive.delete(pane);
		return "{}";
	};
	const tabOf = new Map<string, string>();
	return { herdr: new Herdr(run, selfPane, { startAttempts: 2, startPollMs: 0, wait: async () => undefined }), run, alive, widths, heights, calls, area, tabOf };
}

describe("pane sizing", () => {
	test("a new pane asks Herdr for its size in cells, and resizeTo converts cells to Herdr's tab-share amount", async () => {
		const fake = fakeHerdr();
		const { paneId } = await fake.herdr.split({ title: "t", command: ["bun", "bin.ts"], size: "side", direction: "right", cells: 50 });
		const split = fake.calls.find((c) => c[1] === "split") ?? [];
		expect(split[split.indexOf("--ratio") + 1]).toBe("0.75");
		fake.widths.set(paneId, 80);
		expect(await fake.herdr.resizeTo(paneId, "width", 62)).toBe(62);
		const resize = fake.calls.find((c) => c[1] === "resize") ?? [];
		expect(resize).toEqual(["pane", "resize", "--pane", paneId, "--direction", "right", "--amount", "0.0900"]);
		// A row's leftmost pane shrinks by moving its right border left.
		fake.calls.length = 0;
		fake.widths.set(paneId, 80);
		await fake.herdr.resizeTo(paneId, "width", 62, "end");
		expect((fake.calls.find((c) => c[1] === "resize") ?? []).slice(4, 6)).toEqual(["--direction", "left"]);
	});
});

describe("dynamic sizing", () => {
	test("the strip follows the window's height and the agent column its width, within bounds", () => {
		expect(wantedStripRows(85)).toBe(15);
		expect(wantedStripRows(30)).toBe(4);
		expect(wantedStripRows(200)).toBe(20);
		expect(wantedColumnCols(322)).toBe(97);
		expect(wantedColumnCols(120)).toBe(38);
		expect(wantedColumnCols(500)).toBe(110);
	});

	test("the sizer resizes toward the target, then backs off once the person resized by hand, until the window or setting changes", async () => {
		const fake = fakeHerdr();
		const { paneId } = await fake.herdr.split({ title: "t", command: ["bun", "bin.ts"], size: "side", direction: "right", cells: 80 });
		const sizer = new AutoSizer(fake.herdr, paneId, "width", 0);
		await sizer.tick(1, () => 60);
		expect(fake.widths.get(paneId)).toBe(60);
		fake.widths.set(paneId, 90);
		await sizer.tick(2, () => 60);
		expect(sizer.heldByUser).toBe(true);
		await sizer.tick(3, () => 60);
		expect(fake.widths.get(paneId)).toBe(90);
		fake.area.width = 300;
		sizer.wake();
		await sizer.tick(4, () => 60);
		expect(sizer.heldByUser).toBe(false);
		expect(fake.widths.get(paneId)).toBe(60);
		fake.widths.set(paneId, 90);
		await sizer.tick(5, () => 60);
		expect(sizer.heldByUser).toBe(true);
		await sizer.tick(6, () => 50, "50");
		expect(sizer.heldByUser).toBe(false);
		expect(fake.widths.get(paneId)).toBe(50);
	});

	test("the strip sizes its height from its top border", async () => {
		const fake = fakeHerdr();
		const { paneId } = await fake.herdr.split({ title: "s", command: ["bun", "bin.ts"], size: "panel", direction: "down", cells: 10 });
		const sizer = new AutoSizer(fake.herdr, paneId, "height", 0);
		await sizer.tick(1, () => 14);
		expect(fake.heights.get(paneId)).toBe(14);
	});
});

describe("agent column", () => {
	test("each running agent opens in its own background tab of the session's workspace, up to the limit, leaving the session's layout alone", async () => {
		const dataDir = box();
		const fake = fakeHerdr();
		let rosterOpened = 0;
		const deps = { herdr: fake.herdr, dataDir, ownerPane: "w1:p1", roster: async () => `w1:roster${++rosterOpened}`, now: () => 1 };
		const first = await syncAgentPanes(deps, [subagent("a", "running")], 3);
		expect(first.assigned).toEqual(["a"]);
		expect(rosterOpened).toBe(1);
		const create = fake.calls.find((c) => c[0] === "tab" && c[1] === "create") ?? [];
		expect(create).toEqual(["tab", "create", "--workspace", "w1", "--label", "▶ work a", "--no-focus"]);
		const [a] = readSlots(dataDir, "w1:p1");
		expect(a).toEqual({ paneId: first.opened[0] ?? "", tabId: fake.tabOf.get(first.opened[0] ?? ""), taskId: "a", assignedAt: 1 });
		expect(fake.calls.some((c) => c[0] === "pane" && c[1] === "run" && c[2] === a?.paneId && (c[3] ?? "").includes("dashboard agent"))).toBe(true);
		expect(await syncAgentPanes(deps, [subagent("a", "running")], 3)).toEqual({ opened: [], assigned: [], closed: [] });
		const more = await syncAgentPanes(deps, [subagent("a", "running"), subagent("b", "running"), subagent("c", "running"), subagent("d", "running")], 3);
		expect(more.assigned).toEqual(["b", "c"]);
		// Each agent tab gets its own navigator, split beside the agent's pane; the session's tab is never split or resized.
		const agentPanes = readSlots(dataDir, "w1:p1").map((slot) => slot.paneId);
		const splits = fake.calls.filter((c) => c[0] === "pane" && c[1] === "split");
		expect(splits.map((c) => c[3])).toEqual(agentPanes);
		expect(fake.calls.filter((c) => c[0] === "pane" && c[1] === "run" && (c[3] ?? "").includes("dashboard roster") && (c[3] ?? "").includes("--nav"))).toHaveLength(3);
		expect(fake.calls.some((c) => c[1] === "resize")).toBe(false);
		expect(fake.widths.get("w1:p1")).toBe(200);
	});

	test("a finished agent's tab closes at once, a pane from the old column layout closes as a pane, and close empties the list", async () => {
		const dataDir = box();
		const fake = fakeHerdr();
		const deps = { herdr: fake.herdr, dataDir, ownerPane: "w1:p1", now: () => 5 };
		fake.tabOf.set("w1:p3", "w1:t3");
		writeSlots(dataDir, "w1:p1", [{ paneId: "w1:p3", tabId: "w1:t3", taskId: "old", assignedAt: 1 }, { paneId: "w1:p4", taskId: "gone", assignedAt: 2 }, { paneId: "w1:p6", taskId: "legacy", assignedAt: 2 }, { paneId: "w1:p2", tabId: "w1:t2", taskId: "live", assignedAt: 3 }]);
		fake.alive.add("w1:p3");
		fake.alive.add("w1:p6");
		fake.alive.add("w1:p2");
		const result = await syncAgentPanes(deps, [subagent("old", "done"), subagent("legacy", "done"), subagent("live", "running")], 4);
		expect(result).toEqual({ opened: [], assigned: [], closed: ["w1:p3", "w1:p6"] });
		expect(fake.calls).toContainEqual(["tab", "close", "w1:t3"]);
		expect(fake.calls).toContainEqual(["pane", "close", "w1:p6"]);
		expect(readSlots(dataDir, "w1:p1")).toEqual([{ paneId: "w1:p2", tabId: "w1:t2", taskId: "live", assignedAt: 3 }]);
		expect(await closeAgentPanes(deps)).toBe(1);
		expect(fake.calls).toContainEqual(["tab", "close", "w1:t2"]);
		expect(readSlots(dataDir, "w1:p1")).toEqual([]);
	});

	test("opening an agent from the roster brings its tab to the front, pins a finished one, and a full set of running agents refuses", async () => {
		const dataDir = box();
		const fake = fakeHerdr();
		const deps = { herdr: fake.herdr, dataDir, ownerPane: "w1:p1", now: () => 7 };
		const shown = await showAgentPane(deps, subagent("done-1", "done"), 2);
		expect(shown.opened).toBe(true);
		const tabId = fake.tabOf.get(shown.paneId);
		expect(fake.calls.at(-1)).toEqual(["tab", "focus", tabId ?? ""]);
		expect(readSlots(dataDir, "w1:p1")).toEqual([{ paneId: shown.paneId, tabId, taskId: "done-1", assignedAt: 7, pinned: true }]);
		expect((await syncAgentPanes(deps, [subagent("done-1", "done"), subagent("r1", "running")], 2)).closed).toEqual([]);
		expect(await showAgentPane(deps, subagent("done-1", "done"), 2)).toEqual({ paneId: shown.paneId, opened: false });
		expect(await showAgentPane(deps, subagent("done-2", "done"), 2)).toEqual({ paneId: shown.paneId, opened: false });
		expect(readSlots(dataDir, "w1:p1").map((s) => [s.taskId, s.pinned === true])).toEqual([["done-2", true], ["r1", false]]);
		writeSlots(dataDir, "w1:p1", readSlots(dataDir, "w1:p1").map((s) => (s.pinned ? { paneId: s.paneId, taskId: "r2", assignedAt: 8 } : s)));
		await expect(showAgentPane(deps, subagent("done-3", "done"), 2)).rejects.toThrow("show running agents");
	});

	test("a new goal can hide completed roster history without closing a pinned finished agent", async () => {
		const dataDir = box();
		const fake = fakeHerdr();
		const deps = { herdr: fake.herdr, dataDir, ownerPane: "w1:p1", now: () => 3_000 };
		const shown = await showAgentPane(deps, subagent("old", "done"), 2);
		const active = subagent("active", "running", { sessions: ["s"], startedAt: 1_000 });
		const visible = sessionTasks([subagent("old", "done", { sessions: ["s"], startedAt: 1_000 }), active], "s", [], 2_000);
		expect(visible.map((task) => task.id)).toEqual(["active"]);
		expect((await syncAgentPanes(deps, visible, 2)).closed).toEqual([]);
		expect(readSlots(dataDir, "w1:p1").find((slot) => slot.taskId === "old")).toMatchObject({ paneId: shown.paneId, pinned: true });
	});

	test("an expired legacy pinned job without metadata releases its ghost slot while valid pins remain", async () => {
		const dataDir = box();
		const fake = fakeHerdr();
		const archived: BackgroundJob = { id: "saved", kind: "eval", description: "review logs", startedAt: 1_000 };
		const slots = [
			{ paneId: "w1:p10", tabId: "w1:t10", taskId: "job:eval:expired", assignedAt: 1_000, pinned: true },
			{ paneId: "w1:p11", tabId: "w1:t11", taskId: "finished-agent", assignedAt: 1_000, pinned: true },
			{ paneId: "w1:p12", tabId: "w1:t12", taskId: "job:eval:saved", assignedAt: 1_000, pinned: true, job: archived },
		];
		for (const slot of slots) {
			fake.alive.add(slot.paneId);
			fake.tabOf.set(slot.paneId, slot.tabId);
		}
		writeSlots(dataDir, "w1:p1", slots);
		const result = await syncAgentPanes({ herdr: fake.herdr, dataDir, ownerPane: "w1:p1" }, [], 3);
		expect(result.closed).toEqual(["w1:p10"]);
		expect(fake.calls).toContainEqual(["tab", "close", "w1:t10"]);
		expect(readSlots(dataDir, "w1:p1").map((slot) => slot.taskId)).toEqual(["finished-agent", "job:eval:saved"]);
	});
});

describe("roster and watchdog", () => {
	test("the roster lists every agent, marks the ones with a tab, and maps clicks to rows", () => {
		expect(clickedRows("\x1b[<0;10;7M\x1b[<0;10;7m\x1b[<2;4;9M")).toEqual([6]);
		expect(clickedCells("\x1b[<0;10;7M\x1b[<2;4;9M")).toEqual([{ x: 9, row: 6 }]);
		const rows = new Map<number, string>();
		const tasks = [subagent("a", "running", { stats: { totalTokens: 1000, costUsd: 0.5 } }), subagent("b", "done")];
		const lines = renderRoster({ tasks, paneByTask: { a: "w1:p5" }, limit: 4, rows, now: 0 }, 70, 12);
		const text = lines.map((l) => l.replace(/\x1b\[[0-9;]*m/g, ""));
		expect(lines).toHaveLength(12);
		expect(text[0]).toContain("Agents 1 running · 1 done");
		const rowOf = (id: string): number => [...rows].find(([, task]) => task === id)?.[0] ?? -1;
		expect(text[rowOf("a")]).toContain("work a");
		expect(text[rowOf("a")]).toContain("▣");
		expect(text[rowOf("b")]).toContain("work b");
		expect(text[rowOf(OMO_ROW)]).toContain("OmO");
		expect(rowOf(OMO_ROW)).toBeLessThan(rowOf("a"));
		expect(text.at(-1)).toContain("0 = OmO");
		expect(text.at(-1)).toContain("q closes this column");
		// The copy in an agent's tab marks that agent as the current tab, and q closes only that tab.
		const nav = renderRoster({ tasks, paneByTask: { a: "w1:p5" }, limit: 4, rows, now: 0, here: "a", navigator: true }, 70, 12).map((l) => l.replace(/\x1b\[[0-9;]*m/g, ""));
		expect(nav[rowOf("a")]).toContain("here");
		expect(nav[rowOf(OMO_ROW)]).not.toContain("here");
		expect(nav.at(-1)).toContain("q closes this tab");
	});


	test("the watchdog shows only when there is something to see", () => {
		const base = { minutes: 10, action: "notify" as const, mode: "running" as const, busy: true, lastProgressAt: 0, inTool: false, stalled: false, retries: 0, updatedAt: 290_000 };
		const render = (watchdog: WatchdogState | undefined, now = 300_000): string => strip(renderStrip({ view: emptyView(), quota: { providers: [], api: [] }, ...(watchdog ? { watchdog } : {}), ended: false, now }, 200, 12));
		expect(render(base)).toContain("quiet 5m / 10m");
		expect(render({ ...base, inTool: true })).toContain("tool quiet 5m / 30m");
		expect(render({ ...base, stalled: true, action: "retry", retries: 1 })).toContain("stalled · retried 1×");
		expect(render({ ...base, busy: false })).not.toContain("Watchdog");
		expect(render({ ...base, mode: "paused", timer: { deadline: 900_000, action: "pause" } })).toContain("⏸ paused");
		expect(render({ ...base, busy: false, timer: { deadline: 900_000, action: "pause" } })).toContain("⏲ 10m left");
		expect(render(base, 400_000)).not.toContain("Watchdog");
	});
});

describe("pane processes", () => {
	function fixture() {
		const root = box();
		const dataDir = join(root, "data");
		const taskDir = join(root, "tasks");
		const sessionsDir = join(root, "sessions");
		mkdirSync(taskDir, { recursive: true });
		mkdirSync(join(sessionsDir, "proj"), { recursive: true });
		const now = Date.parse("2026-09-27T12:00:00Z");
		const record = (id: string, parent: string, child: string): void => {
			writeFileSync(join(taskDir, `${id}.json`), JSON.stringify({ task_id: id, name: id, task_summary: `do ${id}`, status: "running", updated_at: new Date(now).toISOString(), parent_session_id: parent, root_session_id: parent, child_session_id: child }));
			mkdirSync(join(root, "children", id, "sessions", id), { recursive: true });
			writeFileSync(join(root, "children", id, "sessions", id, `2026_${child}.jsonl`), assistant({ input: 10, cacheRead: 30, cacheWrite: 0, output: 4, cost: 0.01 }, [{ type: "text", text: `working on ${id}` }]));
		};
		record("mine", "owner-session", "child-1");
		record("theirs", "other-session", "child-2");
		// OmO 5 leaves child_session_id out while a task runs; the newest log beside the store is the live one.
		writeFileSync(join(taskDir, "anon.json"), JSON.stringify({ task_id: "anon", task_summary: "do anon", status: "running", updated_at: new Date(now).toISOString(), parent_session_id: "owner-session", root_session_id: "owner-session" }));
		mkdirSync(join(root, "children", "anon", "sessions", "anon"), { recursive: true });
		writeFileSync(join(root, "children", "anon", "sessions", "anon", "2026-01_old.jsonl"), assistant(usage0, [{ type: "text", text: "stale run" }]));
		writeFileSync(join(root, "children", "anon", "sessions", "anon", "2026-02_new.jsonl"), assistant(usage0, [{ type: "text", text: "resumed run" }]));
		writeFileSync(join(sessionsDir, "proj", "2026_owner-session.jsonl"), todoState([{ name: "P", tasks: [{ content: "t", status: "in_progress" }] }]));
		writeOwner(dataDir, "w1:p1", { sessionId: "owner-session", pid: process.pid, updatedAt: now });
		const renames: string[][] = [];
		const base = {
			dataDir, ownerPane: "w1:p1", sessionsDir, taskDir, quota: () => QUOTA, now: () => now,
			run: async (args: string[]) => {
				renames.push(args);
				return "{}";
			},
		};
		return { base, dataDir, renames };
	}

	test("the strip shows the session's todo and quota and titles itself with progress", () => {
		const { base, renames } = fixture();
		const text = strip(sessionPaneRenderer({ ...base, rows: () => 15, selfPane: "w1:p2" }).render(200, 0));
		expect(text).toContain("Todo 0/1");
		expect(text).toContain("ChatGPT / Codex");
		expect(renames.filter((args) => args[1] === "rename")).toEqual([["pane", "rename", "w1:p2", "OmO Todo 0/1"]]);
	});

	test("the Todo, Session and Quota HUDs each draw only their own column and title their pane", () => {
		const { base, renames } = fixture();
		const todo = strip(sessionPaneRenderer({ ...base, rows: () => 10, selfPane: "w1:p4" }, "todo").render(70, 0));
		const stats = strip(sessionPaneRenderer({ ...base, rows: () => 10, selfPane: "w1:p5" }, "stats").render(60, 0));
		const quota = strip(sessionPaneRenderer({ ...base, rows: () => 10, selfPane: "w1:p6" }, "quota").render(80, 0));
		expect(todo).toContain("Todo 0/1");
		expect(todo).not.toContain("ChatGPT");
		expect(stats).toContain("Usage");
		expect(stats).not.toContain("Todo");
		expect(quota).toContain("ChatGPT / Codex");
		expect(quota).not.toContain("Usage");
		expect(renames.filter((args) => args[1] === "rename").map((args) => args.slice(2))).toEqual([["w1:p4", "OmO Todo 0/1"], ["w1:p5", "OmO Session"], ["w1:p6", "OmO Quota"]]);
	});

	test("hovering or clicking a multi-account provider in the Quota pane shows each account's usage", () => {
		const { base } = fixture();
		const pane = sessionPaneRenderer({ ...base, rows: () => 10, selfPane: "w1:p6" }, "quota");
		expect(pane.mouse).toBe("hover");
		const lines = strip(pane.render(90, 0)).split("\n");
		expect(lines.join("\n")).not.toContain("↳");
		const row = lines.findIndex((line) => line.includes("ChatGPT / Codex"));
		const claude = lines.findIndex((line) => line.includes("Claude"));
		const at = (r: number, button = 35): string => `\x1b[<${button};5;${r + 1}M`;
		// Hover: the breakdown follows the pointer and goes when it leaves the line.
		pane.onKey(at(row));
		const hovered = strip(pane.render(90, 0)).split("\n");
		expect(hovered[row + 1]).toContain("↳");
		expect(hovered[row + 1]).toContain("default=login-4 30.0%");
		expect(hovered[row + 1]).toContain("login-2 1.0%");
		pane.onKey(at(claude));
		expect(strip(pane.render(90, 0))).not.toContain("↳");
		// Click pins it until clicked again; a one-account provider has none.
		pane.onKey(at(row, 0));
		pane.onKey(at(0));
		expect(strip(pane.render(90, 0))).toContain("login-2 1.0%");
		pane.onKey(at(row, 0));
		expect(strip(pane.render(90, 0))).not.toContain("↳");
	});

	test("in a short pane the account breakdown opens right below its line, or takes the bottom rows when it would not fit there", () => {
		const input = { view: emptyView(), quota: QUOTA, ended: false, now: 0 };
		const rows = new Map<number, string>();
		const lines = strip(quotaColumnLines(input, 90, 4, { focus: "chatgpt-subscription", rows })).split("\n");
		expect(lines).toHaveLength(4);
		expect(lines[1]).toContain("Codex");
		expect(lines[1]).toContain("default");
		expect(lines[2]).toContain("login-2 1.0%");
		expect(rows.get(1)).toBe("chatgpt-subscription");
		const tight = strip(quotaColumnLines(input, 90, 2, { focus: "chatgpt-subscription", rows })).split("\n");
		expect(tight).toHaveLength(2);
		expect(tight[1]).toContain("login-2 1.0%");
		expect(rows.size).toBe(0);
	});

	test("pointer reports decode presses and moves, ignoring other buttons and releases", () => {
		expect(pointerEvents("\x1b[<0;3;4M\x1b[<35;7;2M\x1b[<0;3;4m\x1b[<2;1;1M")).toEqual([{ kind: "press", x: 2, row: 3 }, { kind: "move", x: 6, row: 1 }]);
	});

	test("the clock pane on top of the agent column shows the time with seconds and its zone, the date and the model badge", () => {
		const at = Date.parse("2026-09-27T17:25:42Z");
		const lines = strip(renderClock({ model: "claude-opus-5-5:high", now: at, timeZone: "UTC" }, 70, 3)).split("\n");
		expect(lines).toHaveLength(3);
		expect(lines[0]).toContain(new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit", second: "2-digit", timeZone: "UTC" }).format(at));
		expect(lines[0]).toContain(":42");
		expect(lines[0]).toContain("UTC");
		expect(lines[1]).toContain(new Intl.DateTimeFormat(undefined, { weekday: "long", month: "long", day: "numeric", year: "numeric", timeZone: "UTC" }).format(at));
		expect(lines[2]).toContain("◉ claude-opus-5-5:high");
		expect(lines.join("\n")).not.toMatch(/[█▀▄]/);
		const tall = strip(renderClock({ model: "m", sessionId: "019a2b3c-session", now: at, timeZone: "UTC" }, 70, 7)).split("\n");
		expect(tall).toHaveLength(7);
		// Five lines (time, date, model, session, last run) centred in seven rows: one blank row on top.
		expect(tall[0]!.trim()).toBe("");
		expect(tall[1]).toContain(":42");
		expect(tall[3]).toContain("◉ m");
		expect(tall[4]).toContain("session 019a2b3c-session");
		expect(tall[5]).toContain("no run yet");
		expect(strip(renderClock({ now: at }, 70, 5))).toContain("session not reported yet");
		expect(strip(renderRoster({ tasks: [], paneByTask: {}, limit: 4, now: at }, 90, 6)).split("\n")[0]).toContain("Agents");
	});

	test("the roster lists only this session's subagents and titles itself with the running count", () => {
		const { base, renames } = fixture();
		const text = strip(rosterPaneRenderer({ ...base, rows: () => 12, selfPane: "w1:p3" }).render(80, 0));
		expect(text).toContain("do mine");
		expect(text).toContain("do anon");
		expect(text).not.toContain("do theirs");
		expect(text).toContain("2 running");
		expect(renames.filter((args) => args[1] === "rename")).toEqual([["pane", "rename", "w1:p3", "OmO Agents 2 running"]]);
	});

	test("an agent's tab carries its state in its label, leads back to the OmO tab, and q closes the tab", async () => {
		const { base, dataDir } = fixture();
		const calls: string[][] = [];
		const focused = Promise.withResolvers<string[]>();
		const closed = Promise.withResolvers<string[]>();
		const run = async (args: string[]): Promise<string> => {
			calls.push(args);
			if (args[0] === "tab" && args[1] === "focus") focused.resolve(args);
			if (args[0] === "tab" && args[1] === "close") closed.resolve(args);
			if (args[0] === "pane" && args[1] === "get") return JSON.stringify({ result: { pane: { pane_id: args[2], tab_id: "w1:t1", workspace_id: "w1" } } });
			return "{}";
		};
		writeSlots(dataDir, "w1:p1", [{ paneId: "w1:p9", tabId: "w1:t4", taskId: "mine", assignedAt: 1 }]);
		const pane = agentPaneRenderer({ ...base, run, rows: () => 12, selfPane: "w1:p9" });
		const text = strip(pane.render(90, 0));
		expect(text).toContain("← OmO");
		expect(calls).toContainEqual(["tab", "rename", "w1:t4", "▶ do mine"]);
		pane.render(90, 1);
		expect(calls.filter((args) => args[0] === "tab" && args[1] === "rename")).toHaveLength(1);
		expect(pane.onKey("\x1b[<0;3;12M")).toBeUndefined();
		expect(await focused.promise).toEqual(["tab", "focus", "w1:t1"]);
		// Letters are typed into the message to the subagent, as in OmO's input; ctrl+c on an empty input closes the tab.
		expect(pane.onKey("q")).toBeUndefined();
		expect(pane.onKey("\x7f")).toBeUndefined();
		expect(pane.onKey("\u0003")).toBe("quit");
		expect(await closed.promise).toEqual(["tab", "close", "w1:t4"]);
		expect(calls.some((args) => args[0] === "pane" && args[1] === "close")).toBe(false);
	}, 5_000);

	test("the roster goes back to the OmO tab by click, 0 or o; the navigator copy in an agent's tab closes only that tab", async () => {
		const { base } = fixture();
		const calls: string[][] = [];
		let wake = Promise.withResolvers<void>();
		const run = async (args: string[]): Promise<string> => {
			calls.push(args);
			wake.resolve();
			if (args[0] === "pane" && args[1] === "get") return JSON.stringify({ result: { pane: { pane_id: args[2], tab_id: args[2] === "w1:p1" ? "w1:t1" : "w1:t7", workspace_id: "w1" } } });
			return "{}";
		};
		const until = async (done: () => boolean): Promise<void> => {
			while (!done()) {
				wake = Promise.withResolvers<void>();
				await wake.promise;
			}
		};
		const focused = (): string[] => calls.filter((c) => c[0] === "tab" && c[1] === "focus").map((c) => c[2] ?? "");
		const home = rosterPaneRenderer({ ...base, run, rows: () => 12, selfPane: "w1:p2" });
		expect(strip(home.render(70, 0))).toContain("◀ OmO");
		expect(home.onKey("0")).toBeUndefined();
		expect(home.onKey("o")).toBeUndefined();
		await until(() => focused().length === 2);
		expect(focused()).toEqual(["w1:t1", "w1:t1"]);
		const nav = rosterPaneRenderer({ ...base, run, rows: () => 12, selfPane: "w1:p7", navigator: true });
		const omoRow = strip(nav.render(70, 0)).split("\n").findIndex((line) => line.includes("◀ OmO"));
		expect(omoRow).toBeGreaterThan(0);
		nav.onKey(`\x1b[<0;5;${omoRow + 1}M`);
		await until(() => focused().length === 3);
		expect(focused().at(-1)).toBe("w1:t1");
		expect(nav.onKey("q")).toBe("quit");
		await until(() => calls.some((c) => c[0] === "tab" && c[1] === "close"));
		expect(calls).toContainEqual(["tab", "close", "w1:t7"]);
		expect(calls.some((c) => c[0] === "pane" && c[1] === "close")).toBe(false);
	}, 5_000);

	test("an agent pane shows the subagent its slot names and follows reassignment", async () => {
		const { base, dataDir, renames } = fixture();
		const pane = agentPaneRenderer({ ...base, rows: () => 12, selfPane: "w1:p9" });
		expect(strip(pane.render(90, 0))).toContain("waiting for the next subagent");
		writeSlots(dataDir, "w1:p1", [{ paneId: "w1:p9", taskId: "mine", assignedAt: 1 }]);
		const later = agentPaneRenderer({ ...base, rows: () => 12, selfPane: "w1:p9" });
		const text = strip(later.render(90, 0));
		expect(text).toContain("do mine");
		expect(text).toContain("working on mine");
		expect(text).toContain("hit 75%");
		expect(renames.filter((args) => args[1] === "rename").at(-1)).toEqual(["pane", "rename", "w1:p9", "▶ do mine"]);
		expect(later.onKey("\u0003")).toBe("quit");
		expect(later.onKey("\x1b[<0;3;12M")).toBeUndefined();
		writeSlots(dataDir, "w1:p1", [{ paneId: "w1:p9", taskId: "anon", assignedAt: 2 }]);
		const anon = strip(agentPaneRenderer({ ...base, rows: () => 12, selfPane: "w1:p9" }).render(90, 0));
		expect(anon).toContain("resumed run");
		expect(anon).not.toContain("stale run");
	});
});

describe("task stores", () => {
	test("OmO 5's per-project store is read first and the legacy global store still counts", () => {
		const root = box();
		const local = join(root, "project", ".omo", "senpi-task", "tasks");
		const legacy = join(root, "home", "tasks");
		mkdirSync(local, { recursive: true });
		mkdirSync(legacy, { recursive: true });
		const now = Date.parse("2026-09-27T12:00:00Z");
		const put = (dir: string, id: string, summary: string): void =>
			writeFileSync(join(dir, `${id}.json`), JSON.stringify({ task_id: id, task_summary: summary, status: "running", updated_at: new Date(now).toISOString() }));
		put(local, "st_1", "local copy");
		put(legacy, "st_1", "legacy copy");
		put(legacy, "st_2", "old engine task");
		expect(taskDirs(join(root, "project"))[0]).toBe(local);
		expect(collectTasks(now, [local, legacy]).map((t) => `${t.id}:${t.summary}`).sort()).toEqual(["st_1:local copy", "st_2:old engine task"]);
	});

	test("a configured task.state_dir is followed like OmO: the project's config over the user's, JSONC allowed", () => {
		const root = box();
		const home = join(root, "home");
		const project = join(home, "code", "app");
		mkdirSync(join(home, ".omo"), { recursive: true });
		mkdirSync(join(project, ".omo"), { recursive: true });
		const agentDirKeys = ["OMO_CODING_AGENT_DIR", "SENPI_CODING_AGENT_DIR", "PI_CODING_AGENT_DIR"] as const;
		const previous = { home: process.env.HOME, dir: process.env.OMO_TASK_DIR, agentDirs: agentDirKeys.map((key) => process.env[key]) };
		process.env.HOME = home;
		delete process.env.OMO_TASK_DIR;
		for (const key of agentDirKeys) delete process.env[key];
		try {
			// No config and no populated in-project store: OmO's native per-project store under the agent dir.
			const native = taskDirs(project)[0] ?? "";
			expect(native.startsWith(join(home, ".omo", "agent", "projects", "app-"))).toBe(true);
			expect(native.endsWith(join("senpi-task", "tasks"))).toBe(true);
			writeFileSync(join(home, ".omo", "omo.jsonc"), `{ "task": { "state_dir": "${join(root, "user-store")}" } }`);
			expect(taskDirs(project)[0]).toBe(join(root, "user-store", "tasks"));
			writeFileSync(join(project, ".omo", "omo.jsonc"), `{\n  // tasks next to the code\n  "task": { "state_dir": "var/tasks", /* relative */ },\n}`);
			expect(taskDirs(project)[0]).toBe(join(project, "var", "tasks", "tasks"));
			expect(taskDirs(project)[1]).toBe(join(home, ".omo", "senpi-task", "tasks"));
		} finally {
			process.env.HOME = previous.home;
			if (previous.dir !== undefined) process.env.OMO_TASK_DIR = previous.dir;
			agentDirKeys.forEach((key, index) => {
				const value = previous.agentDirs[index];
				if (value !== undefined) process.env[key] = value;
			});
		}
	});

	test("a legacy todo list with statuses OmO no longer uses reads as pending work, as OmO migrates it; v2 phases stay strict", () => {
		expect(todosFromPayload({ todos: [{ content: "wait on review", status: "blocked" }, { content: "ship", status: "completed" }] })).toEqual([
			{ name: "Tasks", tasks: [{ content: "wait on review", status: "pending" }, { content: "ship", status: "completed" }] },
		]);
		expect(todosFromPayload({ schema: "v2", phases: [{ name: "P", tasks: [{ content: "x", status: "blocked" }] }] })).toBeUndefined();
		expect(todosFromPayload({ schema: "v2", todos: [{ content: "x", status: "pending" }] })).toBeUndefined();
	});

	test("interrupted tasks keep their own state and lost ones read as stale, not failed", () => {
		const record = (status: string) => taskFromRecord({ task_id: "st_1", status, updated_at: new Date(0).toISOString() }, 0, 0)?.state;
		expect(record("interrupted")).toBe("interrupted");
		expect(record("lost")).toBe("stale");
		expect(record("error")).toBe("failed");
	});

	test("a subagent's own subagents belong to the session, found through the subagent's log while it runs", () => {
		const tasks = join(box(), ".omo", "senpi-task", "tasks");
		mkdirSync(tasks, { recursive: true });
		const now = Date.parse("2026-09-27T12:00:00Z");
		const put = (id: string, parent: string, extra: Record<string, unknown> = {}): void =>
			writeFileSync(join(tasks, `${id}.json`), JSON.stringify({ task_id: id, status: "running", parent_session_id: parent, root_session_id: parent, updated_at: new Date(now).toISOString(), ...extra }));
		put("st_child", "main");
		put("st_grandchild", "child-session", { child_session_id: "grandchild-session" });
		put("st_great", "grandchild-session");
		put("st_other", "someone-else");
		const logs = join(dirname(tasks), "children", "st_child", "sessions", "st_child");
		mkdirSync(logs, { recursive: true });
		writeFileSync(join(logs, "2026-09-27T11-59-00.000Z_file-name-id.jsonl"), `${JSON.stringify({ type: "session", version: 3, id: "child-session" })}\n`);
		expect(sessionTasks(collectTasks(now, [tasks]), "main", [tasks]).map((t) => t.id).sort()).toEqual(["st_child", "st_grandchild", "st_great"]);
	});

	test("a new goal hides old completed tasks without hiding earlier active work or treating Todo as task history", () => {
		const tasks = [
			subagent("old", "done", { startedAt: 1_000, sessions: ["s"] }),
			subagent("active", "running", { startedAt: 1_000, sessions: ["s"] }),
			subagent("new", "done", { startedAt: 3_000, sessions: ["s"] }),
		];
		expect(sessionTasks(tasks, "s", [], 2_000).map((task) => task.id)).toEqual(["active", "new"]);
		expect(sessionTasks(tasks, "next-session", [], 2_000)).toEqual([]);
	});

	test("native team and DAG ownership fields survive task collection", () => {
		const task = taskFromRecord({
			task_id: "st_member", status: "running", parent_session_id: "s", updated_at: new Date(2_000).toISOString(),
			team_run_id: "team-1", team_name: "squad", team_member_name: "reviewer",
			owner: { kind: "dag", runId: "dag-1", nodeId: "review", fingerprint: "hash" },
		}, 2_000, 2_000);
		expect(task).toMatchObject({ teamRunId: "team-1", teamName: "squad", teamMemberName: "reviewer", dagRunId: "dag-1", dagNodeId: "review" });
	});

	test("the native goal store scopes completed agents independently of Todo resets and session rebinding", () => {
		const root = box();
		const sessionDir = join(root, "sessions");
		const taskDir = join(root, "tasks");
		const dataDir = join(root, "data");
		const log = join(sessionDir, "2026_s.jsonl");
		mkdirSync(join(sessionDir, "extensions", "goal"), { recursive: true });
		mkdirSync(taskDir, { recursive: true });
		const goal = (id: string, createdAt: number): void => writeFileSync(join(sessionDir, "extensions", "goal", "s.json"), JSON.stringify({ version: 1, goal: { id, createdAt } }));
		const record = (id: string, status: string): void => writeFileSync(join(taskDir, `${id}.json`), JSON.stringify({
			task_id: id, task_summary: id, status, parent_session_id: "s", root_session_id: "s", created_at: new Date(1_000).toISOString(), updated_at: new Date(10_000).toISOString(),
		}));
		record("finished", "completed");
		record("working", "running");
		goal("goal-one", 0);
		writeFileSync(log, todoState([{ name: "A", tasks: [{ content: "t", status: "completed" }] }]));
		writeOwner(dataDir, "w1:p1", { sessionId: "s", sessionFile: log, sessionDir, pid: process.pid, updatedAt: 10_000 });
		let now = 10_000;
		const roster = rosterPaneRenderer({ dataDir, ownerPane: "w1:p1", sessionsDir: sessionDir, taskDir, quota: () => QUOTA, now: () => now, rows: () => 14 });
		expect(strip(roster.render(90, 0))).toContain("finished");
		writeFileSync(log, todoState([]));
		now = 12_000;
		expect(strip(roster.render(90, 1))).toContain("finished");
		goal("goal-two", 5);
		expect(goalScope(sessionDir, "s")).toEqual({ id: "goal-two", startedAt: 5_000 });
		const next = strip(roster.render(90, 2));
		expect(next).not.toContain("finished");
		expect(next).toContain("working");
		writeOwner(dataDir, "w1:p1", { sessionId: "other", sessionDir, pid: process.pid, updatedAt: 12_000 });
		now = 14_000;
		const switched = strip(roster.render(90, 3));
		expect(switched).not.toContain("working");
	});
});

describe("HUD in the Todo pane", () => {
	test("an unsaved session renders its reported HUD without waiting for a log file", () => {
		const dataDir = box();
		writeOwner(dataDir, "owner", { sessionId: "unsaved", pid: process.pid, updatedAt: 0 });
		writeHud(dataDir, "owner", { statuses: {}, updatedAt: 0, totals: { input: 10, output: 20, cacheRead: 0, cacheWrite: 0, cost: 1.25 } });
		const pane = sessionPaneRenderer({ dataDir, ownerPane: "owner", sessionsDir: box(), quota: () => ({ providers: [], api: [] }), rows: () => 12 });
		const text = strip(pane.render(200, 0));
		expect(text).toContain("$1.250");
		expect(text).not.toContain("waiting for the OmO session");
	});

	const hud: HudSnapshot = {
		statuses: { "native-badge": "(😺 OmO Native by Q Kim)", memory: "mem:omo-mods-3e4845ad just now (+15)", "omo-mods.usage": "⛁ codex 63%", "omo-mods.guard": "repair patched", "omo-mods.control": "⏸ paused" },
		context: { tokens: 549_200, window: 1_000_000, percent: 54.92 },
		totals: { input: 132, output: 239_000, cacheRead: 47_200_000, cacheWrite: 1_900_000, cost: 23.883, latestCacheHitRate: 99.5 },
		model: "claude-opus-5-5:high",
		updatedAt: 0,
	};

	test("the footer keeps only what needs attention where you type: a nearly full context, pause, timer, Aside", () => {
		const statuses = new Map(Object.entries(hud.statuses));
		const line = strip([slimFooterLine({ cwd: "/x", branch: "main", model: "claude-opus-5-5:high", context: hud.context, statuses }, 160)]);
		expect(line).toContain("⏸ paused");
		expect(line).not.toContain("549K/1M");
		expect(line).not.toContain("claude-opus-5-5");
		expect(line).not.toContain("mem:");
		expect(line).not.toContain("repair patched");
		expect(slimFooterLine({ cwd: "/x", context: hud.context, statuses: new Map() }, 160)).toBe("");
		expect(strip([slimFooterLine({ cwd: "/x", context: { tokens: 950_000, window: 1_000_000, percent: 95 }, statuses: new Map() }, 160)])).toContain("950K/1M (95.0%)");
	});

	test("the pane shows OmO's own figures, the memory status with its latest saves, and the moved statuses", () => {
		const memory = { status: hud.statuses.memory, saves: parseMemoryLog("1790485638\tmerge(reflection): step-count\n1790485547\tchore(facts): extract 7 facts\n") };
		const text = strip(renderStrip({ view: emptyView(), quota: { providers: [], api: [] }, hud: { ...hud, branch: "main" }, memory, cwd: `${process.env.HOME}/Developer/omo-mods`, ended: false, now: 1_790_485_700_000 }, 240, 12));
		const rows = text.split("\n");
		const directoryRow = rows.findIndex((row) => row.includes("pwd ~/Developer/omo-mods"));
		expect(directoryRow).toBeGreaterThanOrEqual(0);
		expect(rows[directoryRow]).not.toContain("main");
		expect(rows[directoryRow + 1]).toContain("git main");
		expect(text).not.toContain("Status");
		expect(text).toContain("CH 99.5% last · 96.1% session");
		expect(text).not.toMatch(/session\s*[█░]/);
		expect(text).not.toContain("Q Kim");
		expect(strip(renderStrip({ view: emptyView(), quota: { providers: [], api: [] }, ended: false, now: 0 }, 240, 12))).toContain("mem waiting for OmO to report");
		expect(strip(renderStrip({ view: emptyView(), quota: { providers: [], api: [] }, hud: { statuses: {}, updatedAt: 0 }, ended: false, now: 0 }, 240, 12))).toContain("mem not active in this session");
		expect(text).toContain("$23.883");
		expect(text).toContain("CH 99.5% last");
		expect(text).toContain("ctx 549K/1M (54.9%)");
		expect(text).not.toContain("claude-opus-5-5");
		expect(text).toContain("mem omo-mods-3e4845ad just now (+15) · 1m merge(");
		expect(memoryRepoFromStatus("mem:omo-mods-3e4845ad just now")).toMatch(/memory\/agents\/omo-mods-3e4845ad\/repo$/);
		expect(memoryRepoFromStatus("mem:../../etc now")).toBeUndefined();
	});

	test("the Todo pane process reads the published snapshot and fills memory saves from the repo log", async () => {
		const root = box();
		const dataDir = join(root, "data");
		const sessionsDir = join(root, "sessions");
		mkdirSync(join(sessionsDir, "proj"), { recursive: true });
		writeFileSync(join(sessionsDir, "proj", "2026_owner-session.jsonl"), todoState([{ name: "P", tasks: [{ content: "t", status: "pending" }] }]));
		writeOwner(dataDir, "w1:p1", { sessionId: "owner-session", pid: process.pid, updatedAt: 0 });
		writeHud(dataDir, "w1:p1", hud);
		let asked = "";
		const pane = sessionPaneRenderer({
			dataDir, ownerPane: "w1:p1", sessionsDir, taskDir: join(root, "tasks"), quota: () => ({ providers: [], api: [] }), rows: () => 12, now: () => 1_790_485_700_000,
			memoryLog: async (repo) => {
				asked = repo;
				return "1790485547\tchore(facts): extract 7 facts\n";
			},
		});
		pane.render(240, 0);
		await Promise.resolve();
		await Promise.resolve();
		const text = strip(pane.render(240, 1));
		expect(asked).toContain("omo-mods-3e4845ad");
		expect(text).toContain("chore(facts)");
		expect(text).toContain("$23.883");
	});
});

describe("dashboard settings", () => {
	test("every dashboard view inherits the main chat's custom agent directory", () => {
		const previous = process.env.OMO_CODING_AGENT_DIR;
		process.env.OMO_CODING_AGENT_DIR = "/custom/profile/agent";
		try {
			const views = [todoPaneSpec("owner", 8), hudPaneSpec("stats", "owner", "todo", 62), hudPaneSpec("quota", "owner", "stats", 75), clockPaneSpec("owner", 40), rosterPaneSpec("owner", "clock", 50)];
			for (const command of [agentPaneCommand("owner"), activityPaneSpec("owner").command, ...views.map((spec) => spec.command)]) {
				expect(command[command.indexOf("--agent-dir") + 1]).toBe("/custom/profile/agent");
			}
		} finally {
			if (previous === undefined) delete process.env.OMO_CODING_AGENT_DIR;
			else process.env.OMO_CODING_AGENT_DIR = previous;
		}
	});

	test("panes default on with Actions opt-in, 6 agent tabs, toggle independently, clamp the limit, and owner pointers round-trip", () => {
		const dataDir = box();
		const defaults: DashboardConfig = { todoPane: true, actionsPane: false, subagentPane: true, maxAgentPanes: 6, columnWidth: "auto", stripHeight: "auto", quotaMode: "used", hud: "pane", mouse: false, bottomRow: "one" };
		expect(readDashboardConfig(dataDir)).toEqual(defaults);
		expect(writeDashboardConfig(dataDir, { subagentPane: false })).toEqual({ ...defaults, subagentPane: false });
		expect(writeDashboardConfig(dataDir, { maxAgentPanes: 40 }).maxAgentPanes).toBe(8);
		expect(writeDashboardConfig(dataDir, { columnWidth: 500, stripHeight: 2 })).toMatchObject({ columnWidth: 160, stripHeight: 8 });
		expect(writeDashboardConfig(dataDir, { columnWidth: "auto", quotaMode: "left" })).toMatchObject({ columnWidth: "auto", stripHeight: 8, quotaMode: "left" });
		expect(readDashboardConfig(dataDir).subagentPane).toBe(false);
		expect(writeDashboardConfig(dataDir, { mouse: true }).mouse).toBe(true);
		expect(readDashboardConfig(dataDir).mouse).toBe(true);
		writeOwner(dataDir, "w1:p1", { sessionId: "s", pid: 1, updatedAt: 2, sessionFile: "/x.jsonl", contextWindow: 9 });
		expect(readOwner(dataDir, "w1:p1")).toEqual({ sessionId: "s", pid: 1, updatedAt: 2, sessionFile: "/x.jsonl", contextWindow: 9 });
		expect(readOwner(dataDir, "w2:p1")).toBeUndefined();
	});
});

describe("background jobs", () => {
	const monitor = { id: "bash_13", description: "upgrade finished", paused: false, startedAtMs: 500, command: "ssh bob 'while kill -0 9077'", filter: "^UPGRADE_EXITED", persistent: false, deadlineMs: 90_000, fireCount: 0, lastFiredAtMs: null };

	test("OmO's liveness events become the session's jobs, live ones first, and an ended job keeps how it ended", () => {
		let now = 1_000;
		const book = new JobBook(() => now);
		expect(book.apply("terminal_monitor_state", { activeCount: 1 })).toBe(false);
		expect(book.apply("wake_source_state", { source: "senpi-task", activeCount: 1, items: [{ id: "t1" }] })).toBe(false);
		book.apply("terminal_monitor_state", { activeCount: 1, monitors: [monitor] });
		book.apply("wake_source_state", { source: "terminal-background-sessions", activeCount: 1, items: [{ id: "bash_7", description: "npm run dev", startedAtMs: 600 }] });
		book.apply("wake_source_state", { source: "senpi-codemode", activeCount: 1, items: [{ id: "toolu_1", description: "Reading logs", startedAtMs: 700 }] });
		expect(book.jobs().map((job) => [jobKey(job), opensOwnTab(job)])).toEqual([["job:monitor:bash_13", true], ["job:background:bash_7", true], ["job:eval:toolu_1", false]]);
		expect(book.jobs()[0]).toMatchObject({ command: "ssh bob 'while kill -0 9077'", filter: "^UPGRADE_EXITED", deadlineAt: 90_000, fires: 0 });
		// The monitor leaves the list before its ended event arrives; the event then fills in how it ended.
		now = 2_000;
		book.apply("terminal_monitor_state", { activeCount: 0, monitors: [] });
		book.apply("terminal_monitor_ended", { id: "bash_13", description: "upgrade finished", startedAtMs: 500, endedAtMs: 1_900, reason: "killed", exitCode: null, fireCount: 2 });
		book.apply("wake_source_state", { source: "terminal-background-sessions", activeCount: 0, items: [] });
		const jobs = book.jobs();
		expect(jobs.map(jobKey)).toEqual(["job:eval:toolu_1", "job:background:bash_7", "job:monitor:bash_13"]);
		expect(jobs[2]).toMatchObject({ ended: "killed", exitCode: null, fires: 2, endedAt: 1_900 });
		expect(jobs[1]).toMatchObject({ ended: "done", endedAt: 2_000 });
		expect(jobs.filter(opensOwnTab)).toEqual([]);
		const dataDir = box();
		writeJobs(dataDir, "w1:p1", { sessionId: "s", updatedAt: 2_000, jobs });
		expect(readJobs(dataDir, "w1:p1")).toEqual({ sessionId: "s", updatedAt: 2_000, jobs });
		expect(readJobs(dataDir, "w2:p1")).toBeUndefined();
	});

	test("count-only snapshots retain known jobs and native DAG channels replace only their source", () => {
		let now = 2_000;
		const book = new JobBook(() => now);
		book.apply("wake_source_state", { source: "senpi-codemode", activeCount: 1, items: [{ id: "cell", description: "review", startedAtMs: 1_000 }] });
		book.apply("wake_source_state", { source: "senpi-codemode", activeCount: 1 });
		expect(book.jobs().find((job) => job.id === "cell")?.endedAt).toBeUndefined();
		expect(book.apply("wake_source_state", { source: "senpi-task", activeCount: 1, channels: [{ id: "st_1", description: "reviewer" }] })).toBe(false);
		book.apply("wake_source_state", { source: "omo-dag", activeCount: 1, channels: [{ id: "dag-1", description: "pipeline", startedAtMs: 1_500 }] });
		expect(book.jobs().find((job) => job.id === "dag-1")).toMatchObject({ kind: "dag", description: "pipeline" });
		now = 3_000;
		book.apply("wake_source_state", { source: "omo-dag", activeCount: 0, channels: [] });
		expect(book.jobs().find((job) => job.id === "dag-1")).toMatchObject({ endedAt: 3_000, ended: "done" });
		const endedDag = book.jobs().find((job) => job.id === "dag-1")!;
		expect(jobGlyph(endedDag)).toBe("·");
		expect(strip(renderRoster({ tasks: [], jobs: [endedDag], paneByTask: {}, limit: 6, now }, 90, 8))).not.toContain("✓");
		book.apply("wake_source_state", { source: "senpi-codemode", activeCount: 0 });
		expect(book.jobs().find((job) => job.id === "cell")?.endedAt).toBe(3_000);
	});

	test("a new goal clears only completed job history while a session rebind discards old live jobs", () => {
		const book = new JobBook(() => 3_000);
		book.setScope("session", "goal-1");
		book.apply("wake_source_state", { source: "terminal-background-sessions", activeCount: 1, items: [{ id: "live", startedAtMs: 1_000 }] });
		book.apply("wake_source_state", { source: "omo-dag", activeCount: 1, channels: [{ id: "finished", startedAtMs: 1_000 }] });
		book.apply("wake_source_state", { source: "omo-dag", activeCount: 0, channels: [] });
		book.setScope("session", "goal-2");
		expect(book.jobs().map((job) => job.id)).toEqual(["live"]);
		book.setScope("next-session", "goal-3");
		expect(book.jobs()).toEqual([]);
	});

	test("count-only monitor snapshots preserve live work until the count is zero", () => {
		const book = new JobBook(() => 3_000);
		book.apply("terminal_monitor_state", { activeCount: 1, monitors: [monitor] });
		book.apply("terminal_monitor_state", { activeCount: 1 });
		expect(book.jobs().filter(opensOwnTab).map((job) => job.id)).toEqual([monitor.id]);
		book.apply("terminal_monitor_state", { activeCount: 0 });
		expect(book.jobs().filter(opensOwnTab)).toEqual([]);
		expect(book.jobs()[0]).toMatchObject({ id: monitor.id, endedAt: 3_000, ended: "done" });
	});

	test("session shutdown and next start restore native subscriptions exactly once", () => {
		const listeners = new Map<string, Set<(data: unknown) => void>>();
		const events = {
			on(channel: string, receive: (data: unknown) => void): () => void {
				const set = listeners.get(channel) ?? new Set();
				set.add(receive);
				listeners.set(channel, set);
				return () => set.delete(receive);
			},
		};
		const book = new JobBook(() => 2_000);
		let changed = 0;
		const feed = followJobs(events, book, () => { changed++; });
		const publish = (id: string): void => {
			for (const receive of listeners.get("wake_source_state") ?? []) receive({ source: "terminal-background-sessions", activeCount: 1, items: [{ id }] });
		};
		feed.start();
		feed.stop();
		book.endSession();
		publish("ignored");
		expect(book.jobs()).toEqual([]);
		feed.start();
		feed.start();
		publish("restored");
		book.setScope("next-session", "goal-2");
		expect(book.jobs().map((job) => job.id)).toEqual(["restored"]);
		expect(changed).toBe(1);
	});

	test("the roster groups native DAG and team members with their actual work", () => {
		const tasks = [
			subagent("node", "running", { summary: "run checks", dagRunId: "dag-1", dagNodeId: "checks" }),
			subagent("member", "running", { summary: "review patch", teamRunId: "team-1", teamName: "squad", teamMemberName: "reviewer" }),
		];
		const jobs: BackgroundJob[] = [{ id: "dag-1", kind: "dag", description: "pipeline", startedAt: 0 }];
		const rows = new Map<number, string>();
		const text = strip(renderRoster({ tasks, jobs, paneByTask: {}, limit: 6, rows, now: 2_000 }, 90, 18));
		expect(text).toContain("◇ pipeline  0/1 nodes");
		expect(text).toContain("checks · run checks");
		expect(text).toContain("◇ Team squad  1 member");
		expect(text).toContain("reviewer · review patch");
		expect([...rows.values()]).toEqual([OMO_ROW, "job:dag:dag-1", "node", "member"]);
	});

	const sectioned = (): { tasks: SubagentView[]; jobs: BackgroundJob[] } => ({
		tasks: [
			subagent("p1", "running"),
			subagent("p2", "done"),
			subagent("n1", "done", { dagRunId: "dag-1", dagNodeId: "plan" }),
			subagent("n2", "running", { dagRunId: "dag-1", dagNodeId: "build" }),
			subagent("n3", "queued", { dagRunId: "dag-1", dagNodeId: "ship" }),
			subagent("m1", "running", { teamRunId: "team-1", teamName: "squad", teamMemberName: "reviewer" }),
			subagent("m2", "running", { teamRunId: "team-1", teamName: "squad", teamMemberName: "tester" }),
		],
		jobs: [
			{ id: "dag-1", kind: "dag", description: "pipeline", startedAt: 0 },
			{ id: "bash_13", kind: "monitor", description: "upgrade finished", startedAt: 0 },
		],
	});

	test("the roster files subagents, workflow runs, teams and background jobs under their own headings, numbered on across them", () => {
		const { tasks, jobs } = sectioned();
		const rows = new Map<number, string>();
		const keys = new Map<string, string>();
		const lines = strip(renderRoster({ tasks, jobs, paneByTask: {}, limit: 6, rows, keys, now: 2_000 }, 90, 30)).split("\n");
		const at = (needle: string): number => lines.findIndex((l) => l.includes(needle));
		expect(lines).toHaveLength(30);
		expect(at("Subagents 1 running · 1 done")).toBeGreaterThan(-1);
		expect(at("Subagents")).toBeLessThan(at("Workflows"));
		expect(at("Workflows mass-ulw / DAG")).toBeLessThan(at("Teams"));
		expect(at("Teams")).toBeLessThan(at("Background"));
		expect(lines[at("pipeline")]).toContain("1/3 nodes");
		// The DAG's wake channel is the run line under Workflows, never a second row under Background.
		expect(lines.slice(at("Background")).join("\n")).not.toContain("pipeline");
		expect(lines.slice(at("Background")).join("\n")).toContain("upgrade finished");
		expect(lines[at("◇ Team squad")]).toContain("2 members");
		// Workflow nodes sit one space deeper than team members and subagents, and show their node id.
		expect(lines[at("plan · work n1")]).toMatch(/^ {2}4 /);
		expect(lines[at("reviewer · work m1")]).toMatch(/^ 7 /);
		expect(Object.fromEntries(keys)).toEqual({ "1": "p1", "2": "p2", "3": "job:dag:dag-1", "4": "n1", "5": "n2", "6": "n3", "7": "m1", "8": "m2", "9": "job:monitor:bash_13" });
		expect([...rows.values()]).toEqual([OMO_ROW, "p1", "p2", "job:dag:dag-1", "n1", "n2", "n3", "m1", "m2", "job:monitor:bash_13"]);
		expect(lines.at(-1)).toContain("q closes this column");
	});

	test("a DAG run with no node tasks yet still heads Workflows as starting", () => {
		const jobs: BackgroundJob[] = [{ id: "dag-9", kind: "dag", description: "fresh pipeline", startedAt: 0 }];
		const lines = strip(renderRoster({ tasks: [], jobs, paneByTask: {}, limit: 6, now: 1_000 }, 90, 10)).split("\n");
		expect(lines.findIndex((l) => l.includes("Workflows"))).toBeGreaterThan(-1);
		expect(lines.find((l) => l.includes("fresh pipeline"))).toContain("starting");
		expect(lines.join("\n")).not.toContain("Background");
	});

	test("a short roster keeps every section's heading and first row before listing more of any one", () => {
		const { tasks, jobs } = sectioned();
		for (const height of [13, 12]) {
			const rows = new Map<number, string>();
			const text = renderRoster({ tasks, jobs, paneByTask: {}, limit: 6, rows, now: 2_000 }, 90, height).map((l) => l.replace(/\x1b\[[0-9;]*m/g, ""));
			expect(text).toHaveLength(height);
			for (const title of ["Subagents", "Workflows", "Teams", "Background"]) expect(text.some((l) => l.includes(title))).toBe(true);
			expect(text.at(-1)).toContain("q closes");
			if (height === 13) expect([...rows.values()]).toEqual([OMO_ROW, "p1", "job:dag:dag-1", "m1", "job:monitor:bash_13"]);
		}
		expect(renderRoster({ tasks, jobs, paneByTask: {}, limit: 6, now: 2_000 }, 90, 4)).toHaveLength(4);
	});

	test("the session log files each monitor event and a finished command's final output under its job", () => {
		const path = join(box(), "s.jsonl");
		const at = "2026-09-30T00:51:36.541Z";
		const notice = (customType: string, content: string, details?: unknown): string => line({ type: "custom_message", customType, content, display: false, ...(details ? { details } : {}), timestamp: at });
		writeFileSync(path, [
			notice("senpi-monitor:notification", "<system-reminder>Monitor event(upgrade finished): UPGRADE_EXITED 20:51:30\nwatcher completed (exit code 0)</system-reminder>", { monitors: [{ id: "bash_13", description: "upgrade finished", eventCount: 2, kinds: ["line", "summary"] }] }),
			notice("senpi-monitor:notification", "<system-reminder>Monitor event(errors): E1\nMonitor event(deploy): ready\nMonitor event(errors): E2</system-reminder>", { monitors: [{ id: "bash_2", description: "errors" }, { id: "bash_3", description: "deploy" }] }),
			notice("senpi-terminal:notification", "<system-reminder>Background terminal session bash_7 finished: exited (exit code 1).\nFinal output:\nbuild failed\nsee log</system-reminder>"),
		].join(""));
		const events = new SessionLogFollower(path).refresh().jobEvents;
		const t = new Date(Date.parse(at)).toTimeString().slice(0, 8);
		expect(events["job:monitor:bash_13"]).toEqual([`${t} UPGRADE_EXITED 20:51:30`, `${t} watcher completed (exit code 0)`]);
		expect(events["job:monitor:bash_2"]).toEqual([`${t} E1`, `${t} E2`]);
		expect(events["job:monitor:bash_3"]).toEqual([`${t} ready`]);
		expect(events["job:background:bash_7"]).toEqual([`${t} finished: exited (exit code 1).`, "build failed", "see log"]);
	});

	test("native background tool output reaches the job view before completion", () => {
		const result = backgroundOutput({
			type: "tool_result", toolName: "bash", toolCallId: "call", input: {},
			content: [{ type: "text", text: "JOB_WORK_READY" }],
			details: { bash_id: "bash_7", background: true }, isError: false,
		});
		expect(result).toEqual({ id: "bash_7", lines: ["JOB_WORK_READY"] });
		const path = join(box(), "s.jsonl");
		writeFileSync(path, line({ type: "custom", customType: JOB_OUTPUT_ENTRY, data: result }));
		const follower = new SessionLogFollower(path);
		expect(follower.refresh().jobEvents["job:background:bash_7"]).toEqual(["JOB_WORK_READY"]);
		const update = backgroundOutput({
			type: "tool_result", toolName: "bash_output", toolCallId: "next", input: { bash_id: "bash_7" },
			content: [{ type: "text", text: "JOB_PROGRESS" }], details: {}, isError: false,
		});
		appendFileSync(path, line({ type: "custom", customType: JOB_OUTPUT_ENTRY, data: update }));
		expect(follower.refresh().jobEvents["job:background:bash_7"]).toEqual(["JOB_WORK_READY", "JOB_PROGRESS"]);
		expect(backgroundOutput({
			type: "tool_result", toolName: "bash", toolCallId: "foreground", input: {},
			content: [{ type: "text", text: "UNRELATED" }], details: {}, isError: false,
		})).toBeUndefined();
	});

	test("a live monitor or background command gets its own tab like a subagent and loses it when it ends; an eval cell opens only on request", async () => {
		const dataDir = box();
		const fake = fakeHerdr();
		const deps = { herdr: fake.herdr, dataDir, ownerPane: "w1:p1", now: () => 1 };
		const watch: BackgroundJob = { id: "bash_13", kind: "monitor", description: "upgrade finished", startedAt: 0 };
		const cell: BackgroundJob = { id: "toolu_1", kind: "eval", description: "Reading logs", startedAt: 0 };
		const first = await syncAgentPanes(deps, [subagent("a", "running")], 4, [watch, cell]);
		expect(first.assigned).toEqual(["a", "job:monitor:bash_13"]);
		expect(fake.calls.filter((c) => c[0] === "tab" && c[1] === "create").map((c) => c[c.indexOf("--label") + 1])).toEqual(["▶ work a", "◉ upgrade finished"]);
		const ended = await syncAgentPanes(deps, [subagent("a", "running")], 4, [{ ...watch, endedAt: 5, ended: "exit", exitCode: 0 }, cell]);
		expect(ended.closed).toEqual([first.opened[1] ?? ""]);
		expect((await showJobPane(deps, cell, 4)).opened).toBe(true);
		expect(readSlots(dataDir, "w1:p1").find((slot) => slot.taskId === "job:eval:toolu_1")?.pinned).toBe(true);
		expect((await syncAgentPanes(deps, [subagent("a", "running")], 4, [cell])).closed).toEqual([]);
	});

	test("a pinned eval tab retains its last known job details after source history expires", async () => {
		const root = box();
		const dataDir = join(root, "data");
		writeOwner(dataDir, "w1:p1", { sessionId: "session", pid: process.pid, updatedAt: 1_000 });
		const fake = fakeHerdr();
		const job: BackgroundJob = { id: "cell", kind: "eval", description: "review logs", command: "bun test", startedAt: 500 };
		const shown = await showJobPane({ herdr: fake.herdr, dataDir, ownerPane: "w1:p1", now: () => 1_000 }, job, 2);
		writeJobs(dataDir, "w1:p1", { sessionId: "session", updatedAt: 2_000, jobs: [] });
		const pane = agentPaneRenderer({ dataDir, ownerPane: "w1:p1", sessionsDir: join(root, "sessions"), taskDir: join(root, "tasks"), quota: () => QUOTA, rows: () => 12, selfPane: shown.paneId, now: () => 2_000 });
		const text = strip(pane.render(90, 0));
		expect(text).toContain("review logs");
		expect(text).toContain("bun test");
		expect(text).toContain("history expired");
		expect(text).not.toContain("no longer in the session's list");
	});

	test("the roster lists background jobs under the agents, numbered on from them, with a tab mark or their age", () => {
		const rows = new Map<number, string>();
		const keys = new Map<string, string>();
		const jobs: BackgroundJob[] = [
			{ id: "bash_13", kind: "monitor", description: "upgrade finished", startedAt: 0, fires: 2 },
			{ id: "bash_7", kind: "background", description: "npm run build", startedAt: 0, endedAt: 60_000, ended: "done", exitCode: 1 },
		];
		const text = renderRoster({ tasks: [subagent("a", "running")], jobs, paneByTask: { "job:monitor:bash_13": "w1:p9" }, limit: 4, rows, keys, now: 120_000 }, 80, 12).map((l) => l.replace(/\x1b\[[0-9;]*m/g, ""));
		const rowOf = (id: string): number => [...rows].find(([, key]) => key === id)?.[0] ?? -1;
		expect(text.join("\n")).toContain("Background 1 live · 1 ended");
		expect(text[rowOf("job:monitor:bash_13")]).toContain("2 ◉ upgrade finished watch · 2 events");
		expect(text[rowOf("job:monitor:bash_13")]).toContain("▣");
		expect(text[rowOf("job:background:bash_7")]).toContain("3 ✗ npm run build");
		expect(text[rowOf("job:background:bash_7")]).toContain("ago");
		expect(rowOf("a")).toBeLessThan(rowOf("job:monitor:bash_13"));
		expect(Object.fromEntries(keys)).toEqual({ "1": "a", "2": "job:monitor:bash_13", "3": "job:background:bash_7" });
	});

	test("the roster opens a job's tab by its number, and the tab shows what the job runs and what it reported", async () => {
		const root = box();
		const dataDir = join(root, "data");
		const sessionsDir = join(root, "sessions");
		const taskDir = join(root, "tasks");
		mkdirSync(join(sessionsDir, "proj"), { recursive: true });
		mkdirSync(taskDir, { recursive: true });
		const now = Date.parse("2026-09-30T00:52:00Z");
		writeOwner(dataDir, "w1:p1", { sessionId: "owner-session", pid: process.pid, updatedAt: now });
		writeFileSync(join(sessionsDir, "proj", "2026_owner-session.jsonl"), line({ type: "custom_message", customType: "senpi-monitor:notification", content: "<system-reminder>Monitor event(upgrade finished): UPGRADE_EXITED 20:51:30</system-reminder>", display: false, details: { monitors: [{ id: "bash_13", description: "upgrade finished" }] }, timestamp: "2026-09-30T00:51:36.541Z" }));
		writeJobs(dataDir, "w1:p1", { sessionId: "owner-session", updatedAt: now, jobs: [{ id: "bash_13", kind: "monitor", description: "upgrade finished", startedAt: now - 60_000, command: "ssh bob 'while kill -0 9077'", filter: "^UPGRADE_EXITED", fires: 1 }] });
		const fake = fakeHerdr("w1:p1");
		const focused = Promise.withResolvers<string[]>();
		const run = async (args: string[]): Promise<string> => {
			if (args[0] === "tab" && args[1] === "focus") focused.resolve(args);
			return fake.run(args);
		};
		const base = { dataDir, ownerPane: "w1:p1", sessionsDir, taskDir, quota: () => QUOTA, now: () => now, run };
		const roster = rosterPaneRenderer({ ...base, rows: () => 12, selfPane: "w1:p3" });
		expect(strip(roster.render(80, 0))).toContain("◉ upgrade finished");
		expect(fake.calls).toContainEqual(["pane", "rename", "w1:p3", "OmO Agents · 1 background"]);
		expect(roster.onKey("1")).toBeUndefined();
		await focused.promise;
		const [slot] = readSlots(dataDir, "w1:p1");
		expect(slot?.taskId).toBe("job:monitor:bash_13");
		const shown = strip(agentPaneRenderer({ ...base, rows: () => 14, selfPane: slot?.paneId ?? "" }).render(90, 0));
		expect(shown).toContain("upgrade finished");
		expect(shown).toContain("$ ssh bob 'while kill -0 9077'");
		expect(shown).toContain("filter ^UPGRADE_EXITED");
		expect(shown).toContain("UPGRADE_EXITED 20:51:30");
		expect(fake.calls).toContainEqual(["tab", "rename", slot?.tabId ?? "", "◉ upgrade finished"]);
	}, 5_000);
});

describe("teardown when OmO exits", () => {
	const managed = (path: string, owners: Record<string, string>): void => {
		mkdirSync(dirname(path), { recursive: true });
		writeFileSync(path, JSON.stringify({ owners: Object.fromEntries(Object.entries(owners).map(([owner, paneId]) => [owner, { paneId, openedAt: 1 }])) }));
	};
	const ownersIn = (path: string): string[] => Object.keys(JSON.parse(readFileSync(path, "utf8")).owners);

	test("a quit closes every pane and agent tab the session opened, leaves another session's, and reports a close Herdr refused", async () => {
		const dataDir = box();
		const fake = fakeHerdr("w1:p1");
		const mine = { todo: "w1:p20", stats: "w1:p21", quota: "w1:p22", roster: "w1:p23", clock: "w1:p24" };
		managed(hudPaneStatePath(dataDir, "todo"), { "w1:p1": mine.todo, "w2:p1": "w2:p20" });
		managed(hudPaneStatePath(dataDir, "stats"), { "w1:p1": mine.stats });
		managed(hudPaneStatePath(dataDir, "quota"), { "w1:p1": mine.quota });
		managed(rosterPaneStatePath(dataDir), { "w1:p1": mine.roster, "w2:p1": "w2:p23" });
		managed(clockPaneStatePath(dataDir), { "w1:p1": mine.clock });
		for (const pane of [...Object.values(mine), "w2:p20", "w2:p23", "w1:p30"]) fake.alive.add(pane);
		fake.tabOf.set("w1:p30", "w1:t30");
		writeSlots(dataDir, "w1:p1", [{ paneId: "w1:p30", tabId: "w1:t30", taskId: "a", assignedAt: 1 }]);
		expect(await closeSessionPanes(fake.herdr, dataDir)).toEqual({ huds: true, agents: 1, errors: [] });
		expect(Object.values(mine).filter((pane) => fake.alive.has(pane))).toEqual([]);
		expect(fake.calls).toContainEqual(["tab", "close", "w1:t30"]);
		expect(["w1:p1", "w2:p20", "w2:p23"].every((pane) => fake.alive.has(pane))).toBe(true);
		expect(ownersIn(hudPaneStatePath(dataDir, "todo"))).toEqual(["w2:p1"]);
		expect(readSlots(dataDir, "w1:p1")).toEqual([]);
		managed(hudPaneStatePath(dataDir, "todo"), { "w1:p1": "w1:p40" });
		managed(clockPaneStatePath(dataDir), { "w1:p1": "w1:p41" });
		fake.alive.add("w1:p40");
		fake.alive.add("w1:p41");
		const busy = new Herdr(async (args) => {
			if (args[1] === "close" && args[2] === "w1:p40") throw new Error("pane busy");
			return fake.run(args);
		}, "w1:p1");
		const partial = await closeSessionPanes(busy, dataDir);
		expect(partial.errors.map(String)).toEqual(["Error: pane busy"]);
		expect(fake.alive.has("w1:p41")).toBe(false);
	});

	test("a pane closes itself once its session's process has been gone for the grace period, and a session resumed in the pane keeps it", async () => {
		const dataDir = box();
		const fake = fakeHerdr("w1:p1");
		fake.alive.add("w1:p7");
		const live = new Set([111]);
		let now = 0;
		writeOwner(dataDir, "w1:p1", { sessionId: "s", pid: 111, updatedAt: 0 });
		const leave = leaveWhenOwnerGone({ dataDir, ownerPane: "w1:p1", selfPane: "w1:p7", herdr: fake.herdr, now: () => now, alive: (pid) => live.has(pid) });
		expect(await leave()).toBe(false);
		live.delete(111);
		now = 1_000;
		expect(await leave()).toBe(false);
		now = 5_500;
		expect(await leave()).toBe(false);
		// Resumed in the same Herdr pane: the new process rewrites the pointer, and the countdown starts over.
		writeOwner(dataDir, "w1:p1", { sessionId: "s", pid: 222, updatedAt: 5_500 });
		live.add(222);
		now = 7_000;
		expect(await leave()).toBe(false);
		live.delete(222);
		now = 8_000;
		expect(await leave()).toBe(false);
		now = 12_000;
		expect(await leave()).toBe(false);
		expect(fake.alive.has("w1:p7")).toBe(true);
		now = 13_000;
		expect(await leave()).toBe(true);
		expect(fake.alive.has("w1:p7")).toBe(false);
		expect(fake.alive.has("w1:p1")).toBe(true);
		// A view running in the session's own pane never closes it.
		const inOwnPane = leaveWhenOwnerGone({ dataDir, ownerPane: "w1:p1", selfPane: "w1:p1", herdr: fake.herdr, now: () => now, alive: () => false, graceMs: 0 });
		expect(await inOwnPane()).toBe(true);
		expect(fake.calls).not.toContainEqual(["pane", "close", "w1:p1"]);
	});
});
