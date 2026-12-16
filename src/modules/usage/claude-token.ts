import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { OAuthAuth } from "@earendil-works/pi-ai";
import { engineEntryCandidates } from "../../shared/engine.ts";
import { isRecord } from "../../shared/data.ts";

interface AuthStore {
	modify(provider: string, fn: (current: unknown) => Promise<unknown>): Promise<unknown>;
}

/** Refresh under the native auth lock: refresh grants are single-use across sessions. */
export async function refreshClaudeToken(store: AuthStore, slotName: string): Promise<string | undefined> {
	const updated = await store.modify("anthropic-subscription", async (current) => {
		if (!isRecord(current) || !Array.isArray(current.accounts)) return undefined;
		const account = current.accounts.find((candidate: unknown) => isRecord(candidate) && candidate.name === slotName);
		if (!isRecord(account)) return undefined;
		// A sibling may have refreshed the account while we were acquiring the lock.
		if (typeof account.expires === "number" && account.expires >= Date.now() + 60_000) return undefined;
		if (typeof account.refresh !== "string" || !account.refresh) throw new Error("no refresh token for this Claude account");
		const entry = engineEntryCandidates().find((candidate) => existsSync(candidate));
		if (!entry) throw new Error("could not find the OmO engine");
		const require = createRequire(entry);
		const root = (require.resolve.paths("@earendil-works/pi-ai") ?? [])
			.map((base) => join(base, "@earendil-works", "pi-ai"))
			.find((candidate) => existsSync(join(candidate, "dist", "oauth.js")));
		if (!root) throw new Error("could not find native Claude OAuth");
		const module: { loadAnthropicOAuth(): Promise<OAuthAuth> } = await import(pathToFileURL(join(root, "dist", "oauth.js")).href);
		const oauth = await module.loadAnthropicOAuth();
		const refreshed = await oauth.refresh({ type: "oauth", access: "", refresh: account.refresh, expires: 0 }, AbortSignal.timeout(8_000));
		return {
			...current,
			accounts: current.accounts.map((candidate: unknown) => isRecord(candidate) && candidate.name === slotName
				? { ...candidate, access: refreshed.access, refresh: refreshed.refresh, expires: refreshed.expires }
				: candidate),
		};
	});
	if (!isRecord(updated) || !Array.isArray(updated.accounts)) return undefined;
	const account = updated.accounts.find((candidate: unknown) => isRecord(candidate) && candidate.name === slotName);
	return isRecord(account) && typeof account.access === "string" ? account.access : undefined;
}
