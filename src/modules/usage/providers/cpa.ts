import { existsSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type { AccountUsage } from "../types.ts";
import { isRecord, readJson, writeJsonAtomic } from "../../../shared/data.ts";
import { ANTHROPIC_USAGE_URL, anthropicUsageHeaders, parseAnthropicUsage } from "./anthropic.ts";
import { WHAM_USAGE_URL, parseWhamUsage, whamHeaders } from "./codex.ts";

/** The provider name of a CLIProxyAPI hub in models.json, and of its accounts in the snapshot. */
export const CPA_PROVIDER = "cpa";
/** The hub swaps this for the login's own token before it sends an `api-call` upstream. */
const TOKEN = "$TOKEN$";
/** CLIProxyAPI bans a client address for about this long after five wrong management keys. */
const BAN_MS = 30 * 60_000;
/**
 * After a login's usage endpoint answers 429, nothing more is asked for it until this passes (or longer, when
 * Retry-After says so). Anthropic budgets its usage endpoint per login across every tool watching it and keeps
 * the penalty running while it is still being asked, so retrying on each poll would keep the login locked out.
 */
const RATE_LIMIT_HOLD_MS = 30 * 60_000;

/** Where the per-login 429 holds of a hub are kept, beside its key-refusal state. */
const holdsPath = (statePath: string): string => join(dirname(statePath), "cpa-login-holds.json");

/** The wait an upstream `Retry-After` (seconds, or an HTTP date) asks for, in milliseconds. */
function retryAfterMs(header: unknown, now: number): number | undefined {
	if (!isRecord(header)) return undefined;
	const entry = Object.entries(header).find(([name]) => name.toLowerCase() === "retry-after")?.[1];
	const value = Array.isArray(entry) ? text(entry[0]) : text(entry);
	if (!value) return undefined;
	if (/^\d+$/.test(value)) return Number(value) * 1_000;
	const date = Date.parse(value);
	return Number.isFinite(date) ? Math.max(0, date - now) : undefined;
}

export interface CpaHub {
	/** Tried in order for the management API; the first that serves it answers every call of the reading. */
	urls: string[];
	keyFile: string;
}

const trimUrl = (url: string): string => url.trim().replace(/\/+$/, "");

/**
 * The hub to read, once its management key is saved in ~/.cpa/management-key: the addresses in ~/.cpa/hub-url
 * (one per line, e.g. LAN then tailnet) and then the `cpa` provider's address. A public address in front of the
 * hub often hides /v0/management, so the hub's direct address belongs in hub-url.
 */
export function cpaHub(agentDir: string, home: string = homedir()): CpaHub | undefined {
	const provider = readJson<{ providers?: Record<string, { baseUrl?: unknown }> }>(join(agentDir, "models.json"), {}).providers?.[CPA_PROVIDER];
	const keyFile = join(home, ".cpa", "management-key");
	if (!existsSync(keyFile)) return undefined;
	const listFile = join(home, ".cpa", "hub-url");
	const saved = existsSync(listFile) ? readFileSync(listFile, "utf8").split("\n").map(trimUrl).filter((line) => /^https?:\/\//.test(line)) : [];
	const urls = [...new Set([...saved, ...(typeof provider?.baseUrl === "string" ? [trimUrl(provider.baseUrl)] : [])])];
	return urls.length > 0 ? { urls, keyFile } : undefined;
}

/** This address does not serve the management API (404 or unreachable); the next saved address may. */
class NoManagementApi extends Error {}

interface Login {
	id: string;
	authIndex: string;
	kind: "claude" | "codex";
	name: string;
	chatgptAccountId?: string;
}

const text = (value: unknown): string | undefined => (typeof value === "string" && value.trim() ? value.trim() : undefined);
/** Hub logins are named after email addresses; account names and labels never carry one. */
const scrub = (value: string): string => value.replace(/\.json$/, "").replace(/@[^\s@]*/g, "");

/** The OAuth Claude and ChatGPT logins of a `GET /v0/management/auth-files` listing that can be called. */
export function parseCpaLogins(body: unknown): Login[] {
	if (!isRecord(body) || !Array.isArray(body.files)) throw new Error("the hub sent a login list that cannot be read");
	const logins: Login[] = [];
	for (const entry of body.files) {
		if (!isRecord(entry)) continue;
		const id = text(entry.id);
		const authIndex = text(entry.auth_index);
		const kind = (text(entry.provider) ?? text(entry.type) ?? "").toLowerCase();
		if (!id || !authIndex || entry.disabled === true || (kind !== "claude" && kind !== "codex")) continue;
		if ((text(entry.account_type) ?? "oauth").toLowerCase() !== "oauth") continue;
		const chatgptAccountId = isRecord(entry.id_token) ? text(entry.id_token.chatgpt_account_id) : undefined;
		logins.push({ id, authIndex, kind, name: scrub(text(entry.email) ?? text(entry.account) ?? text(entry.label) ?? text(entry.name) ?? id), ...(chatgptAccountId ? { chatgptAccountId } : {}) });
	}
	return logins;
}

/**
 * Every Claude and ChatGPT login on the hub as a quota account. The hub calls each provider's own usage
 * endpoint with the login's token (`POST /v0/management/api-call`), so the answers parse as direct ones do.
 * A rejected key is tried once: until the key file changes (or the hub's ban has passed) nothing more is sent,
 * because each wrong key counts toward the hub's ban of this machine. Throws when the hub cannot be read.
 */
export async function readCpaUsage(hub: CpaHub, statePath: string, now: number, send: typeof fetch = fetch, timeoutMs = 8_000): Promise<AccountUsage[]> {
	const key = readFileSync(hub.keyFile, "utf8").trim();
	if (!key) throw new Error("the management key file is empty");
	const stat = statSync(hub.keyFile);
	const stamp = `${stat.mtimeMs}:${stat.size}`;
	const refused = readJson<{ stamp?: string; error?: string; until?: number }>(statePath, {});
	if (refused.stamp === stamp && refused.error && (refused.until === undefined || now < refused.until)) throw new Error(refused.error);

	const management = async (base: string, method: string, path: string, body?: unknown): Promise<unknown> => {
		let response: Response;
		try {
			response = await send(`${base}/v0/management/${path}`, {
			method,
			headers: { Authorization: `Bearer ${key}`, Accept: "application/json", ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
				...(body === undefined ? {} : { body: JSON.stringify(body) }),
				signal: AbortSignal.timeout(timeoutMs),
			});
		} catch (error) {
			throw new NoManagementApi(`${base} cannot be reached (${error instanceof Error ? error.message : String(error)})`);
		}
		if (response.ok) return response.json();
		if (response.status === 404) throw new NoManagementApi(`no management API at ${base} (HTTP 404)`);
		const answer: unknown = await response.json().catch(() => undefined);
		const message = isRecord(answer) && typeof answer.error === "string" ? answer.error : "";
		const banned = response.status === 403 && /^ip banned/i.test(message);
		if (response.status === 401 || banned) {
			const error = banned ? "the hub blocked this machine after wrong management keys; it lifts the block after 30 minutes" : "the hub rejected the management key; replace ~/.cpa/management-key";
			writeJsonAtomic(statePath, { stamp, error, ...(banned ? { until: now + BAN_MS } : {}) });
			throw new Error(error);
		}
		throw new Error(message ? `the hub answered HTTP ${response.status}: ${message.slice(0, 120)}` : `the hub answered HTTP ${response.status}`);
	};

	let base: string | undefined;
	let listing: unknown;
	const misses: string[] = [];
	for (const url of hub.urls) {
		try {
			listing = await management(url, "GET", "auth-files");
			base = url;
			break;
		} catch (error) {
			if (!(error instanceof NoManagementApi)) throw error;
			misses.push(error.message);
		}
	}
	if (base === undefined) throw new Error(`${misses.join("; ")}; save the hub's direct address in ~/.cpa/hub-url`);
	const hubUrl = base;
	const logins = parseCpaLogins(listing);
	const taken = new Set<string>();
	const holdsFile = holdsPath(statePath);
	const holds = Object.fromEntries(
		Object.entries(readJson<Record<string, number>>(holdsFile, {})).filter(([index, until]) => typeof until === "number" && now < until && logins.some((l) => l.authIndex === index)),
	);
	const holdsBefore = JSON.stringify(holds);
	const accounts = await Promise.all(logins.map(async (login): Promise<AccountUsage> => {
		let account = `${login.kind}-${login.name}`;
		for (let n = 2; taken.has(account); n++) account = `${login.kind}-${login.name}-${n}`;
		taken.add(account);
		const identity = { provider: CPA_PROVIDER, account, label: `${login.kind === "claude" ? "Claude" : "ChatGPT"} · ${login.name}`.slice(0, 40) };
		try {
			const held = holds[login.authIndex];
			if (held !== undefined) throw new Error(`usage endpoint asked to wait; next read after ${new Date(held).toISOString()}`);
			const header = login.kind === "claude"
				? anthropicUsageHeaders(TOKEN)
				: { ...whamHeaders(TOKEN), ...(login.chatgptAccountId ? { "chatgpt-account-id": login.chatgptAccountId } : {}) };
			const envelope = await management(hubUrl, "POST", "api-call", { auth_index: login.authIndex, method: "GET", url: login.kind === "claude" ? ANTHROPIC_USAGE_URL : WHAM_USAGE_URL, header });
			if (!isRecord(envelope) || typeof envelope.status_code !== "number") throw new Error("the hub sent an answer that cannot be read");
			if (envelope.status_code === 429) {
				holds[login.authIndex] = now + Math.max(RATE_LIMIT_HOLD_MS, retryAfterMs(envelope.header, now) ?? 0);
				throw new Error("usage endpoint returned HTTP 429");
			}
			if (envelope.status_code < 200 || envelope.status_code >= 300) throw new Error(`usage endpoint returned HTTP ${envelope.status_code}`);
			const upstream: unknown = JSON.parse(typeof envelope.body === "string" ? envelope.body : "null");
			return { ...(login.kind === "claude" ? parseAnthropicUsage(upstream, account, identity.label, now) : parseWhamUsage(upstream, account, identity.label, now)), ...identity };
		} catch (error) {
			return { ...identity, source: "subscription", windows: [], subLimits: [], models: [], tier: "unknown", fetchedAt: now, error: error instanceof Error ? error.message : String(error) };
		}
	}));
	if (JSON.stringify(holds) !== holdsBefore) writeJsonAtomic(holdsFile, holds);
	return accounts;
}
