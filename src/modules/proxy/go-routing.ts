import type { ExtensionContext } from "@code-yeongyu/senpi";
import { proxyAlive, readProxyState } from "./state.ts";

type Runtime = ExtensionContext["modelRegistry"]["modelRuntime"];
type RuntimeModel = Parameters<Runtime["stream"]>[0];
const installed = new WeakSet<Runtime>();
export const GO_PROXY_APIS = ["openai-completions", "openai-responses", "anthropic-messages", "google-generative-ai"] as const;

export function goProxyPath(api: string): string | undefined {
	switch (api) {
		case "openai-completions": return "/v1";
		case "openai-responses": return "/openai/v1";
		case "anthropic-messages": return "/anthropic";
		case "google-generative-ai": return "/google/v1beta";
		default: return undefined;
	}
}

/** Rewrite dispatch only: model metadata and native API implementations stay intact. */
export function installGoProxyRouting(runtime: Runtime, agentDir: string): void {
	if (installed.has(runtime)) return;
	const route = (model: RuntimeModel): RuntimeModel => {
		if (model.provider !== "opencode-go") return model;
		const path = goProxyPath(model.api);
		if (!path) return model;
		const state = readProxyState(agentDir, "opencode-go");
		if (!state || !proxyAlive(state)) return model;
		// An older running gateway only understands the original completions endpoint.
		if (model.api !== "openai-completions" && !state.protocols?.includes(model.api)) return model;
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
