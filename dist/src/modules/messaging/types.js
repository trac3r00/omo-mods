export class MessagingError extends Error {
    name = "MessagingError";
    code;
    constructor(code, message) {
        super(message);
        this.code = code;
    }
}
export function unreachable(value) {
    throw new MessagingError("internal", `Unsupported variant: ${String(value)}`);
}
export function selectChat(chats, query) {
    const exact = chats.filter((chat) => chat.id === query || chat.name === query);
    const matches = exact.length ? exact : chats.filter((chat) => chat.name.toLocaleLowerCase().includes(query.toLocaleLowerCase()));
    const chat = matches[0];
    if (matches.length !== 1 || !chat) {
        throw new MessagingError("chat", matches.length ? "Several chats match. Use a channel ID from chats." : "Chat not found. Run chats and use a channel ID.");
    }
    return chat;
}
export function unreadFirst(chats) {
    return [...chats].sort((a, b) => (b.unread ?? -1) - (a.unread ?? -1));
}
