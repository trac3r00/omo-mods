import { expect, test } from "bun:test";
import { join } from "node:path";
import { readClaudeCliToken } from "../src/modules/usage/claude-cli-token.ts";
import { PoolAdapter } from "../src/modules/usage/pool.ts";

const NOW = 1_800_000_000_000;
const DIR_ID = "0123456789abcdef0123456789abcdef";
const ACCOUNT_DIR = join("/fixture/agent/anthropic-subscription-claude", DIR_ID);
const credential = (expiresAt = NOW + 60_001) => JSON.stringify({
	claudeAiOauth: { accessToken: "fixture-access", refreshToken: "never-return-refresh", expiresAt, scopes: ["user:profile"] },
});

test("Claude CLI reads the account-specific keychain service without consulting a fallback credential", async () => {
	const token = await readClaudeCliToken(`/fixture/agent/anthropic-subscription-claude/${DIR_ID}`, {
		platform: "darwin", now: () => NOW,
		keychain: async (service) => service === "Claude Code-credentials-a4ef7529" ? credential() : undefined,
		file: async () => { throw new Error("keychain account must not read another credential"); },
	});
	expect(token).toBe("fixture-access");
});

test.each(["linux", "darwin"])("Claude CLI reads its credentials file when the %s keychain is unavailable", async (platform) => {
	const token = await readClaudeCliToken(ACCOUNT_DIR, {
		platform, now: () => NOW,
		keychain: async () => {
			if (platform !== "darwin") throw new Error("non-macOS must not use the keychain");
			return undefined;
		},
		file: async (path) => path === join(ACCOUNT_DIR, ".credentials.json") ? credential() : undefined,
	});
	expect(token).toBe("fixture-access");
});

test.each([NOW - 1, NOW + 59_999, NOW + 60_000])("Claude CLI rejects tokens expiring at %s without refreshing", async (expiresAt) => {
	await expect(readClaudeCliToken(ACCOUNT_DIR, {
		platform: "darwin", now: () => NOW,
		keychain: async () => credential(expiresAt),
		file: async () => { throw new Error("expired keychain credentials must not fall back"); },
	})).rejects.toThrow("Claude login token expired; OmO refreshes it on its next request");
});

test.each([
	'{"claudeAiOauth": "private-credential-material", invalid',
	JSON.stringify({ claudeAiOauth: { accessToken: "private-credential-material" } }),
])("Claude CLI malformed credentials produce sanitized errors", async (stored) => {
	try {
		await readClaudeCliToken(ACCOUNT_DIR, {
			platform: "linux", now: () => NOW, keychain: async () => undefined, file: async () => stored,
		});
		throw new Error("expected malformed credentials to be rejected");
	} catch (error) {
		expect(error).toBeInstanceOf(Error);
		expect(String(error)).toMatch(/Could not parse Claude login credentials|Claude login credentials are missing/);
		expect(String(error)).not.toContain("private-credential-material");
	}
});

test("pool resolves Claude CLI accounts relative to auth storage and preserves legacy access accounts", async () => {
	const accounts = [
		{ name: "default", store: "claude-cli", dirId: DIR_ID },
		{ name: "legacy", access: "legacy-access" },
		{ name: "invalid", store: "claude-cli", dirId: "../escape", access: "must-not-use" },
	];
	const pool = PoolAdapter.from({
		modelRuntime: {
			loadCredentialPool: async () => ({}), getAuth: async () => ({}),
			credentials: { read: async () => ({ accounts }) },
		},
		authStorage: {
			getStoragePath: () => "/fixture/agent/auth.json",
			read: async () => ({ accounts }),
			modify: async () => { throw new Error("quota reads must not modify auth"); },
		},
	}, async (path) => path === ACCOUNT_DIR ? "cli-access" : undefined);
	if ("unavailable" in pool) throw new Error(pool.unavailable);
	expect(await pool.token("anthropic-subscription", "default")).toBe("cli-access");
	expect(await pool.token("anthropic-subscription", "legacy")).toBe("legacy-access");
	await expect(pool.token("anthropic-subscription", "invalid")).rejects.toThrow("Invalid Claude account dir id");
});
