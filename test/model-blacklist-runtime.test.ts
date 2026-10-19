import { expect, test } from "bun:test";
import { AuthStorage } from "../.host/senpi/dist/core/auth-storage.js";
import { ModelRegistry } from "../.host/senpi/dist/core/model-registry.js";
import { canonicalizeFallbackChains } from "../.host/senpi/dist/core/retry-fallback/chains.js";
import { applyModelBlacklist } from "../src/modules/model-blacklist/runtime.ts";

const rules = ["opencode-go/*", "!opencode-go/deepseek-*", "!opencode-go/glm-5.3-flash"];

function registry(): ModelRegistry {
	// Only synthetic, in-memory authentication; no user files or network calls.
	return ModelRegistry.inMemory(AuthStorage.inMemory({
		"opencode-go": { type: "api_key", key: "blacklist-test-not-a-real-key" },
	}));
}

test("catalog filtering removes costly Go models while preserving exception models", async () => {
	// Given
	const models = registry();
	expect(models.find("opencode-go", "mimo-v2.6-pro")).toBeDefined();
	const original = models.getProvider("opencode-go");
	const availableBefore = models.getAvailable().map((model) => `${model.provider}/${model.id}`);
	expect(availableBefore).toContain("opencode-go/mimo-v2.6-pro");
	// When
	const blocked = await applyModelBlacklist(models, rules);
	// Then
	expect(blocked).toContainEqual({ model: "opencode-go/mimo-v2.6-pro", rule: "opencode-go/*" });
	expect(models.find("opencode-go", "mimo-v2.6-pro")).toBeUndefined();
	expect(models.getAll().some((model) => model.provider === "opencode-go" && model.id === "mimo-v2.6-pro")).toBe(false);
	expect(models.getAvailable().some((model) => model.provider === "opencode-go" && model.id === "mimo-v2.6-pro")).toBe(false);
	expect(models.find("opencode-go", "deepseek-v4.1-flash")).toBeDefined();
	expect(models.find("opencode-go", "deepseek-v4-pro")).toBeDefined();
	expect(models.find("opencode-go", "glm-5.3-flash")).toBeDefined();
	expect(models.getProvider("opencode-go")?.streamSimple).not.toBe(original?.streamSimple);
});

for (const method of ["stream", "streamSimple"] as const) {
	test(`${method} rejects stale blocked models before dispatch and permits exceptions`, async () => {
		const models = registry();
		const provider = models.getProvider("opencode-go")!;
		const stale = models.find("opencode-go", "mimo-v2.6-pro")!;
		const allowed = models.find("opencode-go", "deepseek-v4.1-flash")!;
		let requests = 0;
		const transport = () => {
			requests++;
			throw new Error("synthetic allowed dispatch");
		};
		await models.modelRuntime.registerNativeProvider({
			...provider, stream: transport, streamSimple: transport,
		}, { refresh: false });
		await applyModelBlacklist(models, rules);
		const blockedResult = await models.modelRuntime[method](stale, { messages: [] }).result();
		expect(blockedResult.errorMessage).toContain("is blocked in this runtime");
		expect(requests).toBe(0);
		const allowedResult = await models.modelRuntime[method](allowed, { messages: [] }).result();
		expect(allowedResult.errorMessage).toContain("synthetic allowed dispatch");
		expect(requests).toBe(1);
	});
}

test("real retry canonicalization excludes blocked exact and family candidates", async () => {
	// Given
	const models = registry();
	const chains = {
		"opencode-go/deepseek-v4.1-flash": ["opencode-go/mimo-v2.6-pro", "opencode-go/glm-5.3-flash"],
		"opencode-go/deepseek-v4-pro": ["mimo-v2.6-pro", "opencode-go/glm-5.3-flash"],
	};
	const before = canonicalizeFallbackChains(chains, models);
	expect(before["opencode-go/deepseek-v4.1-flash"]).toContain("opencode-go/mimo-v2.6-pro");
	// When
	await applyModelBlacklist(models, rules);
	const after = canonicalizeFallbackChains(chains, models);
	// Then
	expect(after["opencode-go/deepseek-v4.1-flash"]).toEqual(["opencode-go/glm-5.3-flash"]);
	expect(after["opencode-go/deepseek-v4-pro"]).not.toContain("opencode-go/mimo-v2.6-pro");
});

test("empty policy preserves the complete catalog and retry chain order", async () => {
	// Given
	const models = registry();
	const all = models.getAll();
	const available = models.getAvailable();
	const provider = models.getProvider("opencode-go");
	const chains = { "opencode-go/deepseek-v4.1-flash": ["opencode-go/mimo-v2.6-pro", "opencode-go/glm-5.3-flash"] };
	const before = canonicalizeFallbackChains(chains, models);
	// When
	const blocked = await applyModelBlacklist(models, []);
	// Then
	expect(blocked).toEqual([]);
	expect(models.getAll()).toEqual(all);
	expect(models.getAvailable()).toEqual(available);
	expect(models.getProvider("opencode-go")).toBe(provider);
	expect(canonicalizeFallbackChains(chains, models)).toEqual(before);
});

test("fresh empty-policy registry restores models removed in another runtime", async () => {
	// Given
	const filtered = registry();
	await applyModelBlacklist(filtered, rules);
	// When
	const fresh = registry();
	await applyModelBlacklist(fresh, []);
	// Then
	expect(fresh.find("opencode-go", "mimo-v2.6-pro")).toBeDefined();
	expect(filtered.find("opencode-go", "mimo-v2.6-pro")).toBeUndefined();
});

test("offline catalog refresh cannot reintroduce blocked entries", async () => {
	// Given
	const models = registry();
	await applyModelBlacklist(models, rules);
	// When
	await models.refresh({ allowNetwork: false });
	// Then
	expect(models.find("opencode-go", "mimo-v2.6-pro")).toBeUndefined();
	expect(models.getAvailable().some((model) => model.provider === "opencode-go" && model.id === "mimo-v2.6-pro")).toBe(false);
	expect(models.find("opencode-go", "deepseek-v4.1-flash")).toBeDefined();
});

test("a matching provider filters a blocked model first discovered after startup", async () => {
	// Given
	const models = registry();
	const provider = models.getProvider("opencode-go");
	const target = models.find("opencode-go", "mimo-v2.6-pro");
	if (!provider || !target) throw new Error("Go fixture provider or model missing");
	let catalog = provider.getModels().filter((model) => model.id !== target.id);
	await models.modelRuntime.registerNativeProvider({
		...provider, getModels: () => catalog, getAllModels: () => catalog,
	}, { refresh: false });
	await applyModelBlacklist(models, ["opencode-go/mimo-v2.6-pro"]);
	// When
	catalog = [...catalog, target];
	await models.refresh({ allowNetwork: false });
	// Then
	expect(models.find("opencode-go", "mimo-v2.6-pro")).toBeUndefined();
	expect(models.find("opencode-go", "deepseek-v4.1-flash")).toBeDefined();
});
