import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const host = join(import.meta.dir, "..", ".host", "senpi", "dist", "core");
const { AuthStorage } = await import(join(host, "auth-storage.js"));
const { ModelRuntime } = await import(join(host, "model-runtime.js"));
const { pinCredentialAccount } = await import(join(host, "credential-accounts.js"));
const { CredentialSlotRepository } = await import(join(host, "credential-pool", "state-store.js"));
const { streamWithCredentialRotation } = await import(join(host, "credential-pool", "rotation-stream.js"));
const directories: string[] = [];
afterEach(() => {
	for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

test("regular Anthropic login appends API keys and native pin survives eligible fallback", async () => {
	// Given the real native runtime with isolated storage, never a real key.
	const storage = AuthStorage.inMemory();
	const runtime = await ModelRuntime.create({ credentials: storage, modelsPath: null, refreshOnCreate: false });
	const before = runtime.getModels("anthropic").map((model: { id: string }) => model.id);
	for (const key of ["fixture-first", "fixture-second"]) {
		await runtime.login("anthropic", "api_key", {
			signal: new AbortController().signal,
			prompt: async () => key,
		});
	}
	expect(storage.listSlots("anthropic").map((slot: { name: string }) => slot.name)).toEqual(["default", "login-2"]);
	expect(before.length).toBeGreaterThan(0);
	expect(runtime.getModels("anthropic").map((model: { id: string }) => model.id)).toEqual(before);
	const directory = mkdtempSync(join(tmpdir(), "omo-anthropic-api-accounts-"));
	directories.push(directory);
	const repository = new CredentialSlotRepository(join(directory, "pool.json"));
	await pinCredentialAccount(storage, "anthropic", "login-2", {}, repository);
	const credential = await storage.read("anthropic");
	const attempts: string[] = [];
	// When the pinned key fails before output, the actual native pool rotates.
	for await (const _event of streamWithCredentialRotation({
		sources: { providerId: "anthropic", credential, env: () => undefined, repository, now: () => 1_000 },
		affinityKey: "fixture-session",
		runAttempt: async function* (slot: { name: string }) {
			attempts.push(slot.name);
			if (slot.name === "login-2") throw new Error("401 Unauthorized: invalid API key");
		},
	})) {
		// Consume the native rotation without calling an API transport.
	}
	// Then both keys remain and the user's pin is preserved.
	expect(attempts).toEqual(["login-2", "default"]);
	expect((await storage.read("anthropic")).pinned).toBe("login-2");
});
