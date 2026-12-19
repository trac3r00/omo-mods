import { isRecord } from "../../shared/data.js";
const LEAD = 'The user explicitly invoked the "';
const BLOCK = /The user explicitly invoked the "([\w:-]+)" skill\. Follow the instructions in <skill-instruction> as binding for this request, while respecting higher-priority instructions\.\n\n<skill-instruction name="\1" location="[^"\n]+">\n([\s\S]*?)\n<\/skill-instruction>\n\n/gy;
/** Only the current wire request proves the earlier copy survived compaction or a branch switch. */
export function compactTxSkills(payload) {
    if (!isRecord(payload))
        return;
    const key = ["messages", "input", "contents"].find(k => Array.isArray(payload[k]));
    if (!key)
        return;
    const messages = payload[key];
    const field = key === "contents" ? "parts" : "content";
    const previous = new Map();
    let updated;
    function compact(text) {
        if (!text.startsWith(LEAD))
            return text;
        const marker = text.indexOf("<user-request>\n");
        if (marker < 0 || !text.includes('<tx-mode tier="heavy"', marker) || !text.endsWith("</tx-mode>\n</user-request>"))
            return text;
        const prefix = text.slice(0, marker);
        const blocks = [...prefix.matchAll(BLOCK)];
        const last = blocks.at(-1);
        if (!last || last.index + last[0].length !== prefix.length)
            return text;
        let result = "";
        for (const [full, name, body] of blocks) {
            if (!name || !body)
                return text;
            if (body.length > 512 && previous.get(name) === full) {
                result += full.replace(body, () => `Reapply the complete "${name}" instructions from the previous full invocation above to this request. No prior task or approval carries over.`);
            }
            else {
                previous.set(name, full);
                result += full;
            }
        }
        return result + text.slice(marker);
    }
    for (const [i, message] of messages.entries()) {
        if (!isRecord(message) || message.role !== "user")
            continue;
        const content = message[field];
        let next = content;
        if (typeof content === "string")
            next = compact(content);
        else if (Array.isArray(content)) {
            // Providers may merge consecutive user turns into one list of text parts.
            let parts;
            for (const [j, part] of content.entries()) {
                if (!isRecord(part) || typeof part.text !== "string" || part.thought)
                    continue;
                if (part.type !== "text" && part.type !== "input_text" && !(field === "parts" && part.type === undefined))
                    continue;
                const text = compact(part.text);
                if (text === part.text)
                    continue;
                parts ??= content.slice();
                parts[j] = { ...part, text };
            }
            next = parts ?? content;
        }
        if (next === content)
            continue;
        updated ??= messages.slice();
        updated[i] = { ...message, [field]: next };
    }
    return updated ? { ...payload, [key]: updated } : undefined;
}
