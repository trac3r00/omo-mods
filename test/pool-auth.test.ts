import { describe, expect, test } from "bun:test";
import { PoolAdapter, type RegistryLike } from "../src/modules/usage/pool.ts";

const credential = { type: "api_key", accounts: [{ name: "default", key: "key-a" }, { name: "login-2", displayName: "person@example.com", key: "key-b" }] };

function adapter(value: unknown, apiKey?: string): PoolAdapter {
	const runtime = {
		loadCredentialPool: async () => ({ repository: { mutateSlotState: async () => undefined }, rotation: { listRotationSlots: async () => [] } }),
		getAuth: async () => ({ apiKey: "cursor-access" }),
		credentials: { read: async () => value },
	};
	const registry = {
		modelRuntime: runtime,
		authStorage: { modify: async () => undefined, read: async () => value },
		getApiKeyForProvider: async () => apiKey,
	} as unknown as RegistryLike;
	const created = PoolAdapter.from(registry);
	if ("unavailable" in created) throw new Error(created.unavailable);
	return created;
}

describe("auth-storage provider credentials", () => {
	test("reads every Anthropic API account key and scrubs an email display name", async () => {
		expect(await adapter(credential).apiAccounts("anthropic")).toEqual([
			{ name: "default", label: "default", key: "key-a" },
			{ name: "login-2", label: "login-2", key: "key-b" },
		]);
	});

	test("reads a single gateway key that the model registry cannot resolve", async () => {
		expect(await adapter({ type: "api_key", key: "gateway-key" }).apiAccounts("opengateway")).toEqual([{ name: "default", label: "default", key: "gateway-key" }]);
	});

	test("falls back to the model registry only when auth storage has no key", async () => {
		expect(await adapter({ type: "api_key" }, "registry-key").apiAccounts("vercel-ai-gateway")).toEqual([{ name: "default", label: "default", key: "registry-key" }]);
		expect(await adapter({ type: "api_key" }).apiAccounts("openrouter")).toEqual([]);
	});

	test("a native OAuth provider resolves its refreshed access token", async () => {
		expect(await adapter(credential).oauthToken("cursor")).toBe("cursor-access");
	});
});
