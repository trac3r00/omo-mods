import { forecastAccount } from "../usage/forecast.js";
import { isRecord, readJson, writeJsonAtomic } from "../../shared/data.js";
export const DEFAULT_BACKLOG = { auto: false, minUnusedPercent: 30, maxRunning: 2, minGapMinutes: 60 };
export class BacklogStore {
    path;
    constructor(path) {
        this.path = path;
    }
    read() {
        const doc = readJson(this.path, {});
        const record = isRecord(doc) ? doc : {};
        return {
            items: Array.isArray(record.items) ? record.items : [],
            config: { ...DEFAULT_BACKLOG, ...(isRecord(record.config) ? record.config : {}) },
            ...(typeof record.lastStartAt === "number" ? { lastStartAt: record.lastStartAt } : {}),
        };
    }
    write(doc) {
        writeJsonAtomic(this.path, doc);
    }
    update(change) {
        const next = change(this.read());
        this.write(next);
        return next;
    }
}
export function findOpportunity(accounts, history, now, minUnusedPercent) {
    const found = accounts
        .filter((account) => account.source === "subscription" && !account.error)
        .flatMap((account) => {
        const forecast = forecastAccount(account, history, now);
        return forecast?.unusedAtReset !== undefined && forecast.unusedAtReset >= minUnusedPercent
            ? [{ provider: account.provider, label: account.label, windowLabel: forecast.windowLabel, unusedPercent: forecast.unusedAtReset, ...(forecast.resetsAt !== undefined ? { resetsAt: forecast.resetsAt } : {}) }]
            : [];
    });
    return found.sort((a, b) => (a.resetsAt ?? Infinity) - (b.resetsAt ?? Infinity))[0];
}
export function modelProvider(model) {
    const slash = model?.indexOf("/") ?? -1;
    return model && slash > 0 ? model.slice(0, slash) : undefined;
}
export function pickItem(items, opportunity) {
    const queued = items.filter((item) => item.state === "queued").sort((a, b) => a.addedAt - b.addedAt);
    return queued.find((item) => modelProvider(item.model) === opportunity.provider) ?? queued.find((item) => item.model === undefined);
}
export function parseAdd(words) {
    const list = [...words];
    let model;
    const flag = list.indexOf("--model");
    if (flag !== -1) {
        model = list[flag + 1];
        if (!model || !model.includes("/"))
            throw new Error("usage: /backlog add [--model provider/model] <task>");
        list.splice(flag, 2);
    }
    const prompt = list.join(" ").trim();
    if (!prompt)
        throw new Error("usage: /backlog add [--model provider/model] <task>");
    return { ...(model ? { model } : {}), prompt };
}
