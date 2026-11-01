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
import { Drafts } from "./drafts.js";
import { MessagingError, unreachable } from "./types.js";
export async function apiCommand(context, operation) {
    const { api, drafts, scope } = context;
    switch (operation.kind) {
        case "chats": return { path: "api", chats: await api.chats(), note: "Unread null means unavailable. API reads do not mark messages read." };
        case "unread": {
            const chats = await api.chats();
            return {
                path: "api",
                chats: chats.filter((chat) => (chat.unread ?? 0) > 0),
                unknown: chats.filter((chat) => chat.unread === null).map(({ id, name }) => ({ id, name })),
                note: "Only known unread counts are included; unknown counts are listed separately.",
            };
        }
        case "open": {
            if (!operation.chat)
                return { path: "api", url: "slack://open" };
            if (!api.openLink)
                throw new MessagingError("unsupported", "Opening a named Slack conversation requires an API token.");
            return { path: "api", ...(await api.openLink(operation.chat)) };
        }
        case "read": {
            const chat = await api.resolve(operation.chat);
            return { path: "api", chat, messages: await api.read(chat, operation.limit) };
        }
        case "draft": {
            const env_1 = { stack: [], error: void 0, hasError: false };
            try {
                api.validate(operation.text);
                const chat = await api.resolve(operation.chat);
                const lock = __addDisposableResource(env_1, await drafts.lock(), true);
                void lock;
                await drafts.stage(scope, chat, operation.text);
                return { path: "api", status: "drafted", chat: chat.id, name: chat.name, text: operation.text, sent: false };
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
        case "clear": {
            const env_2 = { stack: [], error: void 0, hasError: false };
            try {
                const chat = await api.resolve(operation.chat);
                const lock = __addDisposableResource(env_2, await drafts.lock(), true);
                void lock;
                await drafts.clear(scope, chat.id);
                return { path: "api", status: "cleared", chat: chat.id };
            }
            catch (e_2) {
                env_2.error = e_2;
                env_2.hasError = true;
            }
            finally {
                const result_2 = __disposeResources(env_2);
                if (result_2)
                    await result_2;
            }
        }
        case "send": {
            const env_3 = { stack: [], error: void 0, hasError: false };
            try {
                const lock = __addDisposableResource(env_3, await drafts.lock(), true);
                void lock;
                // No name resolution before approval: only the canonical ID printed by draft is accepted.
                await drafts.approved(scope, operation.chat, operation.text);
                api.validate(operation.text);
                const chat = await api.resolve(operation.chat);
                if (chat.id !== operation.chat)
                    throw new MessagingError("approval", "Send requires the exact staged channel ID.");
                await drafts.attempt(scope, chat.id, operation.text);
                const message = await api.post(chat, operation.text);
                await drafts.clear(scope, chat.id);
                return { path: "api", status: "sent", chat: chat.id, text: operation.text, message, sent: true };
            }
            catch (e_3) {
                env_3.error = e_3;
                env_3.hasError = true;
            }
            finally {
                const result_3 = __disposeResources(env_3);
                if (result_3)
                    await result_3;
            }
        }
        case "status-set":
            if (!operation.yes)
                throw new MessagingError("approval", "Slack status was not changed; use the preview, then repeat with --yes after explicit approval.");
            if (!api.setStatus)
                throw new MessagingError("unsupported", "Slack status is not supported by this connection.");
            await api.setStatus(operation.text, operation.emoji, operation.expires);
            return { path: "api", status: "updated", text: operation.text, emoji: operation.emoji, expires: operation.expires };
        case "status-clear":
            if (!operation.yes)
                throw new MessagingError("approval", "Slack status was not cleared; repeat with --yes after explicit approval.");
            if (!api.clearStatus)
                throw new MessagingError("unsupported", "Slack status is not supported by this connection.");
            await api.clearStatus();
            return { path: "api", status: "cleared" };
        case "dnd":
            switch (operation.action) {
                case "status":
                    if (!api.dndInfo)
                        throw new MessagingError("unsupported", "Slack do-not-disturb is not supported by this connection.");
                    return { path: "api", dnd: await api.dndInfo() };
                case "on":
                    if (!operation.yes)
                        throw new MessagingError("approval", "Do not disturb was not changed; repeat with --yes after explicit approval.");
                    if (!api.setDnd || operation.minutes === undefined)
                        throw new MessagingError("unsupported", "Slack do-not-disturb is not supported by this connection.");
                    return { path: "api", dnd: await api.setDnd(operation.minutes) };
                case "off":
                    if (!operation.yes)
                        throw new MessagingError("approval", "Do not disturb was not changed; repeat with --yes after explicit approval.");
                    if (!api.clearDnd)
                        throw new MessagingError("unsupported", "Slack do-not-disturb is not supported by this connection.");
                    return { path: "api", dnd: await api.clearDnd() };
                default: return unreachable(operation.action);
            }
        default: return unreachable(operation);
    }
}
