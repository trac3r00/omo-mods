import { Http } from "../http.js";
import { array, count, optionalText, record, text } from "../parse.js";
import { MessagingError, selectChat, unreadFirst } from "../types.js";
export class SlackClient {
    http;
    names = new Map();
    constructor(token, fetcher) {
        this.http = new Http("https://slack.com/api/", `Bearer ${token}`, fetcher);
    }
    async call(path, query = {}) {
        return this.response(await this.http.request({ path, query }), path);
    }
    response(value, path = "chat.postMessage") {
        const result = record(value);
        if (result["ok"] !== true) {
            const code = optionalText(result["error"]);
            if (code === "missing_scope") {
                const scope = optionalText(result["needed"]) || ({
                    "users.profile.set": "users.profile:write",
                    "dnd.info": "dnd:read",
                    "dnd.setSnooze": "dnd:write",
                    "dnd.endSnooze": "dnd:write",
                }[path] ?? "the scope required by this Slack method");
                throw new MessagingError("missing_scope", `Slack needs ${scope}. Add that scope to the Slack app, reinstall it, then run omo-extension slack login again.`);
            }
            // Only known codes enter output; a malicious response must not echo a token.
            const known = ["missing_scope", "not_allowed_token_type", "invalid_auth", "token_revoked", "channel_not_found", "not_in_channel", "ratelimited"];
            throw new MessagingError(known.includes(code) ? code : "slack_api", `Slack rejected the request (${known.includes(code) ? code : "API error"}). Check scopes, channel membership and token status.`);
        }
        return result;
    }
    async user(id) {
        const cached = this.names.get(id);
        if (cached)
            return cached;
        try {
            const user = record((await this.call("users.info", { user: id }))["user"]);
            const profile = user["profile"] === undefined ? {} : record(user["profile"]);
            const name = optionalText(profile["display_name"]) || optionalText(user["real_name"]) || optionalText(user["name"]) || id;
            this.names.set(id, name);
            return name;
        }
        catch (error) {
            if (error instanceof MessagingError && error.code === "missing_scope")
                return id;
            throw error;
        }
    }
    async chat(value) {
        const channel = record(value);
        const id = text(channel["id"]);
        const name = optionalText(channel["name"]) || (channel["user"] ? await this.user(text(channel["user"])) : id);
        return { id, name, unread: count(channel["unread_count_display"] ?? channel["unread_count"]) };
    }
    async chats() {
        const chats = [];
        let cursor = "";
        do {
            const page = await this.call("conversations.list", { types: "public_channel,private_channel,mpim,im", exclude_archived: "true", limit: "200", cursor });
            for (const raw of array(page["channels"])) {
                const listed = await this.chat(raw);
                try {
                    chats.push(await this.chat((await this.call("conversations.info", { channel: listed.id }))["channel"]));
                }
                catch (error) {
                    if (!(error instanceof MessagingError) || !["missing_scope", "not_allowed_token_type", "not_in_channel"].includes(error.code))
                        throw error;
                    chats.push(listed);
                }
            }
            cursor = page["response_metadata"] === undefined ? "" : optionalText(record(page["response_metadata"])["next_cursor"]);
        } while (cursor);
        return unreadFirst(chats);
    }
    async resolve(query) {
        if (/^[CDG][A-Z0-9]+$/.test(query))
            return this.chat((await this.call("conversations.info", { channel: query }))["channel"]);
        return selectChat(await this.chats(), query);
    }
    async read(chat, limit) {
        const messages = [];
        let cursor = "";
        do {
            const page = await this.call("conversations.history", { channel: chat.id, limit: String(Math.min(100, limit - messages.length)), cursor });
            for (const raw of array(page["messages"])) {
                const message = record(raw);
                const user = optionalText(message["user"]);
                messages.push({
                    id: text(message["ts"]), time: text(message["ts"]),
                    sender: user ? await this.user(user) : optionalText(message["username"]) || "system/bot",
                    text: optionalText(message["text"]) || "[attachment or non-text message]",
                });
            }
            cursor = page["response_metadata"] === undefined ? "" : optionalText(record(page["response_metadata"])["next_cursor"]);
        } while (cursor && messages.length < limit);
        return messages.slice(0, limit).reverse();
    }
    validate(content) {
        if (content.length > 40_000)
            throw new MessagingError("length", "Slack text exceeds 40,000 characters; shorten it before drafting.");
    }
    async post(chat, content) {
        this.validate(content);
        const result = this.response(await this.http.request({
            path: "chat.postMessage",
            body: { channel: chat.id, text: content, mrkdwn: false, parse: "none", unfurl_links: false, unfurl_media: false },
        }), "chat.postMessage");
        if (text(result["channel"]) !== chat.id)
            throw new MessagingError("delivery", "Slack returned a different channel. Check delivery manually; do not retry.");
        return text(result["ts"]);
    }
    async openLink(query) {
        const chat = await this.resolve(query);
        const team = text((await this.call("auth.test"))["team_id"]);
        if (!team)
            throw new MessagingError("response", "Slack auth.test did not return a workspace ID.");
        const url = new URL("slack://channel");
        url.searchParams.set("team", team);
        url.searchParams.set("id", chat.id);
        return { chat, url: url.href };
    }
    async setStatus(statusText, emoji, expires) {
        const expiration = statusExpiration(expires);
        const result = await this.http.request({
            path: "users.profile.set",
            body: { profile: { status_text: statusText, status_emoji: emoji, status_expiration: expiration } },
        });
        return this.response(result, "users.profile.set");
    }
    async clearStatus() {
        const result = await this.http.request({
            path: "users.profile.set",
            body: { profile: { status_text: "", status_emoji: "", status_expiration: 0 } },
        });
        return this.response(result, "users.profile.set");
    }
    async dndInfo() {
        return this.call("dnd.info");
    }
    async setDnd(minutes) {
        const result = await this.http.request({ path: "dnd.setSnooze", body: { num_minutes: minutes } });
        return this.response(result, "dnd.setSnooze");
    }
    async clearDnd() {
        const result = await this.http.request({ path: "dnd.endSnooze", body: {} });
        return this.response(result, "dnd.endSnooze");
    }
}
export function statusExpiration(value, now = new Date()) {
    if (value === "never")
        return 0;
    if (value === "today") {
        const end = new Date(now);
        end.setHours(24, 0, 0, 0);
        return Math.floor(end.getTime() / 1000);
    }
    const match = /^([1-9]\d{0,3})([mh])$/.exec(value);
    if (!match)
        throw new MessagingError("usage", "Status expiry must be never, today, or a positive number of minutes/hours.");
    const amount = Number(match[1]);
    const seconds = amount * (match[2] === "h" ? 3600 : 60);
    return Math.floor(now.getTime() / 1000) + seconds;
}
