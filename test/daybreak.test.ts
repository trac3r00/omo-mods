import { expect, test } from "bun:test";
import { zstdDecompressSync } from "node:zlib";
import { AuthStorage } from "../.host/senpi/dist/core/auth-storage.js";
import { ModelRegistry } from "../.host/senpi/dist/core/model-registry.js";
import { applyDaybreak } from "../src/modules/daybreak/runtime.ts";

const aliases = ["gpt-daybreak-blue-latest", "gpt-daybreak-red-latest"] as const;
const providers = ["openai", "chatgpt-subscription"] as const;
const jwt = `e30.${Buffer.from(JSON.stringify({
	"https://api.openai.com/auth": { chatgpt_account_id: "daybreak-fixture" },
})).toString("base64url")}.signature`;

function registry(): ModelRegistry {
	return ModelRegistry.inMemory(AuthStorage.inMemory({
		openai: { type: "api_key", key: "fixture-openai" },
		"chatgpt-subscription": { type: "oauth", access: jwt, refresh: "fixture", expires: 4_102_444_800_000 },
	}));
}

test("Daybreak aliases survive refresh without duplicating or replacing native metadata", async () => {
	// Given
	const models = registry();
	const original = models.find("openai", aliases[0]);
	const images = models.getModelsOfType("image", "openai");
	await applyDaybreak(models);
	const provider = models.getProvider("chatgpt-subscription");
	// When
	await applyDaybreak(models);
	await models.refresh({ allowNetwork: false });
	// Then
	for (const providerId of providers) {
		for (const id of aliases) {
			expect(models.getAvailable().filter((model) => model.provider === providerId && model.id === id)).toHaveLength(1);
		}
	}
	expect(models.find("openai", aliases[0])).toEqual(original);
	expect(models.getModelsOfType("image", "openai")).toEqual(images);
	expect(models.getProvider("chatgpt-subscription")).toBe(provider);
});

test("older catalogs gain both aliases without credentials making them available", async () => {
	// Given: native transports with catalogs predating Daybreak.
	const models = ModelRegistry.inMemory(AuthStorage.inMemory());
	for (const id of providers) {
		const provider = models.getProvider(id);
		if (!provider) throw new Error(`Missing native provider ${id}`);
		const keep = (model: { id: string }): boolean => !model.id.startsWith("gpt-daybreak-");
		await models.modelRuntime.registerNativeProvider({
			...provider,
			getModels: () => provider.getModels().filter(keep),
			getAllModels: () => (provider.getAllModels?.() ?? provider.getModels()).filter(keep),
		}, { refresh: false });
	}
	// When
	await applyDaybreak(models);
	await models.refresh({ allowNetwork: false });
	// Then
	for (const provider of providers) {
		for (const id of aliases) {
			expect(models.find(provider, id)).toBeDefined();
		}
	}
	expect(models.getAvailable().filter((model) => model.id.startsWith("gpt-daybreak-"))).toEqual([]);
});

for (const provider of providers) {
	for (const id of aliases) {
		for (const status of [200, 403]) {
			test.each(["stream", "streamSimple"] as const)(`${provider}/${id} %s preserves auth and program with HTTP ${status}`, async (method) => {
				// Given: real host registry, auth resolution and native serialization.
				const models = registry();
				await applyDaybreak(models);
				const model = models.find(provider, id);
				if (!model) throw new Error(`Missing Daybreak model ${provider}/${id}`);
				let captured: unknown;
				let url: string | undefined;
				let headers: Headers | undefined;
				const fetch = Object.assign(async (input: RequestInfo | URL, init?: RequestInit) => {
					url = String(input);
					headers = new Headers(init?.headers);
					const bytes = Buffer.from(await new Response(init?.body).arrayBuffer());
					captured = JSON.parse((headers.get("content-encoding") === "zstd" ? zstdDecompressSync(bytes) : bytes).toString());
					return new Response(status === 403 ? '{"error":{"message":"Daybreak access not enabled"}}'
						: 'event: response.completed\ndata: {"type":"response.completed","response":{"status":"completed","output":[],"usage":{"input_tokens":1,"output_tokens":0,"total_tokens":1}}}\n\n', {
						status, headers: { "content-type": status === 403 ? "application/json" : "text/event-stream" },
					});
				}, { preconnect: globalThis.fetch.preconnect });
				// When
				const result = await models[method](model, {
					messages: [{ role: "user", content: "Explain patch validation.", timestamp: 0 }],
				}, { fetch, transport: "sse", maxRetries: 0, extraBody: { metadata: { fixture: "daybreak" } } }).result();
				// Then: no fallback to a different provider/model after an entitlement rejection.
				if (captured === undefined) throw new Error(`Native request did not reach HTTP: ${result.errorMessage}`);
				expect(captured).toMatchObject({
					model: id, access_programs: { cyber: id === aliases[0] ? "daybreak_blue" : "daybreak_red" },
					metadata: { fixture: "daybreak" },
				});
				expect(url).toBe(provider === "openai"
					? "https://api.openai.com/v1/responses" : "https://chatgpt.com/backend-api/codex/responses");
				expect(headers?.get("authorization")).toBe(`Bearer ${provider === "openai" ? "fixture-openai" : jwt}`);
				if (provider === "chatgpt-subscription") expect(headers?.get("chatgpt-account-id")).toBe("daybreak-fixture");
				expect(result.stopReason).toBe(status === 403 ? "error" : "stop");
				if (status === 403) expect(result.errorMessage).toContain("Daybreak access not enabled");
			});
		}
	}
}

test("ordinary models preserve their requested safeguards mode", async () => {
	// Given
	const models = registry();
	await applyDaybreak(models);
	const model = models.find("openai", "gpt-5.5");
	if (!model) throw new Error("Missing ordinary model fixture");
	let captured: unknown;
	const fetch = Object.assign(async (_input: RequestInfo | URL, init?: RequestInit) => {
		captured = JSON.parse(String(init?.body));
		return new Response('{"error":{"message":"capture-only"}}', {
			status: 400, headers: { "content-type": "application/json" },
		});
	}, { preconnect: globalThis.fetch.preconnect });
	// When
	await models.streamSimple(model, {
		messages: [{ role: "user", content: "test", timestamp: 0 }],
	}, { fetch, transport: "sse", maxRetries: 0, extraBody: { access_programs: { cyber: "standard" } } }).result();
	// Then
	expect(captured).toMatchObject({ model: "gpt-5.5", access_programs: { cyber: "standard" } });
});
