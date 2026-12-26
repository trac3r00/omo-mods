import { apiCommand } from "./api-command.mjs";
import { Desktop } from "./desktop.mjs";
import { DiscordClient } from "./discord.mjs";
import { credentialScope, Drafts } from "./drafts.mjs";
import { CLI, openURL, shellQuote, stateDir } from "./host.mjs";
import { parseToken, tokenStore } from "./tokens.mjs";
import { parseOptions } from "./options.mjs";
import { SlackClient } from "./slack.mjs";
import { MessagingError, unreachable } from "./types.mjs";

async function stdin() {
	if (process.stdin.isTTY) throw new MessagingError("stdin", "Supply the token on stdin, not argv. In zsh: read -rs 'TOKEN?Token: '; printf '%s' \"$TOKEN\" | " + CLI + " <service> login; unset TOKEN");
	process.stdin.setEncoding("utf8");
	let input = "";
	for await (const chunk of process.stdin) {
		if (typeof chunk !== "string") throw new MessagingError("stdin", "Expected UTF-8 token input.");
		input += chunk;
		if (input.length > 8192) throw new MessagingError("stdin", "Token input is too large.");
	}
	return input;
}
function runtime() {
	const dataDir = stateDir();
	return {
		dataDir, keychain: tokenStore(dataDir), desktop: new Desktop(dataDir), input: stdin, openURL,
		output: (value) => process.stdout.write(`${value}\n`),
		notice: (value) => process.stderr.write(`${value}\n`),
	};
}
export function activePath(token) {
	return token === undefined ? { kind: "accessibility" } : { kind: "api", token };
}
function client(service, token, fetcher) {
	switch (service) {
		case "slack": return new SlackClient(token, fetcher);
		case "discord": return new DiscordClient(token, fetcher);
		default: return unreachable(service);
	}
}
function plain(value) {
	if (Array.isArray(value)) return value.map(plain).join("\n\n");
	if (typeof value === "object" && value !== null) return Object.entries(value).map(([key, item]) => `${key}: ${plain(item)}`).join("\n");
	return String(value).replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, "");
}
export function render(value, json) {
	return json ? JSON.stringify(value, null, 2) : plain(value);
}
/** On stderr, so stdout keeps its shape for --json readers. */
async function noticeOmoToken(service, io) {
	const copy = await io.keychain.omoCopyCommand(service);
	if (copy) io.notice(`No ${service} token is stored for claude-mods, but omo-mods has one. It was not copied. The user can copy it by running this in their own terminal:\n${copy}`);
}
export async function messagingCommand(service, argv, io = runtime()) {
	let secret;
	const emit = (value, json) => {
		const output = render(value, json);
		io.output(secret ? output.split(secret).join("[redacted]") : output);
	};
	try {
		const options = parseOptions(argv);
		const command = options.command;
		switch (command.kind) {
			case "help":
				emit({ usage: `${CLI} ${service} chats|unread|open [CHAT]|read CHAT [-n N]|draft CHAT "text"|send CHAT "text" --yes|clear CHAT|status-set TEXT [--emoji :name:] [--expires 30m|1h|today|never] --yes|status-clear --yes|dnd status|dnd on MINUTES --yes|dnd off --yes|login|logout|status [--json]`, login: "Supply a token on stdin; it is stored in macOS Keychain, encrypted for your account on Windows, or in the desktop keyring (else a private file) on Linux.", safety: "Draft, show exact chat ID and text, obtain explicit approval, then send. Status and DND changes also require --yes. Never send test messages." }, options.json);
				return 0;
			case "login": {
				secret = parseToken(service, await io.input());
				switch (service) {
					case "discord": await new DiscordClient(secret, io.fetcher).verifyBot(); break;
					case "slack": break;
					default: return unreachable(service);
				}
				const kept = await io.keychain.set(service, secret);
				emit({ status: "logged_in", path: "api", note: `Stored in ${kept}. API access remains limited to token scopes and channel permissions.` }, options.json);
				return 0;
			}
			case "logout":
				await io.keychain.remove(service);
				emit({ status: "logged_out", path: "accessibility", note: "Local token removed, not revoked at the provider. Existing drafts are not sent." }, options.json);
				return 0;
			case "status":
				secret = await io.keychain.get(service);
				if (secret === undefined) await noticeOmoToken(service, io);
				emit(secret === undefined ? io.desktop.status(service) : { path: "api", configured: true, note: "A token is stored; status does not contact the API or validate scopes." }, options.json);
				return 0;
			case "open":
				if (!command.chat) {
					if (service !== "slack") throw new MessagingError("unsupported", "Desktop deep links are only supported for Slack.");
					if (!io.openURL) throw new MessagingError("open", "Slack desktop URL opening is unavailable in this runtime.");
					await io.openURL("slack://open");
					emit({ path: "desktop", status: "opened", url: "slack://open" }, options.json);
					return 0;
				}
				break;
			case "status-set":
				if (service !== "slack") throw new MessagingError("unsupported", "Status updates are only supported for Slack.");
				if (!command.yes) {
					const { text, emoji, expires } = command;
					const rerun = `${CLI} slack status-set${emoji ? ` --emoji ${emoji}` : ""} --expires ${expires} --yes -- ${shellQuote(text)}`;
					emit({ confirmation_required: true, action: "set Slack status", text, emoji, expires, rerun }, options.json);
					return 2;
				}
				break;
			case "status-clear":
				if (service !== "slack") throw new MessagingError("unsupported", "Status updates are only supported for Slack.");
				if (!command.yes) {
					emit({ confirmation_required: true, action: "clear Slack status", rerun: `${CLI} slack status-clear --yes` }, options.json);
					return 2;
				}
				break;
			case "dnd":
				if (service !== "slack") throw new MessagingError("unsupported", "Do-not-disturb is only supported for Slack.");
				if (command.action !== "status" && !command.yes) {
					emit({ confirmation_required: true, action: command.action === "on" ? `enable Slack DND for ${command.minutes} minutes` : "disable Slack DND", rerun: command.action === "on" ? `${CLI} slack dnd on ${command.minutes} --yes` : `${CLI} slack dnd off --yes` }, options.json);
					return 2;
				}
				break;
			case "chats": case "read": case "draft": case "send": case "clear": break;
			case "unread": break;
			default: return unreachable(command);
		}
		if (service !== "slack" && (command.kind === "status-set" || command.kind === "status-clear" || command.kind === "dnd")) {
			throw new MessagingError("unsupported", "Slack desktop controls are only available for the Slack service.");
		}
		secret = await io.keychain.get(service);
		const path = activePath(secret);
		switch (path.kind) {
			case "accessibility":
				await noticeOmoToken(service, io);
				if (command.kind === "open" || command.kind === "status-set" || command.kind === "status-clear" || command.kind === "dnd") {
					throw new MessagingError("auth_required", `This Slack action requires token login. Use ${CLI} slack login and request the documented Slack scopes.`);
				}
				emit(await io.desktop.execute(service, command), options.json);
				break;
			case "api": {
				const result = await apiCommand({ api: client(service, path.token, io.fetcher), drafts: new Drafts(io.dataDir), scope: credentialScope(service, path.token) }, command);
				if (command.kind === "open" && typeof result === "object" && result !== null
					&& "url" in result && typeof result.url === "string") {
					if (!io.openURL) throw new MessagingError("open", "Slack desktop URL opening is unavailable in this runtime.");
					await io.openURL(result.url);
				}
				emit(result, options.json);
				break;
			}
			default: return unreachable(path);
		}
		return 0;
	} catch (error) {
		// CLI boundary: only our credential-free diagnostics reach the terminal.
		emit({ error: error instanceof MessagingError ? error.message : "Messaging operation failed. Check local file permissions and setup; if sending, check delivery before retrying.", code: error instanceof MessagingError ? error.code : "io" }, argv.includes("--json"));
		return 1;
	}
}
