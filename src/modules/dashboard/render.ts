import { color as c, pad, paint, truncateToWidth, visibleWidth } from "../../shared/ansi.ts";
import type { TaskActivity, TaskState } from "../activity/collect.ts";
import type { AccountUsage } from "../usage/types.ts";
import { consoleBudgetShort, consoleBudgetText } from "../usage/api-format.ts";
import { groupApiAccounts, OPENGATEWAY_BILLING_URL, type ApiAccount, type ProviderView } from "../usage/view.ts";
import type { WatchdogState } from "../control/watch-state.ts";
import type { RunnerHandoff } from "../runner/handoffs.ts";
import type { QuotaMode } from "./config.ts";
import { contextText, FOOTER_STATUS_KEYS, formatCompactTokens, type HudSnapshot, SECTION_STATUS_KEYS, tildePath } from "./hud.ts";
import { formatDuration, formatMoney, formatTokens, resetCreditText } from "../usage/util.ts";
import { type FeedItem, hitRate, type SessionUsage, type SessionView, type TodoPhase, todoProgress, type TodoStatus } from "./log.ts";
import { type BackgroundJob, type JobKind, jobFailed, jobGlyph, jobKey } from "./jobs.ts";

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
	if (state === "interrupted") return c.warn("⏸");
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
	// A marker takes a row only where something is hidden: at the top of the list there is no "↑" line.
	const windowAt = (body: number): number => Math.min(Math.max(0, (focus < 0 ? 0 : focus) - Math.floor(body / 3)), lines.length - body);
	let body = rows - 1;
	let start = windowAt(body);
	if (start > 0 && start + body < lines.length) {
		body = rows - 2;
		start = windowAt(body);
	}
	const below = lines.length - start - body;
	return [...(start > 0 ? [c.faint(`   ↑ ${start} more`)] : []), ...lines.slice(start, start + body), ...(below > 0 ? [c.faint(`   ↓ ${below} more`)] : [])];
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
	const prompt = t.input + t.cacheRead + t.cacheWrite;
	const session = prompt > 0 ? t.cacheRead / prompt : undefined;
	const exact = (v: number | undefined): string => (v === undefined ? "-" : `${(v * 100).toFixed(1)}%`);
	const cache = `${c.bold("CH")} ${hitColor(t.last, exact(t.last))} ${c.dim("last ·")} ${hitColor(session, exact(session))} ${c.dim("session")}`;
	const percentFull = hud?.context?.percent ?? (usage.contextTokens !== undefined && contextWindow ? (usage.contextTokens / contextWindow) * 100 : undefined);
	const ctxPaint = percentFull === undefined ? c.dim : percentFull > 90 ? c.bad : percentFull > 70 ? c.warn : c.ok;
	return [
		truncateToWidth(`${c.bold("Usage")} ${c.ok(`$${t.cost.toFixed(3)}`)} ${c.dim(`· in ${formatCompactTokens(prompt)} · out ${formatCompactTokens(t.output)} · ${usage.turns} req`)}`, width),
		...(ctx ? [truncateToWidth(`${c.bold("ctx")} ${ctxPaint(ctx)}`, width)] : []),
		truncateToWidth(cache, width),
	];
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
	return cwd ? [
		truncateToWidth(`${c.bold("pwd")} ${c.accent(tildePath(cwd))}`, width),
		...(branch ? [truncateToWidth(`${c.dim("git")} ${c.warn(branch)}`, width)] : []),
	] : [];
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

export type QuotaApi = AccountUsage & { localSpend?: { today: number; month: number; dailyCap?: number; monthlyCap?: number; shared?: boolean } };

export interface QuotaData {
	providers: readonly ProviderView[];
	/** API-key providers (OpenRouter, gateways): prepaid credit and spend rather than rolling windows. */
	api: readonly QuotaApi[];
	/** How often the live quota reader refreshes; shown next to the reading age. */
	pollSeconds?: number;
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
	// The default login leads (also when it is an alias of the shown one); the rest keep their order.
	const order = new Map(accounts.map((a, i) => [a, i]));
	const isDefault = (g: { account: AccountRow; aliases: string[] }): boolean => g.account.label === "default" || g.account.account === "default" || g.aliases.includes("default");
	return groups
		.sort((a, b) => Number(isDefault(b)) - Number(isDefault(a)) || (order.get(a.account) ?? 0) - (order.get(b.account) ?? 0))
		.map(({ account, aliases }) => ({ account, aliases }));
}

/** Window order on every quota line: 5h, then week, then the rest. */
const KIND_ORDER: Record<string, number> = { "5h": 0, weekly: 1, daily: 2, monthly: 3, other: 4 };

export interface PooledWindow {
	kind: string;
	label: string;
	usedPercent: number;
	resetsAt?: number;
	accounts: number;
}

/** Plan capacity relative to the provider's base plan: ChatGPT Pro is 20x Plus and Pro Lite 5x, Claude Max is 5x or 20x Pro. Unknown plans count as 1. */
const PLAN_WEIGHT: Record<string, Record<string, number>> = {
	"chatgpt-subscription": { plus: 1, prolite: 5, pro: 20 },
	"anthropic-subscription": { pro: 1, max: 5, "max 5x": 5, max5x: 5, "max 20x": 20, max20x: 20 },
};

function planWeight(account: AccountRow): number {
	return (account.plan ? PLAN_WEIGHT[account.provider]?.[account.plan.toLowerCase()] : undefined) ?? 1;
}

/**
 * One provider's accounts pooled per window kind, each account weighted by its plan's capacity: a
 * 5x account at 100% and two 20x accounts at 12% and 44% are 36% of the pool, not the 52% an equal
 * share gives. Aliases must be merged first so one login is not counted twice; the reset shown is
 * the soonest, when the pool first gains room back.
 */
export function pooledWindows(accounts: readonly AccountRow[]): PooledWindow[] {
	const groups = new Map<string, { kind: string; label: string; used: number; weight: number; count: number; resets: number[] }>();
	for (const account of accounts) {
		const weight = planWeight(account);
		for (const window of account.windows) {
			if (window.id === "extra_usage") continue;
			const key = window.kind === "other" ? window.id : window.kind;
			const group = groups.get(key) ?? { kind: window.kind, label: window.label, used: 0, weight: 0, count: 0, resets: [] };
			group.used += Math.max(0, Math.min(100, window.usedPercent)) * weight;
			group.weight += weight;
			group.count += 1;
			if (window.resetsAt !== undefined) group.resets.push(window.resetsAt);
			groups.set(key, group);
		}
	}
	return [...groups.values()]
		.map((g) => ({ kind: g.kind, label: g.label, usedPercent: g.used / g.weight, accounts: g.count, ...(g.resets.length ? { resetsAt: Math.min(...g.resets) } : {}) }))
		.sort((a, b) => (KIND_ORDER[a.kind] ?? 9) - (KIND_ORDER[b.kind] ?? 9));
}

function money(value: number, currency = "USD", cents = true): string {
	return `${currency === "USD" ? "$" : `${currency} `}${cents || !Number.isInteger(value) ? value.toFixed(2) : value}`;
}

/** Which provider's per-account breakdown is open (hovered or clicked), and where each provider's line was drawn. */
export interface QuotaFocus {
	focus?: string;
	/** Tiny strips keep provider and credit rows instead of spending height on identity detail. */
	identity?: boolean;
	/** Filled with line index -> provider id for every provider with more than one account. */
	rows?: Map<number, string>;
}

/** An account's overall usage: its tightest window of a week or longer, else its tightest window. */
function accountShare(account: AccountRow): { kind: string; usedPercent: number } | undefined {
	const windows = account.windows.filter((w) => w.id !== "extra_usage");
	const lasting = windows.filter((w) => w.kind === "weekly" || w.kind === "monthly");
	return [...(lasting.length ? lasting : windows)].sort((a, b) => b.usedPercent - a.usedPercent)[0];
}

/**
 * "↳ week  default 100% · login-2 12% · login-3 44%": each account's overall usage in one glance,
 * wrapped to `width`, for the provider line the person hovers or clicks.
 */
export function accountBreakdownLines(provider: ProviderView, width: number, now: number, mode: QuotaMode = "used"): string[] {
	const merged = mergeAliases(provider.accounts);
	const shares = merged.map((m) => accountShare(m.account));
	const kinds = new Set(shares.map((share) => share?.kind).filter((kind) => kind !== undefined));
	const [only] = kinds;
	const lead = kinds.size === 1 && only ? `${c.dim(WINDOW_SHORT[only] ?? only)} ` : "";
	const items = merged.map(({ account, aliases }, index) => {
		const share = shares[index];
		const name = [account.label, ...aliases].join("=");
		const blocked = account.blockedUntil && account.blockedUntil > now ? c.warn(` blocked ${formatDuration(account.blockedUntil - now)}`) : "";
		if (!share) return `${name} ${c.dim(account.error ? "unavailable" : "no quota")}${blocked}`;
		const used = Math.max(0, Math.min(100, share.usedPercent));
		const tone = used < 50 ? c.ok : used < 80 ? c.warn : c.bad;
		const kind = kinds.size > 1 ? c.dim(` ${WINDOW_SHORT[share.kind] ?? share.kind}`) : "";
		return `${account.active ? c.bold(name) : name} ${tone(percentText(used, mode))}${kind}${fiveHourNote(account, share.kind, mode)}${blocked}`;
	});
	const lines: string[] = [];
	let line = `  ${c.teal("↳")} ${lead}`;
	let empty = true;
	for (const item of items) {
		const next = empty ? item : `${c.faint(" · ")}${item}`;
		if (!empty && visibleWidth(line) + visibleWidth(next) > width) {
			lines.push(line);
			line = `    ${item}`;
		} else line += next;
		empty = false;
	}
	lines.push(line);
	return lines.map((l) => truncateToWidth(l, width));
}

function quotaIdentity(provider: ProviderView, width: number): string[] {
	const next = provider.pin ? `${provider.pinObserved ? "Native pin" : "Reported pin"}: ${provider.pin}` : provider.pinObserved ? "Native pin: none" : "Pin: unknown";
	return [
		truncateToWidth(`   ${c.dim(`Last used: ${provider.lastUsed ?? "unknown"}`)}`, width),
		truncateToWidth(`   ${c.dim(next)}`, width),
	];
}

/** The week and month windows, the ones worth planning around; a provider reporting only short windows keeps those. */
function lastingWindows<T extends { kind: string }>(windows: readonly T[]): T[] {
	const lasting = windows.filter((window) => window.kind === "weekly" || window.kind === "monthly");
	return lasting.length ? lasting : [...windows];
}

/** Every reported window in KIND_ORDER: the 5-hour window, then week, then day, month and the rest. */
function byKind<T extends { kind: string }>(windows: readonly T[]): T[] {
	return [...windows].sort((a, b) => (KIND_ORDER[a.kind] ?? 9) - (KIND_ORDER[b.kind] ?? 9));
}

/** " · 5h 40.0%" for an account whose overall share is a longer window but which also reports a 5-hour one. */
function fiveHourNote(account: AccountRow, shownKind: string | undefined, mode: QuotaMode): string {
	const window = account.windows.find((w) => w.kind === "5h");
	return window && shownKind !== "5h" ? c.dim(` 5h ${percentText(window.usedPercent, mode)}`) : "";
}

/**
 * One bar per quota window (5h, week, then the rest) for every account of every connected provider, then a credit
 * bar per API-key provider (`compact` keeps only each provider's active account), so the tightest window
 * and its reset are readable at a glance. Bars measure % used unless `mode` is `left`.
 */
export function quotaLines(quota: QuotaData, width: number, now: number, compact = false, mode: QuotaMode = "used", interact: QuotaFocus = {}): string[] {
	const lines: string[] = [];
	const labelWidth = Math.min(12, Math.max(6, ...quota.providers.flatMap((p) => p.accounts.map((a) => visibleWidth(a.label))), ...quota.api.map((a) => visibleWidth(a.account))));
	const barWidth = Math.max(6, Math.min(24, width - labelWidth - 33));
	const pct = (used: number): string => pad(percentText(used, mode), 6);
	for (const provider of quota.providers) {
		const merged = mergeAliases(provider.accounts);
		const usable = merged.filter((m) => m.account.tier === "included").length;
		const aliasNote = merged.flatMap((m) => m.aliases.map((alias) => `${alias}=${m.account.label}`)).join(" ");
		if (merged.length > 1) interact.rows?.set(lines.length, provider.id);
		lines.push(spread(`   ${c.bold(provider.title)}`, c.dim(`${aliasNote ? `${aliasNote} · ` : ""}${usable}/${merged.length} usable `), width));
		if (merged.length > 1 && interact.focus === provider.id) lines.push(...accountBreakdownLines(provider, width, now, mode));
		if (provider.accounts.length > 1) lines.push(...quotaIdentity(provider, width));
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
			const plan = account.plan ? c.dim(` · ${account.plan}`) : "";
			byKind(account.windows.filter((w) => w.id !== "extra_usage")).forEach((window, index) => {
				const reset = window.resetsAt ? c.dim(` · ${formatDuration(window.resetsAt - now)}`) : "";
				const kind = pad(c.dim(WINDOW_SHORT[window.kind] ?? window.label.slice(0, 6)), 6);
				const head = index === 0 ? `   ${mark} ${name}` : `     ${" ".repeat(labelWidth)}`;
				lines.push(truncateToWidth(`${head} ${kind} ${quotaBar(window.usedPercent, barWidth, mode)} ${pct(window.usedPercent)}${index === 0 ? plan : ""}${reset}${index === 0 ? blocked : ""}`, width));
			});
			for (const window of account.subLimits) {
				const reset = window.resetsAt ? c.dim(` · ${formatDuration(window.resetsAt - now)}`) : "";
				const kind = pad(c.dim((window.scope ?? window.label).slice(0, 8)), 8);
				lines.push(truncateToWidth(`     ${" ".repeat(labelWidth)} ${kind} ${quotaBar(window.usedPercent, barWidth, mode)} ${pct(window.usedPercent)}${reset}`, width));
			}
			const reached = account.windows.filter((window) => window.usedPercent >= 100);
			if (reached.length > 0) {
				const next = reached.filter((window) => window.resetsAt !== undefined).sort((a, b) => (a.resetsAt ?? 0) - (b.resetsAt ?? 0))[0];
				const reset = next?.resetsAt ? `resets ${formatDuration(next.resetsAt - now)}` : "no reset reported";
				const extra = account.tier === "paid" ? "using extra usage" : account.credits?.enabled ? "extra usage not spendable" : "no extra usage";
				const resetCredit = resetCreditText(account);
				const resets = resetCredit ? ` · ${resetCredit}` : "";
				lines.push(truncateToWidth(`     ${" ".repeat(labelWidth)} ${c.dim(`reached · ${reset} · ${extra}${resets}`)}`, width));
			}
		}
	}
	for (const group of groupApiAccounts(quota.api as readonly ApiAccount[])) {
		if (group.accounts.length > 1) {
			const first = group.accounts[0]!;
			const spend = first.localSpend;
			const spent = spend ? `today ${money(spend.today)} · 30d ${money(spend.month)}${spend.shared ? " · shared" : ""}` : "";
			lines.push(truncateToWidth(`   ${c.bold(group.title)}${spent ? `  ${c.dim(spent)}` : ""}`, width));
			const commonError = group.accounts.every((account) => account.error === first.error) ? first.error : undefined;
			for (const account of group.accounts) {
				const budget = consoleBudgetText(account, now);
				const detail = budget || (account.error && account.error !== commonError ? account.error : "Console reading unavailable for this key");
				lines.push(truncateToWidth(`     ${pad(account.account, labelWidth)} ${c.dim(detail)}`, width));
			}
			if (commonError) lines.push(truncateToWidth(`     ${c.dim(commonError)}`, width));
			continue;
		}
		const account = group.accounts[0]!;
		const credits = account.credits;
		const currency = credits?.currency ?? account.spend?.currency ?? "USD";
		const stale = account.refreshError;
		const left = credits?.balance !== undefined ? `${money(credits.balance, currency)} left${stale ? " · stale" : ""}` : credits?.unlimited ? "unlimited" : "";
		const login = account.provider === "opengateway" && account.error && !credits;
		lines.push(spread(`   ${c.bold(account.label)}`, c.dim(`${login ? "login required" : left} `), width));
		if (login) lines.push(truncateToWidth(`   ${c.dim("Monitor login: /usage opengateway login")}`, width), truncateToWidth(`   ${c.teal(OPENGATEWAY_BILLING_URL)}`, width));
		if (!credits) {
			lines.push(localSpendLine(account, width, barWidth, mode));
			const budget = consoleBudgetText(account, now);
			if (budget) lines.push(truncateToWidth(`     ${c.dim(`Console: ${budget}`)}`, width));
			if (!login && account.error) lines.push(truncateToWidth(`     ${c.dim(account.error)}`, width));
			continue;
		}
		const share = creditShare(credits);
		const spend = [account.spend?.weekly ? `wk ${money(account.spend.weekly, currency)}` : "", account.spend?.monthly ? `mo ${money(account.spend.monthly, currency)}` : "", account.localSpend && account.spend?.monthly === undefined ? `${money(account.localSpend.month)} / 30d` : ""].filter(Boolean).join(" · ");
		const tail = spend ? c.dim(` · ${spend}`) : "";
		if (share) lines.push(truncateToWidth(`     ${" ".repeat(labelWidth)} ${pad(c.dim("credit"), 6)} ${quotaBar(share.percent, barWidth, mode)} ${pct(share.percent)}${c.dim(` · ${share.basis}`)}${tail}`, width));
		else lines.push(truncateToWidth(`     ${" ".repeat(labelWidth)} ${c.dim(creditNote(account))}${tail}`, width));
		const budget = consoleBudgetText(account, now);
		if (budget) lines.push(truncateToWidth(`     ${c.dim(`Console: ${budget}`)}`, width));
		if (!login && account.error) lines.push(truncateToWidth(`     ${c.dim(account.error)}`, width));
	}
	return lines;
}

/**
 * One line per provider: its tightest pooled window of a week or longer - a 5-hour window resets
 * within the hour and would hide the budget that lasts - or the tightest window when it has no
 * longer one (plus any blocked account), then one line per API-key provider. What the strip shows
 * when full quota detail would not fit.
 */
/** Percent used (or left) to one decimal, the precision the pooled totals actually carry. */
function percentText(used: number, mode: QuotaMode): string {
	return `${Math.max(0, mode === "used" ? used : 100 - used).toFixed(1)}%`;
}

function ageText(ms: number): string {
	return ms < 60_000 ? `${Math.max(0, Math.round(ms / 1_000))}s` : formatDuration(ms);
}

function localSpendLine(account: QuotaApi, width: number, barWidth: number, mode: QuotaMode): string {
	const spend = account.localSpend;
	if (!spend) return truncateToWidth(`     ${c.dim(creditNote(account))}`, width);
	const cap = spend.monthlyCap ?? spend.dailyCap;
	const used = spend.monthlyCap !== undefined ? spend.month : spend.today;
	const share = cap !== undefined && cap > 0 ? { percent: (used / cap) * 100, basis: `of ${money(cap)} shared cap` } : undefined;
	const spent = `${money(spend.month)} / 30d${spend.today > 0 ? ` · ${money(spend.today)} today` : ""}${spend.shared ? " · shared" : ""}`;
	if (!share) return truncateToWidth(`     ${c.dim(spent)}${c.dim(" · no cap")}`, width);
	return truncateToWidth(`     ${pad(c.dim("spend"), 6)} ${quotaBar(share.percent, barWidth, mode)} ${pad(percentText(share.percent, mode), 6)}${c.dim(` · ${share.basis} · ${spent}`)}`, width);
}

/**
 * Share of a prepaid credit used, with the amount it is measured against: what the provider reports as
 * bought and spent (OpenRouter's total credits and usage, Vercel's total_used). A balance alone (OpenGateway's
 * Billing page) has no known total, so a positive one draws no bar rather than a false 0%; an empty or
 * overdrawn one is a known quantity, all of it gone.
 */
export function creditShare(credits: AccountRow["credits"]): { percent: number; basis: string } | undefined {
	if (!credits) return undefined;
	if (credits.used !== undefined) {
		const total = credits.limit ?? (credits.balance !== undefined ? credits.used + credits.balance : undefined);
		if (total && total > 0) return { percent: (credits.used / total) * 100, basis: `of ${money(total, credits.currency, false)}` };
	}
	return credits.balance !== undefined && credits.balance <= 0 ? { percent: 100, basis: "exhausted" } : undefined;
}

function creditNote(account: Pick<AccountRow, "error" | "credits">): string {
	if (account.error) return "balance unavailable";
	return account.credits?.balance !== undefined ? "balance" : "no spend yet";
}

export function quotaSummaryLines(quota: QuotaData, width: number, now: number, mode: QuotaMode = "used", interact: QuotaFocus = {}): string[] {
	const lines: string[] = [];
	const apiGroups = groupApiAccounts(quota.api as readonly ApiAccount[]);
	const nameWidth = Math.min(17, Math.max(6, ...quota.providers.map((p) => visibleWidth(p.title)), ...apiGroups.map((group) => visibleWidth(group.title))));
	// The bar gives way first, so the reset time and account count stay readable in a narrow column.
	const barWidth = Math.max(6, Math.min(20, width - nameWidth - 36));
	const pct = (used: number): string => pad(percentText(used, mode), 6);
	for (const provider of quota.providers) {
		const merged = mergeAliases(provider.accounts);
		// The headline stays the tightest budget that lasts; the 5-hour window (and any other) follows it.
		const pools = pooledWindows(merged.map((m) => m.account));
		const tight = [...lastingWindows(pools)].sort((a, b) => b.usedPercent - a.usedPercent)[0];
		const compact = interact.identity === false;
		const account = compact ? [
			provider.lastUsed ? `last ${provider.lastUsed}` : "",
			provider.pin && provider.pin !== provider.lastUsed ? `${provider.pinObserved ? "pin" : "reported"} ${provider.pin}` : "",
		].filter(Boolean).join(" ") || "account unknown" : "";
		const title = compact && provider.id === "chatgpt-subscription" ? "Codex" : provider.title;
		const name = compact ? `${c.bold(title)}${account ? c.teal(` ${account}`) : ""}` : pad(c.bold(title), nameWidth);
		if (!tight) {
			lines.push(truncateToWidth(`${name} ${c.dim("no quota reported")}`, width));
			continue;
		}
		const kind = pad(c.dim(WINDOW_SHORT[tight.kind] ?? tight.label.slice(0, 5)), 5);
		const reset = tight.resetsAt ? c.dim(` · ${formatDuration(tight.resetsAt - now)}`) : "";
		const usable = merged.filter((m) => m.account.tier === "included").length;
		const count = merged.length > 1 ? c.faint(usable < merged.length ? ` · ${usable}/${merged.length} usable` : ` · ${merged.length} accts`) : "";
		if (merged.length > 1) interact.rows?.set(lines.length, provider.id);
		const others = pools.filter((pool) => pool !== tight).map((pool) => `${WINDOW_SHORT[pool.kind] ?? pool.label.slice(0, 5)} ${percentText(pool.usedPercent, mode)}`);
		const rest = others.length ? c.dim(` · ${others.join(" · ")}`) : "";
		const extra = tight.usedPercent >= 100 ? merged.some((m) => m.account.tier === "paid") ? c.warn(" · using extra") : merged.some((m) => m.account.credits?.enabled) ? c.dim(" · extra unavailable") : c.dim(" · no extra") : "";
		lines.push(truncateToWidth(`${name} ${kind} ${quotaBar(tight.usedPercent, barWidth, mode)} ${pct(tight.usedPercent)}${reset}${rest}${extra}${count}`, width));
		if (merged.length > 1 && interact.focus === provider.id) lines.push(...accountBreakdownLines(provider, width, now, mode));
		if (provider.accounts.length > 1 && interact.identity !== false) lines.push(...quotaIdentity(provider, width));
		for (const { account } of merged) {
			if (account.blockedUntil && account.blockedUntil > now) lines.push(truncateToWidth(`  ${c.warn(`${account.label} blocked ${formatDuration(account.blockedUntil - now)}`)}`, width));
		}
	}
	for (const group of apiGroups) {
		if (group.accounts.length > 1) {
			const first = group.accounts[0]!;
			const budget = group.accounts.find((account) => account.console);
			const spend = first.localSpend;
			const name = pad(c.bold(group.title), nameWidth);
			const count = c.faint(` · ${group.accounts.length} keys`);
			const consoleText = budget ? consoleBudgetShort(budget) : "";
			if (consoleText) {
				const spendText = spend ? c.dim(` · ${money(spend.month)} / 30d${spend.today > 0 ? ` · ${money(spend.today)} today` : ""}`) : "";
				lines.push(truncateToWidth(`${name} ${c.dim(`Console ${consoleText}`)}${spendText}${count}`, width));
			} else if (spend) {
				lines.push(truncateToWidth(`${name} ${c.dim(`${money(spend.month)} / 30d${spend.today > 0 ? ` · ${money(spend.today)} today` : ""}`)}${count}`, width));
			} else {
				lines.push(truncateToWidth(`${name} ${c.dim("no balance reported")}${count}`, width));
			}
			continue;
		}
		const account = group.accounts[0]!;
		const credits = account.credits;
		const currency = credits?.currency ?? account.spend?.currency ?? "USD";
		const share = creditShare(credits);
		const stale = account.refreshError;
		const left = credits?.balance !== undefined ? c.dim(` · ${money(credits.balance, currency)} left${stale ? " · stale" : ""}`) : "";
		const name = pad(c.bold(account.label), nameWidth);
		const login = account.provider === "opengateway" && account.error && !credits;
		if (login) {
			if (interact.identity === false) lines.push(truncateToWidth(`${name} ${c.teal(OPENGATEWAY_BILLING_URL)}`, width));
			else lines.push(truncateToWidth(`${name} ${c.dim("monitor login required")}`, width), truncateToWidth(`   ${c.teal(OPENGATEWAY_BILLING_URL)}`, width));
		}
		if (!credits) {
			const spend = account.localSpend;
			const cap = spend?.monthlyCap ?? spend?.dailyCap;
			const used = spend?.monthlyCap !== undefined ? spend.month : spend?.today;
			const capShare = cap !== undefined && cap > 0 && used !== undefined ? { percent: (used / cap) * 100, basis: `of ${money(cap)} shared cap` } : undefined;
			if (login) continue;
			if (capShare) lines.push(truncateToWidth(`${name} ${pad(c.dim("spend"), 5)} ${quotaBar(capShare.percent, barWidth, mode)} ${pct(capShare.percent)}${c.dim(` · ${capShare.basis}`)}`, width));
			else lines.push(truncateToWidth(`${name} ${c.dim(spend ? `${money(spend.month)} / 30d${spend.today > 0 ? ` · ${money(spend.today)} today` : ""}${cap === undefined ? " · no cap" : ""}` : creditNote(account))}`, width));
			const budget = consoleBudgetShort(account);
			if (budget) lines.push(truncateToWidth(`   ${c.dim(`Console ${budget}`)}`, width));
			continue;
		}
		const exhausted = share?.basis === "exhausted" ? c.dim(" · exhausted") : "";
		lines.push(truncateToWidth(share ? `${name} ${pad(c.dim("cred"), 5)} ${quotaBar(share.percent, barWidth, mode)} ${pct(share.percent)}${exhausted}${left}` : `${name} ${c.dim(creditNote(account))}${left}`, width));
		const budget = consoleBudgetShort(account);
		if (budget) lines.push(truncateToWidth(`   ${c.dim(`Console ${budget}`)}`, width));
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
	/** The session's monitors, background commands, eval cells and DAG runs, listed under the agents. */
	jobs?: readonly BackgroundJob[];
	/** Work handed off to omo-runners, with each remote session's todo progress. */
	runners?: readonly RunnerHandoff[];
	/** Filled with screen row -> task id or job key for the listed rows (`OMO_ROW` for the session's own tab), so a click can open the right one. */
	rows?: Map<number, string>;
	/** Filled with digit key -> task id or job key; numbering runs on from the agents into the jobs. */
	keys?: Map<string, string>;
	/** The tab this roster sits in: `OMO_ROW` for the session's tab, else the task id of the agent tab. */
	here?: string;
	/** A copy in an agent's tab: q closes that tab rather than the whole column. */
	navigator?: boolean;
}

/** Row id of the OmO session's own tab in the roster, next to the agents' task ids. */
export const OMO_ROW = "\u0000omo";

export function jobIcon(job: BackgroundJob, frame: number): string {
	if (jobGlyph(job) === "·") return c.dim("·");
	if (job.endedAt !== undefined) return jobFailed(job) ? c.bad("✗") : c.ok("✓");
	if (job.paused) return c.warn("⏸");
	return c.teal(job.kind === "background" ? (SPINNER[frame % SPINNER.length] ?? "▶") : jobGlyph(job));
}

function jobAge(job: BackgroundJob, now: number): string {
	return job.endedAt === undefined ? formatDuration(now - job.startedAt) : `${formatDuration(now - job.endedAt)} ago`;
}

const JOB_KINDS: Readonly<Record<JobKind, string>> = { monitor: "watch", background: "background", eval: "eval cell", dag: "DAG run" };

function jobMeta(job: BackgroundJob): string {
	return job.kind === "monitor" ? `watch · ${job.fires ?? 0} event${job.fires === 1 ? "" : "s"}` : JOB_KINDS[job.kind];
}

/** The agent column's top pane: every subagent of the session, which ones have a pane, and what they cost. */
export interface ClockInput {
	/** The main session's model, e.g. "claude-opus-5-5:high". */
	model?: string;
	fastMode?: boolean;
	provider?: string;
	sessionId?: string;
	/** The host's OmO version, e.g. "5.1.33". */
	omoVersion?: string;
	omoUpdateVersion?: string;
	now: number;
	timeZone?: string;
	/** When the session last wrote a message (its log's mtime), and whether a turn is running now. */
	lastRunAt?: number;
	running?: boolean;
}

/**
 * The small pane on top of the agent column: the time with seconds and its zone, the full date, the
 * main model as a badge, the session id, the host's OmO version and the last run, in the person's locale and colours that stand out.
 */
export function renderClock(input: ClockInput, width: number, height: number): string[] {
	const zone = input.timeZone ? { timeZone: input.timeZone } : {};
	const date = new Date(input.now);
	const time = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit", second: "2-digit", ...zone }).format(date);
	const abbreviation = new Intl.DateTimeFormat(undefined, { timeZoneName: "short", ...zone }).formatToParts(date).find((p) => p.type === "timeZoneName")?.value ?? "";
	const iana = input.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
	const day = new Intl.DateTimeFormat(undefined, { weekday: "long", month: "long", day: "numeric", year: "numeric", ...zone }).format(date);
	const head = ` ${paint("1;38;5;79", time)}  ${c.bold(c.warn(abbreviation))}`;
	const clockLine = visibleWidth(head) + visibleWidth(iana) + 1 <= width ? `${head} ${c.dim(iana)}` : head;
	const fastAlias = /-fast(?=:|$)/.test(input.model ?? "");
	const model = input.model?.replace(/-fast(?=:|$)/, "");
	const provider = input.provider === "chatgpt-subscription" ? "codex" : input.provider === "anthropic-subscription" ? "claude" : input.provider;
	const badge = model ? paint("1;38;5;232;48;5;141", ` ◉ ${model}${(input.fastMode ?? fastAlias) ? " · fast" : ""}${provider ? ` (${provider})` : ""} `) : c.faint(" model not reported yet ");
	const at = input.lastRunAt === undefined ? "" : new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit", ...zone }).format(new Date(input.lastRunAt));
	const last = input.running ? c.ok(" ● running now") : input.lastRunAt === undefined ? c.faint(" no run yet") : ` ${c.dim("last run")} ${formatDuration(Math.max(0, input.now - input.lastRunAt))} ago ${c.dim(`(${at})`)}`;
	const session = input.sessionId ? ` ${c.dim("session")} ${input.sessionId}` : c.faint(" session not reported yet");
	const omo = input.omoVersion ? ` ${c.dim("OmO")} ${c.bold(input.omoVersion)}${input.omoUpdateVersion ? ` ${c.warn(`(available ${input.omoUpdateVersion})`)}` : ""}` : undefined;
	const lines = [truncateToWidth(clockLine, width), truncateToWidth(` ${c.bold(day)}`, width), truncateToWidth(` ${badge}`, width), truncateToWidth(session, width), ...(omo ? [truncateToWidth(omo, width)] : []), truncateToWidth(last, width)];
	// Herdr keeps a split at least a tenth of its column, so the pane is often taller than its lines: centre them.
	const top = Math.max(0, Math.floor((height - lines.length) / 2));
	return fit([...Array<string>(top).fill(""), ...lines], width, height);
}

/** `spread`, but a long label is cut instead of the right side, so a row's progress and age stay visible. */
function spreadKeepRight(left: string, right: string, width: number): string {
	return spread(truncateToWidth(left, Math.max(0, width - visibleWidth(right) - 1)), right, width);
}

/** A roster row's todo progress: a short bar and the count, or nothing before the agent has a todo list. */
function rosterProgress(progress: { done: number; total: number }): string {
	return progress.total > 0 ? `${progressBar(progress.done, progress.total, 5)} ${c.dim(`${progress.done}/${progress.total}`)} ` : "";
}

/** The group a subagent is listed under: its routing category, else the agent type it runs as. */
export function agentCategory(task: SubagentView): string {
	return task.category || task.agentType || "agent";
}

/** One roster line: a sub-heading, or a row that a click or digit key opens by `id`. */
type RosterEntry = { sub: string } | { id: string; row: (digit: string) => string };

interface RosterSection {
	heading: string;
	entries: RosterEntry[];
	jobs?: boolean;
}

export function renderRoster(input: RosterInput, width: number, height: number, frame = 0): string[] {
	const { tasks } = input;
	const jobs = input.jobs ?? [];
	const running = tasks.filter((t) => t.state === "running");
	const failed = tasks.filter((t) => t.state === "failed");
	const totals = tasks.reduce((acc, task) => {
		const { total, cost } = tokensOf(task);
		return { tokens: acc.tokens + (total ?? 0), cost: acc.cost + (cost ?? 0) };
	}, { tokens: 0, cost: 0 });
	const lines = [
		spread(` ${c.accent("◆")} ${c.bold("Agents")} ${c.dim(`${running.length} running · ${tasks.filter((t) => t.state === "done").length} done${failed.length ? ` · ${failed.length} failed` : ""}`)}`, c.dim(`${formatTokens(totals.tokens)} tok · ${formatMoney(totals.cost)} `), width),
	];
	if (input.ended) lines.push(c.warn(" the session that owned these agents has ended"));
	if (input.notice) lines.push(truncateToWidth(` ${c.accent(input.notice)}`, width));
	input.rows?.clear();
	input.keys?.clear();
	const hereMark = c.accent("● here");
	input.rows?.set(lines.length, OMO_ROW);
	lines.push(spread(` ${c.faint("0")} ${c.teal("◀")} ${c.bold("OmO")} ${c.dim("session")}`, `${input.here === OMO_ROW ? hereMark : ""} `, width));
	const runners = input.runners ?? [];
	if (tasks.length === 0 && jobs.length === 0 && runners.length === 0) lines.push(c.dim(" no subagents yet · they appear here as they start"));
	const mark = (id: string, age: string): string => (input.here === id ? hereMark : input.paneByTask[id] ? c.teal("▣") : c.faint(age));
	const taskEntry = (task: SubagentView, indent: string): RosterEntry => ({
		id: task.id,
		row: (digit) => {
			const tool = task.state === "running" && task.view?.tool ? c.teal(` ▸ ${task.view.tool}`) : "";
			const identity = task.dagNodeId ?? task.teamMemberName;
			const progress = task.view ? todoProgress(task.view.todos) : { done: 0, total: 0 };
			return spreadKeepRight(`${indent}${c.faint(digit)} ${taskIcon(task.state, frame)} ${identity ? `${identity} · ` : ""}${task.summary || agentLabel(task)}${tool}`, `${rosterProgress(progress)}${mark(task.id, elapsed(task, input.now))} `, width);
		},
	});
	const heading = (title: string, note: string): string => ` ${c.accent("◆")} ${c.bold(title)} ${c.dim(note)}`;
	const sections: RosterSection[] = [];
	const plain = tasks.filter((task) => !task.dagRunId && !task.teamRunId);
	if (plain.length > 0) {
		const bad = plain.filter((task) => task.state === "failed").length;
		const byCategory = new Map<string, SubagentView[]>();
		for (const task of plain) byCategory.set(agentCategory(task), [...(byCategory.get(agentCategory(task)) ?? []), task]);
		const entries: RosterEntry[] = [];
		for (const [category, members] of byCategory) {
			const live = members.filter((task) => task.state === "running").length;
			entries.push({ sub: `  ${c.accent("◇")} ${c.bold(category)}  ${c.dim(`${members.length}${live ? ` · ${live} running` : ""}`)}` }, ...members.map((task) => taskEntry(task, " ")));
		}
		sections.push({ heading: heading("Subagents", `${plain.filter((task) => task.state === "running").length} running · ${plain.filter((task) => task.state === "done").length} done${bad ? ` · ${bad} failed` : ""}`), entries });
	}
	if (runners.length > 0) {
		const live = runners.filter((run) => run.live).length;
		sections.push({
			heading: heading("Runners", `${live} running · ${runners.length - live} idle`),
			entries: runners.map((run): RosterEntry => {
				const icon = !run.up ? c.bad("✗") : run.live ? c.teal(SPINNER[frame % SPINNER.length] ?? "▶") : c.dim("○");
				const what = `${run.repo}${run.workflow ? ` [${run.workflow}]` : ""}${run.title ? ` ${c.dim(run.title)}` : ""}`;
				const age = run.live ? "" : c.faint(`${formatDuration(Math.max(0, input.now - run.lastAt))} ago`);
				return { sub: spreadKeepRight(`   ${icon} ${c.bold(run.runner)} · ${what}`, `${rosterProgress(run.todo ?? { done: 0, total: 0 })}${age} `, width) };
			}),
		});
	}
	const runs = new Map<string, SubagentView[]>();
	const squads = new Map<string, SubagentView[]>();
	for (const task of tasks) {
		if (task.dagRunId) runs.set(task.dagRunId, [...(runs.get(task.dagRunId) ?? []), task]);
		else if (task.teamRunId) squads.set(task.teamRunId, [...(squads.get(task.teamRunId) ?? []), task]);
	}
	const dagJobs = jobs.filter((job) => job.kind === "dag");
	const workflow: RosterEntry[] = [];
	// A run's line opens its job tab (click or digit) when the run has a job, as its Background row used to.
	const runLine = (job: BackgroundJob | undefined, text: string): RosterEntry => {
		if (!job) return { sub: ` ${c.accent("◇")} ${text}` };
		const key = jobKey(job);
		return { id: key, row: (digit) => spread(` ${c.faint(digit)} ${c.accent("◇")} ${text}`, `${mark(key, jobAge(job, input.now))} `, width) };
	};
	for (const [runId, nodes] of runs) {
		const job = dagJobs.find((candidate) => candidate.id === runId);
		const name = nodes.find((node) => node.dagName)?.dagName ?? job?.description ?? runId;
		const finished = nodes.filter((node) => node.state === "done" || node.state === "failed" || node.state === "cancelled").length;
		workflow.push(runLine(job, `${c.bold(name)}  ${c.dim(`${finished}/${nodes.length} nodes`)}`), ...nodes.map((node) => taskEntry(node, "  ")));
	}
	for (const job of dagJobs) {
		if (!runs.has(job.id)) workflow.push(runLine(job, `${c.bold(job.description)}  ${c.dim(job.endedAt === undefined ? "starting" : "ended")}`));
	}
	if (workflow.length > 0) sections.push({ heading: heading("Workflows", "mass-ulw / DAG"), entries: workflow });
	if (squads.size > 0) {
		const entries: RosterEntry[] = [];
		for (const [runId, members] of squads) entries.push({ sub: ` ${c.accent("◇")} ${c.bold(`Team ${members.find((member) => member.teamName)?.teamName ?? runId}`)}  ${c.dim(`${members.length} member${members.length === 1 ? "" : "s"}`)}` }, ...members.map((member) => taskEntry(member, " ")));
		sections.push({ heading: heading("Teams", `${squads.size} team${squads.size === 1 ? "" : "s"}`), entries });
	}
	const background = jobs.filter((job) => job.kind !== "dag");
	if (background.length > 0) {
		const live = background.filter((job) => job.endedAt === undefined).length;
		sections.push({
			heading: heading("Background", `${live} live · ${background.length - live} ended`),
			jobs: true,
			entries: background.map((job): RosterEntry => {
				const key = jobKey(job);
				return { id: key, row: (digit) => spread(` ${c.faint(digit)} ${jobIcon(job, frame)} ${job.description} ${c.dim(jobMeta(job))}`, `${mark(key, jobAge(job, input.now))} `, width) };
			}),
		});
	}
	// Height budget: every section keeps its heading and first row before any section lists more rows.
	let remaining = Math.max(0, height - 1 - lines.length);
	const visible = sections.slice(0, remaining);
	remaining -= visible.length;
	const take = visible.map(() => 0);
	for (const [i, section] of visible.entries()) {
		const firstRow = section.entries.findIndex((entry) => "id" in entry);
		const unit = firstRow < 0 ? Math.min(1, section.entries.length) : firstRow + 1;
		if (unit <= remaining) {
			take[i] = unit;
			remaining -= unit;
		}
	}
	const hidden = running.filter((task) => !input.paneByTask[task.id]).length;
	let warn = hidden > 0 && remaining > 0;
	if (warn) remaining--;
	for (const [i, section] of visible.entries()) {
		let at = take[i] ?? 0;
		while (at < section.entries.length) {
			const entry = section.entries[at];
			const next = section.entries[at + 1];
			const cost = entry && "sub" in entry && next && "id" in next ? 2 : 1;
			if (cost > remaining) break;
			at += cost;
			remaining -= cost;
		}
		take[i] = at;
	}
	const warning = (): void => {
		if (warn) lines.push(truncateToWidth(c.warn(` ${hidden} running without a tab (limit ${input.limit})`), width));
		warn = false;
	};
	let number = 0;
	for (const [i, section] of visible.entries()) {
		if (section.jobs) warning();
		lines.push(truncateToWidth(section.heading, width));
		for (const entry of section.entries.slice(0, take[i])) {
			if ("sub" in entry) {
				lines.push(truncateToWidth(entry.sub, width));
				continue;
			}
			const digit = ++number <= LISTED_AGENTS ? String(number) : " ";
			if (number <= LISTED_AGENTS) input.keys?.set(digit, entry.id);
			input.rows?.set(lines.length, entry.id);
			lines.push(entry.row(digit));
		}
	}
	warning();
	while (lines.length < height - 1) lines.push("");
	lines.push(truncateToWidth(c.faint(` click or 0-9 switches tabs (0 = OmO) · q closes ${input.navigator ? "this tab" : "this column"}`), width));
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

/** Cuts or pads lines to exactly `width` x `height`. */
export function fit(lines: readonly string[], width: number, height: number): string[] {
	const out = lines.slice(0, height).map((line) => pad(truncateToWidth(line, width), width));
	while (out.length < height) out.push(" ".repeat(width));
	return out;
}

/**
 * Strip column widths. Session and Quota grow to their content up to *_MAX; Todo takes the rest. When
 * that leaves Todo under TODO_WANT, Session and then Quota give way down to *_MIN first, and Todo
 * never drops below TODO_MIN. Three columns from THREE_COLUMNS wide: dashboard panes only open in
 * windows at least that wide (see COMPACT_VIEWPORT), where a stacked layout would not fit the height.
 */
const THREE_COLUMNS = 128;
const SESSION_MAX = 60;
const SESSION_MIN = 46;
const QUOTA_MAX = 84;
const QUOTA_MIN = 48;
const TODO_MIN = 28;

/** Visible width of a column rendered at its maximum, ignoring trailing padding. */
function contentWidth(lines: readonly string[]): number {
	return Math.max(0, ...lines.map((line) => visibleWidth(line.replace(/\s+$/, ""))));
}

/** The Session HUD: where, what it cost, context, cache, memory, watchdog and attention statuses. */
export function sessionColumnLines(input: StripInput, width: number): string[] {
	return [
		...(input.hud?.now ? [truncateToWidth(`${c.dim("now")}  ${input.hud.now}`, width)] : []),
		...pwdLine(input.cwd, input.hud?.branch, width),
		...sessionLines(input.view.usage, width, input.hud, input.contextWindow),
		...memoryLines(input.memory, width, input.now, input.hud !== undefined),
		...watchdogLines(input.watchdog, width, input.now),
		...statusLines(input.hud, width),
	];
}

/** Rows the todo list takes once finished phases collapse to one line each. */
function todoRowsWanted(todos: readonly TodoPhase[]): number {
	if (todos.every((phase) => phase.tasks.length === 0)) return 1;
	return todos.reduce((rows, phase) => {
		const finished = phase.tasks.length > 0 && phase.tasks.every((t) => t.status === "completed" || t.status === "abandoned");
		return rows + 1 + (finished ? 0 : phase.tasks.length);
	}, 0);
}

/**
 * Content rows the strip needs at `width` in the layout `renderStrip` picks there: its tallest
 * column, with finished todo phases collapsed and quota as one line per provider. Full quota
 * detail still shows whenever the strip happens to have room for it.
 */
export function stripRowsWanted(input: StripInput, width: number): number {
	if (width >= THREE_COLUMNS) return hudRowsWanted(input);
	const todo = 1 + (input.ended ? 1 : 0) + todoRowsWanted(input.view.todos);
	const rest = sessionColumnLines(input, width).length + quotaSummaryLines(input.quota, width, input.now, input.quotaMode).length;
	return width >= 90 ? Math.max(todo, rest) : todo + rest;
}

/** Content rows the Todo | Session | Quota row needs: its tallest column, as `stripRowsWanted` measures it. */
export function hudRowsWanted(input: StripInput): number {
	const todo = 1 + (input.ended ? 1 : 0) + todoRowsWanted(input.view.todos);
	const summary = quotaSummaryLines(input.quota, QUOTA_MAX, input.now, input.quotaMode).length;
	const quota = input.quota.providers.length + input.quota.api.length === 0 ? 0 : 1 + summary;
	return Math.max(todo, sessionColumnLines(input, SESSION_MAX).length, quota);
}

/** The Todo HUD: its progress, then the list cut to `height` around the task in progress. */
export function todoColumnLines(input: StripInput, width: number, height: number, frame = 0): string[] {
	const progress = todoProgress(input.view.todos);
	const title = `${c.accent("◆")} ${c.bold("Todo")} ${progress.total ? c.dim(`${progress.done}/${progress.total}`) : ""}`;
	const head = spread(title, `${progressBar(progress.done, progress.total, Math.min(12, Math.max(0, width - 20)))} `, width);
	const warn = input.ended ? [c.warn("the session that owned this pane has ended")] : [];
	return [head, ...warn, ...todoLines(input.view.todos, width, height - 1 - warn.length, frame).map((l) => l.replace(/^ {1,3}/, ""))];
}

/** The Quota HUD: every window of every account when that fits `height`, else one line per provider. */
export function quotaColumnLines(input: StripInput, width: number, height: number, interact?: QuotaFocus): string[] {
	if (input.quota.providers.length + input.quota.api.length === 0) return [];
	const multi = input.quota.providers.some((p) => p.accounts.length > 1);
	// The hint only shows in the live pane (which passes `interact`), so it never widens the column.
	const readings = [...input.quota.providers.flatMap((provider) => provider.accounts), ...input.quota.api].map((account) => account.fetchedAt).filter((at) => at > 0);
	const newest = readings.length ? Math.max(...readings) : undefined;
	const freshness = newest === undefined ? "" : ` · refreshed ${ageText(Math.max(0, input.now - newest))} ago`;
	const cadence = input.quota.pollSeconds === undefined ? "" : ` · every ${formatDuration(input.quota.pollSeconds * 1_000)}`;
	const head = `${c.bold("Quota")} ${c.dim(`% ${input.quotaMode ?? "used"}`)}${c.dim(`${freshness}${cadence}`)}${interact && multi ? c.teal(" · /usage account to switch") : ""}`;
	const body = (focus: string | undefined, rows: Map<number, string>): string[] => {
		const detail = quotaLines(input.quota, width, input.now, false, input.quotaMode, { ...(focus ? { focus } : {}), rows }).map((l) => l.replace(/^ {1,3}/, ""));
		if (detail.length <= height - 1) return detail;
		rows.clear();
		const flowed = flowQuotaColumns(input, width, height - 1);
		if (flowed) return flowed;
		return quotaSummaryLines(input.quota, width, input.now, input.quotaMode, { ...(focus ? { focus } : {}), rows, identity: height >= 10 });
	};
	const rows = new Map<number, string>();
	let lines = body(interact?.focus, rows);
	const provider = input.quota.providers.find((p) => p.id === interact?.focus);
	const at = [...rows].find(([, id]) => id === provider?.id)?.[0];
	const breakdown = provider ? accountBreakdownLines(provider, width, input.now, input.quotaMode) : [];
	// Directly below its line when it fits there (lines further down give way); otherwise the bottom rows, never cut off.
	if (provider && lines.length > height - 1 && (at === undefined || at + breakdown.length >= height - 1)) {
		rows.clear();
		const keep = Math.max(0, height - 1 - breakdown.length);
		lines = [...body(undefined, rows).slice(0, keep), ...breakdown];
		for (const row of [...rows.keys()]) if (row >= keep) rows.delete(row);
	} else if (provider) lines = lines.slice(0, Math.max(0, height - 1));
	if (interact?.rows) {
		interact.rows.clear();
		for (const [row, id] of rows) interact.rows.set(row + 1, id);
	}
	return [head, ...lines];
}

/**
 * Full quota detail in side-by-side columns when it is too tall for one but the column is wide: providers stay
 * whole (a provider and its account and window lines never split), so each keeps its own windows visible.
 */
function flowQuotaColumns(input: StripInput, width: number, rows: number): string[] | undefined {
	const gap = "  ";
	// A column never goes narrower than one full detail line needs, so flowing never cuts a line short.
	// Bars stretch to the width they get, so the need is the narrowest width at which no line is cut.
	let need = QUOTA_MIN;
	// Only a cut that reaches a usage line's bar or percentage counts: notes and the trailing reset text may shorten.
	while (need < QUOTA_MAX && quotaLines(input.quota, need, input.now, false, input.quotaMode, {}).some((line) => line.includes("…") && /[█░]/.test(line) && !/\d%/.test(line))) need += 4;
	for (let n = 2; n * need + (n - 1) * gap.length <= width; n++) {
		const colWidth = Math.floor((width - (n - 1) * gap.length) / n);
		const lines = quotaLines(input.quota, colWidth, input.now, false, input.quotaMode, {}).map((l) => l.replace(/^ {1,3}/, ""));
		const titles = [...input.quota.providers.map((p) => p.title), ...groupApiAccounts(input.quota.api as readonly ApiAccount[]).map((group) => group.title)];
		const startsProvider = (line: string): boolean => {
			const text = line.replace(/\x1b\[[0-9;]*m/g, "");
			// A provider header is its name alone or padded out to its right-aligned summary (never one space).
			return titles.some((title) => text.trimEnd() === title || text.startsWith(`${title}  `));
		};
		const blocks: string[][] = [];
		for (const line of lines) {
			if (startsProvider(line) || blocks.length === 0) blocks.push([line]);
			else blocks[blocks.length - 1]!.push(line);
		}
		const cols: string[][] = [[]];
		for (const block of blocks) {
			if (block.length > rows) {
				// A provider taller than the column continues at the top of the next one.
				if (cols[cols.length - 1]!.length > 0) cols.push([]);
				for (let i = 0; i < block.length; i += rows) {
					if (i > 0) cols.push([]);
					cols[cols.length - 1]!.push(...block.slice(i, i + rows));
				}
				continue;
			}
			if (cols[cols.length - 1]!.length + block.length > rows) cols.push([]);
			cols[cols.length - 1]!.push(...block);
		}
		if (cols.length > n) continue;
		const fitted = cols.map((col) => fit(col, colWidth, rows));
		return Array.from({ length: Math.max(...cols.map((col) => col.length)) }, (_, row) => fitted.map((col) => col[row] ?? "").join(gap).replace(/\s+$/, ""));
	}
	return undefined;
}

/**
 * Content widths of the Todo, Session and Quota columns sharing `width` cells, 6 of which go to
 * the two separators (or the three panes' borders). Used by the one-pane strip and by the separate
 * Session and Quota panes to size themselves.
 */
export function hudColumnWidths(input: StripInput, width: number, height: number): { todo: number; session: number; quota: number } {
	const avail = width - 6;
	// Todo takes what its longest task needs (never most of the row); Session its content; Quota the rest,
	// since every subscription's own windows (5h, week, month, credit) need room. Shares scale with the window.
	// Task rows right-align their counts, so measure the narrowest width at which no task is cut short.
	const todoCap = Math.max(TODO_MIN, Math.round(avail * 0.3));
	let todo = TODO_MIN;
	while (todo < todoCap && todoColumnLines(input, todo, height).slice(1).some((line) => line.includes("…"))) todo = Math.min(todoCap, todo + 4);
	const sessionCap = Math.max(SESSION_MIN, Math.min(SESSION_MAX, Math.round(avail * 0.28)));
	let session = Math.max(Math.min(SESSION_MIN, sessionCap), Math.min(sessionCap, contentWidth(sessionColumnLines(input, sessionCap))));
	let quota = avail - todo - session;
	if (quota < QUOTA_MIN) {
		const fromTodo = Math.min(QUOTA_MIN - quota, todo - TODO_MIN);
		todo -= fromTodo;
		quota += fromTodo;
	}
	if (quota < QUOTA_MIN) {
		const fromSession = Math.min(QUOTA_MIN - quota, session - SESSION_MIN);
		session -= Math.max(0, fromSession);
		quota += Math.max(0, fromSession);
	}
	return { todo: avail - session - Math.max(0, quota), session, quota: Math.max(0, quota) };
}

/**
 * The bottom strip in one pane: Todo | Session | Quota side by side, each column cut to the strip's
 * height, so a wide window is used across rather than down. Narrower windows fold to two columns, then one.
 */
export function renderStrip(input: StripInput, width: number, height: number, frame = 0): string[] {
	const sep = c.faint(" │ ");
	if (width >= THREE_COLUMNS) {
		const w = hudColumnWidths(input, width, height);
		const cols = [fit(todoColumnLines(input, w.todo, height, frame), w.todo, height), fit(sessionColumnLines(input, w.session), w.session, height), fit(quotaColumnLines(input, w.quota, height), w.quota, height)];
		return Array.from({ length: height }, (_, row) => cols.map((col) => col[row] ?? "").join(sep));
	}
	const summary = (w: number): string[] => quotaSummaryLines(input.quota, w, input.now, input.quotaMode, { identity: height >= 10 });
	if (width >= 90) {
		const rightW = Math.min(width - 3 - TODO_MIN, QUOTA_MAX, contentWidth([...sessionColumnLines(input, QUOTA_MAX), ...summary(QUOTA_MAX)]));
		const todoW = width - rightW - 3;
		const right = [...sessionColumnLines(input, rightW), ...summary(rightW)];
		const cols = [fit(todoColumnLines(input, todoW, height, frame), todoW, height), fit(right, rightW, height)];
		return Array.from({ length: height }, (_, row) => cols.map((col) => col[row] ?? "").join(sep));
	}
	const rest = [...sessionColumnLines(input, width), ...summary(width)];
	return fit([...todoColumnLines(input, width, Math.max(3, height - rest.length), frame), ...rest], width, height);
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
	/** The message being typed to the subagent, as in OmO's own input, and how the last one went. */
	composer?: { draft: string; note?: string; error?: boolean };
}

/** The agent tab's footer; its first 8 cells ("  ← OmO") are the click target back to the session's tab. */
export const agentPaneControls = "  ← OmO  · o back to OmO · q close tab · ↑↓ scroll · G live";
export const agentChatControls = "  ← OmO  · enter send · esc clear · ↑↓ PgUp PgDn scroll · ctrl+o OmO · ctrl+c close";

/** The input line: the end of the draft stays in view, as the cursor is there. */
export function composerLine(draft: string, width: number): string {
	const text = draft.replace(/\n/g, " ⏎ ");
	const room = Math.max(1, width - 4);
	const shown = visibleWidth(text) > room ? `…${text.slice(-(room - 1))}` : text;
	return `${c.accent(" ›")} ${shown}${c.accent("▏")}`;
}

export function renderAgentPane(input: AgentPaneInput, width: number, height: number, frame = 0): { lines: string[]; maxScroll: number } {
	const { task, composer } = input;
	const controls = composer
		? truncateToWidth(composer.note ? `${c.faint("  ← OmO  · ")}${composer.error ? c.warn(composer.note) : c.dim(composer.note)}` : c.faint(agentChatControls), width)
		: truncateToWidth(c.faint(agentPaneControls), width);
	const footer = composer ? [c.faint("─".repeat(width)), composerLine(composer.draft, width), controls] : [controls];
	const finish = (lines: string[]): string[] => [...fit(lines, width, Math.max(0, height - footer.length)), ...footer].slice(0, height);
	if (!task) return { lines: finish([` ${c.accent("◆")} ${c.bold("Subagent")}`, "", c.dim(" waiting for the next subagent of this session…")]), maxScroll: 0 };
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
	const rows = Math.max(1, height - header.length - 1 - footer.length);
	const maxScroll = Math.max(0, feed.length - rows);
	const scroll = Math.min(input.scroll, maxScroll);
	const rule = scroll > 0 ? spread(c.faint("─".repeat(3)), c.warn(` ↑ ${scroll} lines back · G live `), width) : c.faint("─".repeat(width));
	const body = feed.length === 0 ? [c.dim(task.view ? "  no output yet" : "  its session log is not available yet")] : feed.slice(Math.max(0, feed.length - rows - scroll), feed.length - scroll);
	return { lines: finish([...header, rule, ...body]), maxScroll };
}

export interface JobPaneInput {
	job?: BackgroundJob;
	/** What OmO was told about the job, oldest first: monitor events, a finished command's final output. */
	events: readonly string[];
	now: number;
	scroll: number;
	ended?: boolean;
	archived?: boolean;
}

const clockTime = (at: number, seconds = true): string => new Date(at).toTimeString().slice(0, seconds ? 8 : 5);

/** A background job's tab: what it runs and watches for, whether it is still live, and what it reported to OmO. */
export function renderJobPane(input: JobPaneInput, width: number, height: number, frame = 0): { lines: string[]; maxScroll: number } {
	const controls = truncateToWidth(c.faint(agentPaneControls), width);
	const finish = (lines: string[]): string[] => [...fit(lines, width, Math.max(0, height - 1)), controls].slice(0, height);
	const { job } = input;
	if (!job) return { lines: finish([` ${c.accent("◆")} ${c.bold("Background job")}`, "", c.dim(" this job is no longer in the session's list")]), maxScroll: 0 };
	const how = job.ended && job.ended !== "done" ? ` (${job.ended === "disposed" ? "suspended" : job.ended})` : "";
	const state = input.archived ? "history expired" : job.endedAt === undefined ? (job.paused ? "paused" : "live") : `ended${how}${typeof job.exitCode === "number" ? ` · exit ${job.exitCode}` : ""}`;
	const header = [spread(` ${jobIcon(job, frame)} ${c.bold(job.description)}`, `${c.dim(`${JOB_KINDS[job.kind]} · ${state} · ${jobAge(job, input.now)}`)} `, width)];
	if (job.command && job.command !== job.description) header.push(truncateToWidth(` ${c.dim("$")} ${job.command}`, width));
	const facts = [
		job.filter ? `filter ${job.filter}` : "",
		job.persistent ? "persistent" : job.deadlineAt ? `until ${clockTime(job.deadlineAt, false)}` : "",
		job.kind === "monitor" ? `${job.fires ?? 0} event${job.fires === 1 ? "" : "s"}${job.lastFiredAt ? `, last ${clockTime(job.lastFiredAt)}` : ""}` : "",
		job.id,
	].filter(Boolean);
	header.push(truncateToWidth(` ${c.dim(facts.join(" · "))}`, width));
	if (input.ended) header.push(c.warn(" the session that owned this job has ended"));
	const rows = Math.max(1, height - header.length - 2);
	const maxScroll = Math.max(0, input.events.length - rows);
	const scroll = Math.min(input.scroll, maxScroll);
	const rule = scroll > 0 ? spread(c.faint("─".repeat(3)), c.warn(` ↑ ${scroll} lines back · G live `), width) : c.faint("─".repeat(width));
	const waiting = job.kind === "monitor" ? "  no events yet · lines it reports to OmO show here" : job.kind === "background" ? "  its final output shows here once it finishes" : "  nothing reported yet";
	const body = input.events.length === 0 ? [c.dim(waiting)] : input.events.slice(Math.max(0, input.events.length - rows - scroll), input.events.length - scroll).map((line) => truncateToWidth(`  ${line}`, width));
	return { lines: finish([...header, rule, ...body]), maxScroll };
}
