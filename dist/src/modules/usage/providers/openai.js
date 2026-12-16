import { isRecord, num } from "../../../shared/data.js";
export function parseOpenAiCosts(body, now) {
    const data = isRecord(body) && Array.isArray(body.data) ? body.data : [];
    const dayStart = new Date(now);
    dayStart.setUTCHours(0, 0, 0, 0);
    let daily = 0;
    let monthly = 0;
    for (const bucket of data) {
        if (!isRecord(bucket) || !Array.isArray(bucket.results))
            continue;
        const startTime = num(bucket.start_time);
        for (const result of bucket.results) {
            if (!isRecord(result) || !isRecord(result.amount) || result.amount.currency !== "usd")
                continue;
            const value = num(result.amount.value);
            if (value === undefined)
                continue;
            monthly += value;
            if (startTime !== undefined && startTime * 1_000 >= dayStart.getTime())
                daily += value;
        }
    }
    return { daily, monthly };
}
export async function readOpenAiUsage(key, signal, adminKey = process.env.OPENAI_ADMIN_KEY) {
    const now = Date.now();
    const base = { windows: [], subLimits: [], models: [], tier: "included" };
    const response = await fetch("https://api.openai.com/v1/models", {
        headers: { Authorization: `Bearer ${key}`, Accept: "application/json" },
        ...(signal ? { signal } : {}),
    });
    if (!response.ok) {
        throw new Error(response.status === 401
            ? "OpenAI rejected the API key (HTTP 401)"
            : `OpenAI API returned HTTP ${response.status}`);
    }
    const admin = adminKey || (key.startsWith("sk-admin-") ? key : undefined);
    if (!admin) {
        return { ...base, error: "Organization spend requires an OpenAI Admin key (OPENAI_ADMIN_KEY); showing local spend" };
    }
    try {
        const startTime = Math.floor(now / 1_000) - 30 * 86_400;
        const costs = await fetch(`https://api.openai.com/v1/organization/costs?start_time=${startTime}&bucket_width=1d&limit=31`, {
            headers: { Authorization: `Bearer ${admin}`, Accept: "application/json" },
            ...(signal ? { signal } : {}),
        });
        if (!costs.ok)
            return { ...base, error: `OpenAI organization costs unavailable (HTTP ${costs.status})` };
        return { ...base, spend: { ...parseOpenAiCosts(await costs.json(), now), currency: "USD" } };
    }
    catch (error) {
        return { ...base, error: error instanceof Error ? error.message : String(error) };
    }
}
