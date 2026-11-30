import { afterAll, afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const ENGINE = join(import.meta.dir, "..", ".host", "senpi", "dist");
const HOST = join(ENGINE, "core", "extensions", "builtin", "anthropic-subscription");
const scratch = mkdtempSync(join(tmpdir(), "omo-anthropic-native-"));
const dropScratch = (): void => rmSync(scratch, { recursive: true, force: true });
afterAll(dropScratch);

/**
 * The engine's own native functions, never re-implementations. Engines before senpi 2026.11.30 ship them as
 * dist/core files. Bundled engines keep them in a hashed chunk, found by its definitions; a name the chunk does not
 * export is reached through a scratch copy of the same bytes with one export line added, its relative imports
 * pointed back at the installed chunks (so it shares their module instances).
 */
async function nativeModule(legacyFile: string, names: readonly string[]): Promise<Record<string, any>> {
	if (existsSync(join(HOST, legacyFile))) return import(join(HOST, legacyFile));
	const chunks = join(ENGINE, "bundle", "chunks");
	const defines = (text: string, name: string): boolean => new RegExp(`(?:function\\*?\\s*|class\\s+)${name}\\b|\\b(?:var|let|const)\\s+${name}\\s*=\\s*(?:class\\b|\\(|async\\b|function\\b)`).test(text);
	const found = readdirSync(chunks).filter((file) => /^chunk-[\w-]+\.js$/.test(file))
		.map((file) => join(chunks, file)).sort((a, b) => statSync(a).size - statSync(b).size)
		.map((path) => ({ path, text: readFileSync(path, "utf8") })).find(({ text }) => names.every((name) => defines(text, name)));
	if (!found) throw new Error(`no engine chunk defines ${names.join(", ")}`);
	const exported = new Map([...found.text.matchAll(/export\s*\{([^}]*)\}/g)].flatMap((match) => match[1]!.split(","))
		.map((entry) => entry.trim().split(/\s+as\s+/)).filter(([local]) => local).map(([local, alias]) => [local!, alias ?? local!] as const));
	const missing = names.filter((name) => !exported.has(name));
	let path = found.path;
	if (missing.length > 0) {
		path = join(scratch, `${missing.join("-")}.js`);
		writeFileSync(path, `${found.text
			.replace(/(["'])\.\/(chunk-[\w-]+\.js)\1/g, (_all, quote: string, file: string) => `${quote}${pathToFileURL(join(chunks, file)).href}${quote}`)
			.replaceAll("import.meta.url", JSON.stringify(pathToFileURL(found.path).href))}\nexport { ${missing.join(", ")} };\n`);
	}
	const module: Record<string, unknown> = await import(path);
	return Object.fromEntries(names.map((name) => [name, module[exported.get(name) ?? name]]));
}

// A load failure ends the file before afterAll is registered with a test, so the scratch folder goes here too.
const [accountsModule, affinity, failover, nativeProvider] = await Promise.all([
	nativeModule("accounts.js", ["listAccounts"]),
	nativeModule("affinity.js", ["selectAccount"]),
	nativeModule("failover.js", ["runFailover", "ClassifiedSdkError"]),
	nativeModule("index.js", ["anthropicSubscriptionModels"]),
]).catch((error: unknown) => {
	dropScratch();
	throw error;
});
const { updateModelCatalog } = await import("../src/modules/usage/model-catalog.ts");
const { UsageStore } = await import("../src/modules/usage/store.ts");

const dirs: string[] = [];
afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

// The engine lists only stored Claude CLI accounts (senpi#4436); a token-only stored account is hidden.
const account = (name: string) => ({
	name,
	store: "claude-cli",
	access: `fixture-access-${name}`,
	refresh: `fixture-refresh-${name}`,
	expires: 4_102_444_800_000,
	source: "oauth",
});

describe("native Anthropic subscription contract", () => {
	test("lists every stored account from fixture credentials", () => {
		const credential = { type: "oauth", accounts: [account("first"), account("second"), account("third")] };
		expect(accountsModule.listAccounts(credential)).toEqual(credential.accounts);
	});

	test("chooses a usable manual pin ahead of session affinity", () => {
		const accounts = [account("resident"), account("manual")];
		const selected = affinity.selectAccount(accounts, {
			pinnedAccount: "manual",
			preferredAccount: "resident",
			sessionId: "fixture-session",
			now: 1_000,
		});
		expect(selected.name).toBe("manual");
	});

	test("uses a usable session account when the manual pin is blocked", () => {
		const accounts = [
			{ ...account("resident") },
			{ ...account("manual"), blockedUntil: 2_000, blockReason: "rate_limit" },
		];
		const selected = affinity.selectAccount(accounts, {
			pinnedAccount: "manual",
			preferredAccount: "resident",
			sessionId: "fixture-session",
			now: 1_000,
		});
		expect(selected.name).toBe("resident");
	});

	test("falls back to another eligible account after an account auth failure", async () => {
		let credential = { type: "oauth", accounts: [account("pinned"), account("fallback")] };
		const attempts: string[] = [];
		const store = {
			read: async () => credential,
			modify: async (_provider: string, update: (current: typeof credential) => Promise<typeof credential>) => {
				credential = await update(credential);
				return credential;
			},
		};
		for await (const _event of failover.runFailover({
			accounts: credential.accounts,
			accountFallback: true,
			selectFn: (available: typeof credential.accounts) => affinity.selectAccount(available, {
				pinnedAccount: "pinned",
				now: 1_000,
			}),
			runAttempt: async function* (selected: (typeof credential.accounts)[number]) {
				attempts.push(selected.name);
				if (selected.name === "pinned") throw new Error("authentication_failed");
				yield { type: "result", account: selected.name };
			},
			classify: () => ({ kind: "auth_error", retryable: true }),
			store,
			providerId: "anthropic-subscription",
			now: () => 1_000,
			sleep: async () => {},
		})) {
			// The native generator is consumed without making a provider request.
		}
		expect(attempts).toEqual(["pinned", "fallback"]);
	});

	test("does not try another account when account fallback is disabled", async () => {
		const accounts = [account("pinned"), account("fallback")];
		const attempts: string[] = [];
		let failure: unknown;
		const store = {
			read: async () => ({ type: "oauth", accounts }),
			modify: async () => undefined,
		};
		try {
			for await (const _event of failover.runFailover({
				accounts,
				accountFallback: false,
				selectFn: (available: typeof accounts) => affinity.selectAccount(available, {
					pinnedAccount: "pinned",
					accountFallback: false,
					now: 1_000,
				}),
				runAttempt: async function* (selected: (typeof accounts)[number]) {
					attempts.push(selected.name);
					throw new Error("authentication_failed");
				},
				classify: () => ({ kind: "auth_error", retryable: true }),
				store,
				providerId: "anthropic-subscription",
				now: () => 1_000,
				sleep: async () => {},
			})) {
				// The native generator is consumed without making a provider request.
			}
		} catch (error) {
			failure = error;
		}
		expect(attempts).toEqual(["pinned"]);
		expect(failure).toBeInstanceOf(failover.ClassifiedSdkError);
	});

	test("exposes all native provider models through the usage catalog", () => {
		const nativeModels = nativeProvider.anthropicSubscriptionModels(false);
		expect(nativeModels.length).toBeGreaterThan(0);
		const dir = mkdtempSync(join(tmpdir(), "omo-anthropic-native-catalog-"));
		dirs.push(dir);
		const store = new UsageStore(dir);
		const registry = {
			getAll: () => nativeModels.map((model: { id: string; name?: string; contextWindow?: number; reasoning?: boolean }) => ({
				provider: "anthropic-subscription",
				id: model.id,
				name: model.name,
				contextWindow: model.contextWindow,
				reasoning: model.reasoning,
			})),
			getAvailable: () => [],
		};
		updateModelCatalog(store, registry, 1_000);
		const catalogIds = Object.values(store.models())
			.filter((model) => model.provider === "anthropic-subscription")
			.map((model) => model.id)
			.sort();
		expect(catalogIds).toEqual(nativeModels.map((model: { id: string }) => model.id).sort());
	});
});
