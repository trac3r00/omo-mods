import { readFileSync } from "node:fs";
import { join } from "node:path";
import { health } from "../../shared/health.js";
import { extensionDataDir } from "../../shared/paths.js";
import { detectTx, explicitSkills } from "./detect.js";
import { classifierPrompt, composeMessage, parseRoute, ruleRoute, THINKING } from "./route.js";
const CLASSIFY_TIMEOUT_MS = 8_000;
const FAST = /haiku|flash|mini|nano|lite|small|spark/i;
function readConfig(agentDir) {
    try {
        const raw = JSON.parse(readFileSync(join(extensionDataDir(agentDir), "tx.json"), "utf8"));
        return typeof raw === "object" && raw !== null ? raw : {};
    }
    catch {
        return {};
    }
}
/**
 * `tx.json` `model` ("provider/id") wins; otherwise a fast model on the session's own provider, then the session model.
 * Never another provider: that could move a subscription session onto a paid API.
 */
export function pickModel(ctx, configured) {
    const available = ctx.modelRegistry.getAvailable();
    if (configured) {
        const [provider, ...rest] = configured.split("/");
        const found = available.find((m) => m.provider === provider && m.id === rest.join("/"));
        if (found)
            return found;
    }
    return available.find((m) => m.provider === ctx.model?.provider && FAST.test(m.id)) ?? ctx.model;
}
const modelClassify = async (prompt, ctx, signal) => {
    const model = pickModel(ctx, readConfig(ctx.agentDir).model);
    if (!model)
        return undefined;
    const result = await ctx.modelRegistry.modelRuntime.completeSimple(model, {
        messages: [{ role: "user", content: [{ type: "text", text: prompt }], timestamp: 0 }],
    }, { signal, timeoutMs: CLASSIFY_TIMEOUT_MS, maxRetries: 0, maxTokens: 300, transport: "sse" });
    if (result.stopReason === "error" || result.stopReason === "aborted")
        return undefined;
    return result.content.filter((part) => part.type === "text").map((part) => part.text).join("");
};
export async function routeRequest(request, skills, classify) {
    const explicit = explicitSkills(request);
    const fallback = ruleRoute(request, skills);
    if (explicit.length > 0)
        return { ...fallback, skill: explicit[0], mode: null, reason: "skill named in the request", via: "explicit" };
    try {
        const raw = await classify(classifierPrompt(request, skills));
        return (raw && parseRoute(raw, skills)) || fallback;
    }
    catch {
        return fallback;
    }
}
export default function txModule(pi, _hub, classify = modelClassify) {
    let restore;
    pi.on("input", async (event, ctx) => {
        if (event.source !== "interactive" && event.source !== "rpc")
            return { action: "continue" };
        if (event.attribution === "agent" || event.text.startsWith("/"))
            return { action: "continue" };
        const match = detectTx(event.text);
        if (!match || !match.request)
            return { action: "continue" };
        const skills = pi.getCommands()
            .filter((c) => c.source === "skill")
            .map((c) => ({ name: c.name.replace(/^skill:/, ""), description: c.description ?? "" }));
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), CLASSIFY_TIMEOUT_MS + 1_000);
        const route = await routeRequest(match.request, skills, (prompt) => classify(prompt, ctx, controller.signal)).finally(() => clearTimeout(timer));
        const config = readConfig(ctx.agentDir);
        if (config.thinking !== false && !event.streamingBehavior) {
            const level = THINKING[route.tier];
            if (ctx.thinkingLevel !== level) {
                restore ??= ctx.thinkingLevel;
                pi.setThinkingLevel(level);
            }
        }
        ctx.ui.notify(`TX → ${route.skill ?? "no skill"}${route.mode ? ` ${route.mode}` : ""} · ${route.tier} · ${route.via}`, "info");
        return { action: "transform", text: composeMessage(match.request, route, explicitSkills(match.request)), images: event.images };
    });
    pi.on("agent_end", () => {
        if (restore === undefined)
            return;
        try {
            pi.setThinkingLevel(restore);
        }
        catch (error) {
            health.recordError("tx thinking restore", error);
        }
        restore = undefined;
    });
}
