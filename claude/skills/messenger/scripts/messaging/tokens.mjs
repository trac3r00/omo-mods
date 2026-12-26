import { join } from "node:path";
import { secretStore } from "../../../vaultwarden/scripts/secret-store.mjs";
import { CLI } from "./host.mjs";
import { runProcess } from "./process.mjs";
import { MessagingError, unreachable } from "./types.mjs";

export function parseToken(service, input) {
	const token = input.trim();
	switch (service) {
		case "slack":
			if (/^xox[pb]-[A-Za-z0-9-]+$/.test(token)) return token;
			throw new MessagingError("token", "Slack login requires an xoxp user token or xoxb bot token on stdin.");
		case "discord":
			if (/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token)) return token;
			throw new MessagingError("token", "Discord login requires a bot token from the Developer Portal on stdin. User tokens are not supported.");
		default: return unreachable(service);
	}
}
const SERVICE = "claude-mods.messaging";
const OMO_SERVICE = "omo-mods.messaging";
const copyCommand = (read, service) => `${read} | ${CLI} ${service} login`;

/** Windows and Linux: the vaultwarden skill's secret store. */
export class FileTokens {
	constructor(dir, platform = process.platform, run = runProcess) {
		this.dir = dir;
		this.platform = platform;
		this.run = run;
	}
	async store(use) {
		try {
			return await use(secretStore({ service: SERVICE, dir: this.dir }));
		} catch (error) {
			throw new MessagingError("token_store", error instanceof Error ? error.message : String(error));
		}
	}
	async get(service) {
		const token = await this.store((store) => store.get(service));
		return token === undefined ? undefined : parseToken(service, token);
	}
	async set(service, input) {
		const token = parseToken(service, input);
		return this.store((store) => store.set(service, token));
	}
	async remove(service) {
		await this.store((store) => store.remove(service));
	}
	/** The user's command to copy a token omo-mods left in the desktop keyring; its files under ~/.omo are never opened. */
	async omoCopyCommand(service) {
		if (this.platform !== "linux") return undefined;
		const args = ["lookup", "service", OMO_SERVICE, "account", service];
		const found = await this.run({ command: "secret-tool", args }).catch(() => undefined);
		return found?.code === 0 && found.stdout ? copyCommand(`secret-tool ${args.join(" ")} | base64 -d`, service) : undefined;
	}
}

export function tokenStore(dataDir, platform = process.platform) {
	return platform === "darwin" ? new Keychain() : new FileTokens(join(dataDir, "messaging", "tokens"), platform);
}

export class Keychain {
	constructor(run = runProcess) {
		this.run = run;
	}
	async get(service) {
		const result = await this.run({ command: "/usr/bin/security", args: ["find-generic-password", "-s", `${SERVICE}.${service}`, "-a", "claude-mods", "-w"] });
		if (result.code === 44) return undefined;
		if (result.code !== 0) throw new MessagingError("keychain", "Cannot read Keychain. Unlock it and allow security access; this is not a missing token.");
		return parseToken(service, result.stdout);
	}
	async set(service, input) {
		const token = parseToken(service, input);
		// security's interactive command mode accepts stdin, keeping the secret out of argv.
		// parseToken excludes quotes, whitespace and command separators.
		const result = await this.run({
			command: "/usr/bin/security", args: ["-i"],
			input: `add-generic-password -U -s ${SERVICE}.${service} -a claude-mods -w "${token}"\n`,
		});
		// One command per invocation: security exits with that command's status.
		if (result.code !== 0) {
			throw new MessagingError("keychain", "Keychain login failed. Unlock your login keychain and try again.");
		}
		return "macOS Keychain";
	}
	async remove(service) {
		const result = await this.run({ command: "/usr/bin/security", args: ["delete-generic-password", "-s", `${SERVICE}.${service}`, "-a", "claude-mods"] });
		if (result.code !== 0 && result.code !== 44) throw new MessagingError("keychain", "Cannot remove the token from Keychain. Unlock it and try again.");
	}
	/** The user's command to copy a token omo-mods stored; this only checks that the item exists (no -w). */
	async omoCopyCommand(service) {
		const args = ["find-generic-password", "-s", `${OMO_SERVICE}.${service}`, "-a", "omo-mods"];
		const found = await this.run({ command: "/usr/bin/security", args });
		return found.code === 0 ? copyCommand(`security ${args.join(" ")} -w`, service) : undefined;
	}
}
