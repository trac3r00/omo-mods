var __addDisposableResource = (this && this.__addDisposableResource) || function (env, value, async) {
    if (value !== null && value !== void 0) {
        if (typeof value !== "object" && typeof value !== "function") throw new TypeError("Object expected.");
        var dispose, inner;
        if (async) {
            if (!Symbol.asyncDispose) throw new TypeError("Symbol.asyncDispose is not defined.");
            dispose = value[Symbol.asyncDispose];
        }
        if (dispose === void 0) {
            if (!Symbol.dispose) throw new TypeError("Symbol.dispose is not defined.");
            dispose = value[Symbol.dispose];
            if (async) inner = dispose;
        }
        if (typeof dispose !== "function") throw new TypeError("Object not disposable.");
        if (inner) dispose = function() { try { inner.call(this); } catch (e) { return Promise.reject(e); } };
        env.stack.push({ value: value, dispose: dispose, async: async });
    }
    else if (async) {
        env.stack.push({ async: true });
    }
    return value;
};
var __disposeResources = (this && this.__disposeResources) || (function (SuppressedError) {
    return function (env) {
        function fail(e) {
            env.error = env.hasError ? new SuppressedError(e, env.error, "An error was suppressed during disposal.") : e;
            env.hasError = true;
        }
        var r, s = 0;
        function next() {
            while (r = env.stack.pop()) {
                try {
                    if (!r.async && s === 1) return s = 0, env.stack.push(r), Promise.resolve().then(next);
                    if (r.dispose) {
                        var result = r.dispose.call(r.value);
                        if (r.async) return s |= 2, Promise.resolve(result).then(next, function(e) { fail(e); return next(); });
                    }
                    else s |= 1;
                }
                catch (e) {
                    fail(e);
                }
            }
            if (s === 1) return env.hasError ? Promise.reject(env.error) : Promise.resolve();
            if (env.hasError) throw env.error;
        }
        return next();
    };
})(typeof SuppressedError === "function" ? SuppressedError : function (error, suppressed, message) {
    var e = new Error(message);
    return e.name = "SuppressedError", e.error = error, e.suppressed = suppressed, e;
});
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rename, rm } from "node:fs/promises";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Drafts } from "../drafts.js";
import { json, record, text } from "../parse.js";
import { runProcess } from "../process.js";
import { MessagingError, selectChat, unreachable } from "../types.js";
import { composeBoxes, desktopChats, desktopMessages, parseSnapshot } from "./parse.js";
export class Desktop {
    dataDir;
    io;
    constructor(dataDir, io = { run: runProcess, installed: existsSync, platform: process.platform }) {
        this.dataDir = dataDir;
        this.io = io;
    }
    status(service) {
        const name = service === "slack" ? "Slack" : "Discord";
        if (this.io.platform !== "darwin")
            return { path: "accessibility", installed: false, note: `No token. Sign in with: omo-mods ${service} login. Reading the desktop app without a token works only on macOS.` };
        return { path: "accessibility", installed: this.io.installed(`/Applications/${name}.app`), note: "No token. Requires the signed-in macOS app, Accessibility permission and recognized English AX labels. Live capabilities are checked on use." };
    }
    async helper(service) {
        if (this.io.platform !== "darwin")
            throw new MessagingError("platform", "Reading the desktop app needs macOS. Here, sign in with a token: omo-mods " + service + " login."); // slop-ok: only macOS lets another program read the app's window; the token path covers the rest
        if (!this.status(service).installed)
            throw new MessagingError("app_missing", `${service === "slack" ? "Slack" : "Discord"} is not installed in /Applications. Install and sign in, or use token login.`);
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
                if (result.code !== 0)
                    throw new MessagingError("toolchain", "Cannot compile the AX helper. Install Xcode Command Line Tools with xcode-select --install.");
                await rename(target, binary);
            }
            finally {
                await rm(build, { recursive: true, force: true });
            }
        }
        return binary;
    }
    async execute(service, operation) {
        const env_1 = { stack: [], error: void 0, hasError: false };
        try {
            const command = await this.helper(service);
            const snapshotResult = await this.io.run({ command, args: [], input: JSON.stringify({ service, action: "snapshot" }) });
            if (snapshotResult.code !== 0)
                throw new MessagingError("ax", text(record(json(snapshotResult.stdout))["error"]));
            const snapshot = parseSnapshot(snapshotResult.stdout);
            const note = "Only exposed, loaded content. Open other chats manually (this may mark them read). Unread null means unavailable.";
            switch (operation.kind) {
                case "chats":
                case "unread": {
                    const chats = desktopChats(snapshot, service);
                    if (!chats.length)
                        throw new MessagingError("ax_unsupported", "No recognized chats are exposed by this AX tree. Open a chat manually or use token login.");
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
                case "status-set":
                case "status-clear":
                case "dnd":
                    throw new MessagingError("auth_required", "Slack status and do-not-disturb controls require an API token with the requested scopes.");
                case "read":
                case "draft":
                case "clear":
                case "send": break;
                default: return unreachable(operation);
            }
            const boxes = composeBoxes(snapshot);
            const chat = selectChat(boxes.map((box) => box.chat), operation.chat);
            const box = boxes.find((candidate) => candidate.chat.id === chat.id);
            if (!box)
                throw new MessagingError("ax_unsupported", "Open the intended chat manually; its compose box must be exposed.");
            switch (operation.kind) {
                case "read": {
                    const window = snapshot.windows.find((item) => item.title === box.window);
                    if (!window)
                        throw new MessagingError("ax_unsupported", "Chat window is not exposed.");
                    return { path: "accessibility", chat, messages: desktopMessages(window, service).slice(-operation.limit), truncated: snapshot.truncated, note };
                }
                case "draft":
                case "clear":
                case "send": break;
                default: return unreachable(operation);
            }
            if (snapshot.truncated)
                throw new MessagingError("ax_incomplete", "The AX tree is incomplete. No compose action is safe; use token login.");
            const drafts = new Drafts(this.dataDir);
            const scope = `${service}:accessibility`;
            const lock = __addDisposableResource(env_1, await drafts.lock(), true);
            void lock;
            let content = "";
            switch (operation.kind) {
                case "draft":
                    content = operation.text;
                    await drafts.stage(scope, chat, content);
                    break;
                case "send":
                    content = operation.text;
                    if (operation.chat !== chat.id || box.value !== operation.text)
                        throw new MessagingError("approval", "Not sent. Exact active chat ID and compose text must match the approved draft.");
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
            if (result.code !== 0)
                throw new MessagingError("ax", text(response["error"]));
            switch (operation.kind) {
                case "clear":
                    await drafts.clear(scope, chat.id);
                    return { ...response, path: "accessibility", chat: chat.id };
                case "draft": return { ...response, path: "accessibility", chat: chat.id, text: content, note };
                case "send": return { ...response, path: "accessibility", chat: chat.id, text: content, note: "Enter submitted; delivery is unverified. Check the app before clearing and redrafting. Do not retry blindly." };
                default: return unreachable(operation);
            }
        }
        catch (e_1) {
            env_1.error = e_1;
            env_1.hasError = true;
        }
        finally {
            const result_1 = __disposeResources(env_1);
            if (result_1)
                await result_1;
        }
    }
}
