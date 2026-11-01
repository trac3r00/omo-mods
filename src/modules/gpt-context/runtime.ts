import type { ModelRegistry } from "@code-yeongyu/senpi";
import type { Api, Model, Provider } from "@earendil-works/pi-ai";

// OpenAI API model cards, checked 2026-10-18:
// https://developers.openai.com/api/docs/models/gpt-5.4
// https://developers.openai.com/api/docs/models/gpt-5.5
// https://developers.openai.com/api/docs/models/compare
// Do not infer subscription, gateway, Cursor, or future-model capacity from these.
const LARGE_CONTEXT_MODELS = new Set([
	"gpt-5.4", "gpt-5.4-pro", "gpt-5.5", "gpt-5.5-pro",
	"gpt-5.4-2026-03-05", "gpt-5.5-2026-04-23",
	"gpt-5.6-sol", "gpt-5.6-luna", "gpt-5.6-terra",
	"gpt-6-astra", "gpt-6-sol", "gpt-6-luna", "gpt-6.1-sol",
]);

export function withGptContext<TApi extends Api>(model: Model<TApi>): Model<TApi> {
	if (model.provider !== "openai" || model.api !== "openai-responses" ||
		!/^https:\/\/api\.openai\.com\/v1\/?$/.test(model.baseUrl)) return model;
	const upstream = model.upstreamModelId ?? model.id.replace(/-(?:fast|ultrafast)$/, "");
	if (!LARGE_CONTEXT_MODELS.has(upstream)) return model;
	// Match the host's openai-input-cap convention: 1.05M total minus 128K
	// maximum output is 922K usable input, not a fictitious 1M input allowance.
	return model.contextWindow < 922_000 ? { ...model, contextWindow: 922_000 } : model;
}

const wrappedProviders = new WeakSet<Provider>();

/** Apply to the catalog and both real transport entrypoints, including stale models. */
export async function applyGptContext(registry: ModelRegistry): Promise<void> {
	const provider = registry.modelRuntime.getProvider("openai");
	if (!provider || wrappedProviders.has(provider)) return;
	const allModels = provider.getAllModels?.bind(provider);
	const wrapped = {
		...provider,
		getModels: () => provider.getModels().map(withGptContext),
		stream: (model, context, options) => provider.stream(withGptContext(model), context, options),
		streamSimple: (model, context, options) => provider.streamSimple(withGptContext(model), context, options),
		...(allModels ? {
			getAllModels: () => allModels().map((model) =>
				model.type === undefined || model.type === "chat" ? withGptContext(model) : model),
		} : {}),
	} satisfies typeof provider;
	await registry.modelRuntime.registerNativeProvider(wrapped, { refresh: false });
	wrappedProviders.add(wrapped);
}
