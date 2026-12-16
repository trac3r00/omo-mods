import { afterEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cpaHub, readCpaUsage } from "../src/modules/usage/providers/cpa.ts";

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

const NOW = Date.UTC(2026, 10, 20);
const RESET = "2026-11-20T05:00:00.000Z";
const LISTING = { files: [
	{ id: "claude-ada@example.com.json", auth_index: "c1", provider: "claude", email: "ada@example.com" },
	{ id: "codex-bob@example.org.json", auth_index: "x1", type: "codex", email: "bob@example.org", id_token: { chatgpt_account_id: "workspace-1" } },
	{ id: "claude-off@example.com.json", auth_index: "c2", provider: "claude", email: "off@example.com", disabled: true },
	{ id: "claude-key.json", auth_index: "c3", provider: "claude", account_type: "api_key" },
	{ id: "gemini-eve@example.com.json", auth_index: "g1", provider: "gemini", email: "eve@example.com" },
	{ id: "claude-noindex@example.com.json", provider: "claude", email: "noindex@example.com" },
] };
const UPSTREAM: Record<string, unknown> = {
	c1: { limits: [{ kind: "session", group: "session", percent: 40, resets_at: RESET }, { kind: "weekly_all", group: "weekly", percent: 10 }] },
	x1: { plan_type: "pro", rate_limit: { primary_window: { used_percent: 25, limit_window_seconds: 18_000, reset_at: 1_795_200_000 } } },
};

function hub(key = "management-secret", urls = ["http://hub.test:8317"]): { urls: string[]; keyFile: string; state: string } {
	const root = mkdtempSync(join(tmpdir(), "usage-cpa-"));
	roots.push(root);
	const keyFile = join(root, "management-key");
	writeFileSync(keyFile, `${key}\n`);
	return { urls, keyFile, state: join(root, "cpa-hub.json") };
}

interface Sent { url: string; authorization: string | null; body: Record<string, unknown> | undefined }

/** A hub that answers the listing and api-call as CLIProxyAPI does; `refuse` answers every request instead. */
function server(refuse?: { status: number; error: string }, upstreamStatus: Record<string, number> = {}): { sent: Sent[]; send: typeof fetch } {
	const sent: Sent[] = [];
	const send = (async (input: string | URL | Request, init?: RequestInit) => {
		const url = String(input);
		const body = typeof init?.body === "string" ? JSON.parse(init.body) as Record<string, unknown> : undefined;
		sent.push({ url, authorization: new Headers(init?.headers).get("authorization"), body });
		if (refuse) return Response.json({ error: refuse.error }, { status: refuse.status });
		if (url.endsWith("/auth-files")) return Response.json(LISTING);
		const index = String(body?.auth_index);
		return Response.json({ status_code: upstreamStatus[index] ?? 200, header: {}, body: JSON.stringify(UPSTREAM[index]) });
	}) as typeof fetch;
	return { sent, send };
}

test("a hub's Claude and ChatGPT logins become quota accounts read through the hub's own tokens", async () => {
	const h = hub();
	const { sent, send } = server();
	const accounts = await readCpaUsage(h, h.state, NOW, send);

	expect(accounts.map((a) => [a.provider, a.account, a.label, a.tier])).toEqual([
		["cpa", "claude-ada", "Claude · ada", "included"],
		["cpa", "codex-bob", "ChatGPT · bob", "included"],
	]);
	expect(accounts[0]?.windows.map((w) => [w.id, w.kind, w.usedPercent, w.resetsAt])).toEqual([["session", "5h", 40, Date.parse(RESET)], ["weekly_all", "weekly", 10, undefined]]);
	expect(accounts[1]?.plan).toBe("pro");
	expect(accounts[1]?.windows.map((w) => [w.kind, w.usedPercent, w.resetsAt])).toEqual([["5h", 25, 1_795_200_000_000]]);
	expect(JSON.stringify(accounts)).not.toContain("@");

	expect(sent.map((s) => s.url)).toEqual(["http://hub.test:8317/v0/management/auth-files", "http://hub.test:8317/v0/management/api-call", "http://hub.test:8317/v0/management/api-call"]);
	expect(sent.every((s) => s.authorization === "Bearer management-secret")).toBe(true);
	const calls = sent.slice(1).map((s) => s.body);
	expect(calls.map((c) => [c?.auth_index, c?.method, c?.url])).toEqual([
		["c1", "GET", "https://api.anthropic.com/api/oauth/usage"],
		["x1", "GET", "https://chatgpt.com/backend-api/wham/usage"],
	]);
	expect(calls.map((c) => (c?.header as Record<string, string>).Authorization)).toEqual(["Bearer $TOKEN$", "Bearer $TOKEN$"]);
	expect((calls[1]?.header as Record<string, string>)["chatgpt-account-id"]).toBe("workspace-1");
});

test("a login whose provider refuses the hub's token reports its own error and leaves the others alone", async () => {
	const h = hub();
	const accounts = await readCpaUsage(h, h.state, NOW, server(undefined, { c1: 401 }).send);
	expect(accounts.map((a) => [a.account, a.tier, a.error])).toEqual([["claude-ada", "unknown", "usage endpoint returned HTTP 401"], ["codex-bob", "included", undefined]]);
});

test("a login whose usage endpoint answers 429 is not asked again until its hold passes, and the others still are", async () => {
	const h = hub();
	const first = server(undefined, { c1: 429 });
	const accounts = await readCpaUsage(h, h.state, NOW, first.send);
	expect(accounts.map((a) => [a.account, a.error])).toEqual([["claude-ada", "usage endpoint returned HTTP 429"], ["codex-bob", undefined]]);

	const held = server();
	const again = await readCpaUsage(h, h.state, NOW + 6 * 60_000, held.send);
	expect(again[0]?.error).toContain("asked to wait");
	expect(held.sent.map((s) => s.body?.auth_index).filter(Boolean)).toEqual(["x1"]);

	const after = server();
	const later = await readCpaUsage(h, h.state, NOW + 30 * 60_000, after.send);
	expect(later.map((a) => a.error)).toEqual([undefined, undefined]);
	expect(after.sent.map((s) => s.body?.auth_index).filter(Boolean)).toEqual(["c1", "x1"]);
});

test("a rejected management key is sent once, then again only after the key file changes", async () => {
	const h = hub("wrong");
	const refused = server({ status: 401, error: "invalid management key" });
	await expect(readCpaUsage(h, h.state, NOW, refused.send)).rejects.toThrow("rejected the management key");
	await expect(readCpaUsage(h, h.state, NOW + 300_000, refused.send)).rejects.toThrow("rejected the management key");
	expect(refused.sent.length).toBe(1);

	writeFileSync(h.keyFile, "the-right-management-key\n");
	const accepted = server();
	expect((await readCpaUsage(h, h.state, NOW + 600_000, accepted.send)).length).toBe(2);
	expect(accepted.sent[0]?.authorization).toBe("Bearer the-right-management-key");
});

test("a hub that banned this machine is left alone for the 30 minutes its ban lasts", async () => {
	const h = hub();
	const banned = server({ status: 403, error: "IP banned due to too many failed attempts. Try again in 30m0s" });
	await expect(readCpaUsage(h, h.state, NOW, banned.send)).rejects.toThrow("blocked this machine");
	await expect(readCpaUsage(h, h.state, NOW + 30 * 60_000 - 1, banned.send)).rejects.toThrow("blocked this machine");
	expect(banned.sent.length).toBe(1);
	expect((await readCpaUsage(h, h.state, NOW + 30 * 60_000, server().send)).length).toBe(2);
});

test("the hub is the cpa provider's address, and only once its management key is saved", () => {
	const root = mkdtempSync(join(tmpdir(), "usage-cpa-"));
	roots.push(root);
	writeFileSync(join(root, "models.json"), JSON.stringify({ providers: { cpa: { baseUrl: "http://10.0.0.5:8317/" } } }));
	expect(cpaHub(root, root)).toBeUndefined();
	mkdirSync(join(root, ".cpa"));
	writeFileSync(join(root, ".cpa", "management-key"), "k");
	expect(cpaHub(root, root)).toEqual({ urls: ["http://10.0.0.5:8317"], keyFile: join(root, ".cpa", "management-key") });
});

test("addresses saved in ~/.cpa/hub-url come before the provider's address, which may hide the management API", () => {
	const root = mkdtempSync(join(tmpdir(), "usage-cpa-"));
	roots.push(root);
	writeFileSync(join(root, "models.json"), JSON.stringify({ providers: { cpa: { baseUrl: "https://cpa.example.test" } } }));
	mkdirSync(join(root, ".cpa"));
	writeFileSync(join(root, ".cpa", "management-key"), "k");
	writeFileSync(join(root, ".cpa", "hub-url"), "  http://10.1.1.136:8317/ \n\n# tailnet\nhttp://100.64.0.9:8317\nhttps://cpa.example.test/\n");
	expect(cpaHub(root, root)?.urls).toEqual(["http://10.1.1.136:8317", "http://100.64.0.9:8317", "https://cpa.example.test"]);
});

test("a hub address that hides the management API or cannot be reached hands over to the next one", async () => {
	const h = hub("management-secret", ["https://public.test", "http://down.test:8317", "http://lan.test:8317"]);
	const inner = server();
	const send = (async (input: string | URL | Request, init?: RequestInit) => {
		const url = String(input);
		if (url.startsWith("https://public.test")) return new Response("<html>404 Not Found</html>", { status: 404 });
		if (url.startsWith("http://down.test")) throw new TypeError("fetch failed");
		return inner.send(input, init);
	}) as typeof fetch;
	const accounts = await readCpaUsage(h, h.state, NOW, send);
	expect(accounts.map((a) => [a.account, a.tier])).toEqual([["claude-ada", "included"], ["codex-bob", "included"]]);
	expect(inner.sent.map((s) => s.url.replace(/\/v0\/management\/.*/, ""))).toEqual(["http://lan.test:8317", "http://lan.test:8317", "http://lan.test:8317"]);
});

test("when no address serves the management API the error says where to save the hub's own address", async () => {
	const h = hub("management-secret", ["https://public.test"]);
	const send = (async () => new Response("<html>404 Not Found</html>", { status: 404 })) as unknown as typeof fetch;
	await expect(readCpaUsage(h, h.state, NOW, send)).rejects.toThrow("no management API at https://public.test (HTTP 404); save the hub's direct address in ~/.cpa/hub-url");
});
