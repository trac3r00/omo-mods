import { randomBytes } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@code-yeongyu/senpi";
import type { Api, Model } from "@earendil-works/pi-ai";
import type { TSchema } from "typebox";
import { loadEngine } from "../../shared/engine.ts";
import { health } from "../../shared/health.ts";
import { extensionDataDir, extensionPackageRoot, isSessionHost, runningStandaloneOmo } from "../../shared/paths.ts";
import { safeTimeout } from "../../shared/timers.ts";
import { processAlive } from "../herdr/runtime.ts";
import { errorText, isRecord, readJson, writeJsonAtomic } from "../../shared/data.ts";
import { AsideRepl, asideAccountDir, asideMcpServer, bringAsideForward, ensureProvider, type McpServerEntry, pointAsideAtOmo, restoreAsideModels, type SavedModels, setAsideMcpServer } from "./aside-app.ts";
import { asideCompat, describeCompat } from "./compat.ts";
import type { DreamLedger, EngineAccess, HandoffSession, HandoffStats } from "./handoff.ts";
import type { ProviderServer } from "./server.ts";

const DEFAULT_PORT = 47_951;
const CLOSE_GRACE_MS = 30_000;
const COMPAT_DELAY_MS = 5_000;
const RECENT_MESSAGES = 8;
const RECENT_CHARS = 600;

interface HandoffState {
	pid: number;
	startedAt: number;
	saved: SavedModels;
	log: string;
}

interface Active {
	ui: ExtensionContext["ui"];
	session: HandoffSession;
	server: ProviderServer;
	saved: SavedModels;
	log: string;
	startedAt: number;
}

type Registry = Pick<ExtensionContext["modelRegistry"], "find" | "getAvailable">;

export function resolveFallbacks(chains: unknown, primary: Model<Api>, registry: Registry): Model<Api>[] {
	if (!isRecord(chains)) return [];
	const selectors = chains[`${primary.provider}/${primary.id}`] ?? chains[primary.id];
	if (!Array.isArray(selectors)) return [];
	const models: Model<Api>[] = [];
	for (const raw of selectors) {
		if (typeof raw !== "string") continue;
		const selector = raw.replace(/:(off|minimal|low|medium|high|xhigh|max)$/, "");
		const slash = selector.indexOf("/");
		const model =
			slash > 0
				? registry.find(selector.slice(0, slash), selector.slice(slash + 1))
				: registry
						.getAvailable()
						.filter((m) => m.id === selector)
						.sort((a, b) => Number(b.provider === primary.provider) - Number(a.provider === primary.provider))[0];
		const seen = (m: Model<Api>): boolean => m.provider === model?.provider && m.id === model.id;
		if (model && !seen(primary) && !models.some(seen)) models.push(model);
	}
	return models;
}

function messageText(content: unknown): string {
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	return content.map((part) => (isRecord(part) && part.type === "text" ? String(part.text) : "")).join("");
}

/** A skill invocation is stored as the whole expanded SKILL.md; only which skill and what the user asked matter here. */
export function compactSkillInvocation(text: string): string {
	const skill = /<skill-instruction name="([^"]+)"/.exec(text)?.[1];
	if (!skill) return text;
	const request = /<user-request>\s*([\s\S]*?)\s*<\/user-request>/.exec(text)?.[1];
	return `[invoked $${skill}]${request ? ` ${request}` : ""}`;
}

export function recentConversation(entries: readonly unknown[], limit = RECENT_MESSAGES): string {
	const lines: string[] = [];
	for (const entry of entries) {
		if (!isRecord(entry) || entry.type !== "message" || !isRecord(entry.message)) continue;
		const role = entry.message.role;
		if (role !== "user" && role !== "assistant") continue;
		const text = compactSkillInvocation(messageText(entry.message.content).trim());
		if (text) lines.push(`[${role}] ${text.length > RECENT_CHARS ? `${text.slice(0, RECENT_CHARS)}...` : text}`);
	}
	return lines.slice(-limit).join("\n\n");
}

export function formatStats(stats: HandoffStats): string {
	const kinds = Object.entries(stats.byKind)
		.filter(([, n]) => n > 0)
		.map(([k, n]) => `${n} ${k}`)
		.join(", ");
	const hit = stats.cacheHit === undefined ? "n/a" : `${Math.round(stats.cacheHit * 100)}%`;
	return `${stats.requests} model calls (${kinds || "none"}${stats.errors ? `, ${stats.errors} failed` : ""}); tokens in ${stats.input + stats.cacheRead + stats.cacheWrite} (cache hit ${hit}), out ${stats.output}`;
}

function token(dir: string): string {
	const file = join(dir, "token");
	if (existsSync(file)) return readFileSync(file, "utf8").trim();
	const value = randomBytes(24).toString("hex");
	writeFileSync(file, value, { mode: 0o600 });
	return value;
}

async function withRepl<T>(fn: (repl: AsideRepl) => Promise<T>): Promise<T> {
	const repl = await AsideRepl.open();
	try {
		return await fn(repl);
	} finally {
		repl.close();
	}
}

async function mcpCommand(words: readonly string[], ctx: ExtensionContext): Promise<string> {
	// The MCP server code (and the chat transcript reader under it) is loaded on the first /aside mcp, not at startup.
	const { readMcpConfig, SERVER_NAME, TOOLS, writeMcpConfig } = await import("./mcp.ts");
	const dataDir = extensionDataDir(ctx.agentDir);
	const [action = "status", ...rest] = words;
	if (action === "install") {
		const folders = (rest.length ? rest : [ctx.cwd]).map((f) => resolve(ctx.cwd, f.replace(/^~(?=\/|$)/, homedir())));
		const missing = folders.filter((f) => !existsSync(f) || !statSync(f).isDirectory());
		if (missing.length) throw new Error(`not a folder: ${missing.join(", ")}`);
		const shared = [...new Set([...readMcpConfig(dataDir).folders, ...folders.map((f) => realpathSync(f))])];
		writeMcpConfig(dataDir, { folders: shared });
		const entry: McpServerEntry = {
			enabled: true,
			transport: "stdio",
			command: process.execPath,
			args: [join(extensionPackageRoot(), "bin", "omo-mods.ts"), "aside-mcp"],
			env: { HOME: homedir(), PATH: process.env.PATH ?? "", OMO_CODING_AGENT_DIR: ctx.agentDir, ...(runningStandaloneOmo() ? { BUN_BE_BUN: "1" } : {}) },
		};
		const tools = TOOLS.map(({ name, description, inputSchema }) => ({ name, description, inputSchema }));
		await withRepl((repl) => setAsideMcpServer(repl, SERVER_NAME, { entry, tools }));
		return `Aside's agent can now read (not run or change) OmO sessions in: ${shared.join(", ")}. Its tools: omo_folders, omo_sessions, omo_session_read. /aside mcp remove takes it back.`;
	}
	if (action === "remove") {
		await withRepl((repl) => setAsideMcpServer(repl, SERVER_NAME, undefined));
		writeMcpConfig(dataDir, { folders: [] });
		return "Removed OmO from Aside's MCP servers and stopped sharing every folder.";
	}
	if (action !== "status") throw new Error("use /aside mcp install [folders], /aside mcp status or /aside mcp remove");
	const { folders } = readMcpConfig(dataDir);
	const registered = await withRepl((repl) => asideMcpServer(repl, SERVER_NAME));
	const where = isRecord(registered) ? (registered.enabled === false ? "registered in Aside but turned off" : "registered in Aside") : "not registered in Aside";
	return `OmO MCP server: ${where}. Shared folders (read-only): ${folders.length ? folders.join(", ") : "none"}.`;
}

export default function asideModule(pi: ExtensionAPI): void {
	let dataDir: string | undefined;
	let active: Active | undefined;
	let lingering: { server: ProviderServer; timer: ReturnType<typeof setTimeout> } | undefined;
	const closeLingering = async (): Promise<void> => {
		if (!lingering) return;
		const { server, timer } = lingering;
		lingering = undefined;
		clearTimeout(timer);
		await server.close();
	};
	let starting = false;
	const stateFile = (): string => join(dataDir ?? "", "handoff.json");

	/** A handoff whose OmO process died left Aside pointed at a dead endpoint; put the user's models back. */
	const recover = async (): Promise<void> => {
		const state = readJson<HandoffState | undefined>(stateFile(), undefined);
		if (!state || state.pid === process.pid || processAlive(state.pid)) return;
		await withRepl((repl) => restoreAsideModels(repl, state.saved));
		rmSync(stateFile(), { force: true });
	};

	const finish = async (reason: "returned" | "ended" | "shutdown", summary?: string): Promise<void> => {
		const handoff = active;
		if (!handoff) return;
		active = undefined;
		handoff.session.ended = true;
		if (reason === "shutdown") await handoff.server.close();
		else lingering = { server: handoff.server, timer: safeTimeout("aside handoff close", closeLingering, CLOSE_GRACE_MS) };
		try {
			await withRepl((repl) => restoreAsideModels(repl, handoff.saved));
			rmSync(stateFile(), { force: true });
		} catch (error) {
			health.recordError("aside restore", error);
		}
		if (reason === "shutdown") return;
		const minutes = Math.max(1, Math.round((Date.now() - handoff.startedAt) / 60_000));
		const content = [
			`Back from Aside (${minutes} min, ${reason === "returned" ? "the user finished in Aside" : "ended with /aside end"}; ${formatStats(handoff.session.stats())}).`,
			summary ? `Summary from the Aside chat:\n${summary}` : "",
			`What happened in Aside:\n${handoff.session.digest() || "(nothing was said in Aside)"}`,
			`Full record, with every tool result untruncated: ${handoff.log}`,
			"This is context for the user's next message in the terminal, not a request. Requests marked as stopped or failed were not completed and must not be picked up unless the user asks again. Do not redo work Aside already did; open the full record only when something the task needs is cut off.",
		]
			.filter(Boolean)
			.join("\n\n");
		pi.sendMessage({ customType: "aside-handoff", content, display: true });
		handoff.ui.setStatus("aside", undefined);
		handoff.ui.notify(`Back from Aside: ${formatStats(handoff.session.stats())}`, "info");
	};

	const start = async (ctx: ExtensionContext, brief: string): Promise<string> => {
		if (active) return "Aside is already connected to this OmO session. Tell the user to continue in Aside, or run /aside end to come back.";
		if (starting) return "Aside is still connecting; wait for it.";
		if (!dataDir) throw new Error("the session has not started yet");
		if (!ctx.model) throw new Error("select a model first; Aside will use this session's model");
		if (!health.enabled("aside")) throw new Error(`this OmO build lacks what the handoff needs (${health.all().find((c) => c.feature === "aside")?.detail}); see /mods health`);
		starting = true;
		try {
			// The handoff, OpenAI translation and provider server are loaded on the first handoff, not at startup.
			const [{ decideDream, HandoffSession }, { AssistantCache }, { startProviderServer }] = await Promise.all([import("./handoff.ts"), import("./openai.ts"), import("./server.ts")]);
			mkdirSync(dataDir, { recursive: true, mode: 0o700 });
			const port = Number(process.env.OMO_ASIDE_PORT ?? DEFAULT_PORT);
			const secret = token(dataDir);
			const engine = await loadEngine();
			const chains = engine.SettingsManager.create(ctx.cwd, ctx.agentDir).getRawFallbackChains();
			const access: EngineAccess = {
				model: () => ctx.model,
				thinking: () => pi.getThinkingLevel(),
				candidates: (primary) => resolveFallbacks(chains, primary, ctx.modelRegistry),
				stream: (model, context, options) => {
					debug("context", { model: `${model.provider}/${model.id}`, sessionId: options.sessionId, reasoning: options.reasoning, context });
					return ctx.modelRegistry.streamSimple(model, context, debugDir ? { ...options, onPayload: (payload: unknown) => void debug("payload", payload) } : options);
				},
			};
			const startedAt = Date.now();
			const stamp = new Date(startedAt).toISOString().replace(/[:.]/g, "-");
			const log = join(dataDir, `handoff-${stamp}.jsonl`);
			const debugDir = process.env.OMO_ASIDE_DEBUG ? join(dataDir, `debug-${stamp}`) : undefined;
			let debugSeq = 0;
			const debug = (kind: string, value: unknown): void => {
				if (!debugDir) return;
				mkdirSync(debugDir, { recursive: true, mode: 0o700 });
				writeFileSync(join(debugDir, `${String(++debugSeq).padStart(4, "0")}-${kind}.json`), JSON.stringify(value), { mode: 0o600 });
			};
			const session = new HandoffSession(
				{ title: ctx.sessionManager.getSessionName?.() ?? "untitled", cwd: ctx.cwd, brief, recent: recentConversation(await ctx.sessionManager.getBranch()) },
				access,
				new AssistantCache(),
				{
					onLine: (line) => appendFileSync(log, `${JSON.stringify({ type: "line", ...line })}\n`, { mode: 0o600 }),
					onMetric: (metric) => appendFileSync(log, `${JSON.stringify({ type: "metric", ...metric })}\n`, { mode: 0o600 }),
					onReturn: (summary) => void finish("returned", summary).catch((error: unknown) => health.recordError("aside handback", error)),
					resident: process.env.OMO_ASIDE_RESIDENT !== "0",
					deferDream: () => {
						if (process.env.OMO_ASIDE_DREAM === "omo") return false;
						const ledgerFile = join(dataDir ?? "", "dream.json");
						const asideState = readJson<{ lastDreamAt?: unknown }>(join(asideAccountDir(), "memory", ".dream-state.json"), {});
						const decision = decideDream(readJson<DreamLedger>(ledgerFile, {}), typeof asideState.lastDreamAt === "number" ? asideState.lastDreamAt : undefined, Date.now());
						writeJsonAtomic(ledgerFile, decision.ledger);
						return decision.defer;
					},
				},
			);
			await closeLingering();
			let server: ProviderServer;
			try {
				server = await startProviderServer({ port, token: secret, respond: session.respond, admit: session.admit, modelId: () => ctx.model?.id ?? "omo", onRequest: (body) => debug("request", body) });
			} catch (error) {
				const holder = readJson<HandoffState | undefined>(stateFile(), undefined);
				if ((error as NodeJS.ErrnoException).code === "EADDRINUSE")
					throw new Error(holder && processAlive(holder.pid) ? `Aside is connected to another OmO session (pid ${holder.pid}); run /aside end there first` : `port ${port} is in use; set OMO_ASIDE_PORT to a free port`);
				throw error;
			}
			let saved: SavedModels;
			try {
				ensureProvider(port, secret, { id: ctx.model.id, contextWindow: ctx.model.contextWindow, maxTokens: ctx.model.maxTokens });
				saved = await withRepl((repl) => pointAsideAtOmo(repl, ctx.model?.id ?? "omo"));
			} catch (error) {
				await server.close();
				throw error;
			}
			active = { ui: ctx.ui, session, server, saved, log, startedAt };
			writeJsonAtomic(stateFile(), { pid: process.pid, startedAt, saved, log } satisfies HandoffState);
			ctx.ui.setStatus("aside", "Aside \u21c4 OmO (/aside end)");
			bringAsideForward();
			const compat = checkAsideApp(ctx.model.id);
			return [
				...(compat?.notes.length ? [`Aside compatibility: ${compat.notes.join("; ")}.`] : []),
				`Aside is now connected to this OmO session. Every Aside chat, and Aside's background calls, run on ${ctx.model.provider}/${ctx.model.id} through OmO (with this session's fallbacks), with Aside's own tools, computer use and memory.`,
				"Tell the user, in one or two lines: switch to Aside and start a new chat there (New chat, or Ask Aside with Option+Shift+B); when they are done, say so in that chat and it sends them back here with a summary. /aside end also returns.",
				"Do not start the handed-over task in the terminal.",
			].join("\n");
		} finally {
			starting = false;
		}
	};

	const checkAsideApp = (modelId?: string): ReturnType<typeof describeCompat> | undefined => {
		if (!dataDir) return undefined;
		const report = asideCompat(dataDir);
		if (!report) return undefined;
		const verdict = describeCompat(report, modelId);
		health.set("aside-app", verdict.ok, verdict.detail);
		return verdict;
	};

	let compatTimer: ReturnType<typeof setTimeout> | undefined;
	pi.on("session_start", async (_event, ctx) => {
		dataDir = join(extensionDataDir(ctx.agentDir), "aside");
		if (isSessionHost()) return;
		recover().catch((error: unknown) => health.recordError("aside recovery", error));
		if (compatTimer) clearTimeout(compatTimer);
		compatTimer = safeTimeout("aside compatibility check", () => {
			compatTimer = undefined;
			return checkAsideApp();
		}, COMPAT_DELAY_MS);
	});

	pi.on("session_shutdown", async () => {
		if (compatTimer) clearTimeout(compatTimer);
		compatTimer = undefined;
		await closeLingering();
		await finish("shutdown");
	});

	pi.registerTool({
		name: "aside_handoff",
		label: "Aside handoff",
		description:
			"Connect this OmO session to the Aside browser's chat: Aside's chats then run on this session's model through OmO (with Aside's tools, computer use and memory) until the user returns. Use when the user asks to continue in Aside.",
		parameters: {
			type: "object",
			properties: {
				brief: { type: "string", description: "What the user wants to do in Aside, with the context from this session that the Aside chat needs (goal, URLs, constraints, what counts as done)." },
			},
			required: ["brief"],
		} as unknown as TSchema,
		async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
			const brief = isRecord(params) && typeof params.brief === "string" ? params.brief : "";
			try {
				return { content: [{ type: "text", text: await start(ctx, brief) }], details: {} };
			} catch (error) {
				return { content: [{ type: "text", text: `Could not connect Aside: ${errorText(error)}` }], details: {}, isError: true };
			}
		},
	});

	pi.registerCommand("aside", {
		description: "Aside handoff: show whether Aside is connected to this session, or end it and come back (/aside end). /aside mcp install [folders] lets Aside's agent read OmO sessions in those folders (read-only).",
		argumentHint: "[status|end|mcp install [folders]|mcp status|mcp remove]",
		handler: async (args, ctx) => {
			const [sub, ...words] = args.trim().split(/\s+/).filter(Boolean);
			if (sub === "mcp") {
				try {
					ctx.ui.notify(await mcpCommand(words, ctx), "info");
				} catch (error) {
					ctx.ui.notify(`Aside MCP: ${errorText(error)}`, "error");
				}
				return;
			}
			if (args.trim() === "end") {
				if (!active) return ctx.ui.notify("Aside is not connected to this session.", "info");
				ctx.ui.setStatus("aside", undefined);
				await finish("ended");
				return;
			}
			const compat = checkAsideApp(ctx.model?.id);
			const compatLine = compat ? ` Aside compatibility: ${compat.notes.length ? compat.notes.join("; ") : compat.detail}.` : "";
			ctx.ui.notify(
				(active
					? `Aside is connected since ${new Date(active.startedAt).toLocaleTimeString()}: ${formatStats(active.session.stats())}. Record: ${active.log}. /aside end brings it back.`
					: "Aside is not connected. Ask OmO to continue in Aside to hand this session over.") + compatLine,
				"info",
			);
		},
	});

	pi.on("agent_start", async (_event, ctx) => {
		if (!active) ctx.ui.setStatus("aside", undefined);
	});
}
