import { spawn } from "node:child_process";
import { join } from "node:path";
import { collectTasks, goalScope, sessionTasks, taskDirs } from "../activity/collect.ts";
import { defaultRunner } from "../../shared/herdr.ts";
import { isRecord, readJson, writeJsonAtomic } from "../usage/util.ts";
import { type ActionKind, buildActionPrompt, collectActions, reconcileActions, sanitizeActionText, type TrackedAction } from "./actions.ts";
import { type ActionsPaneView, actionsTitle, renderActionsPane } from "./actions-render.ts";
import { dashboardDir, rosterPaneStatePath } from "./config.ts";
import { readJobs } from "./jobs.ts";
import { emptyView } from "./log.ts";
import { clickedRows, PANE_ANIMATING_MS, PANE_IDLE_MS, type PaneRenderer, type PaneWatchOptions, paneAlive, sessionFollower, throttle, titler } from "./watch.ts";

const REFRESH_MS = 1_500;
const NOTICE_MS = 6_000;
const ESC = "\x1b";
const UP = "\x1b[A";
const DOWN = "\x1b[B";
const RIGHT = "\x1b[C";
const LEFT = "\x1b[D";
const KIND_ORDER: readonly ActionKind[] = ["needs-input", "blocked", "unrun"];

const isEnter = (key: string): boolean => key === "\r" || key === "\n";
const isHigh = (code: number): boolean => code >= 0xd800 && code <= 0xdbff;
const isLow = (code: number): boolean => code >= 0xdc00 && code <= 0xdfff;
const stepBack = (text: string, at: number): number => (at >= 2 && isLow(text.charCodeAt(at - 1)) && isHigh(text.charCodeAt(at - 2)) ? 2 : 1);
const stepForward = (text: string, at: number): number => (isHigh(text.charCodeAt(at)) && isLow(text.charCodeAt(at + 1)) ? 2 : 1);

function openOf(items: readonly TrackedAction[]): TrackedAction[] {
	return KIND_ORDER.flatMap((kind) => items.filter((item) => item.resolvedAt === undefined && item.kind === kind));
}

function resolvedOf(items: readonly TrackedAction[]): TrackedAction[] {
	return items.filter((item) => item.resolvedAt !== undefined).sort((a, b) => (b.resolvedAt ?? 0) - (a.resolvedAt ?? 0));
}

function isTracked(value: unknown): value is TrackedAction {
	return (
		isRecord(value) &&
		typeof value.id === "string" &&
		(value.kind === "needs-input" || value.kind === "blocked" || value.kind === "unrun") &&
		typeof value.sourceId === "string" &&
		typeof value.title === "string" &&
		typeof value.detail === "string" &&
		typeof value.firstSeen === "number" &&
		typeof value.lastSeen === "number" &&
		(value.resolvedAt === undefined || typeof value.resolvedAt === "number") &&
		(value.draft === undefined || typeof value.draft === "string")
	);
}

/** Everything that matters to the user, minus the per-poll `lastSeen` stamp. */
const signature = (items: readonly TrackedAction[]): string => JSON.stringify(items.map((item) => ({ ...item, lastSeen: 0 })));

function readGoal(sessionDir: string | undefined, sessionId: string): { status: string; reason?: string } | undefined {
	if (!sessionDir) return undefined;
	const raw = readJson<unknown>(join(sessionDir, "extensions", "goal", `${encodeURIComponent(sessionId)}.json`), undefined);
	const goal = isRecord(raw) && isRecord(raw.goal) ? raw.goal : undefined;
	if (!goal || typeof goal.status !== "string") return undefined;
	const reason = typeof goal.blockedReason === "string" ? goal.blockedReason : typeof goal.reason === "string" ? goal.reason : undefined;
	return { status: goal.status, ...(reason === undefined ? {} : { reason }) };
}

function pbcopy(text: string): Promise<void> {
	return new Promise((resolve, reject) => {
		const child = spawn("pbcopy", [], { stdio: ["pipe", "ignore", "ignore"] });
		child.once("error", reject);
		child.stdin.once("error", reject);
		child.once("close", (code) => (code === 0 ? resolve() : reject(new Error(`pbcopy exited with ${code}`))));
		child.stdin.end(text);
	});
}

/**
 * The OmO Actions pane: items that need attention, with persistent prompt drafts. Selecting and copying
 * touch only this pane's state file and the clipboard; nothing is ever sent to an agent.
 */
export function actionsPaneRenderer(options: PaneWatchOptions & { copy?: (text: string) => Promise<void> }): PaneRenderer {
	const clock = (): number => options.now?.() ?? Date.now();
	const session = sessionFollower(options);
	const title = titler(options);
	const run = options.run ?? defaultRunner;
	const copy = options.copy ?? pbcopy;
	const rosterAlive = paneAlive(options, rosterPaneStatePath(options.dataDir), clock);
	const statePath = join(dashboardDir(options.dataDir), "actions", `${options.ownerPane.replace(/[^\w.-]/g, "_")}.json`);
	const rows = new Map<number, string>();

	let items: TrackedAction[] = [];
	let sessionId: string | undefined;
	let waiting = true;
	let ended = false;
	let mode: ActionsPaneView["mode"] = "list";
	let returnTo: "list" | "history" = "list";
	let selectedId: string | undefined;
	let cursor = 0;
	let notice: { text: string; until: number } | undefined;
	let sawRoster = false;
	let goneRenders = 0;
	let retired = false;

	const note = (text: string): void => {
		notice = { text, until: clock() + NOTICE_MS };
	};

	const persist = (): void => {
		if (sessionId === undefined) return;
		writeJsonAtomic(statePath, { sessionId, updatedAt: clock(), items });
	};

	const load = (id: string): void => {
		const raw = readJson<unknown>(statePath, undefined);
		items = isRecord(raw) && raw.sessionId === id && Array.isArray(raw.items) ? raw.items.filter(isTracked) : [];
	};

	const closeSelf = (): void => {
		if (options.selfPane) void run(["pane", "close", options.selfPane]).catch(() => undefined);
	};

	const refresh = throttle(REFRESH_MS, clock, (): number => {
		const now = clock();
		const { current, ended: gone, view } = session();
		ended = gone;
		waiting = !current;
		if (!current) return now;
		if (current.sessionId !== sessionId) {
			sessionId = current.sessionId;
			load(sessionId);
			mode = "list";
			selectedId = undefined;
		}
		const dirs = options.taskDir ? [options.taskDir] : taskDirs(current.cwd);
		const scope = goalScope(current.sessionDir, sessionId);
		const tasks = sessionTasks(collectTasks(now, dirs), sessionId, dirs, scope?.startedAt);
		const doc = readJobs(options.dataDir, options.ownerPane);
		const jobs = doc?.sessionId === sessionId ? doc.jobs.filter((job) => !scope || job.endedAt === undefined || job.startedAt >= scope.startedAt) : [];
		const goal = readGoal(current.sessionDir, sessionId);
		const live = collectActions({ sessionId, view: view ?? emptyView(), tasks, jobs, ...(goal ? { goal } : {}) });
		const next = reconcileActions(items, live, now);
		const changed = signature(next) !== signature(items);
		items = next;
		if (changed) persist();
		return now;
	});

	const navList = (): TrackedAction[] => (mode === "history" ? resolvedOf(items) : openOf(items));
	const pick = (): string | undefined => {
		const list = navList();
		return list.some((item) => item.id === selectedId) ? selectedId : list[0]?.id;
	};
	const selected = (): TrackedAction | undefined => items.find((item) => item.id === selectedId);

	const move = (delta: number): void => {
		const list = navList();
		const at = Math.max(0, list.findIndex((item) => item.id === pick()));
		selectedId = list[Math.min(list.length - 1, Math.max(0, at + delta))]?.id;
	};

	const openDetail = (id: string): void => {
		selectedId = id;
		returnTo = mode === "history" ? "history" : "list";
		mode = "detail";
	};

	const setDraft = (draft: string, at: number): void => {
		items = items.map((item) => (item.id === selectedId ? { ...item, draft } : item));
		cursor = at;
		persist();
	};

	const copyDraft = (item: TrackedAction): void => {
		void copy(item.draft ?? buildActionPrompt(item)).then(
			() => note("copied · paste into OmO"),
			(error: unknown) => note(`copy failed: ${error instanceof Error ? error.message : String(error)}`),
		);
	};

	const editKey = (key: string): void => {
		const item = selected();
		if (!item || item.resolvedAt !== undefined) {
			mode = "list";
			return;
		}
		const draft = item.draft ?? "";
		const at = Math.max(0, Math.min(cursor, draft.length));
		if (key === ESC) mode = "detail";
		else if (key === LEFT) cursor = Math.max(0, at - stepBack(draft, at));
		else if (key === RIGHT) cursor = Math.min(draft.length, at + stepForward(draft, at));
		else if (key === "\x7f" || key === "\b") {
			if (at > 0) {
				const step = stepBack(draft, at);
				setDraft(draft.slice(0, at - step) + draft.slice(at), at - step);
			}
		} else {
			const text = isEnter(key) ? "\n" : sanitizeActionText(key);
			if (text) setDraft(draft.slice(0, at) + text + draft.slice(at), at + text.length);
		}
	};

	const detailKey = (key: string): void => {
		const item = selected();
		if (key === ESC) mode = returnTo;
		else if (!item) return;
		else if (key === "c") copyDraft(item);
		else if (item.resolvedAt !== undefined) return;
		else if (key === "e") {
			const draft = item.draft ?? buildActionPrompt(item);
			selectedId = item.id;
			setDraft(draft, draft.length);
			mode = "edit";
		} else if (key === "r") {
			const draft = buildActionPrompt(item);
			setDraft(draft, draft.length);
			note("draft reset");
		}
	};

	const listKey = (key: string): "quit" | undefined => {
		if (mode === "list" && (key === "q" || key === "\u0003")) {
			closeSelf();
			return "quit";
		}
		if (key === "\u0003") return "quit";
		if (key === UP || key === "k") move(-1);
		else if (key === DOWN || key === "j") move(1);
		else if (isEnter(key)) {
			const id = pick();
			if (id) openDetail(id);
		} else if (key === "h") {
			mode = mode === "history" ? "list" : "history";
			selectedId = undefined;
		} else if (key === ESC && mode === "history") {
			mode = "list";
			selectedId = undefined;
		}
		return undefined;
	};

	return {
		render(width, frame) {
			const now = clock();
			refresh();
			const alive = rosterAlive();
			if (alive) {
				sawRoster = true;
				goneRenders = 0;
			} else if (sawRoster) goneRenders++;
			if (goneRenders >= 2 && !retired) {
				retired = true;
				closeSelf();
			}
			if (retired) return [" agents column closed"];
			const open = openOf(items);
			title(actionsTitle(open.length, open.filter((item) => item.kind === "needs-input").length));
			if (mode === "list" || mode === "history") selectedId = pick();
			const item = selected();
			const draft = mode === "edit" ? (item?.draft ?? "") : mode === "detail" && item ? (item.draft ?? buildActionPrompt(item)) : undefined;
			const view: ActionsPaneView = {
				mode,
				items,
				waiting,
				ended,
				now,
				scroll: 0,
				rows,
				...(selectedId === undefined ? {} : { selectedId }),
				...(draft === undefined ? {} : { draft }),
				...(mode === "edit" && draft !== undefined ? { cursor: Math.min(cursor, draft.length) } : {}),
				...(notice && notice.until > now ? { notice: notice.text } : {}),
			};
			return renderActionsPane(view, width, options.rows?.() ?? 20, frame);
		},
		onKey(key) {
			if (retired) return "quit";
			if (key.startsWith("\x1b[<")) {
				if (mode === "list" || mode === "history") {
					for (const row of clickedRows(key)) {
						const id = rows.get(row);
						if (id) openDetail(id);
					}
				}
				return undefined;
			}
			if (mode === "edit") {
				editKey(key);
				return undefined;
			}
			if (mode === "detail") {
				if (key === "\u0003") return "quit";
				detailKey(key);
				return undefined;
			}
			return listKey(key);
		},
		intervalMs: () => (waiting ? PANE_ANIMATING_MS : PANE_IDLE_MS),
		mouse: true,
	};
}
