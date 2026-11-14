import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { guarded } from "../../shared/timers.ts";
import { BotAdapters, BotError, botText, type Bot, type BotReply, type BotStatus } from "./adapters.ts";

export interface Delivery {
	id: string;
	botId: string;
	text: string;
	withContext: boolean;
	state: "sending" | "queued" | "running" | "done" | "failed";
	reply?: string;
	error?: string;
	createdAt: number;
	updatedAt: number;
}
export interface BotsSnapshot {
	sessionId: string;
	updatedAt: number;
	bots: ({ id: string; label: string; adapter: Bot["adapter"]; machine?: string } & BotStatus)[];
	deliveries: Delivery[];
}

export interface DeliveryDeps {
	adapters?: Pick<BotAdapters, "send" | "poll" | "status">;
	now?: () => number;
	pause?: (signal: AbortSignal) => Promise<void>;
	changed?: (snapshot: BotsSnapshot) => void;
	completed?: (delivery: Delivery, wait: boolean) => void;
}

/** One controller per session: changing sessions aborts commands and pending polls. */
export class BotDeliveries {
	private readonly adapters: Pick<BotAdapters, "send" | "poll" | "status">;
	private readonly now: () => number;
	private readonly pause: (signal: AbortSignal) => Promise<void>;
	private readonly controller = new AbortController();
	private readonly statuses = new Map<string, BotStatus>();
	private readonly records: Delivery[] = [];
	private readonly pending = new Map<string, Promise<void>>();
	private refreshing: Promise<void> | undefined;
	readonly sessionId: string;
	readonly bots: readonly Bot[];
	private readonly deps: DeliveryDeps;
	constructor(sessionId: string, bots: readonly Bot[], deps: DeliveryDeps = {}) {
		this.sessionId = sessionId;
		this.bots = bots;
		this.deps = deps;
		this.adapters = deps.adapters ?? new BotAdapters();
		this.now = deps.now ?? Date.now;
		this.pause = deps.pause ?? ((signal) => delay(3_000, undefined, { signal, ref: false }));
	}

	private clean(text: string): string {
		for (const bot of this.bots) if (bot.apiKey) text = text.replaceAll(bot.apiKey, "[redacted]");
		return text;
	}
	snapshot(): BotsSnapshot {
		return {
			sessionId: this.sessionId, updatedAt: this.now(),
			bots: this.bots.map((bot) => ({
				id: bot.id, label: this.clean(bot.label), adapter: bot.adapter,
				...(bot.machine ? { machine: this.clean(bot.machine) } : {}),
				...(this.statuses.get(bot.id) ?? { state: "unknown" }),
				...(this.records.some((row) => row.botId === bot.id && !["done", "failed"].includes(row.state)) ? { state: "busy" as const } : {}),
			})),
			deliveries: this.records.slice(-30).map((row) => ({ ...row })),
		};
	}
	private publish(): void { guarded("bot snapshot", () => this.deps.changed?.(this.snapshot()))(); }
	refresh(): Promise<void> {
		if (this.refreshing) return this.refreshing;
		this.refreshing = Promise.all(this.bots.map(async (bot) => {
			const status = await this.adapters.status(bot, this.controller.signal);
			if (this.controller.signal.aborted) return;
			this.statuses.set(bot.id, { state: status.state, ...(status.detail ? { detail: this.clean(status.detail) } : {}) });
		})).then(() => { if (!this.controller.signal.aborted) this.publish(); }).finally(() => { this.refreshing = undefined; });
		return this.refreshing;
	}
	find(selector: string): Bot {
		const key = botText(selector, "Bot", 160).trim().toLowerCase();
		const bot = this.bots.find((bot) => bot.id.toLowerCase() === key || bot.label.toLowerCase() === key);
		if (!bot) throw new BotError("Bot not found in omo-bots.json");
		return bot;
	}
	send(selector: string, text: string, payload: string, withContext = true, wait = false): Delivery {
		this.controller.signal.throwIfAborted();
		const bot = this.find(selector);
		botText(text, "Message");
		if (bot.adapter === "app") throw new BotError("App bots are status-only");
		if (this.records.some((row) => row.botId === bot.id && !["done", "failed"].includes(row.state))) throw new BotError("Bot already has an active delivery in this session");
		const now = this.now();
		const record: Delivery = { id: randomUUID(), botId: bot.id, text: this.clean(text).slice(0, 300), withContext, state: "sending", createdAt: now, updatedAt: now };
		this.records.push(record);
		// Keep active deliveries internally even when they fall outside the published history.
		while (this.records.length > 130) {
			const index = this.records.findIndex((row) => row.state === "done" || row.state === "failed");
			if (index < 0) break;
			this.records.splice(index, 1);
		}
		this.publish();
		const work = this.run(bot, record, payload, wait).finally(() => this.pending.delete(record.id));
		this.pending.set(record.id, work);
		return { ...record };
	}
	private async run(bot: Bot, record: Delivery, payload: string, wait: boolean): Promise<void> {
		const signal = this.controller.signal;
		try {
			let reply: BotReply = await this.adapters.send(bot, payload, signal);
			while ("pending" in reply) {
				record.state = reply.status === "running" || reply.status === "sending" ? "running" : "queued";
				record.updatedAt = this.now();
				this.publish();
				await this.pause(signal);
				signal.throwIfAborted();
				reply = await this.adapters.poll(bot, reply.pending, signal);
			}
			signal.throwIfAborted();
			record.state = reply.failed ? "failed" : "done";
			if (reply.failed) record.error = this.clean(reply.text).slice(0, 20_000);
			else record.reply = this.clean(reply.text).slice(0, 100_000);
		} catch (error) {
			record.state = "failed";
			record.error = signal.aborted ? "Session closed or changed" : error instanceof BotError ? this.clean(error.message) : "Bot delivery failed";
		}
		record.updatedAt = this.now();
		this.publish();
		if (!signal.aborted) guarded("bot reply", () => this.deps.completed?.({ ...record }, wait))();
	}
	async settled(id: string): Promise<void> { await this.pending.get(id); }
	reply(id: string): string {
		const record = this.records.find((row) => row.id === id);
		if (!record || record.state !== "done" || record.reply === undefined) throw new BotError("Completed bot reply not found in this session");
		return record.reply;
	}
	async stop(): Promise<void> {
		this.controller.abort();
		await Promise.all([...this.pending.values(), this.refreshing?.catch(() => undefined)]);
	}
}
