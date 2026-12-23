import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rename, rm } from "node:fs/promises";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Drafts } from "../drafts.ts";
import type { Operation } from "../options.ts";
import { json, record, text } from "../parse.ts";
import { runProcess, type RunProcess } from "../process.ts";
import { MessagingError, selectChat, type Service, unreachable } from "../types.ts";
import { composeBoxes, desktopChats, desktopMessages, parseSnapshot } from "./parse.ts";

export type DesktopRuntime = {
	readonly run: RunProcess;
	readonly installed: (path: string) => boolean;
	readonly platform: string;
};
export class Desktop {
	private readonly dataDir: string;
	private readonly io: DesktopRuntime;
	constructor(dataDir: string, io: DesktopRuntime = { run: runProcess, installed: existsSync, platform: process.platform }) {
		this.dataDir = dataDir;
		this.io = io;
	}
	status(service: Service): { readonly path: "accessibility"; readonly installed: boolean; readonly note: string } {
		const name = service === "slack" ? "Slack" : "Discord";
		if (this.io.platform !== "darwin") return { path: "accessibility", installed: false, note: `No token. Sign in with: omo-mods ${service} login. Reading the desktop app without a token works only on macOS.` };
		return { path: "accessibility", installed: this.io.installed(`/Applications/${name}.app`), note: "No token. Requires the signed-in macOS app, Accessibility permission and recognized English AX labels. Live capabilities are checked on use." };
	}
	private async helper(service: Service): Promise<string> {
		if (this.io.platform !== "darwin") throw new MessagingError("platform", "Reading the desktop app needs macOS. Here, sign in with a token: omo-mods " + service + " login."); // slop-ok: only macOS lets another program read the app's window; the token path covers the rest
		if (!this.status(service).installed) throw new MessagingError("app_missing", `${service === "slack" ? "Slack" : "Discord"} is not installed in /Applications. Install and sign in, or use token login.`);
		const source = fileURLToPath(new URL("./desktop.swift", import.meta.url));
		const digest = createHash("sha256").update(await readFile(source)).digest("hex");
		const dir = join(this.dataDir, "messaging", "helpers");
		await mkdir(dir, { recursive: true, mode: 0o700 });
		const binary = join(dir, `desktop-${digest}`);
		if (!existsSync(binary)) {
			const build = await mkdtemp(join(dir, "build-"));
			try {
				const target = join(build, "desktop");
				const result = await this.io.run({ command: "/usr/bin/xcrun", args: ["swiftc", "-O", "-swift-version", "6", source, "-o", target] });
				if (result.code !== 0) throw new MessagingError("toolchain", "Cannot compile the AX helper. Install Xcode Command Line Tools with xcode-select --install.");
				await rename(target, binary);
			} finally { await rm(build, { recursive: true, force: true }); }
		}
		return binary;
	}
	async execute(service: Service, operation: Operation): Promise<unknown> {
		const command = await this.helper(service);
		const snapshotResult = await this.io.run({ command, args: [], input: JSON.stringify({ service, action: "snapshot" }) });
		if (snapshotResult.code !== 0) throw new MessagingError("ax", text(record(json(snapshotResult.stdout))["error"]));
		const snapshot = parseSnapshot(snapshotResult.stdout);
		const note = "Only exposed, loaded content. Open other chats manually (this may mark them read). Unread null means unavailable.";
		switch (operation.kind) {
			case "chats": case "unread": {
				const chats = desktopChats(snapshot, service);
				if (!chats.length) throw new MessagingError("ax_unsupported", "No recognized chats are exposed by this AX tree. Open a chat manually or use token login.");
				if (operation.kind === "unread") {
					return {
						path: "accessibility",
						chats: chats.filter((chat) => (chat.unread ?? 0) > 0),
						unknown: chats.filter((chat) => chat.unread === null).map(({ id, name }) => ({ id, name })),
						note,
					};
				}
				return { path: "accessibility", chats, truncated: snapshot.truncated, note };
			}
			case "open":
				throw new MessagingError("auth_required", "Opening a specific conversation requires Slack API login; the desktop fallback can only read currently exposed chats.");
			case "status-set": case "status-clear": case "dnd":
				throw new MessagingError("auth_required", "Slack status and do-not-disturb controls require an API token with the requested scopes.");
			case "read": case "draft": case "clear": case "send": break;
			default: return unreachable(operation);
		}
		const boxes = composeBoxes(snapshot);
		const chat = selectChat(boxes.map((box) => box.chat), operation.chat);
		const box = boxes.find((candidate) => candidate.chat.id === chat.id);
		if (!box) throw new MessagingError("ax_unsupported", "Open the intended chat manually; its compose box must be exposed.");
		switch (operation.kind) {
			case "read": {
				const window = snapshot.windows.find((item) => item.title === box.window);
				if (!window) throw new MessagingError("ax_unsupported", "Chat window is not exposed.");
				return { path: "accessibility", chat, messages: desktopMessages(window, service).slice(-operation.limit), truncated: snapshot.truncated, note };
			}
			case "draft": case "clear": case "send": break;
			default: return unreachable(operation);
		}
		if (snapshot.truncated) throw new MessagingError("ax_incomplete", "The AX tree is incomplete. No compose action is safe; use token login.");
		const drafts = new Drafts(this.dataDir);
		const scope = `${service}:accessibility`;
		await using lock = await drafts.lock();
		void lock;
		let content = "";
		switch (operation.kind) {
			case "draft":
				content = operation.text;
				await drafts.stage(scope, chat, content);
				break;
			case "send":
				content = operation.text;
				if (operation.chat !== chat.id || box.value !== operation.text) throw new MessagingError("approval", "Not sent. Exact active chat ID and compose text must match the approved draft.");
				await drafts.approved(scope, chat.id, operation.text);
				await drafts.attempt(scope, chat.id, operation.text);
				break;
			case "clear": break;
			default: return unreachable(operation);
		}
		const result = await this.io.run({
			command, args: [], input: JSON.stringify({
				service, action: operation.kind, window: box.window, label: box.label,
				text: content,
			}),
		});
		const response = record(json(result.stdout));
		if (result.code !== 0) throw new MessagingError("ax", text(response["error"]));
		switch (operation.kind) {
			case "clear":
				await drafts.clear(scope, chat.id);
				return { ...response, path: "accessibility", chat: chat.id };
			case "draft": return { ...response, path: "accessibility", chat: chat.id, text: content, note };
			case "send": return { ...response, path: "accessibility", chat: chat.id, text: content, note: "Enter submitted; delivery is unverified. Check the app before clearing and redrafting. Do not retry blindly." };
			default: return unreachable(operation);
		}
	}
}
