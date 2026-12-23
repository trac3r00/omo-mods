import { isRecord } from "../../shared/data.js";
import { loadEngine } from "../../shared/engine.js";
import { isApiProvider } from "./insights.js";
import { currentCapBreach } from "./runtime.js";
import { selector, subscriptionLane } from "./subscription-fallback.js";
import { taskQuota } from "./task-quota.js";
const thinking = /:(off|minimal|low|medium|high|xhigh|max)$/i;
function split(raw, available) {
    const suffix = available.has(raw) ? "" : raw.match(thinking)?.[0] ?? "";
    return { base: raw.slice(0, raw.length - suffix.length), suffix };
}
async function canonical(raw, registry, quota) {
    const { base } = split(raw, quota.available);
    if (quota.available.has(base))
        return raw;
    if (!registry.modelRuntime)
        return undefined;
    const { resolveCliModel } = await loadEngine();
    const result = resolveCliModel({ cliModel: raw, modelRuntime: registry.modelRuntime });
    if (!result.model || result.error || result.serviceTier)
        return undefined;
    return selector(result.model) + (result.thinkingLevel ? `:${result.thinkingLevel}` : "");
}
/** OmO ships its fallback chains as bare model ids: the pin's own provider first, then subscriptions, then paid APIs. */
function servedBy(id, provider, available) {
    const rank = (key) => key === `${provider}/${id}` ? 0 : isApiProvider(key.slice(0, key.indexOf("/"))) ? 2 : 1;
    return [...available].filter((key) => key.slice(key.indexOf("/") + 1) === id).sort((a, b) => rank(a) - rank(b));
}
function replacement(pin, quota, retry) {
    const { base, suffix } = split(pin, quota.available);
    const preferred = quota.preferred.get(base);
    if (preferred)
        return preferred + suffix;
    if (retry?.modelFallback === false)
        return undefined;
    const slash = base.indexOf("/");
    const provider = base.slice(0, slash);
    const id = base.slice(slash + 1);
    const lane = subscriptionLane(provider);
    const chains = retry?.chains ?? {};
    const chain = chains[pin] ?? chains[base] ?? (lane ? chains[id + suffix] ?? chains[id] : undefined) ?? chains["*"];
    for (const raw of chain ?? []) {
        const next = split(raw.trim(), quota.available);
        const rungs = next.base.includes("/") ? [next.base] : servedBy(next.base, provider, quota.available);
        for (const rung of rungs) {
            const target = quota.preferred.get(rung) ?? rung;
            if (quota.available.has(target) && !quota.blocked.has(target))
                return target + next.suffix;
        }
    }
    return undefined;
}
function openView(registry) {
    const getAvailable = registry.getAvailable;
    const find = registry.find;
    const original = () => getAvailable.call(registry);
    const calls = new Map();
    const blocked = (key) => {
        for (const exclusions of calls.values())
            if (exclusions.has(key))
                return true;
        return false;
    };
    const filtered = () => original().filter((model) => !blocked(selector(model)));
    const lookup = (provider, id) => {
        if (blocked(`${provider}/${id}`))
            return undefined;
        return find.call(registry, provider, id);
    };
    registry.getAvailable = filtered;
    registry.find = lookup;
    return {
        original,
        start(id, exclusions) {
            calls.set(id, exclusions);
        },
        end(id) {
            if (!calls.delete(id) || calls.size)
                return;
            if (registry.getAvailable === filtered)
                registry.getAvailable = getAvailable;
            if (registry.find === lookup)
                registry.find = find;
            views.delete(registry);
        },
    };
}
const views = new WeakMap();
export function registerTaskRouting(pi, rt) {
    const sessions = new Map();
    const dispatch = (ctx, id) => sessions.get(ctx.sessionManager.getSessionId())?.get(id);
    pi.on("tool_call", async (event, ctx) => {
        if (event.toolName !== "task" || !isRecord(event.input))
            return;
        const { store, analytics } = rt.init(ctx).parts;
        const config = store.config();
        const now = Date.now();
        const registry = ctx.modelRegistry;
        const models = views.get(registry)?.original() ?? registry.getAvailable();
        const quota = taskQuota(models, {
            accounts: store.snapshot().accounts, config, now,
            capped: currentCapBreach(analytics, config.spendCap, now) !== undefined,
        }, registry.getAll());
        if (quota.blocked.size === 0)
            return;
        if (quota.available.size > 0 && models.every((model) => quota.blocked.has(selector(model)))) {
            return { block: true, reason: "Task quota: all available models are blocked. No child started." };
        }
        const input = event.input;
        const items = Array.isArray(input.tasks) ? input.tasks.filter(isRecord) : [input];
        const edits = new Map();
        let automatic = false;
        for (const item of items) {
            const owner = item.model === undefined ? input : item;
            if (typeof owner.model !== "string") {
                automatic = true;
                continue;
            }
            if (edits.has(owner))
                continue;
            const pin = await canonical(owner.model.trim(), registry, quota);
            if (!pin || !quota.blocked.has(split(pin, quota.available).base))
                continue;
            const next = replacement(pin, quota, ctx.sessionSettings?.getRetryFallbackSettings());
            if (!next)
                return { block: true, reason: `Task quota: ${pin} is unavailable and no eligible fallback remains. No child started.` };
            edits.set(owner, next);
        }
        if (ctx.signal?.aborted)
            return;
        for (const [owner, next] of edits)
            owner.model = next;
        if (!automatic)
            return;
        const id = event.toolCallId;
        const token = Symbol(id);
        const sessionId = ctx.sessionManager.getSessionId();
        dispatch(ctx, id)?.close();
        const calls = sessions.get(sessionId) ?? new Map();
        sessions.set(sessionId, calls);
        const signal = ctx.signal;
        const close = () => {
            signal?.removeEventListener("abort", close);
            views.get(registry)?.end(token);
            calls.delete(id);
            if (!calls.size)
                sessions.delete(sessionId);
        };
        calls.set(id, {
            close,
            start() {
                const view = views.get(registry) ?? openView(registry);
                views.set(registry, view);
                view.start(token, quota.blocked);
            },
        });
        signal?.addEventListener("abort", close, { once: true });
    }, { tools: ["task"] });
    pi.on("tool_call_ready", (event, ctx) => {
        if (event.toolName === "task")
            dispatch(ctx, event.toolCallId)?.start();
    });
    pi.on("tool_execution_update", (event, ctx) => {
        if (event.toolName !== "task" || !isRecord(event.args) || Array.isArray(event.args.tasks))
            return;
        const details = event.partialResult?.details;
        if (isRecord(details) && typeof details.task_id === "string" && details.task_id)
            dispatch(ctx, event.toolCallId)?.close();
    });
    pi.on("tool_result", (event, ctx) => dispatch(ctx, event.toolCallId)?.close(), { tools: ["task"] });
    pi.on("tool_execution_end", (event, ctx) => {
        if (event.toolName === "task")
            dispatch(ctx, event.toolCallId)?.close();
    });
    const closeSession = (_event, ctx) => {
        const calls = sessions.get(ctx.sessionManager.getSessionId());
        if (calls)
            for (const call of calls.values())
                call.close();
    };
    pi.on("agent_end", closeSession);
    pi.on("session_abort", closeSession);
    pi.on("session_shutdown", closeSession);
}
