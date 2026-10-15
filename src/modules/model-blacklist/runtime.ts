import type { ModelRegistry } from "@code-yeongyu/senpi";
import { posix } from "node:path";
import { blockedBy } from "./config.ts";

export interface BlockedModel {
	readonly model: string;
	readonly rule: string;
}

/**
 * Remove catalog entries, not credentials or transports. Both OmO's available
 * list and senpi's full-list retry expansion must see the same exclusion.
 * Changes last for this runtime; changing the policy requires a fresh process.
 */
export async function applyModelBlacklist(registry: ModelRegistry, patterns: readonly string[]): Promise<readonly BlockedModel[]> {
	if (patterns.length === 0) return [];
	const blocked = registry.getAll().flatMap((model) => {
		const id = `${model.provider}/${model.id}`;
		const rule = blockedBy(id, patterns);
		return rule === undefined ? [] : [{ model: id, rule }];
	});
	const providers = registry.modelRuntime.getProviders().filter((provider) => patterns.some((pattern) =>
		!pattern.startsWith("!") && posix.matchesGlob(provider.id, pattern.slice(0, pattern.indexOf("/")))));
	for (const provider of providers) {
		const allModels = provider.getAllModels?.bind(provider);
		const allowed = (model: { readonly provider: string; readonly id: string }): boolean =>
			blockedBy(`${model.provider}/${model.id}`, patterns) === undefined;
		await registry.modelRuntime.registerNativeProvider({
			...provider,
			getModels: () => provider.getModels().filter(allowed),
			stream: (model, context, options) => {
				if (!allowed(model)) throw new Error(`Model blacklist: ${model.provider}/${model.id} is blocked in this runtime`);
				return provider.stream(model, context, options);
			},
			streamSimple: (model, context, options) => {
				if (!allowed(model)) throw new Error(`Model blacklist: ${model.provider}/${model.id} is blocked in this runtime`);
				return provider.streamSimple(model, context, options);
			},
			...(allModels ? { getAllModels: () => allModels().filter(allowed) } : {}),
		}, { refresh: false });
	}
	const remaining = registry.getAll().filter((model) => blockedBy(`${model.provider}/${model.id}`, patterns) !== undefined);
	if (remaining.length > 0) {
		throw new Error(`Model blacklist: provider overrides retained blocked models: ${remaining.map((model) => `${model.provider}/${model.id}`).join(", ")}`);
	}
	return blocked.sort((left, right) => left.model.localeCompare(right.model));
}
