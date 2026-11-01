import type { ModelRegistry } from "@code-yeongyu/senpi";
import type { AnyModel, Api, Model, Provider, StreamOptions } from "@earendil-works/pi-ai";

// Stable aliases and prices: OpenAI Daybreak model cards, checked 2026-10-19.
// Subscription input capacity is deliberately not inferred from API model cards.
const DAYBREAK = [
	{ id: "gpt-daybreak-blue-latest", name: "Daybreak Blue", program: "daybreak_blue", contextWindow: 922_000,
		cost: { input: 4, output: 20, cacheRead: 0.4, cacheWrite: 5 } },
	{ id: "gpt-daybreak-red-latest", name: "Daybreak Red", program: "daybreak_red", contextWindow: 272_000,
		cost: { input: 12.5, output: 75, cacheRead: 1.25, cacheWrite: 15.625 } },
] as const;

function addModels<T extends AnyModel>(models: readonly T[], provider: Provider): (T | Model<Api>)[] {
	const subscription = provider.id === "chatgpt-subscription";
	return [
		...models,
		...DAYBREAK.filter(({ id }) => !models.some((model) =>
			model.id === id && (model.type === undefined || model.type === "chat"))).map((entry): Model<Api> => ({
			id: entry.id, name: entry.name, provider: provider.id,
			api: subscription ? "openai-codex-responses" : "openai-responses",
			baseUrl: provider.baseUrl ?? (subscription ? "https://chatgpt.com/backend-api" : "https://api.openai.com/v1"),
			reasoning: true, input: ["text", "image"],
			contextWindow: subscription ? 272_000 : entry.contextWindow, maxTokens: 128_000,
			cost: { ...entry.cost },
		})),
	];
}

function daybreakOptions(model: Model<Api>, options: StreamOptions | undefined): StreamOptions["extraBody"] {
	const entry = DAYBREAK.find(({ id }) => id === model.id);
	return entry ? { ...options?.extraBody, access_programs: { cyber: entry.program } } : options?.extraBody;
}

const wrappedProvider = Symbol("omo-mods.daybreak");

export function withDaybreak(provider: Provider): Provider {
	if (wrappedProvider in provider) return provider;
	const allModels = provider.getAllModels?.bind(provider);
	const wrapped = {
		...provider,
		[wrappedProvider]: true,
		getModels: () => addModels(provider.getModels(), provider),
		getAllModels: () => addModels(allModels?.() ?? provider.getModels(), provider),
		stream: (model, context, options) => provider.stream<Api>(model, context, { ...options, extraBody: daybreakOptions(model, options) }),
		streamSimple: (model, context, options) => provider.streamSimple(model, context, { ...options, extraBody: daybreakOptions(model, options) }),
	} satisfies Provider & { [wrappedProvider]: boolean };
	return wrapped;
}

/** Keep native credentials and transports; the server remains the entitlement authority. */
export async function applyDaybreak(registry: ModelRegistry): Promise<void> {
	for (const id of ["openai", "chatgpt-subscription"]) {
		const provider = registry.modelRuntime.getProvider(id);
		if (!provider || wrappedProvider in provider) continue;
		await registry.modelRuntime.registerNativeProvider(withDaybreak(provider), { refresh: false });
	}
}
