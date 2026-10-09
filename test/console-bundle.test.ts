import { afterAll, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { gzipSync } from "node:zlib";
import { exportSetup, importSetup } from "../src/modules/console/bundle.ts";

const scratch = mkdtempSync(join(tmpdir(), "omo-bundle-test-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

const SECRETS = ["SECRET-OMO-123", "SECRET-MODELS-456", "SECRET-HDR-789", "SECRET-MCP-abc", "SECRET-AUTH-def", "SECRET-REF-ghi"];
const MANAGED_HEADER_SECRET = "BUNDLE-LEAK-ME";
const ANTHROPIC_POLICY = {
	id: "anthropic-team",
	baseUrl: "https://api.anthropic.com",
	keyEnv: "TEAM_ANTHROPIC_KEY",
	models: ["claude-opus-5-5"],
	cacheRetention: "short",
	timeoutMs: 300_000,
	maxRetries: 1,
	maxRetryDelayMs: 10_000,
	serviceTier: "standard_only",
	fallbacks: [],
};
let counter = 0;

function put(path: string, content: string): void {
	mkdirSync(join(path, ".."), { recursive: true });
	writeFileSync(path, content);
}

function fakeMachine(): { home: string; agentDir: string } {
	const home = join(scratch, `machine-${counter++}`);
	return { home, agentDir: join(home, ".omo", "agent") };
}

function seedSource(): { home: string; agentDir: string } {
	const m = fakeMachine();
	put(join(m.home, ".omo", "omo.jsonc"), `// my config\n{\n  "agents": { "build": { "model": "opengateway/big" } },\n  "provider": { "opengateway": { "apiKey": "SECRET-OMO-123" } }\n}\n`);
	put(join(m.agentDir, "models.json"), JSON.stringify({ providers: { gw: { baseUrl: "https://gw.example", apiKey: "SECRET-MODELS-456", headers: { "x-h": "SECRET-HDR-789" } } } }));
	put(join(m.agentDir, "mcp.json"), JSON.stringify({ mcpServers: { files: { command: "npx", env: { TOKEN: "SECRET-MCP-abc" } } } }));
	put(join(m.agentDir, "auth.json"), JSON.stringify({ anthropic: { type: "oauth", access: "SECRET-AUTH-def", refresh: "SECRET-REF-ghi" }, openai: { type: "api_key", key: "SECRET-AUTH-def" } }));
		put(join(m.agentDir, "settings.json"), JSON.stringify({ defaultProvider: "anthropic", defaultModel: "opus", theme: "dark", retry: { maxRetries: 2 }, lastChangelogVersion: "9", packages: ["npm:omo-mods", "/Users/x/local-pkg", { source: "git:github.com/a/b" }, { source: "/abs/path" }] }));
	put(join(m.home, ".agents", "skills", "custom-one", "SKILL.md"), "custom one\n");
	put(join(m.home, ".agents", "skills", "custom-one", "node_modules", "junk.txt"), "junk\n");
	put(join(m.home, ".agents", "skills", "not-a-skill", "README.md"), "no skill file\n");
	put(join(m.agentDir, "skills", "user-one", "SKILL.md"), "user one\n");
	const real = join(scratch, `linked-${counter}`);
	put(join(real, "SKILL.md"), "linked\n");
	symlinkSync(real, join(m.agentDir, "skills", "linked-skill"));
	return m;
}

function extract(data: Buffer): string {
	const dir = mkdtempSync(join(scratch, "extract-"));
	const archive = join(dir, "a.tar.gz");
	writeFileSync(archive, data);
	execFileSync("tar", ["xzf", archive, "-C", dir]);
	return join(dir, "omo-mods-setup");
}

function listing(dir: string): string[] {
	if (!existsSync(dir)) return [];
	return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? listing(join(dir, e.name)) : [join(dir, e.name)]));
}

function tarEntry(name: string, body: string, typeFlag = "0", linkName = ""): Buffer {
	const header = Buffer.alloc(512);
	header.write(name, 0, "utf8");
	header.write("0000644\0", 100);
	header.write("0000000\0", 108);
	header.write("0000000\0", 116);
	header.write(`${Buffer.byteLength(body).toString(8).padStart(11, "0")}\0`, 124);
	header.write("00000000000\0", 136);
	header.write("        ", 148);
	header.write(typeFlag, 156); header.write(linkName, 157, "utf8");
	header.write("ustar\0", 257);
	header.write("00", 263);
	let sum = 0;
	for (const byte of header) sum += byte;
	header.write(`${sum.toString(8).padStart(6, "0")}\0 `, 148);
	const content = Buffer.alloc(Math.ceil(Buffer.byteLength(body) / 512) * 512);
	content.write(body);
	return Buffer.concat([header, content]);
}

describe("exportSetup", () => {
	test("exports managed Anthropic policy and safe environment references", async () => {
		const m = fakeMachine();
		put(join(m.agentDir, "models.json"), JSON.stringify({ providers: { "anthropic-team": {
			baseUrl: ANTHROPIC_POLICY.baseUrl,
			api: "anthropic-messages",
			apiKey: "$TEAM_ANTHROPIC_KEY",
			headers: { Authorization: MANAGED_HEADER_SECRET },
			models: [{ id: "claude-opus-5-5", api: "anthropic-messages", apiKey: "$TEAM_ANTHROPIC_KEY", cacheRetention: "short", extraBody: { service_tier: "standard_only" } }],
		} } }));
		put(join(m.agentDir, "omo-mods", "anthropic", "providers.json"), JSON.stringify({ version: 1, providers: { "anthropic-team": ANTHROPIC_POLICY } }));
		const root = extract((await exportSetup({ ...m })).data);
		const policyText = readFileSync(join(root, "agent", "omo-mods", "anthropic", "providers.json"), "utf8");
		const modelText = readFileSync(join(root, "agent", "models-managed-anthropic.json"), "utf8");
		expect(policyText).toContain('"keyEnv": "TEAM_ANTHROPIC_KEY"');
		expect(modelText).toContain('"apiKey": "$TEAM_ANTHROPIC_KEY"');
		expect(policyText).not.toContain("SECRET");
		expect(modelText).not.toContain(MANAGED_HEADER_SECRET);
	});

	test("without credentials leaks no secret and keeps skills and remote packages", async () => {
		const m = seedSource();
		const out = await exportSetup({ ...m });
		expect(out.filename).toMatch(/^omo-mods-setup-.+-\d{8}-\d{4}\.tar\.gz$/);
		const root = extract(out.data);
		const all = listing(root);
		for (const file of all) {
			const bytes = readFileSync(file);
			for (const secret of SECRETS) expect(bytes.includes(secret)).toBe(false);
		}
		expect(existsSync(join(root, "credentials", "auth.json"))).toBe(false);
		expect(readFileSync(join(root, "skills", "custom", "custom-one", "SKILL.md"), "utf8")).toBe("custom one\n");
		expect(existsSync(join(root, "skills", "custom", "custom-one", "node_modules"))).toBe(false);
		expect(existsSync(join(root, "skills", "custom", "not-a-skill"))).toBe(false);
		expect(existsSync(join(root, "skills", "user", "user-one", "SKILL.md"))).toBe(true);
		expect(readFileSync(join(root, "skills", "user", "linked-skill", "SKILL.md"), "utf8")).toBe("linked\n");
		const settings = JSON.parse(readFileSync(join(root, "agent", "settings.json"), "utf8")) as Record<string, unknown>;
		expect(settings.packages).toEqual(["npm:omo-mods", { source: "git:github.com/a/b" }]);
		expect(settings.theme).toBe("dark");
		expect("lastChangelogVersion" in settings).toBe(false);
		expect(readFileSync(join(root, "omo", "omo.jsonc"), "utf8")).toContain("<redacted>");
		const manifest = JSON.parse(readFileSync(join(root, "manifest.json"), "utf8")) as { format: number; withCredentials: boolean; providers: { id: string }[] };
		expect(manifest.format).toBe(1);
		expect(manifest.withCredentials).toBe(false);
		expect(manifest.providers.map((p) => p.id).sort()).toEqual(["anthropic", "files", "gw", "openai"]);
		expect(out.files).toContain("apply.sh");
		expect(statSync(join(root, "apply.sh")).mode & 0o111).not.toBe(0);
	});

	test("with credentials includes auth.json at mode 0600", async () => {
		const m = seedSource();
		const root = extract((await exportSetup({ ...m, withCredentials: true })).data);
		expect(readFileSync(join(root, "credentials", "auth.json"), "utf8")).toContain("SECRET-AUTH-def");
		expect(statSync(join(root, "credentials", "auth.json")).mode & 0o777).toBe(0o600);
	});
});

describe("importSetup", () => {
	test("roundtrips a managed provider without a key and keeps unrelated settings", async () => {
		const source = fakeMachine();
		put(join(source.agentDir, "models.json"), JSON.stringify({ providers: { "anthropic-team": {
			baseUrl: ANTHROPIC_POLICY.baseUrl,
			api: "anthropic-messages",
			apiKey: "$TEAM_ANTHROPIC_KEY",
			models: [{ id: "claude-opus-5-5", api: "anthropic-messages", apiKey: "$TEAM_ANTHROPIC_KEY", cacheRetention: "short", extraBody: { service_tier: "standard_only" } }],
		} } }));
		put(join(source.agentDir, "omo-mods", "anthropic", "providers.json"), JSON.stringify({ version: 1, providers: { "anthropic-team": ANTHROPIC_POLICY } }));
		const bundle = await exportSetup(source);
		const target = fakeMachine();
		put(join(target.agentDir, "settings.json"), JSON.stringify({
			defaultModel: "keep-me",
			defaultProvider: "local-provider",
			retry: { maxRetries: 8, providers: { unrelated: { turn: { maxRetries: 7 }, maxRetryDelayMs: 400 } } },
			fallbackChains: { "unrelated/model": ["other/model"] },
		}));
		const result = await importSetup(bundle.data, target);
		expect(result.actions).toContain("anthropic provider anthropic-team: added (key from $TEAM_ANTHROPIC_KEY)");
		const models = JSON.parse(readFileSync(join(target.agentDir, "models.json"), "utf8")) as { providers: Record<string, { apiKey: string }> };
		expect(models.providers["anthropic-team"]?.apiKey).toBe("$TEAM_ANTHROPIC_KEY");
		const policies = JSON.parse(readFileSync(join(target.agentDir, "omo-mods", "anthropic", "providers.json"), "utf8")) as { version: number; providers: Record<string, { keyEnv: string }> };
		expect(policies.version).toBe(1);
		expect(policies.providers["anthropic-team"]?.keyEnv).toBe("TEAM_ANTHROPIC_KEY");
		const settings = JSON.parse(readFileSync(join(target.agentDir, "settings.json"), "utf8")) as { defaultModel: string; defaultProvider: string; retry: { maxRetries: number; providers: Record<string, { turn: { maxRetries: number }; maxRetryDelayMs?: number }> }; fallbackChains: Record<string, string[]> };
		expect(settings.defaultModel).toBe("keep-me");
		expect(settings.defaultProvider).toBe("local-provider");
		expect(settings.retry.maxRetries).toBe(8);
		expect(settings.retry.providers.unrelated?.turn.maxRetries).toBe(7);
		expect(settings.retry.providers.unrelated?.maxRetryDelayMs).toBe(400);
		expect(settings.retry.providers["anthropic-team"]?.turn.maxRetries).toBe(0);
		expect(settings.fallbackChains["unrelated/model"]).toEqual(["other/model"]);
		expect(settings.fallbackChains["anthropic-team/claude-opus-5-5"]).toEqual([]);
		const firstModels = readFileSync(join(target.agentDir, "models.json"), "utf8");
		const repeated = await importSetup(bundle.data, target);
		expect(repeated.actions).not.toContain("anthropic provider anthropic-team: added (key from $TEAM_ANTHROPIC_KEY)"); expect(readFileSync(join(target.agentDir, "models.json"), "utf8")).toBe(firstModels);
	});

	test("refuses an unmanaged provider with the same id as a managed bundle entry", async () => {
		const source = fakeMachine();
		put(join(source.agentDir, "models.json"), JSON.stringify({ providers: { "anthropic-team": {
			baseUrl: ANTHROPIC_POLICY.baseUrl,
			api: "anthropic-messages",
			apiKey: "$TEAM_ANTHROPIC_KEY",
			models: [{ id: "claude-opus-5-5", api: "anthropic-messages", apiKey: "$TEAM_ANTHROPIC_KEY", cacheRetention: "short", extraBody: { service_tier: "standard_only" } }],
		} } }));
		put(join(source.agentDir, "omo-mods", "anthropic", "providers.json"), JSON.stringify({ version: 1, providers: { "anthropic-team": ANTHROPIC_POLICY } }));
		const bundle = await exportSetup(source);
		const target = fakeMachine();
		put(join(target.agentDir, "models.json"), JSON.stringify({ providers: { "anthropic-team": { api: "openai-completions", apiKey: "local" } } }));
		await expect(importSetup(bundle.data, target)).rejects.toThrow(/unmanaged Anthropic provider collision/);
		const models = JSON.parse(readFileSync(join(target.agentDir, "models.json"), "utf8")) as { providers: Record<string, { api: string; apiKey: string }> };
		expect(models.providers["anthropic-team"]).toEqual({ api: "openai-completions", apiKey: "local" });
	});

	test("dry run writes nothing and lists actions", async () => {
		const bundle = await exportSetup({ ...seedSource(), withCredentials: true });
		const target = fakeMachine();
		put(join(target.agentDir, "settings.json"), JSON.stringify({ defaultModel: "mine" }));
		const before = listing(target.home);
		const result = await importSetup(bundle.data, { ...target, dryRun: true, withCredentials: true });
		expect(result.applied).toBe(false);
		expect(result.actions.length).toBeGreaterThan(0);
		expect(listing(target.home)).toEqual(before);
	});

	test("real import applies, backs up, and never overwrites skills or auth entries", async () => {
		const bundle = await exportSetup({ ...seedSource(), withCredentials: true });
		const target = fakeMachine();
		put(join(target.agentDir, "settings.json"), JSON.stringify({ defaultModel: "mine", retry: { maxRetries: 9 }, packages: ["npm:other"] }));
		put(join(target.home, ".agents", "skills", "custom-one", "SKILL.md"), "mine\n");
		put(join(target.agentDir, "auth.json"), JSON.stringify({ anthropic: { type: "oauth", access: "LOCAL" } }));
		const result = await importSetup(bundle.data, { ...target, withCredentials: true, now: new Date(2026, 9, 5, 12, 30, 15) });
		expect(result.applied).toBe(true);
		expect(result.actions).toContain("skill custom-one: kept yours");
		expect(result.actions).toContain("needs key: gw");
		expect(result.actions).toContain("omo.jsonc: fill in redacted values");

		expect(readFileSync(join(target.home, ".agents", "skills", "custom-one", "SKILL.md"), "utf8")).toBe("mine\n");
		expect(readFileSync(join(target.agentDir, "skills", "user-one", "SKILL.md"), "utf8")).toBe("user one\n");
		const auth = JSON.parse(readFileSync(join(target.agentDir, "auth.json"), "utf8")) as Record<string, { access?: string }>;
		expect(auth.anthropic?.access).toBe("LOCAL");
		expect(auth.openai).toBeDefined();
		expect(statSync(join(target.agentDir, "auth.json")).mode & 0o777).toBe(0o600);

		const settings = JSON.parse(readFileSync(join(target.agentDir, "settings.json"), "utf8")) as { defaultModel: string; defaultProvider: string; retry: { maxRetries: number }; packages: unknown[] };
		expect(settings.defaultModel).toBe("opus");
		expect(settings.retry.maxRetries).toBe(2);
		expect(settings.defaultProvider).toBe("anthropic");
		expect(settings.packages).toEqual(["npm:other", "npm:omo-mods", { source: "git:github.com/a/b" }]);
		const backedUp = join(target.home, ".omo", "backups", "omo-mods-setup-20261005-123015", "agent", "settings.json");
		expect(JSON.parse(readFileSync(backedUp, "utf8"))).toEqual({ defaultModel: "mine", retry: { maxRetries: 9 }, packages: ["npm:other"] });

		const models = JSON.parse(readFileSync(join(target.agentDir, "models.json"), "utf8")) as { providers: { gw: { apiKey: string } } };
		expect(models.providers.gw.apiKey).toBe("");
		expect(readFileSync(join(target.home, ".omo", "omo.jsonc"), "utf8")).toContain("opengateway/big");
	});

	test("skips credentials when not requested", async () => {
		const bundle = await exportSetup({ ...seedSource(), withCredentials: true });
		const target = fakeMachine();
		const result = await importSetup(bundle.data, target);
		expect(result.actions.some((line) => line.startsWith("auth.json:") && line.includes("skipped"))).toBe(true);
		expect(existsSync(join(target.agentDir, "auth.json"))).toBe(false);
	});

	test("accepts a bundle directory and refuses an unsupported manifest", async () => {
		const root = extract((await exportSetup({ ...seedSource() })).data);
		const target = fakeMachine();
		await importSetup(root, target);
		expect(existsSync(join(target.agentDir, "settings.json"))).toBe(true);
		writeFileSync(join(root, "manifest.json"), JSON.stringify({ format: 2 }));
		await expect(importSetup(root, fakeMachine())).rejects.toThrow(/format/);
	});

	test("refuses an archive with a ../ entry before extracting", async () => {
		const evil = `omo-evil-${Math.random().toString(36).slice(2)}`;
		const archive = gzipSync(Buffer.concat([tarEntry("omo-mods-setup/manifest.json", JSON.stringify({ format: 1 })), tarEntry(`../${evil}`, "pwned"), Buffer.alloc(1024)]));
		const target = fakeMachine();
		await expect(importSetup(archive, target)).rejects.toThrow(/unsafe/);
		const linked = gzipSync(Buffer.concat([tarEntry("omo-mods-setup/manifest.json", JSON.stringify({ format: 1 })), tarEntry("omo-mods-setup/linked", "", "2", "../../outside"), Buffer.alloc(1024)])); await expect(importSetup(linked, target)).rejects.toThrow(/links/);
		expect(existsSync(join(tmpdir(), evil))).toBe(false);
		expect(relative(scratch, target.home).startsWith("..")).toBe(false);
		expect(listing(target.home)).toEqual([]);
	});
});
