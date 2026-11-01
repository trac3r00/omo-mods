import { Http } from "../http.js";
import { array, optionalText, record, text } from "../parse.js";
import { MessagingError, selectChat } from "../types.js";
export class DiscordClient {
    http;
    verified = false;
    constructor(token, fetcher) {
        // Deliberately no user authorization scheme or self-bot path.
        this.http = new Http("https://discord.com/api/v10/", `Bot ${token}`, fetcher);
    }
    async verifyBot() {
        if (this.verified)
            return;
        const user = record(await this.http.request({ path: "users/@me" }));
        if (user["bot"] !== true)
            throw new MessagingError("bot_required", "Discord requires a bot account. User tokens and self-bots are not supported.");
        this.verified = true;
    }
    chat(value, guild = "") {
        const channel = record(value);
        if (!channel["guild_id"] && !guild) {
            throw new MessagingError("guild_required", "This tool supports server channels only, not the user's private DMs.");
        }
        if (![0, 5, 10, 11, 12].includes(Number(channel["type"]))) {
            throw new MessagingError("channel_type", "Use a text channel or an existing thread, not a voice, category or forum container.");
        }
        const id = text(channel["id"]);
        return { id, name: `${guild || text(channel["guild_id"])}/#${text(channel["name"])}`, unread: null };
    }
    async chats() {
        await this.verifyBot();
        const chats = [];
        let after = "";
        for (;;) {
            const guilds = array(await this.http.request({ path: "users/@me/guilds", query: { limit: "200", after } }));
            for (const raw of guilds) {
                const guild = record(raw);
                const id = text(guild["id"]);
                after = id;
                let channels;
                try {
                    channels = array(await this.http.request({ path: `guilds/${encodeURIComponent(id)}/channels` }));
                }
                catch (error) {
                    if (error instanceof MessagingError && ["http_403", "http_404"].includes(error.code))
                        continue;
                    throw error;
                }
                for (const rawChannel of channels) {
                    const channel = record(rawChannel);
                    if (channel["type"] === 0 || channel["type"] === 5)
                        chats.push(this.chat(channel, text(guild["name"])));
                }
            }
            if (guilds.length < 200)
                return chats;
        }
    }
    async resolve(query) {
        await this.verifyBot();
        if (/^\d+$/.test(query))
            return this.chat(await this.http.request({ path: `channels/${query}` }));
        return selectChat(await this.chats(), query);
    }
    async read(chat, limit) {
        await this.verifyBot();
        const messages = [];
        let before = "";
        for (;;) {
            const page = array(await this.http.request({
                path: `channels/${encodeURIComponent(chat.id)}/messages`,
                query: { limit: String(Math.min(100, limit - messages.length)), ...(before ? { before } : {}) },
            }));
            for (const raw of page) {
                const message = record(raw);
                const author = record(message["author"]);
                messages.push({
                    id: text(message["id"]), sender: optionalText(author["global_name"]) || text(author["username"]),
                    time: text(message["timestamp"]),
                    text: text(message["content"]) || "[non-text message or content unavailable: check Message Content intent]",
                });
                before = text(message["id"]);
            }
            if (page.length === 0 || messages.length >= limit)
                return messages.slice(0, limit).reverse();
        }
    }
    validate(content) {
        if (content.length > 2_000)
            throw new MessagingError("length", "Discord bot messages are limited to 2,000 characters; shorten the draft.");
    }
    async post(chat, content) {
        await this.verifyBot();
        this.validate(content);
        const result = record(await this.http.request({
            path: `channels/${encodeURIComponent(chat.id)}/messages`,
            body: { content, allowed_mentions: { parse: [] } },
        }));
        if (text(result["channel_id"]) !== chat.id)
            throw new MessagingError("delivery", "Discord returned a different channel. Check delivery manually; do not retry.");
        return text(result["id"]);
    }
}
