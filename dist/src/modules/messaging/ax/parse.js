import { array, count, json, record, text } from "../parse.js";
import { MessagingError, unreadFirst, unreachable } from "../types.js";
export function parseSnapshot(source) {
    const result = record(json(source));
    if (typeof result["truncated"] !== "boolean")
        throw new MessagingError("ax_parse", "Invalid AX snapshot.");
    const windows = array(result["windows"]).map((raw) => {
        const window = record(raw);
        const nodes = array(window["nodes"]).map((rawNode, index) => {
            const node = record(rawNode);
            const parent = node["parent"];
            if (node["index"] !== index || typeof parent !== "number" || !Number.isInteger(parent) || parent < -1 || parent >= index) {
                throw new MessagingError("ax_parse", "Invalid AX tree ordering.");
            }
            return { index, parent, role: text(node["role"]), label: text(node["label"]), value: text(node["value"]), identifier: text(node["identifier"]), url: text(node["url"]) };
        });
        return { title: text(window["title"]), nodes };
    });
    return { windows, truncated: result["truncated"] };
}
export function composeBoxes(snapshot) {
    return snapshot.windows.flatMap((window) => window.nodes
        .filter((node) => ["AXTextArea", "AXTextField"].includes(node.role) && /^Message .+/.test(node.label))
        .map((node) => ({
        chat: { id: `${window.title} :: ${node.label}`, name: node.label.slice("Message ".length), unread: null },
        window: window.title, label: node.label, value: node.value,
    })));
}
export function desktopChats(snapshot, service) {
    const links = [];
    for (const node of snapshot.windows.flatMap((window) => window.nodes)) {
        if (node.role !== "AXLink")
            continue;
        let valid;
        switch (service) {
            case "slack":
                valid = /^https:\/\/app\.slack\.com\/client\/T[A-Z0-9]+\/[CDG][A-Z0-9]+(?:[/?#]|$)/.test(node.url);
                break;
            case "discord":
                valid = /^https:\/\/(?:www\.)?discord\.com\/channels\/(?:@me|\d+)\/\d+(?:[/?#]|$)/.test(node.url);
                break;
            default: return unreachable(service);
        }
        if (!valid || links.some((chat) => chat.id === node.url))
            continue;
        const unread = /\b(\d+)\s+(?:unread|new)\b/i.exec(node.label)?.[1];
        links.push({ id: node.url, name: node.label || node.value || node.url, unread: unread ? count(Number(unread)) : null });
    }
    return unreadFirst([...composeBoxes(snapshot).map((box) => box.chat), ...links]);
}
export function desktopMessages(window, service) {
    const messages = [];
    for (const node of window.nodes) {
        let message;
        switch (service) {
            case "slack":
                message = /^(?:message_container|message-)\b/.test(node.identifier);
                break;
            case "discord":
                message = /^chat-messages-\d+-\d+$/.test(node.identifier);
                break;
            default: return unreachable(service);
        }
        if (!message)
            continue;
        const descendants = new Set([node.index]);
        const texts = [];
        for (const child of window.nodes.slice(node.index + 1)) {
            if (!descendants.has(child.parent))
                continue;
            descendants.add(child.index);
            if (child.role === "AXStaticText" && child.value)
                texts.push(child.value);
        }
        const body = texts.join("\n") || node.value || node.label;
        if (body)
            messages.push({ id: node.identifier, sender: "[AX content; sender/time not separated]", time: "", text: body });
    }
    if (!messages.length)
        throw new MessagingError("ax_unsupported", "No recognized message rows are exposed by this desktop layout. Use token login; AX cannot reliably read this conversation.");
    return messages;
}
