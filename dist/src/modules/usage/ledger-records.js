import { isRecord, num } from "../../shared/data.js";
import { localDay } from "./util.js";
function tokens(usage, totalTokens, cost) {
    const input = num(usage.input) ?? 0;
    const output = num(usage.output) ?? 0;
    const cacheRead = num(usage.cacheRead) ?? 0;
    const cacheWrite = num(usage.cacheWrite) ?? 0;
    const total = num(totalTokens) ?? input + output + cacheRead + cacheWrite;
    return { messages: 1, input, output, cacheRead, cacheWrite, total, cost: num(cost) ?? 0 };
}
function parseRecord(line, metric) {
    let entry;
    try {
        entry = JSON.parse(line);
    }
    catch {
        return undefined;
    }
    if (!isRecord(entry))
        return undefined;
    if (metric) {
        if (entry.type !== "metric" || typeof entry.model !== "string" || !entry.model.includes("/"))
            return undefined;
        const at = num(entry.at);
        const aggregate = tokens(entry, undefined, entry.cost);
        if (at === undefined || aggregate.total === 0)
            return undefined;
        const key = `aside:${at}:${entry.model}:${aggregate.total}:${aggregate.output}`;
        return { key, day: localDay(at), bucket: entry.model, aggregate };
    }
    const message = entry.message;
    if (entry.type !== "message" || !isRecord(message))
        return undefined;
    if (message.role !== "assistant" || !isRecord(message.usage))
        return undefined;
    const usage = message.usage;
    const aggregate = tokens(usage, usage.totalTokens, isRecord(usage.cost) ? usage.cost.total : undefined);
    if (aggregate.total === 0)
        return undefined;
    const at = num(message.timestamp) ?? (typeof entry.timestamp === "string" ? Date.parse(entry.timestamp) : Number.NaN);
    if (!Number.isFinite(at))
        return undefined;
    const provider = typeof message.provider === "string" ? message.provider : "unknown";
    const model = typeof message.model === "string" ? message.model : "unknown";
    const key = `${at}:${provider}:${model}:${aggregate.total}:${aggregate.output}`;
    return { key, day: localDay(at), bucket: `${provider}/${model}`, aggregate };
}
export function parseUsageLine(line) {
    const metric = line.includes('"type":"metric"');
    if (!metric && (!line.includes('"usage"') || !line.includes('"assistant"')))
        return undefined;
    return parseRecord(line, metric);
}
const METRIC = Buffer.from('"type":"metric"');
const USAGE = Buffer.from('"usage"');
const ASSISTANT = Buffer.from('"assistant"');
export function* usageRecords(chunk, lastNewline) {
    function nextOrEnd(marker, from) {
        const hit = chunk.indexOf(marker, from);
        return hit === -1 ? chunk.length : hit;
    }
    let metric = nextOrEnd(METRIC, 0);
    let usage = nextOrEnd(USAGE, 0);
    let assistant = -1;
    while (true) {
        const hit = Math.min(metric, usage);
        if (hit >= lastNewline)
            return;
        const start = chunk.lastIndexOf(0x0a, hit) + 1;
        const end = chunk.indexOf(0x0a, hit);
        const isMetric = metric < end;
        if (isMetric)
            metric = nextOrEnd(METRIC, end + 1);
        if (usage < end)
            usage = nextOrEnd(USAGE, end + 1);
        if (!isMetric) {
            if (assistant < start)
                assistant = nextOrEnd(ASSISTANT, start);
            if (assistant >= end)
                continue;
        }
        const parsed = parseRecord(chunk.toString("utf8", start, end), isMetric);
        if (parsed)
            yield parsed;
    }
}
