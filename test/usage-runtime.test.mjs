import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { UsageRuntime } from "../src/modules/usage/runtime.ts";
import { AuthStorage } from "../.host/senpi/dist/core/auth-storage.js";
import { ModelRuntime } from "../.host/senpi/dist/core/model-runtime.js";
import { streamWithCredentialRotation } from "../.host/senpi/dist/core/credential-pool/rotation-stream.js";

function nativeIdentity(dir) {
	const token = (account) => `eyJhbGciOiJub25lIn0.${Buffer.from(JSON.stringify({
		"https://api.openai.com/auth": { chatgpt_account_id: account },
	})).toString("base64url")}.signature`;
	const authStorage = AuthStorage.inMemory({
		"chatgpt-subscription": {
			type: "oauth", pinned: "default",
			accounts: ["default", "login-2"].map((name) => ({
				name, access: token(name), refresh: `synthetic-${name}`, expires: 9e12,
			})),
		},
	});
	const modelRuntime = ModelRuntime.createSync({ credentials: authStorage, modelsPath: null, agentDir: dir, allowModelNetwork: false });
	const context = (id) => ({
		agentDir: dir, modelRegistry: { modelRuntime, authStorage },
		sessionManager: { getSessionId: () => id },
	});
	return { modelRuntime, context };
}

test("resolved native requests identify the selected Codex slot independently of the pin", async () => {
	const dir = mkdtempSync(join(tmpdir(), "omo-native-identity-"));
	try {
		const { modelRuntime, context } = nativeIdentity(dir);
		const runtime = new UsageRuntime();
		runtime.init(context("session-a"));
		await runtime.refreshIdentity();
		expect(runtime.dashboard().providers[0]?.lastUsed).toBeUndefined();
		const model = modelRuntime.getModels("chatgpt-subscription")[0];
		expect(model).toBeDefined();

		const payload = { messages: [] };
		const replacement = { messages: [], observed: true };
		const prepared = await modelRuntime.prepareRequest(model, {
			sessionId: "session-a", onPayload: async (received) => {
				expect(received).toBe(payload);
				await runtime.refreshIdentity();
				return replacement;
			},
		}, { slotName: "login-2" });
		await runtime.refreshIdentity();
		expect(runtime.dashboard().providers[0]?.lastUsed).toBeUndefined();
		expect(await prepared.options.onPayload(payload, model)).toBe(replacement);

		expect(runtime.dashboard().providers[0]).toMatchObject({ lastUsed: "login-2", pin: "default" });
		expect(runtime.dashboard().providers[0]?.accounts.find((account) => account.account === "login-2")?.active).toBe(true);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("quota token reads do not create a last-used account", async () => {
	const dir = mkdtempSync(join(tmpdir(), "omo-identity-quota-read-"));
	try {
		const { context } = nativeIdentity(dir);
		const runtime = new UsageRuntime();
		runtime.init(context("session-a"));

		expect(await runtime.ready().engine.pool.token("chatgpt-subscription", "login-2")).toBeString();
		await runtime.refreshIdentity();

		expect(runtime.dashboard().providers[0]?.lastUsed).toBeUndefined();
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("overlapping requests sharing a native runtime retain their own session account", async () => {
	const dir = mkdtempSync(join(tmpdir(), "omo-identity-sessions-"));
	try {
		const { modelRuntime, context } = nativeIdentity(dir);
		const first = new UsageRuntime();
		const second = new UsageRuntime();
		first.init(context("session-a"));
		second.init(context("session-b"));
		const model = modelRuntime.getModels("chatgpt-subscription")[0];
		const a = await modelRuntime.prepareRequest(model, { sessionId: "session-a", onPayload: () => undefined }, { slotName: "login-2" });
		const b = await modelRuntime.prepareRequest(model, { sessionId: "session-b", onPayload: () => undefined }, { slotName: "default" });

		await Promise.all([b.options.onPayload({}, model), a.options.onPayload({}, model)]);
		await Promise.all([first.refreshIdentity(), second.refreshIdentity()]);

		expect(first.dashboard().providers[0]?.lastUsed).toBe("login-2");
		expect(second.dashboard().providers[0]?.lastUsed).toBe("default");
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("native quota failover updates the request account while preserving the provider pin", async () => {
	const dir = mkdtempSync(join(tmpdir(), "omo-identity-failover-"));
	try {
		const { modelRuntime, context } = nativeIdentity(dir);
		const runtime = new UsageRuntime();
		runtime.init(context("session-a"));
		const model = modelRuntime.getModels("chatgpt-subscription")[0];
		const sources = await modelRuntime.credentialRotationSources(model, { sessionId: "session-a" });
		sources.getCodexUsage = async () => ({ rate_limit: { allowed: true, limit_reached: false, primary_window: { used_percent: 0 } } });
		const selected = [];

		for await (const _event of streamWithCredentialRotation({
			sources, affinityKey: "session-a",
			runAttempt: async function* (slot) {
				const prepared = await modelRuntime.prepareRequest(model, {
					sessionId: "session-a", onPayload: async () => { await runtime.refreshIdentity(); },
				}, { slotName: slot.name });
				await prepared.options.onPayload({}, model);
				selected.push(runtime.dashboard().providers[0]?.lastUsed);
				if (slot.name === "default") throw Object.assign(new Error("quota exceeded"), { status: 429 });
				yield { type: "done", reason: "stop", message: { role: "assistant", content: [] } };
			},
		})) {}

		expect(selected).toEqual(["default", "login-2"]);
		expect(runtime.dashboard().providers[0]).toMatchObject({ lastUsed: "login-2", pin: "default" });
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("an account read from the previous session cannot overwrite the current session", async () => {
	const dir = mkdtempSync(join(tmpdir(), "omo-identity-race-"));
	const started = Promise.withResolvers();
	const release = Promise.withResolvers();
	let reads = 0;
	const credential = { type: "oauth", accounts: [{ name: "old-active" }, { name: "new-active" }] };
	const native = {
		credentialSelectionState: new Map([
			["chatgpt-subscription\0old", "old-active"],
			["chatgpt-subscription\0new", "new-active"],
		]),
		credentials: { read: async (provider) => {
			if (provider !== "chatgpt-subscription") return undefined;
			if (reads++ === 0) { started.resolve(); await release.promise; }
			return credential;
		} },
		getAuth: async () => undefined,
		loadCredentialPool: async () => ({
			repository: { mutateSlotState: async () => undefined },
			rotation: { listRotationSlots: async (source) => (source.credential?.accounts ?? []).map(({ name }) => ({ name, lane: "stored" })) },
		}),
	};
	const registry = { modelRuntime: native, authStorage: { modify: async () => undefined, read: async () => undefined } };
	const context = (id) => ({ agentDir: dir, modelRegistry: registry, sessionManager: { getSessionId: () => id } });
	const runtime = new UsageRuntime();
	try {
		runtime.init(context("old"));
		expect(runtime.ready().engine.pool).toBeDefined();
		const oldRead = runtime.refreshIdentity();
		await started.promise;
		runtime.init(context("new"));
		await runtime.refreshIdentity();
		release.resolve();
		expect(await oldRead).toBe(false);
		expect(runtime.dashboard().providers[0]?.lastUsed).toBe("new-active");
	} finally {
		release.resolve();
		rmSync(dir, { recursive: true, force: true });
	}
}, 5000);
