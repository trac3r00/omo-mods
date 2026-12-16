import { color as c, pad, truncateToWidth, visibleWidth } from "../../shared/ansi.ts";
import type { TaskActivity, TaskState } from "../activity/collect.ts";
import { formatDuration } from "../../shared/data.ts";
import { formatMoney, formatTokens } from "../usage/util.ts";
import { type FeedItem, hitRate, type SessionView, todoProgress } from "./log.ts";
import { type BackgroundJob, type JobKind, jobFailed, jobGlyph } from "./jobs.ts";

const SPINNER = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];

export interface SubagentView extends TaskActivity {
	view?: SessionView;
	sessionFile?: string;
	contextWindow?: number;
	feed?: string;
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

export function progressBar(done: number, total: number, width: number): string {
	if (total === 0 || width <= 0) return "";
	const filled = Math.round((done / total) * width);
	return `${c.ok("▰".repeat(filled))}${c.faint("▱".repeat(width - filled))}`;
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

export function fit(lines: readonly string[], width: number, height: number): string[] {
	const out = lines.slice(0, height).map((line) => pad(truncateToWidth(line, width), width));
	while (out.length < height) out.push(" ".repeat(width));
	return out;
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
