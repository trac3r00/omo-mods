import type { ExtensionAPI, ExtensionContext } from "@code-yeongyu/senpi";
import { join } from "node:path";
import type { Hub } from "../../hub/hub.ts";
import { ownPaneId } from "../../shared/herdr.ts";
import { extensionDataDir } from "../../shared/paths.ts";
import { guarded, safeInterval } from "../../shared/timers.ts";
import { dashboardDir } from "../dashboard/config.ts";
import { isRecord, writeJsonAtomic } from "../../shared/data.ts";
import { BotError, botText, readBots, type Bot } from "./adapters.ts";
import { packageContext } from "./context.ts";
import { BotDeliveries, type DeliveryDeps } from "./deliveries.ts";

export type BotRequest =
	| { action: "bot"; op: "send"; botId: string; text: string; withContext?: boolean }
	| { action: "bot"; op: "insert"; deliveryId: string };

export function parseBotRequest(raw: Record<string, unknown>): BotRequest {
	switch (raw.op) {
		case "send":
			if (raw.withContext !== undefined && typeof raw.withContext !== "boolean") throw new BotError("withContext must be boolean");
			return { action: "bot", op: "send", botId: botText(raw.botId, "Bot", 160), text: botText(raw.text, "Message"),
				...(typeof raw.withContext === "boolean" ? { withContext: raw.withContext } : {}) };
		case "insert": return { action: "bot", op: "insert", deliveryId: botText(raw.deliveryId, "Delivery id", 100) };
		default: throw new BotError("Unknown bot operation");
	}
}

interface BotRuntime {
	read?: () => Bot[];
	brief?: typeof packageContext;
	deps?: DeliveryDeps;
	publish?: (ctx: ExtensionContext, snapshot: ReturnType<BotDeliveries["snapshot"]>) => void;
}
const sessions = new WeakMap<Hub, { book: BotDeliveries; send: (bot: string, text: string, context: boolean, wait: boolean, ctx: ExtensionContext) => Promise<ReturnType<BotDeliveries["send"]>> }>();

export async function applyBotRequest(hub: Hub, ctx: ExtensionContext, request: BotRequest): Promise<void> {
	const current = sessions.get(hub);
	if (!current || current.book.sessionId !== ctx.sessionManager.getSessionId()) throw new BotError("Bots unavailable in this session");
	if (request.op === "insert") ctx.ui.pasteToEditor(current.book.reply(request.deliveryId));
	else await current.send(request.botId, request.text, request.withContext !== false, false, ctx);
}

/** Runtime injections keep tests entirely off the user's real bots. */
export function registerBots(pi: ExtensionAPI, hub: Hub, runtime: BotRuntime = {}): void {
	let current: { book: BotDeliveries; ctx: ExtensionContext } | undefined;
	let timer: ReturnType<typeof setInterval> | undefined;
	const publish = runtime.publish ?? ((ctx, snapshot) => {
		const pane = ownPaneId();
		if (pane) writeJsonAtomic(join(dashboardDir(extensionDataDir(ctx.agentDir)), "bots", `${pane.replace(/[^\w.-]/g, "_")}.json`), snapshot);
	});
	const send = async (bot: string, text: string, context: boolean, wait: boolean, ctx: ExtensionContext) => {
		botText(text, "Message");
		const owner = current;
		if (!owner || owner.book.sessionId !== ctx.sessionManager.getSessionId()) throw new BotError("Bots unavailable in this session");
		owner.book.find(bot);
		const payload = context ? await (runtime.brief ?? packageContext)(ctx, text) : text;
		if (current !== owner) throw new BotError("Session changed while packaging bot context");
		return owner.book.send(bot, text, payload, context, wait);
	};
	pi.on("session_start", async (_event, ctx) => {
		if (timer) clearInterval(timer);
		sessions.delete(hub);
		const previous = current;
		current = undefined;
		await previous?.book.stop();
		let bots: Bot[];
		try { bots = (runtime.read ?? readBots)(); }
		catch (error) {
			ctx.ui.notify(error instanceof BotError ? error.message : "Could not load bots", "error");
			bots = [];
		}
		const book = new BotDeliveries(ctx.sessionManager.getSessionId(), bots, {
			...runtime.deps,
			changed: (snapshot) => { publish(ctx, snapshot); runtime.deps?.changed?.(snapshot); },
			completed: (delivery, wait) => {
				// A reply belongs only to its originating session; session_start stops the old book.
				if (current?.book !== book || ctx.sessionManager.getSessionId() !== book.sessionId) return;
				ctx.ui.notify(`${delivery.botId}: ${delivery.state === "done" ? "reply received" : delivery.error ?? "failed"}`, delivery.state === "done" ? "info" : "error");
				pi.sendMessage({ customType: "omo-mods.bot-reply", content: `Bot ${delivery.botId}, delivery ${delivery.id}:\n${delivery.reply ?? delivery.error}`, display: true, details: delivery },
					{ triggerTurn: wait, deliverAs: wait ? "followUp" : "nextTurn" });
				runtime.deps?.completed?.(delivery, wait);
			},
		});
		current = { book, ctx };
		sessions.set(hub, { book, send });
		publish(ctx, book.snapshot());
		guarded("bot status", () => book.refresh())();
		// Only the Herdr.app Bots panel follows statuses between commands; `/bot status` refreshes on demand elsewhere.
		if (ownPaneId()) timer = safeInterval("bot status", () => book.refresh(), 30_000);
	});
	pi.on("session_shutdown", async () => {
		if (timer) clearInterval(timer);
		timer = undefined;
		sessions.delete(hub);
		const previous = current;
		current = undefined;
		await previous?.book.stop();
	});
	pi.registerTool({
		name: "bot_send", label: "Send to personal bot",
		description: "Send a task to a configured personal bot by id or label (for example Bop or Hermes), including compact session context by default. Delivery runs in the background. Replies are added to this session without starting a turn unless wait=true explicitly requests a follow-up turn. App bots are status-only.",
		parameters: { type: "object", properties: {
			bot: { type: "string" }, message: { type: "string" }, includeContext: { type: "boolean", default: true },
			wait: { type: "boolean", description: "Request a follow-up turn when the background reply arrives; does not block this tool call." },
		}, required: ["bot", "message"], additionalProperties: false },
		async execute(_id, params, _signal, _update, ctx) {
			try {
				if (!isRecord(params)) throw new BotError("Expected bot_send parameters");
				for (const key of ["includeContext", "wait"] as const) if (params[key] !== undefined && typeof params[key] !== "boolean") throw new BotError(`${key} must be boolean`);
				const delivery = await send(botText(params.bot, "Bot", 160), botText(params.message, "Message"), params.includeContext !== false, params.wait === true, ctx);
				return { content: [{ type: "text", text: `Delivery ${delivery.id} to ${delivery.botId}: ${delivery.state}. Reply will be recorded here${params.wait === true ? " and trigger a follow-up turn" : " without starting a turn"}.` }], details: delivery };
			} catch (error) {
				return { content: [{ type: "text", text: error instanceof BotError ? error.message : "Bot send failed" }], details: {}, isError: true };
			}
		},
	});
	pi.registerCommand("bot", {
		description: "List personal bots, refresh status, or send a context-aware task: /bot <id> <message>",
		argumentHint: "[list|status|<bot> <message>]",
		getArgumentCompletions: (prefix) => ["list", "status", ...(current?.book.bots.map((bot) => bot.id) ?? [])]
			.filter((value) => value.toLowerCase().startsWith(prefix.toLowerCase())).map((value) => ({ value, label: value })),
		handler: async (args, ctx) => {
			try {
				const text = args.trim();
				if (!current) throw new BotError("Bots unavailable in this session");
				if (!text || text === "list" || text === "status") {
					if (text === "status") await current.book.refresh();
					const snapshot = current.book.snapshot();
					ctx.ui.notify(snapshot.bots.map((bot) => `${bot.id} (${bot.label}, ${bot.adapter}): ${bot.state}${bot.detail ? ` - ${bot.detail}` : ""}`).join("\n") || "No bots configured in omo-bots.json", "info");
					return;
				}
				const match = current.book.bots.flatMap((bot) => [bot.id, bot.label].map((name) => ({ bot, name })))
					.sort((a, b) => b.name.length - a.name.length)
					.find(({ name }) => text.toLowerCase().startsWith(`${name.toLowerCase()} `));
				if (!match) throw new BotError("Use /bot <bot id> <message>");
				const delivery = await send(match.bot.id, text.slice(match.name.length).trim(), true, false, ctx);
				ctx.ui.notify(`Sent to ${match.bot.label}: ${delivery.id}`, "info");
			} catch (error) { ctx.ui.notify(error instanceof BotError ? error.message : "Bot command failed", "error"); }
		},
	});
}

export default function botsModule(pi: ExtensionAPI, hub: Hub): void { registerBots(pi, hub); }
