import { randomUUID } from "node:crypto";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { readTimer, requireTimerOwner, timerPath, writeTimer, type TimerAction, type TimerState } from "../control/timer.ts";
import { isRecord, readJson, writeJsonAtomic } from "../../shared/data.ts";
import { dashboardDir, writeSnapshot } from "./config.ts";

export interface AutomationItem {
	id: string;
	kind: TimerAction | "timer" | "schedule";
	label: string;
	source: "chat" | "timer" | "schedule" | "panel";
	createdAt: number;
	dueAt?: number;
	state: "waiting" | "fired" | "cancelled";
	detail?: string;
}
export type AutomationRequest = { action: "automation"; op: "cancel"; automationId: string } | { action: "automation"; op: "add"; kind: TimerAction; minutes: number; label?: string };
export interface AutomationScope { dataDir: string; agentDir: string; sessionId: string; pane?: string }
const safe = (id: string): string => id.replace(/[^\w.-]/g, "_");
const ledgerPath = (scope: AutomationScope): string => join(scope.dataDir, "control", "automations", `${safe(scope.sessionId)}.json`);

function ledger(raw: unknown): AutomationItem[] {
	return Array.isArray(raw) ? raw.filter((item): item is AutomationItem => isRecord(item) && typeof item.id === "string" && ["stop", "pause", "handoff", "timer", "schedule"].includes(String(item.kind)) && typeof item.createdAt === "number" && ["waiting", "fired", "cancelled"].includes(String(item.state))) : [];
}

export function parseAutomationRequest(raw: Record<string, unknown>): AutomationRequest {
	if (raw.op === "cancel" && typeof raw.automationId === "string" && /^[\w:.-]{1,200}$/.test(raw.automationId)) return { action: "automation", op: "cancel", automationId: raw.automationId };
	// `id` is both the request correlation and the requested automation id in the panel protocol.
	if (raw.op === "cancel" && typeof raw.id === "string" && /^[\w:.-]{1,200}$/.test(raw.id)) return { action: "automation", op: "cancel", automationId: raw.id };
	if (raw.op !== "add" || (raw.kind !== "stop" && raw.kind !== "pause" && raw.kind !== "handoff") || typeof raw.minutes !== "number" || !Number.isFinite(raw.minutes) || raw.minutes <= 0 || raw.minutes > 366 * 24 * 60) throw new Error("Automation needs stop, pause or handoff and positive minutes (at most 366 days)");
	if (raw.label !== undefined && (typeof raw.label !== "string" || !raw.label.trim() || raw.label.length > 200)) throw new Error("Automation label must contain 1 to 200 characters");
	return { action: "automation", op: "add", kind: raw.kind, minutes: raw.minutes, ...(typeof raw.label === "string" ? { label: raw.label } : {}) };
}

/** Explicit imperative clauses only, not code, questions, negations or quoted examples. */
export function automationIntent(text: string, now: number): { kind: TimerAction; dueAt: number } | undefined {
	// A message relayed by herdr-core arrives as <hc from="t7">…</hc>; code blocks and quotes are examples, not requests.
	const body = text.replace(/<hc\b[^>]*>|<\/hc>/g, " ").replace(/```[\s\S]*?```|`[^`]*`|"[^"]*"|“[^”]*”/g, " ");
	if (body.length > 4000) return undefined;
	// Each sentence on its own: a negation or question elsewhere in the message must not cancel a request.
	for (const sentence of body.split(/(?<=[.!?。])\s+|\n+/)) {
		const found = sentenceIntent(sentence.trim(), now);
		if (found) return found;
	}
	return undefined;
}

function sentenceIntent(text: string, now: number): { kind: TimerAction; dueAt: number } | undefined {
	if (!text || /(?:don't|do not|never|not to|how (?:do|can)|can you explain|example|말고|지\s*마|예시|어떻게)/i.test(text)) return undefined;
	const action = /\b(handoff|hand\s+off|pause|stop)\b|핸드오프|인수인계|일시\s*정지|멈춰|멈추|중지|중단|정지|종료/i.exec(text);
	if (!action || /\?/.test(text) && !/can you|could you|would you/i.test(text)) return undefined;
	const verb = action[0].toLowerCase();
	const kind = /handoff|hand\s+off|핸드오프|인수인계/.test(verb) ? "handoff" : /pause|일시/.test(verb) ? "pause" : "stop";
	const relative = /\b(?:after|in)\s+(\d+(?:\.\d+)?)\s*(minutes?|mins?|m|hours?|hrs?|h)\b|(\d+(?:\.\d+)?)\s*(분|시간)\s*(?:후|뒤)/i.exec(text);
	if (relative) {
		const amount = Number(relative[1] ?? relative[3]);
		const unit = relative[2] ?? relative[4] ?? "";
		const ms = amount * (/^(h|시간)/i.test(unit) ? 3_600_000 : 60_000);
		if (ms > 0 && ms <= 366 * 86_400_000) return { kind, dueAt: now + ms };
		return undefined;
	}
	const clock = /\bat\s+(\d{1,2}):(\d{2})\b|(\d{1,2}):(\d{2})\s*에/i.exec(text);
	if (clock) {
		const hour = Number(clock[1] ?? clock[3]);
		const minute = Number(clock[2] ?? clock[4]);
		if (hour > 23 || minute > 59) return undefined;
		const date = new Date(now);
		date.setHours(hour, minute, 0, 0);
		if (date.getTime() <= now) date.setDate(date.getDate() + 1);
		return { kind, dueAt: date.getTime() };
	}
	if (kind === "handoff" && /(?:please|request|give|make|write|provide|해줘|해주세요|요청)/i.test(text)) return { kind, dueAt: now };
	return undefined;
}

function nativeTimerItem(timer: TimerState): AutomationItem {
	return { id: `timer:${timer.startedAt}`, kind: "timer", label: `${timer.action} timer`, source: "timer", createdAt: timer.startedAt, dueAt: timer.deadline, state: timer.firedAt === undefined ? "waiting" : "fired", detail: timer.action };
}

export function automationItems(scope: AutomationScope): AutomationItem[] {
	return reconcileItems(scope, ledger(readJson<unknown>(ledgerPath(scope), [])));
}

function reconcileItems(scope: AutomationScope, items: AutomationItem[]): AutomationItem[] {
	const timer = readTimer(timerPath(scope.dataDir));
	if (timer?.sessionId === scope.sessionId && !timer.automationId) {
		const item = nativeTimerItem(timer);
		const index = items.findIndex((entry) => entry.id === item.id);
		if (index < 0) items.push(item); else items[index] = item;
	}
	for (const state of ["pending", "firing", "failed"] as const) {
		const dir = join(scope.agentDir, "schedule", state);
		if (!existsSync(dir)) continue;
		for (const file of readdirSync(dir).filter((file) => file.endsWith(".json"))) {
			const job = readJson<unknown>(join(dir, file), undefined);
			if (!isRecord(job) || job.sessionId !== scope.sessionId || typeof job.id !== "string" || typeof job.createdAt !== "number" || typeof job.dueAt !== "number") continue;
			const index = items.findIndex((item) => item.id === job.id);
			if (index >= 0 && items[index]?.state === "cancelled") continue;
			const item: AutomationItem = { id: job.id, kind: "schedule", label: "Scheduled prompt", source: "schedule", createdAt: job.createdAt, dueAt: job.dueAt, state: state === "pending" ? "waiting" : "fired", ...(state === "failed" ? { detail: "Scheduled delivery failed; inspect schedule status" } : {}) };
			if (index < 0) items.push(item); else if (state === "pending") items[index] = item;
		}
	}
	for (const item of items) {
		if (item.kind === "schedule" && item.state === "waiting" && /^[\w-]+$/.test(item.id)) {
			if (existsSync(join(scope.agentDir, "schedule/cancelled", item.id))) item.state = "cancelled";
			else if (!existsSync(join(scope.agentDir, "schedule/pending", `${item.id}.json`))) item.state = "fired";
		}
	}
	return items;
}

export function publishAutomations(scope: AutomationScope, now = Date.now()): void {
	const path = ledgerPath(scope);
	const raw = readJson<unknown>(path, undefined);
	const previous = JSON.stringify(raw);
	const items = reconcileItems(scope, ledger(raw));
	if (previous !== JSON.stringify(items)) writeJsonAtomic(path, items);
	if (scope.pane) writeSnapshot(join(dashboardDir(scope.dataDir), "automations", `${safe(scope.pane)}.json`), { sessionId: scope.sessionId, updatedAt: now, items });
}

/** The existing control timer remains the only executor; it is armed to the earliest waiting action. */
function arm(scope: AutomationScope, items: AutomationItem[]): void {
	const existing = readTimer(timerPath(scope.dataDir));
	const next = items.filter((item) => item.state === "waiting" && item.kind !== "schedule" && item.dueAt !== undefined).sort((a, b) => (a.dueAt ?? 0) - (b.dueAt ?? 0))[0];
	if (next) requireTimerOwner(scope.dataDir, scope.sessionId, Date.now());
	if (!next) { if (existing?.sessionId === scope.sessionId && existing.firedAt === undefined) writeTimer(timerPath(scope.dataDir), undefined); return; }
	const action = next.kind === "timer" && (next.detail === "stop" || next.detail === "pause" || next.detail === "handoff") ? next.detail : next.kind;
	if (action !== "stop" && action !== "pause" && action !== "handoff") return;
	writeTimer(timerPath(scope.dataDir), { sessionId: scope.sessionId, pid: process.pid, startedAt: next.createdAt, deadline: next.dueAt ?? next.createdAt, action, automationId: next.id });
}

export function addAutomation(scope: AutomationScope, kind: TimerAction, dueAt: number, source: "chat" | "panel", label: string | undefined, now: number, notify: (text: string) => void): void {
	const items = automationItems(scope);
	const item: AutomationItem = { id: `auto-${randomUUID()}`, kind, label: label ?? `${kind} session`, source, createdAt: now, dueAt, state: "waiting" };
	items.push(item);
	arm(scope, items);
	writeJsonAtomic(ledgerPath(scope), items);
	publishAutomations(scope, now);
	notify(`Automation registered: ${item.label} at ${new Date(dueAt).toLocaleString()}`);
}

export function finishAutomation(scope: AutomationScope, timer: TimerState, now: number): void {
	const items = automationItems(scope);
	const id = timer.automationId ?? `timer:${timer.startedAt}`;
	for (const item of items) if (item.id === id) item.state = "fired";
	writeJsonAtomic(ledgerPath(scope), items);
	arm(scope, items);
	publishAutomations(scope, now);
}

export async function cancelAutomation(scope: AutomationScope, id: string, cancelSchedule: (id: string) => Promise<void>, now: number): Promise<void> {
	const items = automationItems(scope);
	const item = items.find((item) => item.id === id);
	if (!item) throw new Error("Unknown automation in this session");
	if (item.state !== "waiting") throw new Error("Automation is no longer waiting");
	if (item.kind === "schedule") await cancelSchedule(id);
	item.state = "cancelled";
	arm(scope, items);
	writeJsonAtomic(ledgerPath(scope), items);
	publishAutomations(scope, now);
}
