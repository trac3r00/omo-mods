import { color as c, pad, truncateToWidth, visibleWidth } from "../../shared/ansi.ts";
import type { TaskActivity, TaskState } from "../activity/collect.ts";
import type { AccountUsage } from "../usage/types.ts";
import type { ProviderView } from "../usage/view.ts";
import type { WatchdogState } from "../control/watch-state.ts";
import type { QuotaMode } from "./config.ts";
import { contextText, FOOTER_STATUS_KEYS, formatCompactTokens, type HudSnapshot, SECTION_STATUS_KEYS, tildePath } from "./hud.ts";
import { formatDuration, formatMoney, formatTokens } from "../usage/util.ts";
import { type FeedItem, hitRate, type SessionUsage, type SessionView, type TodoPhase, todoProgress, type TodoStatus } from "./log.ts";

const SPINNER = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
const BARS = "▁▂▃▄▅▆▇█";

export interface SubagentView extends TaskActivity {
	view?: SessionView;
}

function spread(left: string, right: string, width: number): string {
	return truncateToWidth(`${left}${" ".repeat(Math.max(1, width - visibleWidth(left) - visibleWidth(right)))}${right}`, width);
}

function percent(value: number | undefined): string {
	return value === undefined ? "-" : `${Math.round(value * 100)}%`;
}

function hitColor(value: number | undefined, text: string): string {
	if (value === undefined) return c.dim(text);
	return value >= 0.8 ? c.ok(text) : value >= 0.5 ? c.warn(text) : c.bad(text);
}

export function sparkline(values: readonly number[], width: number): string {
	return values
		.slice(-Math.max(0, width))
		.map((v) => BARS[Math.min(BARS.length - 1, Math.max(0, Math.round(v * (BARS.length - 1))))] ?? " ")
		.join("");
}

export function progressBar(done: number, total: number, width: number): string {
	if (total === 0 || width <= 0) return "";
	const filled = Math.round((done / total) * width);
	return `${c.ok("▰".repeat(filled))}${c.faint("▱".repeat(width - filled))}`;
}

/** Filled share is what the mode measures; colour always tracks how close the window is to running out. */
export function quotaBar(usedPercent: number, width: number, mode: QuotaMode = "used"): string {
	const used = Math.max(0, Math.min(100, usedPercent));
	const shown = mode === "used" ? used : 100 - used;
	const filled = Math.round((shown / 100) * width);
	const paint = used < 50 ? c.ok : used < 80 ? c.warn : c.bad;
	return `${paint("█".repeat(filled))}${c.faint("░".repeat(Math.max(0, width - filled)))}`;
}

function todoIcon(status: TodoStatus, frame: number): string {
	if (status === "completed") return c.ok("✓");
	if (status === "in_progress") return c.teal(SPINNER[frame % SPINNER.length] ?? "▸");
	if (status === "abandoned") return c.faint("⊘");
	return c.dim("○");
}

export function taskIcon(state: TaskState, frame: number): string {
	if (state === "running") return c.teal(SPINNER[frame % SPINNER.length] ?? "•");
	if (state === "done") return c.ok("✓");
	if (state === "failed") return c.bad("✗");
	if (state === "queued") return c.dim("◌");
	if (state === "cancelled") return c.dim("⊘");
	return c.faint("…");
}

/**
 * Todo lines that fit `rows`: finished phases collapse to one line first, then the list becomes a
 * window around the task in progress, so the work happening now is never scrolled out of view.
 */
export function todoLines(todos: readonly TodoPhase[], width: number, rows: number, frame = 0): string[] {
	if (rows <= 0) return [];
	if (todos.every((phase) => phase.tasks.length === 0)) return [c.dim("   no todo list yet")];
	const build = (collapse: boolean): { lines: string[]; focus: number } => {
		const lines: string[] = [];
		let focus = -1;
		for (const phase of todos) {
			const closed = phase.tasks.filter((t) => t.status === "completed" || t.status === "abandoned").length;
			const finished = phase.tasks.length > 0 && closed === phase.tasks.length;
			const head = ` ${finished ? c.ok("✓") : c.bold("▾")} ${finished ? c.dim(phase.name) : c.bold(phase.name)}`;
			lines.push(spread(head, c.dim(`${closed}/${phase.tasks.length} `), width));
			if (collapse && finished) continue;
			for (const task of phase.tasks) {
				if (task.status === "in_progress" && focus < 0) focus = lines.length;
				const text = task.status === "completed" || task.status === "abandoned" ? c.dim(task.content) : task.status === "in_progress" ? c.bold(task.content) : task.content;
				lines.push(truncateToWidth(`   ${todoIcon(task.status, frame)} ${text}`, width));
			}
		}
		return { lines, focus };
	};
	let { lines, focus } = build(false);
	if (lines.length > rows) ({ lines, focus } = build(true));
	if (lines.length <= rows) return lines;
	if (rows < 3) return lines.slice(Math.max(0, focus), Math.max(0, focus) + rows);
	const body = rows - 2;
	const start = Math.min(Math.max(0, (focus < 0 ? 0 : focus) - Math.floor(body / 3)), lines.length - body);
	const below = lines.length - start - body;
	return [c.faint(start > 0 ? `   ↑ ${start} more` : ""), ...lines.slice(start, start + body), c.faint(below > 0 ? `   ↓ ${below} more` : "")];
}

/** Session figures as OmO's own footer computes them when the HUD snapshot has them, else folded from the log. */
function sessionTotals(usage: SessionUsage, hud?: HudSnapshot): { input: number; output: number; cacheRead: number; cacheWrite: number; cost: number; last?: number } {
	const t = hud?.totals;
	if (t) return { input: t.input, output: t.output, cacheRead: t.cacheRead, cacheWrite: t.cacheWrite, cost: t.cost, ...(t.latestCacheHitRate === undefined ? {} : { last: t.latestCacheHitRate / 100 }) };
	const last = usage.recentHits.at(-1);
	return { input: usage.input, output: usage.output, cacheRead: usage.cacheRead, cacheWrite: usage.cacheWrite, cost: usage.costUsd, ...(last === undefined ? {} : { last }) };
}

/** Usage, context and cache in three dense lines, in the same units OmO's footer uses. */
export function sessionLines(usage: SessionUsage, width: number, hud?: HudSnapshot, contextWindow?: number): string[] {
	const t = sessionTotals(usage, hud);
	const ctx = hud?.context
		? contextText(hud.context)
		: usage.contextTokens === undefined
			? ""
			: contextWindow
				? `${formatCompactTokens(usage.contextTokens)}/${formatCompactTokens(contextWindow)} (${((usage.contextTokens / contextWindow) * 100).toFixed(1)}%)`
				: formatCompactTokens(usage.contextTokens);
	const model = hud?.model ?? usage.model;
	const prompt = t.input + t.cacheRead + t.cacheWrite;
	const session = prompt > 0 ? t.cacheRead / prompt : undefined;
	const exact = (v: number | undefined): string => (v === undefined ? "-" : `${(v * 100).toFixed(1)}%`);
	const cache = `${c.bold("CH")} ${hitColor(t.last, exact(t.last))} ${c.dim("last ·")} ${hitColor(session, exact(session))} ${c.dim("session")}`;
	const percentFull = hud?.context?.percent ?? (usage.contextTokens !== undefined && contextWindow ? (usage.contextTokens / contextWindow) * 100 : undefined);
	const ctxPaint = percentFull === undefined ? c.dim : percentFull > 90 ? c.bad : percentFull > 70 ? c.warn : c.ok;
	return [
		truncateToWidth(`${c.bold("Usage")} ${c.ok(`$${t.cost.toFixed(3)}`)} ${c.dim(`· in ${formatCompactTokens(prompt)} · out ${formatCompactTokens(t.output)} · ${usage.turns} req`)}`, width),
		...(ctx || model ? [truncateToWidth(`${c.bold("ctx")} ${[ctx ? ctxPaint(ctx) : "", model ? c.accent(model) : ""].filter(Boolean).join(c.dim(" · "))}`, width)] : []),
		truncateToWidth(`${cache} ${hitBar(session, Math.max(4, Math.min(24, width - visibleWidth(cache) - 1)))}`, width),
	];
}

/** Session cache hit as a meter: filled share is the hit rate, colour green from 80%, amber from 50%. */
function hitBar(hit: number | undefined, width: number): string {
	if (hit === undefined) return c.faint("░".repeat(width));
	const filled = Math.round(Math.max(0, Math.min(1, hit)) * width);
	return `${hitColor(hit, "█".repeat(filled))}${c.faint("░".repeat(width - filled))}`;
}

export interface MemoryInfo {
	status?: string;
	saves: ReadonlyArray<{ at: number; subject: string }>;
}

/** One line: the memory status, then the latest save when it fits. */
function memoryLines(memory: MemoryInfo | undefined, width: number, now: number, reporting: boolean): string[] {
	const status = (memory?.status ?? "").replace(/^mem:/, "").trim();
	const save = memory?.saves[0];
	if (!status && !save) return [truncateToWidth(`${c.bold("mem")} ${c.faint(reporting ? "not active in this session" : "waiting for OmO to report (/reload)")}`, width)];
	const tail = save ? c.faint(` · ${formatDuration(now - save.at)} ${save.subject}`) : "";
	return [truncateToWidth(`${c.bold("mem")} ${c.dim(status)}${tail}`, width)];
}

function pwdLine(cwd: string | undefined, branch: string | undefined, width: number): string[] {
	return cwd ? [truncateToWidth(`${c.bold("pwd")} ${c.accent(tildePath(cwd))}${branch ? ` ${c.warn(branch)}` : ""}`, width)] : [];
}

/** omo-ai's native badge reads "(😺 OmO Native by Q Kim)"; the strip names it plainly. */
export function plainStatus(text: string): string {
	return text.replace(/\(\s*\S*\s*OmO Native by Q Kim\s*\)/u, "OmO").replace(/[\r\n]+/g, " ").trim();
}

function statusLines(hud: HudSnapshot | undefined, width: number): string[] {
	const rest = Object.entries(hud?.statuses ?? {})
		.filter(([key]) => !SECTION_STATUS_KEYS.has(key) && !FOOTER_STATUS_KEYS.has(key))
		.sort(([a], [b]) => a.localeCompare(b))
		.map(([, text]) => plainStatus(text))
		// The OmO badge and a healthy repair say nothing actionable; the line shows only when something does.
		.filter((text) => text && text !== "OmO" && !/^repair patched$/i.test(text));
	return rest.length ? [truncateToWidth(`${c.bold("Status")} ${c.dim(rest.join(" · "))}`, width)] : [];
}

const WINDOW_SHORT: Record<string, string> = { "5h": "5h", daily: "day", weekly: "week", monthly: "month" };

export interface QuotaData {
	providers: readonly ProviderView[];
	/** API-key providers (OpenRouter, gateways): prepaid credit and spend rather than rolling windows. */
	api: readonly AccountUsage[];
}

type AccountRow = ProviderView["accounts"][number];

/**
 * Two logins of one subscription report the very same windows, down to the millisecond of each
 * reset, so accounts whose readings match exactly are shown once and named as aliases.
 */
export function mergeAliases(accounts: readonly AccountRow[]): Array<{ account: AccountRow; aliases: string[] }> {
	const key = (a: AccountRow): string | undefined =>
		a.windows.length > 0 && a.windows.every((w) => w.resetsAt !== undefined) ? a.windows.map((w) => `${w.id}:${w.usedPercent}:${w.resetsAt}`).join("|") : undefined;
	const groups: Array<{ account: AccountRow; aliases: string[]; key?: string }> = [];
	for (const account of [...accounts].sort((a, b) => Number(b.active) - Number(a.active))) {
		const k = key(account);
		const same = k ? groups.find((g) => g.key === k) : undefined;
		if (same) same.aliases.push(account.label);
		else groups.push({ account, aliases: [], ...(k ? { key: k } : {}) });
	}
	const order = new Map(accounts.map((a, i) => [a, i]));
	return groups.sort((a, b) => (order.get(a.account) ?? 0) - (order.get(b.account) ?? 0)).map(({ account, aliases }) => ({ account, aliases }));
}

const KIND_ORDER: Record<string, number> = { "5h": 0, daily: 1, weekly: 2, monthly: 3, other: 4 };

export interface PooledWindow {
	kind: string;
	label: string;
	usedPercent: number;
	resetsAt?: number;
	accounts: number;
}

/**
 * One provider's accounts pooled per window kind, each account an equal share: three accounts at
 * 50%, 1% and 1% of their week are 17% of the pool. Aliases must be merged first so one login is
 * not counted twice; the reset shown is the soonest, when the pool first gains room back.
 */
export function pooledWindows(accounts: readonly AccountRow[]): PooledWindow[] {
	const groups = new Map<string, { kind: string; label: string; used: number[]; resets: number[] }>();
	for (const account of accounts) {
		for (const window of account.windows) {
			if (window.id === "extra_usage") continue;
			const key = window.kind === "other" ? window.id : window.kind;
			const group = groups.get(key) ?? { kind: window.kind, label: window.label, used: [], resets: [] };
			group.used.push(Math.max(0, Math.min(100, window.usedPercent)));
			if (window.resetsAt !== undefined) group.resets.push(window.resetsAt);
			groups.set(key, group);
		}
	}
	return [...groups.values()]
		.map((g) => ({ kind: g.kind, label: g.label, usedPercent: g.used.reduce((a, b) => a + b, 0) / g.used.length, accounts: g.used.length, ...(g.resets.length ? { resetsAt: Math.min(...g.resets) } : {}) }))
		.sort((a, b) => (KIND_ORDER[a.kind] ?? 9) - (KIND_ORDER[b.kind] ?? 9));
}

function money(value: number, currency = "USD"): string {
	return `${currency === "USD" ? "$" : `${currency} `}${value.toFixed(2)}`;
}

/**
 * One bar per quota window for every account of every connected provider, then a credit bar per
 * API-key provider (`compact` keeps only each provider's active account), so the tightest window
 * and its reset are readable at a glance. Bars measure % used unless `mode` is `left`.
 */
export function quotaLines(quota: QuotaData, width: number, now: number, compact = false, mode: QuotaMode = "used"): string[] {
	const lines: string[] = [];
	const labelWidth = Math.min(12, Math.max(6, ...quota.providers.flatMap((p) => p.accounts.map((a) => visibleWidth(a.label)))));
	const barWidth = Math.max(6, Math.min(24, width - labelWidth - 31));
	const pct = (used: number): string => pad(`${Math.max(0, Math.round(mode === "used" ? used : 100 - used))}%`, 4);
	for (const provider of quota.providers) {
		const merged = mergeAliases(provider.accounts);
		const usable = merged.filter((m) => m.account.tier === "included").length;
		const aliasNote = merged.flatMap((m) => m.aliases.map((alias) => `${alias}=${m.account.label}`)).join(" ");
		lines.push(spread(`   ${c.bold(provider.title)}`, c.dim(`${aliasNote ? `${aliasNote} · ` : ""}${usable}/${merged.length} usable `), width));
		if (merged.length > 1) {
			pooledWindows(merged.map((m) => m.account)).forEach((pool, index) => {
				const reset = pool.resetsAt ? c.dim(` · ${formatDuration(pool.resetsAt - now)}`) : "";
				const kind = pad(c.dim(WINDOW_SHORT[pool.kind] ?? pool.label.slice(0, 6)), 6);
				const head = index === 0 ? `   ${c.teal("Σ")} ${pad(c.bold("total"), labelWidth)}` : `     ${" ".repeat(labelWidth)}`;
				lines.push(truncateToWidth(`${head} ${kind} ${quotaBar(pool.usedPercent, barWidth, mode)} ${pct(pool.usedPercent)}${reset}${c.faint(` · ${pool.accounts} accts`)}`, width));
			});
		}
		const shown = compact ? merged.filter((m, i) => m.account.active || (i === 0 && !merged.some((n) => n.account.active))) : merged;
		for (const { account } of shown) {
			const mark = account.active ? c.accent("●") : " ";
			const name = pad(account.active ? c.bold(account.label) : account.label, labelWidth);
			const blocked = account.blockedUntil && account.blockedUntil > now ? c.warn(` blocked ${formatDuration(account.blockedUntil - now)}`) : "";
			if (account.windows.length === 0) {
				lines.push(truncateToWidth(`   ${mark} ${name} ${c.dim(account.error ? "usage unavailable" : "no quota reported")}${blocked}`, width));
				continue;
			}
			account.windows.forEach((window, index) => {
				const reset = window.resetsAt ? c.dim(` · ${formatDuration(window.resetsAt - now)}`) : "";
				const kind = pad(c.dim(WINDOW_SHORT[window.kind] ?? window.label.slice(0, 6)), 6);
				const head = index === 0 ? `   ${mark} ${name}` : `     ${" ".repeat(labelWidth)}`;
				lines.push(truncateToWidth(`${head} ${kind} ${quotaBar(window.usedPercent, barWidth, mode)} ${pct(window.usedPercent)}${reset}${index === 0 ? blocked : ""}`, width));
			});
		}
	}
	for (const account of quota.api) {
		const credits = account.credits;
		const currency = credits?.currency ?? account.spend?.currency ?? "USD";
		const left = credits?.balance !== undefined ? `${money(credits.balance, currency)} left` : credits?.unlimited ? "unlimited" : "";
		lines.push(spread(`   ${c.bold(account.label)}`, c.dim(`${left} `), width));
		const used = credits?.used ?? 0;
		const total = credits?.limit ?? (credits?.balance !== undefined ? used + credits.balance : undefined);
		const spend = [account.spend?.weekly ? `wk ${money(account.spend.weekly, currency)}` : "", account.spend?.monthly ? `mo ${money(account.spend.monthly, currency)}` : ""].filter(Boolean).join(" · ");
		const tail = spend ? c.dim(` · ${spend}`) : "";
		if (total && total > 0) lines.push(truncateToWidth(`     ${" ".repeat(labelWidth)} ${pad(c.dim("credit"), 6)} ${quotaBar((used / total) * 100, barWidth, mode)} ${pct((used / total) * 100)}${tail}`, width));
		else lines.push(truncateToWidth(`     ${" ".repeat(labelWidth)} ${c.dim(account.error ? "balance unavailable" : "no spend yet")}${tail}`, width));
	}
	return lines;
}

/**
 * One line per provider: the active account's tightest window (plus any blocked account), then
 * one line per API-key provider. What the strip shows when full quota detail would not fit.
 */
export function quotaSummaryLines(quota: QuotaData, width: number, now: number, mode: QuotaMode = "used"): string[] {
	const lines: string[] = [];
	const nameWidth = Math.min(17, Math.max(6, ...quota.providers.map((p) => visibleWidth(p.title)), ...quota.api.map((a) => visibleWidth(a.label))));
	const barWidth = Math.max(6, Math.min(20, width - nameWidth - 24));
	const pct = (used: number): string => pad(`${Math.max(0, Math.round(mode === "used" ? used : 100 - used))}%`, 4);
	for (const provider of quota.providers) {
		const merged = mergeAliases(provider.accounts);
		const tight = [...pooledWindows(merged.map((m) => m.account))].sort((a, b) => b.usedPercent - a.usedPercent)[0];
		const name = pad(c.bold(provider.title), nameWidth);
		if (!tight) {
			lines.push(truncateToWidth(`${name} ${c.dim("no quota reported")}`, width));
			continue;
		}
		const kind = pad(c.dim(WINDOW_SHORT[tight.kind] ?? tight.label.slice(0, 5)), 5);
		const reset = tight.resetsAt ? c.dim(` · ${formatDuration(tight.resetsAt - now)}`) : "";
		const usable = merged.filter((m) => m.account.tier === "included").length;
		const count = merged.length > 1 ? c.faint(` · total of ${merged.length} accts${usable < merged.length ? `, ${usable} usable` : ""}`) : "";
		lines.push(truncateToWidth(`${name} ${kind} ${quotaBar(tight.usedPercent, barWidth, mode)} ${pct(tight.usedPercent)}${reset}${count}`, width));
		for (const { account } of merged) {
			if (account.blockedUntil && account.blockedUntil > now) lines.push(truncateToWidth(`  ${c.warn(`${account.label} blocked ${formatDuration(account.blockedUntil - now)}`)}`, width));
		}
	}
	for (const account of quota.api) {
		const credits = account.credits;
		const currency = credits?.currency ?? account.spend?.currency ?? "USD";
		const used = credits?.used ?? 0;
		const total = credits?.limit ?? (credits?.balance !== undefined ? used + credits.balance : undefined);
		const left = credits?.balance !== undefined ? c.dim(` · ${money(credits.balance, currency)} left`) : "";
		const name = pad(c.bold(account.label), nameWidth);
		lines.push(truncateToWidth(total && total > 0 ? `${name} ${pad(c.dim("cred"), 5)} ${quotaBar((used / total) * 100, barWidth, mode)} ${pct((used / total) * 100)}${left}` : `${name} ${c.dim("no spend yet")}${left}`, width));
	}
	return lines;
}

function tokensOf(task: SubagentView): { total?: number; cost?: number } {
	const u = task.view?.usage;
	const fromLog = u && u.turns > 0 ? u.input + u.cacheRead + u.cacheWrite + u.output : undefined;
	const total = fromLog ?? task.stats?.totalTokens;
	const cost = u && u.costUsd > 0 ? u.costUsd : task.stats?.costUsd;
	return { ...(total === undefined ? {} : { total }), ...(cost === undefined ? {} : { cost }) };
}

function elapsed(task: SubagentView, now: number): string {
	return task.state === "running" || task.state === "queued" ? formatDuration(now - (task.startedAt ?? task.updatedAt)) : `${formatDuration(now - task.updatedAt)} ago`;
}

export function agentLabel(task: SubagentView): string {
	return task.name && task.name !== task.id ? task.name : task.summary || task.id;
}

export interface SubagentSummary {
	tasks: readonly SubagentView[];
	paneByTask: Readonly<Record<string, string>>;
	limit: number;
	notice?: string;
}

/** How many subagents the roster numbers 1-9 for opening. */
export const LISTED_AGENTS = 9;

/** Watchdog lines only when there is something to see: a turn running, a stall, a pause or a timer. */
function watchdogLines(state: WatchdogState | undefined, width: number, now: number): string[] {
	if (!state || now - state.updatedAt > 30_000) return [];
	const lines: string[] = [];
	if (state.mode !== "running") lines.push(truncateToWidth(`${c.bold("Watchdog")} ${state.mode === "paused" ? c.warn("⏸ paused") : c.bad("■ stopped")}`, width));
	else if (state.busy && state.minutes > 0) {
		const quietMs = Math.max(0, now - state.lastProgressAt);
		const limitMs = state.minutes * 60_000 * (state.inTool ? 3 : 1);
		const text = `${state.inTool ? "tool quiet" : "quiet"} ${formatDuration(quietMs)} / ${formatDuration(limitMs)}`;
		const head = `${c.bold("Watchdog")} ${c.teal("●")} `;
		const barWidth = Math.max(4, Math.min(16, width - visibleWidth(head) - visibleWidth(text) - 2));
		lines.push(truncateToWidth(`${head}${quotaBar(Math.min(1, quietMs / limitMs) * 100, barWidth)} ${c.dim(text)}`, width));
	}
	if (state.stalled) lines.push(truncateToWidth(`${c.bold("Watchdog")} ${c.bad(`⚠ stalled · ${state.action === "retry" ? `retried ${state.retries}×` : "warned you"}`)}`, width));
	if (state.timer) lines.push(truncateToWidth(`${c.bold("Timer")} ${c.dim(`⏲ ${formatDuration(state.timer.deadline - now)} left · then ${state.timer.action}`)}`, width));
	return lines;
}

export interface SubagentSummary {
	tasks: readonly SubagentView[];
	paneByTask: Readonly<Record<string, string>>;
	limit: number;
	notice?: string;
}

export interface RosterInput extends SubagentSummary {
	now: number;
	ended?: boolean;
	/** Filled with screen row -> task id for the listed agents, so a click can open the right one. */
	rows?: Map<number, string>;
}

/** The agent column's top pane: every subagent of the session, which ones have a pane, and what they cost. */
export function renderRoster(input: RosterInput, width: number, height: number, frame = 0): string[] {
	const { tasks } = input;
	const running = tasks.filter((t) => t.state === "running");
	const totals = tasks.reduce((acc, task) => {
		const { total, cost } = tokensOf(task);
		return { tokens: acc.tokens + (total ?? 0), cost: acc.cost + (cost ?? 0) };
	}, { tokens: 0, cost: 0 });
	const lines = [
		spread(` ${c.accent("◆")} ${c.bold("Agents")} ${c.dim(`${running.length} running · ${tasks.length - running.length} done`)}`, c.dim(`${formatTokens(totals.tokens)} tok · ${formatMoney(totals.cost)} `), width),
	];
	if (input.ended) lines.push(c.warn(" the session that owned these agents has ended"));
	if (input.notice) lines.push(truncateToWidth(` ${c.accent(input.notice)}`, width));
	const room = Math.max(1, height - lines.length - 1);
	input.rows?.clear();
	if (tasks.length === 0) lines.push(c.dim(" no subagents yet · they appear here as they start"));
	tasks.slice(0, Math.min(LISTED_AGENTS, room)).forEach((task, index) => {
		input.rows?.set(lines.length, task.id);
		const where = input.paneByTask[task.id] ? c.teal("▣") : c.faint(elapsed(task, input.now));
		const tool = task.state === "running" && task.view?.tool ? c.teal(` ▸ ${task.view.tool}`) : "";
		lines.push(spread(` ${c.faint(String(index + 1))} ${taskIcon(task.state, frame)} ${task.summary || agentLabel(task)}${tool}`, `${where} `, width));
	});
	const hidden = running.filter((task) => !input.paneByTask[task.id]).length;
	if (hidden > 0 && lines.length < height - 1) lines.push(truncateToWidth(c.warn(` ${hidden} running without a pane (limit ${input.limit})`), width));
	while (lines.length < height - 1) lines.push("");
	lines.push(truncateToWidth(c.faint(" click or 1-9 opens an agent · q closes this column"), width));
	return lines.slice(0, height);
}

export interface StripInput {
	view: SessionView;
	quota: QuotaData;
	quotaMode?: QuotaMode;
	watchdog?: WatchdogState;
	hud?: HudSnapshot;
	memory?: MemoryInfo;
	cwd?: string;
	contextWindow?: number;
	ended: boolean;
	now: number;
}

function fit(lines: readonly string[], width: number, height: number): string[] {
	const out = lines.slice(0, height).map((line) => pad(truncateToWidth(line, width), width));
	while (out.length < height) out.push(" ".repeat(width));
	return out;
}

/**
 * The bottom strip: Todo | Session | Quota side by side, each column cut to the strip's height, so
 * a wide window is used across rather than down. Narrower windows fold to two columns, then one.
 */
export function renderStrip(input: StripInput, width: number, height: number, frame = 0): string[] {
	const { view } = input;
	const progress = todoProgress(view.todos);
	const todoColumn = (w: number, h: number): string[] => {
		const title = `${c.accent("◆")} ${c.bold("Todo")} ${progress.total ? c.dim(`${progress.done}/${progress.total}`) : ""}`;
		const head = spread(title, `${progressBar(progress.done, progress.total, Math.min(12, Math.max(0, w - 20)))} `, w);
		const warn = input.ended ? [c.warn("the session that owned this pane has ended")] : [];
		return [head, ...warn, ...todoLines(view.todos, w, h - 1 - warn.length, frame).map((l) => l.replace(/^ {1,3}/, ""))];
	};
	const sessionColumn = (w: number): string[] => [
		...pwdLine(input.cwd, input.hud?.branch, w),
		...sessionLines(view.usage, w, input.hud, input.contextWindow),
		...memoryLines(input.memory, w, input.now, input.hud !== undefined),
		...watchdogLines(input.watchdog, w, input.now),
		...statusLines(input.hud, w),
	];
	const quotaColumn = (w: number, h: number): string[] => {
		if (input.quota.providers.length + input.quota.api.length === 0) return [];
		const head = `${c.bold("Quota")} ${c.dim(`% ${input.quotaMode ?? "used"}`)}`;
		const detail = quotaLines(input.quota, w, input.now, false, input.quotaMode).map((l) => l.replace(/^ {1,3}/, ""));
		return [head, ...(detail.length <= h - 1 ? detail : quotaSummaryLines(input.quota, w, input.now, input.quotaMode))];
	};
	const sep = c.faint(" │ ");
	if (width >= 150) {
		const todoW = Math.floor(width * 0.4);
		const quotaW = Math.floor(width * 0.3);
		const sessionW = width - todoW - quotaW - 6;
		const cols = [fit(todoColumn(todoW, height), todoW, height), fit(sessionColumn(sessionW), sessionW, height), fit(quotaColumn(quotaW, height), quotaW, height)];
		return Array.from({ length: height }, (_, row) => cols.map((col) => col[row] ?? "").join(sep));
	}
	if (width >= 90) {
		const todoW = Math.floor(width * 0.5);
		const rightW = width - todoW - 3;
		const right = [...sessionColumn(rightW), ...quotaSummaryLines(input.quota, rightW, input.now, input.quotaMode)];
		const cols = [fit(todoColumn(todoW, height), todoW, height), fit(right, rightW, height)];
		return Array.from({ length: height }, (_, row) => cols.map((col) => col[row] ?? "").join(sep));
	}
	const rest = [...sessionColumn(width), ...quotaSummaryLines(input.quota, width, input.now, input.quotaMode)];
	return fit([...todoColumn(width, Math.max(3, height - rest.length)), ...rest], width, height);
}

function wrap(text: string, width: number, maxLines: number): string[] {
	const out: string[] = [];
	for (const raw of text.split("\n")) {
		let rest = raw.replace(/\s+$/, "");
		if (!rest.trim()) continue;
		while (rest.length > width) {
			const cut = rest.lastIndexOf(" ", width);
			const at = cut > width / 2 ? cut : width;
			out.push(rest.slice(0, at));
			rest = rest.slice(at).trimStart();
		}
		out.push(rest);
	}
	return out.length > maxLines ? [...out.slice(0, maxLines - 1), `${(out[maxLines - 1] ?? "").slice(0, Math.max(0, width - 1))}…`] : out;
}

function feedLines(feed: readonly FeedItem[], width: number, frame: number): string[] {
	const lines: string[] = [];
	const inner = Math.max(10, width - 4);
	feed.forEach((item, index) => {
		if (item.kind === "text") {
			for (const line of wrap(item.text, inner, 6)) lines.push(`  ${line}`);
		} else if (item.kind === "user") {
			lines.push(truncateToWidth(`  ${c.accent("↳")} ${c.accent(item.text)}`, width));
		} else {
			const icon = item.status === "running" ? c.teal(SPINNER[frame % SPINNER.length] ?? "▸") : item.status === "error" ? c.bad("✗") : c.ok("✓");
			lines.push(truncateToWidth(`  ${icon} ${c.teal(item.name)} ${c.dim(item.preview)}`, width));
			const latest = index === feed.length - 1;
			if (item.result && (item.status === "error" || latest)) lines.push(truncateToWidth(`      ${item.status === "error" ? c.bad(item.result) : c.faint(item.result)}`, width));
		}
	});
	return lines;
}

export interface AgentPaneInput {
	task?: SubagentView;
	now: number;
	/** Lines scrolled back from the live tail; 0 follows the agent as it works. */
	scroll: number;
	ended?: boolean;
}

export function renderAgentPane(input: AgentPaneInput, width: number, height: number, frame = 0): { lines: string[]; maxScroll: number } {
	const { task } = input;
	if (!task) return { lines: [` ${c.accent("◆")} ${c.bold("Subagent")}`, "", c.dim(" waiting for the next subagent of this session…")], maxScroll: 0 };
	const u = task.view?.usage;
	const { total, cost } = tokensOf(task);
	const hit = u ? hitRate(u) : undefined;
	const ctx = task.live?.contextPercent !== undefined ? `ctx ${Math.round(task.live.contextPercent)}%` : u?.contextTokens !== undefined ? `ctx ${formatTokens(u.contextTokens)}` : "";
	const header = [
		spread(` ${taskIcon(task.state, frame)} ${c.bold(task.summary || agentLabel(task))}`, `${c.dim(`${task.state} · ${elapsed(task, input.now)}`)} `, width),
		truncateToWidth(
			` ${c.dim([agentLabel(task) === task.summary ? "" : agentLabel(task), task.category, task.model ?? u?.model].filter(Boolean).join(" · "))}  ${[
				total === undefined ? "" : `${formatTokens(total)} tok`,
				cost === undefined ? "" : formatMoney(cost),
				hit === undefined ? "" : hitColor(hit, `hit ${percent(hit)}`),
				ctx,
			].filter(Boolean).join(c.dim(" · "))}`,
			width,
		),
	];
	const progress = task.view ? todoProgress(task.view.todos) : { done: 0, total: 0 };
	if (progress.total > 0) header.push(truncateToWidth(` ${progressBar(progress.done, progress.total, 10)} ${c.dim(`${progress.done}/${progress.total}`)} ${progress.current ?? ""}`, width));
	if (input.ended) header.push(c.warn(" the session that owned this subagent has ended"));
	const feed = feedLines(task.view?.feed ?? [], width, frame);
	const rows = Math.max(1, height - header.length - 1);
	const maxScroll = Math.max(0, feed.length - rows);
	const scroll = Math.min(input.scroll, maxScroll);
	const rule = scroll > 0 ? spread(c.faint("─".repeat(3)), c.warn(` ↑ ${scroll} lines back · G live `), width) : c.faint("─".repeat(width));
	const body = feed.length === 0 ? [c.dim(task.view ? "  no output yet" : "  its session log is not available yet")] : feed.slice(Math.max(0, feed.length - rows - scroll), feed.length - scroll);
	return { lines: [...header, rule, ...body], maxScroll };
}
