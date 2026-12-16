import { isRecord, readJson, writeJsonAtomic } from "../../../shared/data.js";
export const STATUS_PAGES = {
    claude: { title: "Claude", url: "https://status.claude.com/api/v2/summary.json", home: "https://status.claude.com" },
    openai: { title: "OpenAI", url: "https://status.openai.com/api/v2/summary.json", home: "https://status.openai.com" },
};
const PROVIDER_PAGES = {
    "anthropic-subscription": "claude",
    anthropic: "claude",
    "chatgpt-subscription": "openai",
    "openai-codex": "openai",
    openai: "openai",
};
export function statusPageFor(provider) {
    return provider ? PROVIDER_PAGES[provider] : undefined;
}
export function operational(status) {
    return !!status && !status.error && status.indicator === "none" && status.incidents.length === 0;
}
export function parseSummary(page, body, now) {
    if (!isRecord(body) || !isRecord(body.status))
        throw new Error("status page answered without a status block");
    const incidents = Array.isArray(body.incidents) ? body.incidents : [];
    return {
        page,
        indicator: typeof body.status.indicator === "string" ? body.status.indicator : "unknown",
        description: typeof body.status.description === "string" ? body.status.description : "",
        incidents: incidents.filter(isRecord).map((incident) => ({
            name: typeof incident.name === "string" ? incident.name : "incident",
            impact: typeof incident.impact === "string" ? incident.impact : "unknown",
            status: typeof incident.status === "string" ? incident.status : "unknown",
            ...(typeof incident.updated_at === "string" ? { updatedAt: incident.updated_at } : {}),
            ...(typeof incident.shortlink === "string" ? { url: incident.shortlink } : {}),
        })),
        fetchedAt: now,
    };
}
export async function fetchStatus(page, now, fetchImpl = fetch) {
    try {
        const response = await fetchImpl(STATUS_PAGES[page].url, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(10_000) });
        if (!response.ok)
            throw new Error(`status page answered HTTP ${response.status}`);
        return parseSummary(page, await response.json(), now);
    }
    catch (error) {
        return { page, indicator: "unknown", description: "", incidents: [], fetchedAt: now, error: error instanceof Error ? error.message : String(error) };
    }
}
export function statusSummary(status) {
    const title = STATUS_PAGES[status.page].title;
    if (status.error)
        return `${title}: status page unreachable (${status.error})`;
    if (operational(status))
        return `${title}: operational`;
    const incident = status.incidents[0];
    return `${title}: ${status.description || status.indicator}${incident ? ` · ${incident.name} (${incident.status})` : ""}`;
}
export class StatusCache {
    path;
    constructor(path) {
        this.path = path;
    }
    all() {
        const doc = readJson(this.path, {});
        return isRecord(doc) ? doc : {};
    }
    get(page) {
        return this.all()[page];
    }
    async refresh(pages, now, maxAgeMs, fetchImpl) {
        const current = this.all();
        const due = pages.filter((page) => {
            const cached = current[page];
            return cached === undefined || now - cached.fetchedAt >= maxAgeMs;
        });
        if (due.length === 0)
            return current;
        const fresh = await Promise.all(due.map((page) => fetchStatus(page, now, fetchImpl)));
        const next = { ...this.all(), ...Object.fromEntries(fresh.map((s) => [s.page, s])) };
        writeJsonAtomic(this.path, next);
        return next;
    }
}
