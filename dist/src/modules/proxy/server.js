import { readFileSync } from "node:fs";
import { Agent as HttpAgent, createServer, request as httpRequest } from "node:http";
import { Agent as HttpsAgent, request as httpsRequest } from "node:https";
import { join } from "node:path";
import { StringDecoder } from "node:string_decoder";
import { createPriceCache, currentTier, findModelPrice, PricingUnavailableError, secondsUntilNextChange } from "./pricing.js";
import { formatLocalTime } from "./time.js";
import { resolveAgentDir } from "../../shared/paths.js";
const DEFAULT_RETRY = { attempts: 3, backoffMs: 400, idleTimeoutMs: 300_000 };
/** Statuses that mean "the gateway failed", not "the request is wrong"; 429 stays with the caller's own policy. */
const RETRYABLE_STATUS = new Set([500, 502, 503, 504]);
/** A stream that opens with an error event produced no output yet, so it is safe to replay. */
const STREAM_ERROR_HEAD = /^\s*(?:event:\s*error\b|data:\s*\{\s*"error"\s*:)/;
function delay(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}
function sendOnce(target, init, idleTimeoutMs) {
    const transport = target.protocol === "https:" ? httpsRequest : httpRequest;
    let request;
    const response = new Promise((resolve, reject) => {
        request = transport(target, { method: init.method, path: init.path, headers: init.headers, agent: init.agent }, resolve);
        request.setTimeout(idleTimeoutMs, () => request.destroy(new Error("upstream idle timeout")));
        request.on("error", reject);
    });
    request.end(init.body);
    return { request, response };
}
/** Resolves with the first body chunk (undefined for an empty body) and leaves the stream paused. */
function firstChunk(stream) {
    return new Promise((resolve, reject) => {
        const cleanup = () => {
            stream.off("data", onData);
            stream.off("end", onEnd);
            stream.off("error", onError);
        };
        const onData = (chunk) => {
            cleanup();
            stream.pause();
            resolve(chunk);
        };
        const onEnd = () => {
            cleanup();
            resolve(undefined);
        };
        const onError = (error) => {
            cleanup();
            reject(error);
        };
        stream.on("data", onData);
        stream.once("end", onEnd);
        stream.once("error", onError);
    });
}
function isEventStream(headers) {
    return String(headers["content-type"] ?? "").includes("text/event-stream");
}
/**
 * Sends the request upstream and relays the answer, replaying it while nothing has reached
 * the caller yet: connection failures, idle timeouts, gateway 5xx answers, and streams whose
 * first event is an error.
 *
 * Chat-completions streams go one step further: while only reasoning has been relayed (no
 * answer text, no tool call), a mid-stream error or a dropped stream is replayed and the new
 * attempt is spliced into the same open response, so the caller's turn simply continues.
 * Once answer text or a tool call has been relayed, the response is final.
 */
async function forward(res, target, init, policy) {
    let current;
    let clientGone = false;
    res.once("close", () => {
        if (res.writableFinished)
            return;
        clientGone = true;
        current?.destroy();
    });
    const splice = init.method === "POST" && init.path.split("?")[0].endsWith("/chat/completions");
    const attempts = Math.max(1, policy.attempts);
    for (let attempt = 1;; attempt += 1) {
        const canRetry = attempt < attempts && !clientGone;
        const retryAfterBackoff = async () => {
            await delay(policy.backoffMs * 2 ** (attempt - 1));
        };
        // Headers already went out only when an earlier attempt is being continued in place.
        const continuing = res.headersSent;
        const sent = sendOnce(target, init, policy.idleTimeoutMs);
        current = sent.request;
        let upstream;
        try {
            upstream = await sent.response;
        }
        catch {
            if (clientGone)
                return;
            if (canRetry) {
                await retryAfterBackoff();
                continue;
            }
            return fail(res, "OpenGateway upstream is unavailable.", "upstream_unavailable");
        }
        const status = upstream.statusCode ?? 502;
        const eventStream = status === 200 && isEventStream(upstream.headers);
        if (continuing && !eventStream) {
            upstream.resume();
            if (canRetry) {
                await retryAfterBackoff();
                continue;
            }
            return fail(res, "OpenGateway upstream stream failed.", "upstream_stream_failed");
        }
        if (splice && eventStream) {
            if (clientGone) {
                upstream.destroy();
                return;
            }
            if (!continuing)
                res.writeHead(status, upstream.headers);
            const outcome = await relayEventStream(upstream, res, canRetry);
            if (outcome === "replay" && !clientGone) {
                await retryAfterBackoff();
                continue;
            }
            return;
        }
        if (canRetry && RETRYABLE_STATUS.has(status)) {
            upstream.resume();
            await retryAfterBackoff();
            continue;
        }
        let head;
        if (status === 200 && isEventStream(upstream.headers)) {
            try {
                head = await firstChunk(upstream);
            }
            catch {
                if (clientGone)
                    return;
                if (canRetry) {
                    await retryAfterBackoff();
                    continue;
                }
                return fail(res, "OpenGateway upstream stream failed.", "upstream_stream_failed");
            }
            if (canRetry && head && STREAM_ERROR_HEAD.test(head.toString("utf8"))) {
                upstream.destroy();
                await retryAfterBackoff();
                continue;
            }
        }
        if (clientGone) {
            upstream.destroy();
            return;
        }
        res.writeHead(status, upstream.headers);
        if (head)
            res.write(head);
        upstream.once("error", () => res.destroy());
        upstream.once("aborted", () => res.destroy());
        upstream.pipe(res);
        return;
    }
}
/** Ends a request the proxy could not complete: a JSON error before headers, an SSE error event after. */
function fail(res, message, code) {
    const error = { error: { message, type: "proxy_upstream", code } };
    if (!res.headersSent)
        return json(res, 502, error);
    res.end(`data: ${JSON.stringify(error)}\n\n`);
}
function eventPayloads(block) {
    const payloads = [];
    for (const line of block.split(/\r?\n/)) {
        if (!line.startsWith("data:"))
            continue;
        const data = line.slice(5).trim();
        if (data === "[DONE]") {
            payloads.push("[DONE]");
            continue;
        }
        try {
            payloads.push(JSON.parse(data));
        }
        catch {
            // A partial or non-JSON data line is relayed untouched and judged by nothing.
        }
    }
    return payloads;
}
function isErrorPayload(payload) {
    return isRecord(payload) && (payload.error !== undefined || payload.type === "error");
}
/** Answer text or a tool call: once relayed, replaying the request would duplicate visible output. */
function commitsAnswer(payload) {
    if (!isRecord(payload) || !Array.isArray(payload.choices))
        return false;
    return payload.choices.some((choice) => {
        const delta = isRecord(choice) ? choice.delta : undefined;
        if (!isRecord(delta))
            return false;
        return (typeof delta.content === "string" && delta.content.length > 0) || (Array.isArray(delta.tool_calls) && delta.tool_calls.length > 0);
    });
}
function finishes(payload) {
    if (payload === "[DONE]")
        return true;
    if (!isRecord(payload) || !Array.isArray(payload.choices))
        return false;
    return payload.choices.some((choice) => isRecord(choice) && typeof choice.finish_reason === "string");
}
/**
 * Relays an OpenAI-style event stream event by event. Returns "replay" when the stream failed
 * while nothing but reasoning had been relayed and another attempt is allowed; the caller then
 * splices the next attempt into the same response.
 */
async function relayEventStream(upstream, res, canReplay) {
    const decoder = new StringDecoder("utf8");
    let buffer = "";
    let committed = false;
    let finished = false;
    const emit = (block) => {
        const payloads = eventPayloads(block);
        const failed = /^\s*event:\s*error\b/m.test(block) || payloads.some(isErrorPayload);
        if (failed && !committed && canReplay)
            return "replay";
        for (const payload of payloads) {
            if (commitsAnswer(payload))
                committed = true;
            if (finishes(payload))
                finished = true;
        }
        res.write(`${block}\n\n`);
        return "ok";
    };
    const drain = () => {
        for (let match = /\r?\n\r?\n/.exec(buffer); match; match = /\r?\n\r?\n/.exec(buffer)) {
            const block = buffer.slice(0, match.index);
            buffer = buffer.slice(match.index + match[0].length);
            if (block.trim() !== "" && emit(block) === "replay")
                return "replay";
        }
        return "ok";
    };
    try {
        for await (const chunk of upstream) {
            buffer += decoder.write(chunk);
            if (drain() === "replay") {
                upstream.destroy();
                return "replay";
            }
        }
    }
    catch {
        if (!committed && !finished && canReplay)
            return "replay";
        // The caller must see a failed stream, not a clean end that reads as a short answer.
        res.destroy();
        return "done";
    }
    buffer += decoder.end();
    if (buffer.trim() !== "" && emit(buffer) === "replay")
        return "replay";
    if (!finished && !committed && canReplay)
        return "replay";
    res.end();
    return "done";
}
function readStoredKey() {
    try {
        const auth = JSON.parse(readFileSync(join(resolveAgentDir(), "auth.json"), "utf8"));
        const stored = auth.opengateway;
        for (const value of [stored?.key, stored?.api_key]) {
            if (typeof value === "string" && value.length > 0)
                return value;
        }
        return undefined;
    }
    catch {
        return undefined;
    }
}
function json(res, status, body, headers = {}) {
    res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store", ...headers });
    res.end(JSON.stringify(body));
}
function gatedModelBody(model, price) {
    const base = price.baseInputUsdPerMillion;
    const offNow = base > 0 ? Math.round(100 * (1 - price.current.inputUsdPerMillion / base)) : undefined;
    const offNext = price.next && base > 0 ? Math.round(100 * (1 - price.next.inputUsdPerMillion / base)) : undefined;
    return {
        error: {
            message: `Model ${model} is not discounted right now${offNow !== undefined && offNow < 0 ? ` (+${-offNow}% vs list)` : " (list price)"}; the discount${offNext !== undefined ? ` (-${offNext}%)` : ""} starts ${price.next?.at ? `at ${price.next.at} (${formatLocalTime(price.next.at)})` : "at the next scheduled change"}.`,
            type: "proxy_pricing",
            code: "peak_pricing",
            model,
            currentUsdPerMillion: price.current.inputUsdPerMillion,
            discountedUsdPerMillion: price.next?.inputUsdPerMillion ?? null,
            nextChangeAt: price.next?.at ?? null,
        },
    };
}
function isRecord(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}
async function collectBody(req) {
    const chunks = [];
    for await (const chunk of req)
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    return Buffer.concat(chunks);
}
async function startServer(options) {
    const host = options.host ?? "127.0.0.1";
    let port = options.port ?? Number(process.env.OMO_PROXY_PORT ?? 44771);
    const upstream = new URL(options.upstream ?? process.env.OMO_PROXY_UPSTREAM ?? "https://apis.opengateway.ai");
    const priceCache = options.prices
        ? undefined
        : createPriceCache({
            url: options.pricesUrl ?? process.env.OMO_PROXY_PRICES_URL,
            fetchImpl: options.fetchImpl,
        });
    const prices = options.prices ?? priceCache.get;
    const storedKey = options.key ?? process.env.OPENGATEWAY_API_KEY ?? readStoredKey();
    const gatedModels = new Set(options.gatedModels ?? []);
    const now = options.now ?? Date.now;
    const policy = { ...DEFAULT_RETRY, ...options.retry };
    // Reused connections avoid a fresh TLS handshake per turn; a stale pooled socket fails
    // before any byte is relayed, which the retry loop absorbs.
    const agent = upstream.protocol === "https:" ? new HttpsAgent({ keepAlive: true, maxSockets: 64 }) : new HttpAgent({ keepAlive: true, maxSockets: 64 });
    const handle = async (req, res) => {
        const path = req.url ?? "/";
        if (req.method === "GET" && (path === "/healthz" || path === "/health" || path.startsWith("/health?") || path.startsWith("/healthz?"))) {
            let ids = [];
            try {
                const cached = priceCache?.peek();
                ids = cached ? gatedModelIds(cached) : options.prices ? gatedModelIds(await prices()) : [];
            }
            catch {
                // Health stays available even when the public price table is not.
            }
            return json(res, 200, { ok: true, model: "proxy", port, gatedModels: ids });
        }
        const headers = { ...req.headers };
        delete headers.host;
        if (headers.authorization === undefined && storedKey)
            headers.authorization = `Bearer ${storedKey}`;
        if (headers.authorization === undefined) {
            return json(res, 401, { error: { message: "OpenGateway API key is not configured.", type: "proxy_auth", code: "missing_key" } });
        }
        let body;
        let parsedBody;
        // Bodies are buffered so a failed attempt can be replayed byte-for-byte.
        if (req.method !== "GET" && req.method !== "HEAD") {
            try {
                body = await collectBody(req);
                if (req.method === "POST") {
                    try {
                        parsedBody = JSON.parse(body.toString("utf8"));
                    }
                    catch {
                        // Non-JSON request bodies are forwarded unchanged.
                    }
                }
            }
            catch {
                return json(res, 400, { error: { message: "Could not read request body.", type: "proxy_request", code: "invalid_body" } });
            }
        }
        const model = isRecord(parsedBody) && typeof parsedBody.model === "string" ? parsedBody.model : undefined;
        if (req.method === "POST" && model !== undefined) {
            let priceTable;
            try {
                priceTable = await prices();
            }
            catch (error) {
                const message = error instanceof PricingUnavailableError
                    ? "OpenGateway pricing is unavailable."
                    : "OpenGateway pricing could not be read.";
                return json(res, 503, { error: { message, type: "proxy_pricing", code: "pricing_unavailable", model } });
            }
            const price = findModelPrice(priceTable, model);
            // Any price below list is a discount the caller asked for (the peak window still shows a
            // site badge such as -50%); only list price or above is refused.
            const discounted = price !== undefined && price.current.inputUsdPerMillion < price.baseInputUsdPerMillion;
            if (price && !discounted && (price.scheduled || gatedModels.has(model))) {
                const tier = currentTier(price);
                if (tier === "unknown") {
                    return json(res, 503, { error: { message: "The current pricing tier cannot be determined.", type: "proxy_pricing", code: "pricing_unknown", model } });
                }
                if (tier === "normal") {
                    return json(res, 429, gatedModelBody(model, price), {
                        "Retry-After": String(secondsUntilNextChange(price, now()) ?? 3600),
                    });
                }
            }
        }
        const target = new URL(upstream);
        const requestHeaders = { ...headers };
        requestHeaders.host = target.host;
        // Hop-by-hop headers belong to the caller's connection, not the pooled upstream one.
        delete requestHeaders.connection;
        delete requestHeaders["keep-alive"];
        await forward(res, target, { method: req.method ?? "GET", path, headers: requestHeaders, body, agent }, policy);
    };
    const server = createServer((req, res) => {
        handle(req, res).catch(() => {
            if (!res.headersSent)
                json(res, 500, { error: { message: "Proxy request failed.", type: "proxy", code: "proxy_error" } });
            else
                res.destroy();
        });
    });
    await new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(port, host, () => {
            server.off("error", reject);
            const address = server.address();
            if (typeof address === "object" && address)
                port = address.port;
            resolve();
        });
    });
    return {
        port,
        host,
        close: () => new Promise((resolve) => {
            server.close(() => resolve());
            server.closeAllConnections();
            agent.destroy();
        }),
    };
}
export async function startProxyServer(options = {}) {
    return startServer(options);
}
export function gatedModelIds(prices) {
    return [...prices.values()]
        .filter((price) => price.scheduled)
        .map((price) => price.key)
        .sort();
}
