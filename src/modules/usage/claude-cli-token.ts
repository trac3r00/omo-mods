import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { isRecord } from "../../shared/data.ts";

interface CredentialReader {
	readonly platform: string;
	readonly now: () => number;
	readonly keychain: (service: string) => Promise<string | undefined>;
	readonly file: (path: string) => Promise<string | undefined>;
}

const reader: CredentialReader = {
	platform: process.platform,
	now: Date.now,
	keychain: (service) => new Promise((resolve) => {
		execFile("/usr/bin/security", ["find-generic-password", "-s", service, "-w"],
			{ encoding: "utf8", timeout: 8_000, maxBuffer: 1024 * 1024 },
			(error, stdout) => resolve(error ? undefined : stdout));
	}),
	file: async (path) => {
		try {
			return await readFile(path, "utf8");
		} catch (error) {
			if (isRecord(error) && error.code === "ENOENT") return undefined;
			throw new Error("Could not read Claude login credentials");
		}
	},
};

/** Read only: the CLI owns its credential store, refresh and locking. Never return refresh material. */
export async function readClaudeCliToken(accountDir: string, source: CredentialReader = reader): Promise<string | undefined> {
	const service = `Claude Code-credentials-${createHash("sha256").update(accountDir).digest("hex").slice(0, 8)}`;
	const stored = (source.platform === "darwin" ? await source.keychain(service) : undefined)
		?? await source.file(join(accountDir, ".credentials.json"));
	if (stored === undefined) return undefined;
	let credential: unknown;
	try {
		credential = JSON.parse(stored);
	} catch {
		// JSON parse errors can contain credential bytes; never expose them.
		throw new Error("Could not parse Claude login credentials");
	}
	const oauth = isRecord(credential) ? credential.claudeAiOauth : undefined;
	if (!isRecord(oauth) || typeof oauth.accessToken !== "string" || !oauth.accessToken
		|| typeof oauth.expiresAt !== "number" || !Number.isFinite(oauth.expiresAt)) {
		throw new Error("Claude login credentials are missing an access token or expiry");
	}
	if (oauth.expiresAt <= source.now() + 60_000) {
		throw new Error("Claude login token expired; OmO refreshes it on its next request");
	}
	return oauth.accessToken;
}
