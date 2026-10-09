import type { AnthropicPolicy } from "./config.ts";
import type { NativeAnthropic } from "./native.ts";

type JsonObject = Record<string, unknown>;
type CatalogModel = NativeAnthropic["catalog"][number];

function isObject(value: unknown): value is JsonObject {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function modelRecord(model: CatalogModel): JsonObject {
	return structuredClone(model) as unknown as JsonObject;
}

export function anthropicModelCost(model: CatalogModel, existing: unknown, firstParty: boolean): CatalogModel["cost"] {
	if (!isObject(existing) || !isObject(existing.cost)) return model.cost;
	const cost = existing.cost;
	if (typeof cost.input !== "number" || typeof cost.output !== "number" || typeof cost.cacheRead !== "number" || typeof cost.cacheWrite !== "number") return model.cost;
	const prior = existing.omoModsCatalogCost;
	if (firstParty && isObject(prior) && ["input", "output", "cacheRead", "cacheWrite"].every((key) => cost[key] === prior[key])) return model.cost;
	return { input: cost.input, output: cost.output, cacheRead: cost.cacheRead, cacheWrite: cost.cacheWrite };
}

function buildAnthropicModelMetadata(
	model: CatalogModel,
	policy: Pick<AnthropicPolicy, "keyEnv" | "baseUrl" | "cacheRetention" | "serviceTier">,
	existing: unknown = {},
): JsonObject {
	const record = modelRecord(model);
	const compat = isObject(record.compat) ? record.compat : {};
	const existingMetadata = isObject(existing) ? existing : {};
	const existingCompat = isObject(existingMetadata.compat) ? existingMetadata.compat : {};
	const firstParty = policy.baseUrl === "https://api.anthropic.com";
	const cleanCompat: JsonObject = {
		...existingCompat,
		...compat,
		allowedFallbackModels: [],
		supportsToolReferences: firstParty && compat.supportsToolReferences === true,
	};
	if (!firstParty) {
		for (const key of Object.keys(cleanCompat)) {
			if (/beta|deferred|mid.?convo|server.?fallback/i.test(key)) delete cleanCompat[key];
		}
		Object.assign(cleanCompat, {
			supportsAnthropicBetas: false,
			supportsDeferredTools: false,
			supportsMidConvoEffort: false,
			supportsMidConvoSystemMessages: false,
			supportsMidConvoToolChanges: false,
		});
	}
	const extraBody = {
		...(isObject(record.extraBody) ? record.extraBody : {}),
		...(isObject(existingMetadata.extraBody) ? existingMetadata.extraBody : {}),
		service_tier: policy.serviceTier,
	};
	const { provider: _provider, ...existingFields } = existingMetadata;
	const { provider: _catalogProvider, ...catalogMetadata } = record;
	return {
		...existingFields,
		...catalogMetadata,
		id: model.id,
		name: model.name,
		api: "anthropic-messages",
		baseUrl: policy.baseUrl,
		apiKey: `$${policy.keyEnv}`,
		cost: anthropicModelCost(model, existing, policy.baseUrl === "https://api.anthropic.com"),
		omoModsCatalogCost: { ...model.cost },
		cacheRetention: policy.cacheRetention,
		extraBody,
		compat: cleanCompat,
	};
}

export function anthropicModelMetadata(
	model: CatalogModel,
	policy: Pick<AnthropicPolicy, "keyEnv" | "baseUrl" | "cacheRetention" | "serviceTier">,
	existing?: unknown,
): CatalogModel {
	return buildAnthropicModelMetadata(model, policy, existing) as unknown as CatalogModel;
}
