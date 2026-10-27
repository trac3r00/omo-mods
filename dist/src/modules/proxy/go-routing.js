import { proxyAlive, readProxyState } from "./state.js";
const installed = new WeakSet();
export const GO_PROXY_APIS = ["openai-completions", "openai-responses", "anthropic-messages", "google-generative-ai"];
export function goProxyPath(api) {
    switch (api) {
        case "openai-completions": return "/v1";
        case "openai-responses": return "/openai/v1";
        case "anthropic-messages": return "/anthropic";
        case "google-generative-ai": return "/google/v1beta";
        default: return undefined;
    }
}
/** Rewrite dispatch only: model metadata and native API implementations stay intact. */
export function installGoProxyRouting(runtime, agentDir) {
    if (installed.has(runtime))
        return;
    const route = (model) => {
        if (model.provider !== "opencode-go")
            return model;
        const path = goProxyPath(model.api);
        if (!path)
            return model;
        const state = readProxyState(agentDir, "opencode-go");
        if (!state || !proxyAlive(state))
            return model;
        // An older running gateway only understands the original completions endpoint.
        if (model.api !== "openai-completions" && !state.protocols?.includes(model.api))
            return model;
        return { ...model, baseUrl: `${state.url}${path}` };
    };
    const originalSimple = runtime.streamSimple.bind(runtime);
    runtime.streamSimple = (model, context, options) => originalSimple(route(model), context, options);
    const original = runtime.stream.bind(runtime);
    runtime.stream = (model, context, options) => {
        const routed = route(model);
        return original(routed, context, routed === model ? options : Object.assign({}, options, {
            headers: { ...options?.headers, "x-omo-go-timeout-profile": "auxiliary" },
        }));
    };
    installed.add(runtime);
}
