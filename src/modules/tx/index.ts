import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@code-yeongyu/senpi";
import type { Api, Model } from "@earendil-works/pi-ai";
import type { Hub } from "../../hub/hub.ts";
import { isRecord, readJson, redactSecrets } from "../../shared/data.ts";
import { loadEngine } from "../../shared/engine.ts";
import { harnessCommand, loadHarnessCore, runCheck } from "../../shared/harness.ts";
import { health } from "../../shared/health.ts";
import { extensionDataDir, extensionPackageRoot } from "../../shared/paths.ts";
import { BROWSER_SKILLS, browserInventory, isBrowserWork, probeBrowsers, routeBrowser, type BrowserInventory } from "./browser.ts";
import { continuation, goAhead, priorTx, routingSubject, sessionHistory, type HistoryMode, type Turn } from "./context.ts";
import { correction, namedReview, reportsProblem, resolveFlow, typedPlanner, type Policy } from "./flow.ts";
import { detectTx, explicitSkills } from "./detect.ts";
import { dictionaryPrompt, type ExistingPart, parseDictionary, type ProjectWords, type Restatement } from "./dictionary.ts";
import { effort } from "./effort.ts";
import { withTxHighlight } from "./highlight.ts";
import { compactTxSkills } from "./skills.ts";
import { classifierPrompt, composeMessage, containRoute, parseRoute, ruleRoute, THINKING, type Scan, type SkillInfo, type TxCatalog, type TxRoute } from "./route.ts";

const CLASSIFY_TIMEOUT_MS = 10_000;
/** Small-model names as whole id parts, so "gemini" never reads as "mini". */
const FAST = /(?:^|[-_/.])(?:haiku|flash|mini|nano|lite|small|spark)(?=$|[-_/.\d])/i;
const GENERIC_MCP = new Set(["mcp_list_resources", "mcp_read_resource"]);
const MAX_GROUP_TOOLS = 6;
/** Marks the editor factory TX installed, so a second session_start wraps the original editor, not TX's own. */
const OURS = Symbol("tx.editor"), WRAPS = Symbol("tx.wraps");
type EditorFactory = NonNullable<ReturnType<ExtensionContext["ui"]["getEditorComponent"]>>;
type TxEditorFactory = EditorFactory & { [OURS]?: true; [WRAPS]?: EditorFactory };

type Classify = (prompt: string, ctx: ExtensionContext, signal: AbortSignal) => Promise<string | undefined>;

interface TxConfig extends Pick<Policy, "view" | "tools"> { readonly model?: string; readonly thinking: boolean; readonly dictionary: boolean; readonly context: HistoryMode }

function readConfig(agentDir: string): TxConfig {
	const raw = readJson<unknown>(join(extensionDataDir(agentDir), "tx.json"), {});
	const config = isRecord(raw) ? raw : {};
	const mode = config.context;
	const view = process.env.OMO_TX_VIEW ?? config.view;
	const tools = process.env.OMO_TX_TOOLS ?? config.tools;
	return {
		view: view === "inside" || view === "outside" || view === "both" ? view : "auto",
		tools: tools === "minimal" || tools === "discover" ? tools : "auto",
		model: typeof config.model === "string" ? config.model : undefined,
		thinking: config.thinking !== false,
		dictionary: (process.env.OMO_TX_DICTIONARY ?? config.dictionary) !== "off",
		context: mode === "off" || mode === "full" || mode === "recent" ? mode : "auto",
	};
}

const family = (id: string): string => id.split("/").pop()!.split("-")[0]!.toLowerCase();

/**
 * Router models in the order they are tried: `tx.json` `model` ("provider/id"), fast models of the session model's
 * family on its provider, other fast models on that provider, then the session model. A refusal (quota, outage) moves
 * to the next. Never another provider: that could move a subscription session onto a paid API.
 */
export function routerModels(ctx: Pick<ExtensionContext, "model" | "modelRegistry">, configured?: string): Model<Api>[] {
	const available = ctx.modelRegistry.getAvailable();
	const out: Model<Api>[] = [];
	const add = (m: Model<Api> | undefined) => { if (m && !out.some((o) => o.provider === m.provider && o.id === m.id)) out.push(m); };
	if (configured) {
		const [provider, ...rest] = configured.split("/");
		add(available.find((m) => m.provider === provider && m.id === rest.join("/")));
	}
	const session = ctx.model;
	const fast = available.filter((m) => m.provider === session?.provider && FAST.test(m.id));
	for (const m of fast) if (session && family(m.id) === family(session.id)) add(m);
	for (const m of fast) add(m);
	add(session);
	return out;
}

interface AskOptions { readonly timeoutMs: number; readonly maxTokens: number; readonly reasoning?: "low"; readonly keepPartial?: true }
const ROUTE: AskOptions = { timeoutMs: CLASSIFY_TIMEOUT_MS, maxTokens: 1_600 };
/** Restating needs little reasoning, and a reply cut off by the deadline still holds usable parts. */
const RESTATE: AskOptions = { timeoutMs: 15_000, maxTokens: 3_000, reasoning: "low", keepPartial: true };

const modelClassify = (configured?: string, { timeoutMs, maxTokens, reasoning, keepPartial }: AskOptions = ROUTE): Classify => async (prompt, ctx, signal) => {
	const models = routerModels(ctx, configured);
	if (models.length === 0) throw new Error("no model available for the router");
	const refusals: string[] = [];
	for (const model of models) {
		if (signal.aborted) break;
		try {
			const result = await ctx.modelRegistry.modelRuntime.completeSimple(model, {
				messages: [{ role: "user", content: [{ type: "text", text: prompt }], timestamp: 0 }],
			}, { signal, timeoutMs, maxRetries: 0, maxTokens, transport: "sse", ...(reasoning ? { reasoning } : {}) });
			const text = result.content.filter((part) => part.type === "text").map((part) => part.text).join("");
			if (result.stopReason !== "error" && result.stopReason !== "aborted") return text;
			if (keepPartial && result.stopReason === "aborted" && text) return text;
			refusals.push(`${model.provider}/${model.id}: ${result.errorMessage?.slice(0, 160) ?? result.stopReason}`);
		} catch (error) {
			refusals.push(`${model.provider}/${model.id}: ${error instanceof Error ? error.message.slice(0, 160) : String(error)}`);
		}
	}
	throw new Error(`no router model answered: ${refusals.join("; ") || "timed out"}`);
};

interface ToolLike { readonly name: string; readonly description?: string; readonly namespace?: { name: string; description?: string }; readonly searchGroup?: string; readonly exposure?: string }

/** Categories as the `task` tool lists them ("- name: description" lines after "Available categories"). */
export function categoriesFrom(tools: readonly ToolLike[]): SkillInfo[] {
	const description = tools.find((t) => t.name === "task")?.description ?? "";
	const start = description.indexOf("Available categories");
	if (start < 0) return [];
	const out: SkillInfo[] = [];
	for (const match of description.slice(start).matchAll(/^\s*- ([a-z][\w-]*): (.+)$/gm)) out.push({ name: match[1]!, description: match[2]! });
	return out;
}

/**
 * MCP servers (`mcp_<server>_<tool>`, or a namespace) and deferred extension tools by search group; core tools are
 * always there and not listed.
 */
export function connectorsFrom(tools: readonly ToolLike[]): SkillInfo[] {
	const groups = new Map<string, { description: string; tools: string[] }>();
	for (const tool of tools) {
		if (GENERIC_MCP.has(tool.name)) continue;
		const mcp = /^mcp_{1,2}([^_]+)_/.exec(tool.name)?.[1];
		const key = tool.namespace?.name ?? (mcp ? `mcp_${mcp}` : tool.exposure === "search" ? tool.searchGroup : undefined);
		if (!key) continue;
		const group = groups.get(key) ?? { description: tool.namespace?.description ?? "", tools: [] };
		group.tools.push(tool.name);
		groups.set(key, group);
	}
	return [...groups].map(([name, g]) => ({
		name,
		description: `${g.description ? `${g.description} ` : ""}tools: ${g.tools.slice(0, MAX_GROUP_TOOLS).join(", ")}${g.tools.length > MAX_GROUP_TOOLS ? ", ..." : ""}`,
	}));
}

/**
 * The model and the rules may pick any browser skill, and each ships its own "prefer me" default. The browser policy
 * overrides them: other browser skills are dropped and the policy's skill, when it has one, leads.
 */
function withBrowser<T extends TxRoute>(route: T, request: string, catalog: TxCatalog, explicit: readonly string[], browsers?: BrowserInventory): T {
	const browser = routeBrowser(request, browsers ?? browserInventory(catalog.skills.map((s) => s.name)), explicit);
	if (!browser) return route;
	const browserSkills = new Set<string>(Object.values(BROWSER_SKILLS));
	const chosen = browser.choice && browser.choice !== "webview" ? BROWSER_SKILLS[browser.choice] : undefined;
	const others = route.skills.filter((pick) => !browserSkills.has(pick.name));
	const skills = explicit.length > 0 ? route.skills : [...(chosen ? [{ name: chosen, mode: null }] : []), ...others].slice(0, 3);
	return { ...route, skills, browser };
}

interface RoutingInput { readonly request: string; readonly history: readonly Turn[] }

export async function routeRequest(input: string | RoutingInput, catalog: TxCatalog, classify: (prompt: string) => Promise<string | undefined>, browsers?: BrowserInventory): Promise<TxRoute & { readonly fallback?: string }> {
	const { request, history } = typeof input === "string" ? { request: input, history: [] } : input;
	const subject = routingSubject(request, history);
	const explicit = explicitSkills(request);
	let route: TxRoute & { fallback?: string };
	try {
		const choices = explicit.length ? { ...catalog, skills: catalog.skills.filter(s => explicit.includes(s.name)) } : catalog;
		const raw = await classify(classifierPrompt(request, choices, history));
		const parsed = raw ? parseRoute(raw, catalog) : undefined;
		if (parsed) {
			const { tier, reason } = effort(subject, parsed.tier);
			route = {
				...parsed, tier, reason: history.length || tier !== parsed.tier ? reason : parsed.reason,
				delegation: tier === "quick" ? [] : parsed.delegation,
			};
		} else route = { ...ruleRoute(subject, catalog), fallback: raw ? "unreadable router reply" : "empty router reply" };
	} catch (error) {
		route = { ...ruleRoute(subject, catalog), fallback: history.length ? "router unavailable" : redactSecrets(error instanceof Error ? error.message : String(error)) };
	}
	const routed = explicit.length > 0 ? { ...route, skills: explicit.map((name) => ({ name, mode: null })), via: "explicit" as const } : route;
	return withBrowser(routed, subject, catalog, explicit, browsers);
}

function gitRoot(cwd: string | undefined): string | undefined {
	for (let dir = cwd; dir; dir = dirname(dir)) {
		if (existsSync(join(dir, ".git"))) return dir;
		if (dirname(dir) === dir) return undefined;
	}
	return undefined;
}

async function projectWords(root: string | undefined): Promise<ProjectWords | undefined> {
	if (!root) return undefined;
	try {
		return (await loadHarnessCore()).loadHarness(root);
	} catch (error) {
		health.recordError("tx dictionary: .harness.json", error);
		return undefined;
	}
}

/** A failed or slow restatement costs only itself: the request is routed and sent without it. */
async function restate(request: string, history: readonly Turn[], root: string | undefined, ask: (prompt: string) => Promise<string | undefined>): Promise<Restatement | undefined> {
	try {
		const words = await projectWords(root);
		const raw = await ask(dictionaryPrompt(request, words, history));
		return raw ? parseDictionary(raw, request, words, history) : undefined;
	} catch (error) {
		health.recordError("tx dictionary", error);
		return undefined;
	}
}

/** Code search costs no model call, and the request goes out without it when it fails. */
async function findExisting(request: string, dictionary: Restatement | undefined, root: string): Promise<readonly ExistingPart[]> {
	const words = [request, dictionary?.en ?? "", ...(dictionary?.terms.map(term => `${term.said} ${term.en}`) ?? [])].join(" ").slice(0, 8_000);
	const result = await runCheck(["existing", "--json", "--", words], root, { timeoutMs: 5_000 });
	if (result.code !== 0) {
		health.recordError("tx existing work", new Error(result.stderr.trim().split("\n")[0] || "no output"));
		return [];
	}
	return JSON.parse(result.stdout) as ExistingPart[];
}

/** The last decision, so "why did TX pick that?" has an answer: <data>/tx/last.json. */
function recordDecision(agentDir: string, entry: Record<string, unknown>): void {
	try {
		const dir = join(extensionDataDir(agentDir), "tx");
		mkdirSync(dir, { recursive: true });
		writeFileSync(join(dir, "last.json"), `${JSON.stringify(entry, null, 2)}\n`);
	} catch (error) {
		health.recordError("tx decision record", error);
	}
}

const label = (route: TxRoute): string => [
	route.skills.length ? route.skills.map((s) => s.mode ? `${s.name} ${s.mode}` : s.name).join(" + ") : "no skill",
	route.tier,
	...(route.delegation.length ? [`${route.delegation.length} subagent part${route.delegation.length > 1 ? "s" : ""}`] : []),
	...(route.connectors.length ? [route.connectors.join(", ")] : []),
	...(route.browser ? [`browser ${route.browser.choice ?? "none"}`] : []),
	...(route.dictionary ? [`dictionary ${route.dictionary.terms.length} term${route.dictionary.terms.length === 1 ? "" : "s"}`] : []),
	route.via,
	...(route.excluded?.length ? [`not started: ${route.excluded.join(", ")} (type $${route.excluded[0]} to use it)`] : []),
].join(" · ");

async function loadScan(): Promise<Scan | undefined> {
	try {
		const engine = await loadEngine();
		return typeof engine.findReservedKeywordSpans === "function" ? engine.findReservedKeywordSpans : undefined;
	} catch (error) {
		health.recordError("tx keyword scanner", error);
		return undefined;
	}
}

export default function txModule(pi: ExtensionAPI, _hub?: Hub, classify?: Classify, scanner: () => Promise<Scan | undefined> = loadScan, rewriter?: Classify, probe = probeBrowsers, existing = findExisting): void {
	let restore: Parameters<ExtensionAPI["setThinkingLevel"]>[0] | undefined;
	let pending: { session: string; policy: Policy } | undefined;
	pi.on("before_provider_request", event => compactTxSkills(event.payload));
	pi.on("agent_before_settle", (event, ctx) => {
		if (!pending || pending.session !== ctx.sessionManager.getSessionId() || ctx.signal?.aborted) return;
		const result = correction(event, pending.policy);
		if (result) pending = undefined;
		return result;
	});
	pi.on("agent_settled", () => { pending = undefined; });
	pi.on("session_abort", () => { pending = undefined; });

	pi.on("input", async (event, ctx) => {
		if (event.source !== "interactive" && event.source !== "rpc") return { action: "continue" };
		if (event.attribution === "agent") return { action: "continue" };
		pending = undefined;
		if (event.text.startsWith("/")) return { action: "continue" };
		const match = detectTx(event.text);
		const request = match?.request ?? event.text.trim();
		const go = goAhead.test(request);
		if (!request || (!match && !go)) return { action: "continue" };
		const config = readConfig(ctx.agentDir);
		const resume = go ? await priorTx(ctx.sessionManager, config.context) : undefined;
		if (!match && !resume) return { action: "continue" };
		const scan = await scanner();
		const tools = pi.getAllTools() as readonly ToolLike[];
		const active = new Set(pi.getActiveTools?.() ?? tools.map(t => t.name));
		const catalog: TxCatalog = {
			skills: pi.getCommands().filter((c) => c.source === "skill").map((c) => ({ name: c.name.replace(/^skill:/, ""), description: c.description ?? "" })),
			categories: categoriesFrom(tools),
			connectors: connectorsFrom(tools),
		};
		const started = Date.now();
		const router = classify ?? modelClassify(config.model);
		const signal = AbortSignal.timeout(CLASSIFY_TIMEOUT_MS + 1_000);
		// An explicitly configured router may use a different provider. Don't send it prior turns.
		const external = config.model && config.model.split("/")[0] !== ctx.model?.provider;
		const history = external || resume ? [] : await sessionHistory(ctx.sessionManager, config.context, request);
		const root = gitRoot(ctx.cwd);
		const rewrite = rewriter ?? (classify ? undefined : modelClassify(config.model, RESTATE));
		const wanted = config.dictionary && rewrite && !resume && !continuation(request) && !typedPlanner(request) && ruleRoute(request, catalog).tier !== "quick";
		const restated = wanted ? restate(request, history, root, prompt => rewrite(prompt, ctx, AbortSignal.timeout(RESTATE.timeoutMs + 1_000))) : undefined;
		const routed: TxRoute & { fallback?: string } = resume
			? { ...ruleRoute(request, catalog), tier: resume, reason: "active TX follow-through" }
			: await routeRequest({ request, history }, catalog, prompt => router(prompt, ctx, signal),
				browserInventory(catalog.skills.map(s => s.name), isBrowserWork(request, explicitSkills(request)) ? probe() : {}));
		if (routed.fallback) health.recordError("tx router", new Error(routed.fallback));
		const policy: Policy = {
			flow: resume ? "resume" : resolveFlow(request, routed.flow, scan), view: config.view, tools: config.tools,
			question: ["request_user_input", "ask_user_question", "AskUserQuestion"].find(name => active.has(name)),
		};
		if (policy.flow === "deliver") policy.review = namedReview(request, catalog.categories);
		if (root) policy.harness = harnessCommand("check");
		if (root && routed.tier !== "quick" && reportsProblem(request)) policy.dogfood = join(extensionPackageRoot(), "skills/max-test/dogfood/MODE.md");
		const dictionary = routed.tier === "quick" || policy.flow === "plan" ? undefined : await restated;
		const explicit = explicitSkills(request);
		const { excluded, ...selected } = routed;
		const already = root && routed.tier !== "quick" && policy.flow === "deliver" ? await existing(request, dictionary, root) : [];
		let choice: TxRoute = { ...(explicit.length ? selected : routed), ...(dictionary ? { dictionary } : {}), ...(already.length ? { existing: already } : {}) };
		if (policy.flow === "plan" && !explicit.length) choice = { ...choice, skills: [] };
		if (policy.review) choice = { ...choice, delegation: choice.delegation.map(step => ({ ...step, parallel: false })) };
		const route = containRoute(choice, request, explicit, policy, scan);
		// Free-form classifier fields may paraphrase private history. Keep only structured choices on disk.
		const decision = history.length ? { ...route, intent: "", dictionary: route.dictionary && { terms: route.dictionary.terms.length }, delegation: route.delegation.map(({ category, parallel }) => ({ category, parallel })) } : route;
		recordDecision(ctx.agentDir, { at: new Date().toISOString(), request: redactSecrets(request).slice(0, 500), ms: Date.now() - started, policy,
			historyTurns: history.length, catalog: { skills: catalog.skills.length, categories: catalog.categories.length, connectors: catalog.connectors.length }, route: decision });
		if (config.thinking && !event.streamingBehavior) {
			const level = THINKING[route.tier];
			if (ctx.thinkingLevel !== level) {
				restore ??= ctx.thinkingLevel as typeof restore;
				pi.setThinkingLevel(level);
			}
		}
		if (policy.flow !== "answer" && policy.flow !== "plan" && !policy.review && ctx.sessionManager?.getSessionId)
			pending = { session: ctx.sessionManager.getSessionId(), policy };
		ctx.ui.notify(resume ? "TX → resume" : `TX → ${label(route)}`, "info");
		return { action: "transform", text: composeMessage(request, route, explicit, policy), images: event.images };
	});

	// Draw a live TX in the same rainbow OmO uses for ulw. A custom editor another extension set first is kept: it
	// gets the wrapped theme. The host carries padding, autocomplete, actions and the draft over to the new editor.
	pi.on("session_start", async (_event, ctx) => {
		if (!ctx.hasUI) return;
		try {
			const current = ctx.ui.getEditorComponent() as TxEditorFactory | undefined;
			const previous = current?.[WRAPS] ?? (current?.[OURS] ? undefined : current);
			const { CustomEditor } = await loadEngine();
			const factory: TxEditorFactory = (tui, theme, keybindings) => {
				const highlighted = withTxHighlight(theme);
				return previous ? previous(tui, highlighted, keybindings) : new CustomEditor(tui, highlighted, keybindings, { embedWorkingStatus: true });
			};
			factory[OURS] = true;
			factory[WRAPS] = previous;
			ctx.ui.setEditorComponent(factory);
		} catch (error) {
			health.recordError("tx keyword highlight", error);
		}
	});

	pi.on("agent_end", () => {
		if (restore === undefined) return;
		try { pi.setThinkingLevel(restore); } catch (error) { health.recordError("tx thinking restore", error); }
		restore = undefined;
	});
}
