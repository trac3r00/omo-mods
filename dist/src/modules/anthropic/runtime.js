import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { AnthropicBudget } from "./budget.js";
import { recordApiRequest } from "./metrics.js";
import { isApiProvider } from "../usage/insights.js";
import { Analytics } from "../usage/analytics.js";
import { extensionDataDir } from "../../shared/paths.js";
const budgetAnalytics = new Map();
function budgetBaseline(agentDir, now) {
    const path = join(extensionDataDir(agentDir), "usage", `budget-analytics-${process.pid}.json`);
    let analytics = budgetAnalytics.get(path);
    if (!analytics) {
        analytics = new Analytics(join(agentDir, "sessions"), path);
        budgetAnalytics.set(path, analytics);
    }
    analytics.scan(now);
    const fingerprints = new Map();
    for (const key of analytics.recordedMessageKeys()) {
        const [timestamp, provider, model, totalTokens, output] = key.split(":");
        const fingerprint = {
            timestamp: Number(timestamp), provider: provider ?? "", model: model ?? "",
            totalTokens: Number(totalTokens), output: Number(output),
        };
        if (Number.isSafeInteger(fingerprint.timestamp) && fingerprint.provider && fingerprint.model &&
            Number.isSafeInteger(fingerprint.totalTokens) && Number.isSafeInteger(fingerprint.output)) {
            fingerprints.set(key, fingerprint);
        }
    }
    const days = Object.entries(analytics.data().models).map(([day, buckets]) => ({
        day,
        spendUsd: Object.entries(buckets).reduce((sum, [bucket, perf]) => sum + (isApiProvider(bucket.split("/")[0] ?? "") ? perf.cost : 0), 0),
    }));
    return { days, recordedFingerprints: [...fingerprints.values()], watermark: `${path}:${now}` };
}
function finalFingerprint(message) {
    const usage = message.usage;
    if (!usage || usage.totalTokens <= 0)
        return undefined;
    return {
        timestamp: message.timestamp, provider: message.provider, model: message.model,
        totalTokens: usage.totalTokens, output: usage.output,
    };
}
function estimateUsd(model, payload, serializedBytes) {
    const body = typeof payload === "object" && payload !== null ? payload : {};
    const encoded = new TextEncoder().encode(JSON.stringify(body));
    const imageBlocks = body.messages && Array.isArray(body.messages)
        ? body.messages.flatMap((message) => typeof message === "object" && message !== null && "content" in message && Array.isArray(message.content)
            ? message.content.filter((block) => typeof block === "object" && block !== null && "type" in block && block.type === "image")
            : []).length
        : 0;
    const inputTokens = Math.max(serializedBytes, encoded.length) + imageBlocks * 4_784;
    const outputTokens = typeof body.max_tokens === "number" ? body.max_tokens : model.maxTokens;
    const rates = model.cost.tiers?.reduce((current, tier) => inputTokens > tier.inputTokensAbove ? tier : current, model.cost) ?? model.cost;
    const inputRate = rates.input;
    const cacheWriteRate = Math.max(inputRate * 2, rates.cacheWrite, rates.cacheRead);
    return (inputTokens * cacheWriteRate + outputTokens * rates.output) / 1_000_000;
}
function errorStatus(error) {
    if (typeof error !== "object" || error === null || !("status" in error))
        return null;
    const status = error.status;
    return typeof status === "number" && Number.isFinite(status) ? status : null;
}
export function buildAnthropicOptions(policy, options = {}) {
    return {
        ...options,
        timeoutMs: policy.timeoutMs,
        maxRetries: policy.maxRetries,
        maxRetryDelayMs: policy.maxRetryDelayMs,
        cacheRetention: policy.cacheRetention,
        extraBody: {
            ...options.extraBody,
            service_tier: policy.serviceTier,
        },
    };
}
export function createAnthropicStream(policy, nativeStream, agentDir) {
    return (model, context, options) => {
        if (!agentDir)
            return nativeStream(model, context, buildAnthropicOptions(policy, options));
        const configPath = join(extensionDataDir(agentDir), "usage", "config.json");
        let limits = {};
        let configText;
        try {
            configText = readFileSync(configPath, "utf8");
        }
        catch (error) {
            if (typeof error !== "object" || error === null || !("code" in error) || error.code !== "ENOENT")
                throw error;
        }
        if (configText !== undefined) {
            const parsed = JSON.parse(configText);
            if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed))
                throw new TypeError("usage config must be an object");
            const spendCap = parsed.spendCap;
            if (spendCap !== undefined) {
                if (typeof spendCap !== "object" || spendCap === null || Array.isArray(spendCap))
                    throw new TypeError("usage spendCap must be an object");
                for (const key of ["dailyUsd", "monthlyUsd"]) {
                    const value = spendCap[key];
                    if (value !== undefined && (typeof value !== "number" || !Number.isFinite(value) || value < 0))
                        throw new TypeError(`usage spendCap.${key} must be nonnegative`);
                    if (value !== undefined)
                        limits[key] = value;
                }
            }
        }
        const hasCap = limits.dailyUsd !== undefined || limits.monthlyUsd !== undefined;
        const budget = hasCap ? new AnthropicBudget({
            agentDir, limits, baseline: budgetBaseline(agentDir, Date.now()),
        }) : undefined;
        const requestId = randomUUID();
        const startedAt = Date.now();
        const startedClock = performance.now();
        let attempts = 0;
        let dispatched = false;
        let uncertainDispatch = false;
        let earlierUncertainDispatch = false;
        let status = null;
        let firstOutputMs = null;
        let firstOutputObserved = false;
        let reservation;
        let settled = false;
        const outcomeState = { value: "error" };
        let blockedError;
        let metricsRecorded = false;
        const setOutcomeUnlessBlocked = (value) => {
            if (outcomeState.value !== "blocked")
                outcomeState.value = value;
        };
        const record = (message) => {
            if (metricsRecorded)
                return;
            metricsRecorded = true;
            try {
                recordApiRequest(agentDir, {
                    requestId, provider: policy.id, model: model.id, startedAt,
                    durationMs: performance.now() - startedClock, firstOutputMs,
                    httpAttempts: attempts, status, outcome: outcomeState.value,
                    inputTokens: message?.usage.input, outputTokens: message?.usage.output,
                    cacheReadTokens: message?.usage.cacheRead, cacheWriteTokens: message?.usage.cacheWrite,
                    cacheWrite1hTokens: message?.usage.cacheWrite1h, costUSD: message?.usage.cost.total,
                });
            }
            catch (error) {
                if (error instanceof Error && error.message.includes("database is locked")) {
                    process.stderr.write("omo-mods: Anthropic request metrics storage unavailable (database locked)\n");
                }
                else {
                    process.stderr.write("omo-mods: Anthropic request metrics storage unavailable\n");
                }
            }
        };
        const originalFetch = options?.fetch ?? globalThis.fetch;
        const countedFetch = Object.assign(async (input, init) => {
            const body = init?.body;
            let payloadBody = body;
            let serializedBytes = 0;
            if (typeof body === "string") {
                serializedBytes = new TextEncoder().encode(body).length;
                try {
                    payloadBody = JSON.parse(body);
                }
                catch { /* Opaque bodies are estimated by byte length. */ }
            }
            else if (body instanceof Uint8Array) {
                serializedBytes = body.byteLength;
                try {
                    payloadBody = JSON.parse(new TextDecoder().decode(body));
                }
                catch { /* Opaque bodies are estimated by byte length. */ }
            }
            else if (body === undefined && input instanceof Request) {
                const text = await input.clone().text();
                serializedBytes = new TextEncoder().encode(text).length;
                try {
                    payloadBody = JSON.parse(text);
                }
                catch { /* Opaque bodies are estimated by byte length. */ }
            }
            if (!reservation && hasCap) {
                const estimate = estimateUsd(model, payloadBody, serializedBytes);
                const admission = budget.reserve({ requestId, estimateUsd: estimate, timestamp: startedAt, provider: policy.id, model: model.id });
                if (!admission.admitted) {
                    outcomeState.value = "blocked";
                    blockedError = Object.assign(new Error(`Anthropic API request blocked by ${admission.reason}`), { code: "OMO_ANTHROPIC_BUDGET_BLOCKED" });
                    record();
                    throw blockedError;
                }
                reservation = admission.reservation.requestId;
            }
            attempts++;
            dispatched = true;
            earlierUncertainDispatch ||= uncertainDispatch;
            uncertainDispatch = true;
            const response = await originalFetch(input, init);
            status = response.status;
            if ([400, 401, 403, 404, 413, 429].includes(response.status))
                uncertainDispatch = earlierUncertainDispatch;
            return response;
        }, { preconnect: globalThis.fetch.preconnect });
        const nativeOptions = buildAnthropicOptions(policy, {
            ...options,
            fetch: countedFetch,
        });
        let native;
        try {
            native = nativeStream(model, context, nativeOptions);
        }
        catch (error) {
            budget?.close();
            throw error;
        }
        const resultMethod = native.result;
        if (typeof resultMethod !== "function") {
            budget?.close();
            return native;
        }
        let nativeResult;
        try {
            nativeResult = resultMethod.call(native);
        }
        catch (error) {
            budget?.close();
            throw error;
        }
        const settlement = (async () => {
            try {
                const message = await nativeResult;
                if (message.stopReason === "error" || message.stopReason === "aborted") {
                    setOutcomeUnlessBlocked(message.stopReason === "aborted" ? "aborted" : "error");
                    if (reservation && !settled && (!dispatched || !uncertainDispatch)) {
                        budget.settle(reservation, 0);
                        settled = true;
                    }
                }
                else {
                    outcomeState.value = "success";
                    if (reservation && !settled) {
                        const fp = finalFingerprint(message);
                        budget.settle(reservation, message.usage.cost.total, fp);
                        settled = true;
                    }
                }
                record(message);
                return message;
            }
            catch (error) {
                if (blockedError && error !== blockedError) {
                    const message = error instanceof Error ? error.message : "";
                    if (message.includes("OMO_ANTHROPIC_BUDGET_BLOCKED"))
                        error = blockedError;
                }
                setOutcomeUnlessBlocked(options?.signal?.aborted ? "aborted" : "error");
                if (reservation && (!dispatched || !uncertainDispatch) && !settled) {
                    budget.settle(reservation, 0);
                    settled = true;
                }
                status ??= errorStatus(error);
                record();
                throw error;
            }
            finally {
                budget?.close();
            }
        })();
        void settlement.catch(() => { });
        const proxy = new Proxy(native, {
            get(target, property) {
                if (property === "result")
                    return () => settlement;
                if (property === Symbol.asyncIterator)
                    return () => {
                        const iterator = native[Symbol.asyncIterator]();
                        return {
                            [Symbol.asyncIterator]() { return this; },
                            async next() {
                                const next = await iterator.next();
                                if (!firstOutputObserved && !next.done && next.value.type === "text_delta") {
                                    firstOutputObserved = true;
                                    firstOutputMs = performance.now() - startedClock;
                                }
                                return next;
                            },
                            async return(value) {
                                return iterator.return ? iterator.return(value) : { done: true, value: value };
                            },
                            async throw(error) {
                                if (iterator.throw)
                                    return iterator.throw(error);
                                throw error;
                            },
                        };
                    };
                const value = Reflect.get(target, property, target);
                return typeof value === "function" ? value.bind(target) : value;
            },
        });
        return proxy;
    };
}
