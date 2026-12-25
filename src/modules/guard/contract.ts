import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { omoPackageRoot, tuiPathBase } from "../repair/engine.ts";

/**
 * Everything omo-mods needs from the OmO engine, in one declarative list. The startup guard evaluates it against
 * the running engine; `scripts/preflight.ts` evaluates it against any OmO build before it is installed. A new
 * `pi.on(...)` / `pi.events.on(...)` in src must be listed here (test/guard-contract.test.ts enforces it).
 *
 * `feature` is the omo-mods feature or module that breaks when the item is missing. Only the features the health
 * registry knows (steering, server-pause, control, herdr, aside, aside-app) are switched off; any other feature name
 * is reported. `alsoBreaks` names further features that depend on the same item.
 */
export type ContractKind = "seam" | "event" | "ctx" | "export" | "registry" | "path" | "recipe";

/** `engine`: relative to the engine's dist/. `omo`: relative to the omo-ai package. `tui`: relative to the pi-tui package. */
export type ContractBase = "engine" | "omo" | "tui";

export interface ContractLocation {
	base?: ContractBase;
	file: string;
	/** Omitted: the file merely has to exist. */
	needle?: string | RegExp;
}

export interface ContractItem {
	id: string;
	kind: ContractKind;
	feature: string;
	alsoBreaks?: readonly string[];
	name: string;
	/** Absent only for `recipe`, which preflight checks against the repair catalog. */
	base?: ContractBase;
	file?: string;
	needle?: string | RegExp;
	alternatives?: readonly ContractLocation[];
}

export interface ContractResult extends ContractItem {
	ok: boolean;
	detail: string;
}

const TYPES = "core/extensions/types.d.ts";
const SESSION = "core/session-manager.d.ts";
/**
 * Since senpi 2026.11.30 the engine ships no per-module JS under dist/core: the session worker entry bundles
 * every core module (its esbuild `__esm` markers still name them). Its file name is stable across builds,
 * unlike the hashed shared chunks, so bundled engines are checked there with needles tight enough to match
 * only the definition or call site the item stands for.
 */
const WORKER = "bundle/chunks/session-worker.js";
const inWorker = (needle: string): readonly ContractLocation[] => [{ file: WORKER, needle }];

const seams: readonly ContractItem[] = [
	{ id: "seam:no-turn-retry", kind: "seam", feature: "server-pause", name: "engine skips retry for no-turn-retry errors", file: "core/agent-session.js", needle: '"senpi:no-turn-retry:"', alternatives: inWorker('"senpi:no-turn-retry:"') },
	{ id: "seam:message-end-replace", kind: "seam", feature: "server-pause", name: "message_end handlers may replace the message", file: "core/agent-session.js", needle: "emitMessageEnd(", alternatives: inWorker("this._extensionRunner.emitMessageEnd(") },
	{ id: "seam:credential-pool-loader", kind: "seam", feature: "steering", name: "credential pool loader", file: "core/model-runtime.js", needle: "loadCredentialPool(", alternatives: inWorker("loadCredentialPool(){") },
	{
		id: "seam:rotation-slot-listing",
		kind: "seam",
		feature: "steering",
		name: "rotation slot listing",
		file: "core/credential-pool/rotation-stream.js",
		needle: "export async function listRotationSlots",
		alternatives: [{ file: "core/credential-pool/rotation-slots.js", needle: "export async function listRotationSlots" }, ...inWorker("async function listRotationSlots(")],
	},
	{ id: "seam:slot-health-writes", kind: "seam", feature: "steering", name: "slot health writes", file: "core/credential-pool/state-store.js", needle: "mutateSlotState(", alternatives: inWorker("async mutateSlotState(") },
	{ id: "seam:auth-read", kind: "seam", feature: "steering", name: "auth storage read", file: "core/auth-storage.js", needle: "async read(provider", alternatives: inWorker("async read(provider,") },
	{ id: "seam:auth-modify", kind: "seam", feature: "steering", name: "auth storage modify", file: "core/auth-storage.js", needle: "async modify(provider", alternatives: inWorker("async modify(provider,") },
	{ id: "seam:input-source", kind: "seam", feature: "control", name: "input events use supported sources", file: TYPES, needle: /^export type InputSource\s*=\s*"interactive"\s*\|\s*"rpc"\s*\|\s*"extension"(?:\s*\|\s*"session_control")?\s*;/m },
	{ id: "seam:deliver-as", kind: "seam", feature: "control", alsoBreaks: ["chat", "review"], name: "steer and follow-up delivery", file: TYPES, needle: 'deliverAs?: "steer" | "followUp"' },
	{ id: "seam:registry-stream-simple", kind: "seam", feature: "aside", name: "model registry streams with request-time auth", file: "core/model-registry.d.ts", needle: "streamSimple(model" },
	{ id: "seam:fallback-chains", kind: "seam", feature: "aside", name: "settings expose fallback chains", file: "core/settings-manager.js", needle: "getRawFallbackChains(", alternatives: inWorker("getRawFallbackChains(){") },
	{ id: "seam:session-branch", kind: "seam", feature: "aside", alsoBreaks: ["learning"], name: "session branch reads", file: SESSION, needle: /^\s*getBranch\([^)]*\): (?:Promise<SessionEntry\[\]>|SessionEntry\[\]);/m },
];

/** Events omo-mods subscribes to through `pi.on`; the engine's extension types must still declare them. */
const EVENTS: readonly (readonly [event: string, feature: string, alsoBreaks?: readonly string[]])[] = [
	["session_start", "core"],
	["session_shutdown", "core"],
	["session_info_changed", "herdr"],
	["session_resumed", "notify", ["companion"]],
	["agent_start", "control", ["server-pause", "dashboard", "chat", "notify", "aside", "intelligence"]],
	["agent_end", "control", ["dashboard", "steering", "companion", "herdr", "tx", "intelligence", "server-pause"]],
	["agent_before_settle", "tx", ["intelligence"]],
	["agent_settled", "control", ["chat", "notify", "companion", "tx"]],
	["session_abort", "tx", ["usage"]],
	["before_agent_start", "handoff", ["artifacts", "gemini", "intelligence"]],
	["before_provider_request", "steering", ["tx"]],
	["before_provider_headers", "usage"],
	["context", "steering", ["redaction"]],
	["input", "control", ["steering", "tx"]],
	["message_end", "server-pause", ["control", "redaction"]],
	["message_update", "control"],
	["model_select", "dashboard", ["gemini", "intelligence"]],
	["resources_discover", "manager"],
	["session_tree", "dashboard"],
	["tool_call", "harness", ["slop", "redaction"]],
	["tool_call_ready", "usage"],
	["tool_result", "core", ["intelligence"]],
	["tool_execution_start", "control", ["dashboard"]],
	["tool_execution_update", "control"],
	["tool_execution_end", "control", ["dashboard"]],
	["turn_start", "control", ["steering"]],
	["ui_prompt_start", "dashboard"],
	["ui_prompt_end", "dashboard"],
];

/** Bus events (`pi.events.on`) the engine's builtin extensions emit; they are not in the extension types. */
const BUS: readonly (readonly [event: string, file: string, feature: string, alsoBreaks?: readonly string[]])[] = [
	["herdr:blocked", "core/extensions/builtin/herdr/index.js", "herdr", ["notify"]],
	["terminal_monitor_state", "core/extensions/builtin/monitor-state-event.js", "herdr"],
	["wake_source_state", "core/extensions/builtin/monitor-state-event.js", "herdr"],
];

const events: readonly ContractItem[] = [
	...EVENTS.map(([event, feature, alsoBreaks]): ContractItem => ({
		id: `event:${event}`, kind: "event", feature, ...(alsoBreaks ? { alsoBreaks } : {}), name: `extension event ${event}`, file: TYPES, needle: `"${event}"`,
	})),
	...BUS.map(([event, file, feature, alsoBreaks]): ContractItem => ({
		id: `event:${event}`, kind: "event", feature, ...(alsoBreaks ? { alsoBreaks } : {}), name: `bus event ${event}`, file, needle: `"${event}"`, alternatives: inWorker(`"${event}"`),
	})),
];

const ctx: readonly ContractItem[] = [
	{ id: "ctx:getUsageTotals", kind: "ctx", feature: "dashboard", name: "sessionManager.getUsageTotals", file: SESSION, needle: "getUsageTotals(" },
	{ id: "ctx:getSessionFile", kind: "ctx", feature: "dashboard", alsoBreaks: ["notify", "chat", "herdr", "review"], name: "sessionManager.getSessionFile", file: SESSION, needle: "getSessionFile(" },
	{ id: "ctx:getSessionName", kind: "ctx", feature: "dashboard", alsoBreaks: ["notify", "chat", "herdr", "aside"], name: "sessionManager.getSessionName", file: SESSION, needle: "getSessionName(" },
	{ id: "ctx:getSessionDir", kind: "ctx", feature: "dashboard", name: "sessionManager.getSessionDir", file: SESSION, needle: "getSessionDir(" },
	{ id: "ctx:getSessionId", kind: "ctx", feature: "dashboard", alsoBreaks: ["review"], name: "sessionManager.getSessionId", file: SESSION, needle: "getSessionId(" },
	{ id: "ctx:getLeafId", kind: "ctx", feature: "notify", name: "sessionManager.getLeafId", file: SESSION, needle: "getLeafId(" },
	{ id: "ctx:getContextUsage", kind: "ctx", feature: "dashboard", name: "ctx.getContextUsage", file: TYPES, needle: "getContextUsage(" },
	{ id: "ctx:effectiveServiceTier", kind: "ctx", feature: "dashboard", name: "ctx.effectiveServiceTier", file: TYPES, needle: "effectiveServiceTier" },
	{ id: "ctx:reload", kind: "ctx", feature: "core", name: "ctx.reload", file: TYPES, needle: "reload(" },
	{ id: "ctx:abort", kind: "ctx", feature: "control", name: "ctx.abort", file: TYPES, needle: "abort(" },
	{ id: "ctx:isIdle", kind: "ctx", feature: "control", alsoBreaks: ["server-pause", "herdr", "chat", "review"], name: "ctx.isIdle", file: TYPES, needle: "isIdle(" },
];

const rest: readonly ContractItem[] = [
	{ id: "export:RpcClient", kind: "export", feature: "chat", name: "engine exports RpcClient", file: "index.d.ts", needle: /\bRpcClient\b/ },
	{ id: "export:SessionManager", kind: "export", feature: "chat", name: "engine exports SessionManager", file: "index.d.ts", needle: /\bSessionManager\b/ },
	{ id: "export:SettingsManager", kind: "export", feature: "aside", name: "engine exports SettingsManager", file: "index.d.ts", needle: /\bSettingsManager\b/ },
	{ id: "export:prompt-presets", kind: "export", feature: "gemini", alsoBreaks: ["intelligence"], name: "engine exports buildDynamicSystemPrompt", file: "bundle/prompt-presets.js", needle: "buildDynamicSystemPrompt" },
	{ id: "export:matchesKey", kind: "export", feature: "usage", name: "pi-tui exports matchesKey", base: "tui", file: "dist/index.d.ts", needle: /\bmatchesKey\b/ },
	{ id: "registry:getAuth", kind: "registry", feature: "steering", name: "model runtime getAuth", file: "core/model-runtime.js", needle: "getAuth(", alternatives: inWorker("async getAuth(") },
	{ id: "registry:prepareRequest", kind: "registry", feature: "steering", name: "model runtime prepareRequest", file: "core/model-runtime.js", needle: "prepareRequest(", alternatives: inWorker("async prepareRequest(model,") },
	{ id: "path:omo-bin", kind: "path", feature: "repair", alsoBreaks: ["manager"], name: "omo-ai bin/omo.js exists", base: "omo", file: "bin/omo.js" },
	{ id: "recipe:repair", kind: "recipe", feature: "repair", name: "reviewed repair recipe for this exact omo-ai / engine / pi-ai build" },
];

export const CONTRACT: readonly ContractItem[] = [...seams, ...events, ...ctx, ...rest];

function matches(text: string | Buffer, needle: string | RegExp | undefined): boolean {
	if (needle === undefined) return true;
	if (typeof needle === "string" && (typeof text === "string" || /^[\x00-\x7f]*$/.test(needle))) return text.includes(needle);
	const decoded = text.toString();
	return typeof needle === "string" ? decoded.includes(needle) : needle.test(decoded);
}

function baseDir(base: ContractBase, engineDir: string): string | undefined {
	if (base === "omo") return omoPackageRoot(engineDir);
	if (base === "tui") {
		const tui = tuiPathBase(engineDir);
		return tui ? join(tui, "node_modules", "@earendil-works", "pi-tui") : undefined;
	}
	return join(engineDir, "dist");
}

/** Evaluates every file-checkable item (all but `recipe`), reading each file once. */
export function evaluateContract(engineDir: string, items: readonly ContractItem[] = CONTRACT): ContractResult[] {
	const cache = new Map<string, string | Buffer | undefined>();
	const roots = new Map<ContractBase, string | undefined>();
	const root = (base: ContractBase): string | undefined => {
		if (!roots.has(base)) roots.set(base, baseDir(base, engineDir));
		return roots.get(base);
	};
	const present = (item: ContractItem, location: ContractLocation): boolean => {
		const dir = root(location.base ?? item.base ?? "engine");
		if (!dir) return false;
		const path = join(dir, location.file);
		if (!cache.has(path)) {
			const encoding = location.file === WORKER ? null : "utf8";
			cache.set(path, existsSync(path) ? readFileSync(path, { encoding }) : undefined);
		}
		const text = cache.get(path);
		return text !== undefined && matches(text, location.needle);
	};
	return items.filter((item) => item.kind !== "recipe" && item.file !== undefined).map((item) => {
		const primary: ContractLocation = { file: item.file as string, ...(item.needle !== undefined ? { needle: item.needle } : {}) };
		const ok = [primary, ...(item.alternatives ?? [])].some((location) => present(item, location));
		const where = `${item.base && item.base !== "engine" ? `${item.base}/` : "dist/"}${item.file}`;
		return { ...item, ok, detail: ok ? "present" : `missing in ${where}` };
	});
}

const probed = new Map<string, readonly ContractResult[]>();

/** Process-wide cache: the engine on disk does not change under a running session. */
export function probeContract(engineDir: string): readonly ContractResult[] {
	const known = probed.get(engineDir);
	if (known) return known;
	const results = evaluateContract(engineDir);
	probed.set(engineDir, results);
	return results;
}

/** Features whose behaviour a failing item takes away. */
export function affectedFeatures(item: Pick<ContractItem, "feature" | "alsoBreaks">): string[] {
	return [item.feature, ...(item.alsoBreaks ?? [])];
}
