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
import { createHash, randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { mkdir, open, readFile, rename, unlink } from "node:fs/promises";
import { join } from "node:path";
import { json, record, text } from "./parse.js";
import { MessagingError } from "./types.js";
function isMissing(error) {
    return error instanceof Error && "code" in error && error.code === "ENOENT";
}
export function credentialScope(service, token) {
    return `${service}:api:${createHash("sha256").update(token).digest("hex")}`;
}
export class Drafts {
    root;
    constructor(dataDir) {
        this.root = join(dataDir, "messaging", "drafts");
    }
    path(scope, chat) {
        return join(this.root, `${createHash("sha256").update(JSON.stringify([scope, chat])).digest("hex")}.json`);
    }
    async lock() {
        await mkdir(this.root, { recursive: true, mode: 0o700 });
        const path = join(this.root, ".lock");
        try {
            const handle = await open(path, "wx", 0o600);
            await handle.close();
        }
        catch (error) {
            if (error instanceof Error && "code" in error && error.code === "EEXIST") {
                throw new MessagingError("busy", `Another messaging command holds ${path}. If its process died, remove that lock manually before retrying.`);
            }
            throw error;
        }
        return { [Symbol.asyncDispose]: () => unlink(path) };
    }
    async load(scope, chat) {
        try {
            const handle = await open(this.path(scope, chat), constants.O_RDONLY | constants.O_NOFOLLOW);
            let source;
            try {
                const stat = await handle.stat();
                if (process.platform !== "win32" && (stat.mode & 0o077) !== 0)
                    throw new MessagingError("draft_permissions", "Draft file permissions must be 0600. Clear and draft again.");
                source = await readFile(handle, "utf8");
            }
            finally {
                await handle.close();
            }
            const value = record(json(source));
            const state = value["state"];
            if (state !== "staged" && state !== "attempted")
                throw new MessagingError("draft", "Invalid draft state. Clear and draft again.");
            return { scope: text(value["scope"]), chat: text(value["chat"]), text: text(value["text"]), state };
        }
        catch (error) {
            if (isMissing(error))
                return undefined;
            throw error;
        }
    }
    async save(draft) {
        const env_1 = { stack: [], error: void 0, hasError: false };
        try {
            const path = this.path(draft.scope, draft.chat);
            const temp = `${path}.${randomUUID()}`;
            const handle = __addDisposableResource(env_1, await open(temp, "wx", 0o600), true);
            await handle.writeFile(JSON.stringify(draft), "utf8");
            await rename(temp, path);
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
    async stage(scope, chat, content) {
        const existing = await this.load(scope, chat.id);
        if (existing && (existing.text !== content || existing.state !== "staged")) {
            throw new MessagingError("draft_exists", "A different draft or an uncertain send exists. Check delivery, then clear before drafting again.");
        }
        await this.save({ scope, chat: chat.id, text: content, state: "staged" });
    }
    async approved(scope, chat, content) {
        const draft = await this.load(scope, chat);
        if (!draft || draft.state !== "staged" || draft.scope !== scope || draft.chat !== chat || draft.text !== content) {
            throw new MessagingError("approval", "Not sent. Use the exact chat ID and exact staged text printed by draft, after explicit user approval.");
        }
    }
    async attempt(scope, chat, content) {
        await this.save({ scope, chat, text: content, state: "attempted" });
    }
    async clear(scope, chat) {
        try {
            await unlink(this.path(scope, chat));
        }
        catch (error) {
            if (!isMissing(error))
                throw error;
        }
    }
}
