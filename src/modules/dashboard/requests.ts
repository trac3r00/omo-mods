import type { ExtensionAPI, ExtensionContext } from "@code-yeongyu/senpi";
import { mkdirSync, readdirSync, readFileSync, statSync, unlinkSync, watch } from "node:fs";
import { dirname, join } from "node:path";
import { guarded, safeInterval } from "../../shared/timers.ts";
import { isRecord, writeJsonAtomic } from "../../shared/data.ts";
import { dashboardDir } from "./config.ts";
import { parseMcpRequest, type McpRequest } from "./mcp.ts";
import { parseAgentRequest, type AgentRequest } from "./agent-requests.ts";
import { parseAutomationRequest, type AutomationRequest } from "./automations.ts";
import { parseRunnerRequest, type RunnerRequest } from "./runner-requests.ts";
import { parseBotRequest, type BotRequest } from "../bots/index.ts";

// core/defaults.js THINKING_LEVEL_OPTIONS; the public setter type checks this list.
export const THINKING_LEVELS = ["off", "minimal", "low", "medium", "high", "xhigh", "max"] as const satisfies readonly Parameters<ExtensionAPI["setThinkingLevel"]>[0][];

/** Longest text a panel request (paste, message) may carry. */
export const MAX_PANEL_TEXT = 20_000;

type PanelRequest =
	| { id: string; action: "model"; provider: string; model: string }
	| { id: string; action: "thinking"; level: typeof THINKING_LEVELS[number] }
	| { id: string; action: "skill"; name: string }
	| (McpRequest & { id: string })
	| (AgentRequest & { id: string })
	| (AutomationRequest & { id: string })
	| (RunnerRequest & { id: string })
	| (BotRequest & { id: string })
	| { id: string; action: "paste"; text: string }
	| MessageRequest;
export interface MessageRequest { id: string; action: "message"; text: string; sessionId?: string }
export interface PanelResult { id: string; ok: boolean; error?: string; data?: Record<string, unknown>; at: number }

function parseRequest(raw: unknown): PanelRequest {
	if (!isRecord(raw) || typeof raw.id !== "string" || !/^[\w:.-]{1,200}$/.test(raw.id)) throw new Error("Request needs a safe string id (at most 200 characters)");
	switch (raw.action) {
		case "model":
			if (typeof raw.provider !== "string" || typeof raw.model !== "string") throw new Error("Model request needs string provider and model");
			return { id: raw.id, action: "model", provider: raw.provider, model: raw.model };
		case "thinking": {
			const level = THINKING_LEVELS.find((level) => level === raw.level);
			if (!level) throw new Error("Invalid thinking level");
			return { id: raw.id, action: "thinking", level };
		}
		case "paste":
			if (typeof raw.text !== "string" || raw.text.length > MAX_PANEL_TEXT) throw new Error(`Paste text must be a string of at most ${MAX_PANEL_TEXT} characters`);
			return { id: raw.id, action: "paste", text: raw.text };
		case "message":
			if (typeof raw.text !== "string" || !raw.text.trim() || raw.text.length > MAX_PANEL_TEXT) throw new Error(`Message text must be a non-empty string of at most ${MAX_PANEL_TEXT} characters`);
			if (raw.sessionId !== undefined && typeof raw.sessionId !== "string") throw new Error("Message sessionId must be a string");
			return { id: raw.id, action: "message", text: raw.text, ...(raw.sessionId !== undefined ? { sessionId: raw.sessionId } : {}) };
		case "skill":
			if (typeof raw.name !== "string" || !/^(?:skill:)?[A-Za-z][A-Za-z0-9:_-]*$/.test(raw.name)) throw new Error("Invalid skill name");
			return { id: raw.id, action: "skill", name: raw.name.replace(/^skill:/, "") };
		case "mcp": return { ...parseMcpRequest(raw), id: raw.id };
		case "agent": return { ...parseAgentRequest(raw), id: raw.id };
		case "automation": return { ...parseAutomationRequest(raw), id: raw.id };
		case "runner": return { ...parseRunnerRequest(raw), id: raw.id };
		case "bot": return { ...parseBotRequest(raw), id: raw.id };
		default: throw new Error("Unknown panel action");
	}
}

export type AfterReceipt = () => Promise<void>;
type HandlerOutcome = void | AfterReceipt | { data: Record<string, unknown>; after?: AfterReceipt };
export interface PanelActions {
	mcp?(request: McpRequest & { id: string }): Promise<AfterReceipt | { data: Record<string, unknown> }>;
	agent?(request: AgentRequest): Promise<void>;
	automation?(request: AutomationRequest): Promise<void>;
	runner?(request: RunnerRequest): Promise<void>;
	bot?(request: BotRequest): Promise<void>;
	message?(request: MessageRequest): Promise<{ data: Record<string, unknown> }>;
}

export async function handlePanelRequest(raw: unknown, pi: Pick<ExtensionAPI, "setModel" | "setThinkingLevel"> & Partial<Pick<ExtensionAPI, "getCommands">>, ctx: {
	sessionManager?: Pick<ExtensionContext["sessionManager"], "getSessionId">;
	modelRegistry: Pick<ExtensionContext["modelRegistry"], "getAvailable">;
	ui: Pick<ExtensionContext["ui"], "pasteToEditor" | "getEditorText" | "setEditorText">;
}, actions?: PanelActions): Promise<HandlerOutcome> {
	const request = parseRequest(raw);
	if (isRecord(raw) && raw.sessionId !== undefined && (request.action === "mcp" || request.action === "skill" || request.action === "paste")) {
		if (typeof raw.sessionId !== "string" || !raw.sessionId || raw.sessionId !== ctx.sessionManager?.getSessionId()) throw new Error("The plugin session has changed");
	}
	switch (request.action) {
		case "model": {
			const model = ctx.modelRegistry.getAvailable().find((model) => model.provider === request.provider && model.id === request.model);
			if (!model) throw new Error("Model is not available or authenticated");
			if (!await pi.setModel(model)) throw new Error("Model selection failed");
			return;
		}
		case "thinking": pi.setThinkingLevel(request.level); return;
		case "paste": ctx.ui.pasteToEditor(request.text); return;
		case "skill": {
			const command = pi.getCommands?.().find((command) => command.source === "skill" && command.name === `skill:${request.name}`);
			if (!command) throw new Error("Skill is not available");
			ctx.ui.setEditorText(`/skill:${request.name} ${ctx.ui.getEditorText()}`);
			return;
		}
		case "mcp":
			if (!actions?.mcp) throw new Error("MCP actions unavailable");
			return actions.mcp(request);
		case "agent":
			if (!actions?.agent) throw new Error("Agent actions unavailable");
			return actions.agent(request);
		case "automation":
			if (!actions?.automation) throw new Error("Automation actions unavailable");
			return actions.automation(request);
		case "runner":
			if (!actions?.runner) throw new Error("Runner actions unavailable");
			return actions.runner(request);
		case "bot":
			if (!actions?.bot) throw new Error("Bot actions unavailable");
			return actions.bot(request);
		case "message":
			if (!actions?.message) throw new Error("Message delivery unavailable");
			return actions.message(request);
	}
}

interface RequestScheduler {
	watch: (path: string, changed: () => void) => { close(): void; on(event: "error", listener: (error: Error) => void): unknown };
	interval: (tick: () => void) => () => void;
	now?: () => number;
}
const scheduler: RequestScheduler = {
	watch: (path, changed) => watch(path, changed),
	interval: (tick) => {
		const timer = safeInterval("dashboard panel requests", tick, 1_000);
		return () => clearInterval(timer);
	},
};

/** One serial drain for both watch events and the fallback poll. stop() waits out a running action. */
export class PanelRequests {
	private stopped = false;
	private pending: Promise<void> | undefined;
	private dirty = false;
	private readonly now: () => number;
	private readonly stopWatch: () => void;
	private readonly stopPoll: () => void;
	private readonly resultPath: string;

	private readonly handle: (raw: unknown) => Promise<HandlerOutcome>;
	private readonly afterReceipts: Array<{ id: string; run: AfterReceipt }> = [];
	readonly dir: string;

	constructor(dataDir: string, pane: string, handle: (raw: unknown) => Promise<HandlerOutcome>, schedule = scheduler) {
		this.handle = handle;
		this.now = schedule.now ?? Date.now;
		const safe = pane.replace(/[^\w.-]/g, "_");
		this.dir = join(dashboardDir(dataDir), "requests", safe);
		this.resultPath = join(dirname(this.dir), `${safe}.result.json`);
		mkdirSync(this.dir, { recursive: true });
		const changed = guarded("dashboard panel requests", () => this.drain());
		let watcher: ReturnType<RequestScheduler["watch"]> | undefined;
		guarded("dashboard panel request watch", () => {
			watcher = schedule.watch(this.dir, changed);
			watcher.on("error", (error) => guarded("dashboard panel request watch", () => { watcher?.close(); throw error; })());
		})();
		this.stopWatch = () => watcher?.close();
		this.stopPoll = schedule.interval(changed);
		changed();
	}

	drain(): Promise<void> {
		if (this.stopped) return Promise.resolve();
		this.dirty = true;
		if (this.pending) return this.pending;
		this.pending = (async () => {
			do {
				this.dirty = false;
				await this.consume();
			} while (this.dirty && !this.stopped);
		})().finally(() => {
			this.pending = undefined;
			if (this.dirty && !this.stopped) void guarded("dashboard panel request follow-up", () => this.drain())();
			// Reload tears this extension down; never await it inside the drain shutdown waits for.
			for (const effect of this.afterReceipts.splice(0)) {
				guarded("dashboard panel lifecycle", async () => {
					try { await effect.run(); }
					catch (error) { this.publish({ id: effect.id, ok: false, error: error instanceof Error ? error.message : "Panel lifecycle failed", at: this.now() }); }
				})();
			}
		});
		return this.pending;
	}

	private async consume(): Promise<void> {
		for (const name of readdirSync(this.dir).filter((name) => name.endsWith(".json")).sort()) {
			if (this.stopped) return;
			const path = join(this.dir, name);
			let id = name.slice(0, -5);
			let result: PanelResult;
			try {
				let raw: unknown;
				try { raw = JSON.parse(readFileSync(path, "utf8")); }
				catch {
					// Herdr writeTextFile creates a new file before filling it. A create event can
					// precede the write; leave it in order for the change event or fallback tick.
					const file = statSync(path, { throwIfNoEntry: false });
					if (!file) continue;
					if (/^\d+-[\da-z]+\.json$/.test(name) && Math.abs(this.now() - file.mtimeMs) < 2_000) return;
					throw new Error("Invalid request JSON");
				}
				if (isRecord(raw) && typeof raw.id === "string") id = raw.id;
				const outcome = await this.handle(raw);
				let data: Record<string, unknown> | undefined;
				if (typeof outcome === "function") this.afterReceipts.push({ id, run: outcome });
				else if (outcome) {
					if (outcome.after) this.afterReceipts.push({ id, run: outcome.after });
					data = outcome.data;
				}
				result = { id, ok: true, ...(data !== undefined ? { data } : {}), at: this.now() };
			} catch (error) {
				result = { id, ok: false, error: error instanceof Error ? error.message : String(error), at: this.now() };
			}
			// Consume before publishing a receipt, so another tick cannot replay a completed action.
			unlinkSync(path);
			this.publish(result);
		}
	}

	/** A later answer to a request already receipted (a queued MCP change that ran or failed). */
	report(outcome: { id: string; ok: boolean; error?: string }): void {
		this.publish({ ...outcome, at: this.now() });
	}

	private static previous(path: string): PanelResult[] {
		try {
			const raw: unknown = JSON.parse(readFileSync(path, "utf8"));
			if (!isRecord(raw) || !Array.isArray(raw.recent)) return [];
			return raw.recent.filter((r): r is PanelResult => isRecord(r) && typeof r.id === "string" && typeof r.ok === "boolean" && typeof r.at === "number").slice(-20);
		} catch {
			return [];
		}
	}

	/**
	 * The latest answers ride along in every write (`recent`), read back from the file each time: a reload runs the
	 * retiring channel and its replacement side by side, and either one's answers must survive the other's next write.
	 */
	private publish(result: PanelResult): void {
		const { recent: _, ...entry } = result as PanelResult & { recent?: unknown };
		const recent = [...PanelRequests.previous(this.resultPath), entry].slice(-20);
		writeJsonAtomic(this.resultPath, { ...entry, recent });
	}

	async stop(): Promise<void> {
		this.stopped = true;
		this.stopWatch();
		this.stopPoll();
		await this.pending;
	}
}
