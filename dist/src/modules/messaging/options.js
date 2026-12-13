import { MessagingError } from "./types.js";
export function parseOptions(argv) {
    const positional = [];
    let json = false;
    let yes = false;
    let limit = 30;
    let hasLimit = false;
    let literal = false;
    let emoji = "";
    let hasEmoji = false;
    let expires = "today";
    let hasExpires = false;
    for (let i = 0; i < argv.length; i++) {
        const value = argv[i];
        if (value === undefined)
            break;
        if (literal) {
            positional.push(value);
            continue;
        }
        switch (value) {
            case "--":
                literal = true;
                break;
            case "--json":
                json = true;
                break;
            case "--yes":
                yes = true;
                break;
            case "--emoji":
                emoji = argv[++i] ?? "";
                hasEmoji = true;
                break;
            case "--expires":
                expires = argv[++i] ?? "";
                hasExpires = true;
                break;
            case "-n":
            case "--limit": {
                const raw = argv[++i] ?? "";
                if (!/^[1-9]\d*$/.test(raw) || Number(raw) > 1000)
                    throw new MessagingError("usage", "-n needs a positive integer up to 1000.");
                limit = Number(raw);
                hasLimit = true;
                break;
            }
            default:
                if (value.startsWith("--"))
                    throw new MessagingError("usage", "Unknown option. Use -- before literal text starting with --.");
                positional.push(value);
        }
    }
    const [name = "status", chat, content] = positional;
    if (yes && !["send", "status-set", "status-clear", "dnd"].includes(name))
        throw new MessagingError("usage", "--yes is only valid with send, status-set, status-clear, or dnd on/off.");
    if (hasLimit && name !== "read")
        throw new MessagingError("usage", "-n is only valid with read.");
    if (hasEmoji && name !== "status-set")
        throw new MessagingError("usage", "--emoji is only valid with status-set.");
    if (hasExpires && name !== "status-set")
        throw new MessagingError("usage", "--expires is only valid with status-set.");
    switch (name) {
        case "status":
        case "login":
        case "logout":
        case "help":
            if (positional.length > 1)
                throw new MessagingError("usage", `${name} takes no arguments. Tokens must be supplied on stdin, never in argv.`);
            return { command: { kind: name }, json };
        case "chats":
            if (positional.length !== 1)
                throw new MessagingError("usage", "Usage: chats [--json]");
            return { command: { kind: "chats" }, json };
        case "unread":
            if (positional.length !== 1)
                throw new MessagingError("usage", "Usage: unread [--json]");
            return { command: { kind: "unread" }, json };
        case "open":
            if (positional.length > 2 || (chat !== undefined && !chat.trim()))
                throw new MessagingError("usage", "Usage: open [CHAT]");
            return { command: { kind: "open", ...(chat === undefined ? {} : { chat }) }, json };
        case "read":
        case "clear":
            if (positional.length !== 2 || !chat?.trim())
                throw new MessagingError("usage", `Usage: ${name} CHAT`);
            return { command: name === "read" ? { kind: "read", chat, limit } : { kind: "clear", chat }, json };
        case "draft":
        case "send":
            if (positional.length !== 3 || !chat?.trim() || !content?.trim())
                throw new MessagingError("usage", `Usage: ${name} CHAT "text"${name === "send" ? " --yes" : ""}`);
            if (name === "send" && !yes)
                throw new MessagingError("approval", "Not sent. --yes requires explicit user approval of the exact chat and text. Draft first.");
            return { command: { kind: name, chat, text: content }, json };
        case "status-set":
            if (positional.length !== 2 || !chat?.trim())
                throw new MessagingError("usage", "Usage: status-set TEXT [--emoji :name:] [--expires 30m|1h|today|never] [--yes]");
            if (hasEmoji && !/^:[a-z0-9_+-]+:$/i.test(emoji))
                throw new MessagingError("usage", "--emoji must be a Slack emoji name such as :wave:.");
            if (!/^(?:never|today|[1-9]\d{0,3}[mh])$/.test(expires))
                throw new MessagingError("usage", "--expires must be never, today, or a positive number of minutes/hours.");
            return { command: { kind: "status-set", text: chat, emoji, expires, yes }, json };
        case "status-clear":
            if (positional.length !== 1)
                throw new MessagingError("usage", "Usage: status-clear [--yes]");
            return { command: { kind: "status-clear", yes }, json };
        case "dnd":
            if (chat === "status" && positional.length === 2 && !yes)
                return { command: { kind: "dnd", action: "status", yes: false }, json };
            if (chat === "off" && positional.length === 2)
                return { command: { kind: "dnd", action: "off", yes }, json };
            if (chat === "on" && positional.length === 3 && content && /^[1-9]\d{0,3}$/.test(content) && Number(content) <= 1440) {
                return { command: { kind: "dnd", action: "on", minutes: Number(content), yes }, json };
            }
            throw new MessagingError("usage", "Usage: dnd status | dnd on MINUTES --yes | dnd off --yes (MINUTES 1..1440).");
        default: throw new MessagingError("usage", "Unknown command. Use chats, read, draft, send, clear, login, logout, status, or help.");
    }
}
