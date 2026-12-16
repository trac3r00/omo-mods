import { forecastAccount, type HistoryRow } from "../usage/forecast.ts";
import type { AccountUsage } from "../usage/types.ts";
import { isRecord, readJson, writeJsonAtomic } from "../../shared/data.ts";

export interface BacklogItem {
	id: string;
	prompt: string;
	cwd: string;
	model?: string;
	addedAt: number;
	state: "queued" | "started";
	startedAt?: number;
	branch?: string;
	trigger?: string;
}

export interface BacklogConfig {
	auto: boolean;
	minUnusedPercent: number;
	maxRunning: number;
	minGapMinutes: number;
}

export interface BacklogDoc {
	items: BacklogItem[];
	config: BacklogConfig;
	lastStartAt?: number;
}

export const DEFAULT_BACKLOG: BacklogConfig = { auto: false, minUnusedPercent: 30, maxRunning: 2, minGapMinutes: 60 };

export class BacklogStore {
	private readonly path: string;

	constructor(path: string) {
		this.path = path;
	}

	read(): BacklogDoc {
		const doc = readJson<unknown>(this.path, {});
		const record = isRecord(doc) ? doc : {};
		return {
			items: Array.isArray(record.items) ? (record.items as BacklogItem[]) : [],
			config: { ...DEFAULT_BACKLOG, ...(isRecord(record.config) ? (record.config as Partial<BacklogConfig>) : {}) },
			...(typeof record.lastStartAt === "number" ? { lastStartAt: record.lastStartAt } : {}),
		};
	}

	write(doc: BacklogDoc): void {
		writeJsonAtomic(this.path, doc);
	}

	update(change: (doc: BacklogDoc) => BacklogDoc): BacklogDoc {
		const next = change(this.read());
		this.write(next);
		return next;
	}
}

export interface Opportunity {
	provider: string;
	label: string;
	windowLabel: string;
	unusedPercent: number;
	resetsAt?: number;
}

export function findOpportunity(accounts: readonly AccountUsage[], history: readonly HistoryRow[], now: number, minUnusedPercent: number): Opportunity | undefined {
	const found = accounts
		.filter((account) => account.source === "subscription" && !account.error)
		.flatMap((account) => {
			const forecast = forecastAccount(account, history, now);
			return forecast?.unusedAtReset !== undefined && forecast.unusedAtReset >= minUnusedPercent
				? [{ provider: account.provider, label: account.label, windowLabel: forecast.windowLabel, unusedPercent: forecast.unusedAtReset, ...(forecast.resetsAt !== undefined ? { resetsAt: forecast.resetsAt } : {}) }]
				: [];
		});
	return found.sort((a, b) => (a.resetsAt ?? Infinity) - (b.resetsAt ?? Infinity))[0];
}

export function modelProvider(model: string | undefined): string | undefined {
	const slash = model?.indexOf("/") ?? -1;
	return model && slash > 0 ? model.slice(0, slash) : undefined;
}

export function pickItem(items: readonly BacklogItem[], opportunity: Opportunity): BacklogItem | undefined {
	const queued = items.filter((item) => item.state === "queued").sort((a, b) => a.addedAt - b.addedAt);
	return queued.find((item) => modelProvider(item.model) === opportunity.provider) ?? queued.find((item) => item.model === undefined);
}

export function parseAdd(words: readonly string[]): { model?: string; prompt: string } {
	const list = [...words];
	let model: string | undefined;
	const flag = list.indexOf("--model");
	if (flag !== -1) {
		model = list[flag + 1];
		if (!model || !model.includes("/")) throw new Error("usage: /backlog add [--model provider/model] <task>");
		list.splice(flag, 2);
	}
	const prompt = list.join(" ").trim();
	if (!prompt) throw new Error("usage: /backlog add [--model provider/model] <task>");
	return { ...(model ? { model } : {}), prompt };
}
