import { readFileSync } from "node:fs";
import { Agent as HttpAgent, createServer, request as httpRequest } from "node:http";
import { Agent as HttpsAgent, request as httpsRequest } from "node:https";
import { join } from "node:path";
import { resolveAgentDir } from "../../shared/paths.js";
import { GO_PROXY_APIS } from "./go-routing.js";
const DEFAULT_RETRY = {
    attempts: 2,
    backoffMs: 200,
    firstResponseTimeoutMs: 35_000,
    idleTimeoutMs: 60_000,
};
// Leave room for the native compaction watchdog (120 seconds minimum) to
// receive a classified failure. Do not restart a slow prefill halfway through.
const AUXILIARY_RETRY = {
    attempts: 1,
    backoffMs: 0,
    firstResponseTimeoutMs: 110_000,
    idleTimeoutMs: 300_000,
};
const RETRYABLE_STATUS = new Set([500, 502, 503, 504]);
function routePath(path) {
    const explicit = /^\/(openai|anthropic|google)(\/v1(?:beta)?(?:\/|$).*)$/.exec(path);
    if (explicit) {
        const protocol = explicit[1];
        if (protocol === "openai" || protocol === "anthropic" || protocol === "google")
            return { protocol, path };
    }
    if (/^\/v1(?:\/|$)/.test(path))
        return { protocol: "openai", path: `/openai${path}` };
    return undefined;
}
function isRecord(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}
function storedKey(agentDir) {
    try {
        const auth = JSON.parse(readFileSync(join(agentDir, "auth.json"), "utf8"));
        const entry = auth["opencode-go"];
        for (const key of [entry?.key, entry?.api_key])
            if (typeof key === "string" && key)
                return key;
    }
    catch {
        // Missing or invalid local auth is handled as an absent credential.
    }
    return undefined;
}
function json(res, status, body, headers = {}) {
    res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store", ...headers });
    res.end(JSON.stringify(body));
}
function errorBody(message, code) {
    // Native streaming adapters may retain only the message from an SSE error.
    return { error: { message: `${message} (${code})`, type: "proxy_upstream", code } };
}
function endStreamError(res, protocol, body) {
    const parsed = JSON.parse(body);
    const error = isRecord(parsed) && isRecord(parsed.error) ? parsed.error : {};
    const payload = protocol === "anthropic" ? { type: "error", error }
        : protocol === "openai" ? { ...error, type: "error", error }
            : parsed;
    res.end(`${protocol === "anthropic" ? "event: error\n" : ""}data: ${JSON.stringify(payload)}\n\n`);
}
function sanitizedError(status, body) {
    let parsed;
    try {
        parsed = JSON.parse(body.toString("utf8"));
    }
    catch {
        return body;
    }
    if (typeof parsed !== "object" || parsed === null || !("error" in parsed))
        return body;
    const outer = parsed;
    if (typeof outer.error !== "object" || outer.error === null)
        return body;
    const err = outer.error;
    const message = typeof err.message === "string" ? err.message.replace(/(?:Bearer\s+|api[_-]?key[=:]\s*)\S+/gi, "[redacted]") : `OpenCode Go upstream returned HTTP ${status}.`;
    return Buffer.from(JSON.stringify({ ...parsed, error: { ...err, message, type: typeof err.type === "string" ? err.type : "proxy_upstream", code: typeof err.code === "string" ? err.code : "upstream_error" } }));
}
function streamError(block) {
    const data = block.split(/\r?\n/).filter((line) => line.startsWith("data:")).map((line) => line.slice(5).trim()).join("\n");
    try {
        const parsed = JSON.parse(data);
        if (typeof parsed === "object" && parsed !== null && "error" in parsed && typeof parsed.error === "object" && parsed.error !== null) {
            return sanitizedError(502, Buffer.from(data));
        }
        if (isRecord(parsed) && parsed.type === "response.failed" && isRecord(parsed.response) && isRecord(parsed.response.error)) {
            return sanitizedError(502, Buffer.from(JSON.stringify({ error: parsed.response.error })));
        }
        if (isRecord(parsed) && parsed.type === "error" && typeof parsed.message === "string") {
            return sanitizedError(502, Buffer.from(JSON.stringify({ error: parsed })));
        }
    }
    catch {
        // A named error event need not carry a JSON payload.
    }
    return Buffer.from(JSON.stringify(errorBody("OpenCode Go returned a stream error.", "upstream_error")));
}
function waitForBackoff(ms, signal) {
    if (signal.aborted)
        return Promise.resolve();
    return new Promise((resolve) => {
        const finish = () => {
            clearTimeout(timer);
            signal.removeEventListener("abort", finish);
            resolve();
        };
        const timer = setTimeout(finish, ms);
        signal.addEventListener("abort", finish, { once: true });
    });
}
function responseEvent(block) {
    const type = /^event:\s*(\S+)/m.exec(block)?.[1];
    if (type === "response.completed" || type === "response.incomplete" || type === "message_stop")
        return { terminal: true, error: false };
    if (type === "error" || type === "response.failed")
        return { terminal: false, error: true };
    for (const line of block.split(/\r?\n/)) {
        if (!line.startsWith("data:"))
            continue;
        const data = line.slice(5).trim();
        if (data === "[DONE]")
            return { terminal: true, error: false };
        try {
            const payload = JSON.parse(data);
            if (payload.error !== undefined || payload.type === "error" || payload.type === "response.failed")
                return { terminal: false, error: true };
            if (payload.type === "response.completed" || payload.type === "response.incomplete" || payload.type === "message_stop")
                return { terminal: true, error: false };
            if (payload.choices?.some((choice) => typeof choice.finish_reason === "string"))
                return { terminal: true, error: false };
            if (payload.candidates?.some((candidate) => typeof candidate.finishReason === "string"))
                return { terminal: true, error: false };
        }
        catch {
            // Non-JSON data is valid SSE and does not imply completion or failure.
        }
    }
    return { terminal: false, error: false };
}
async function collectBody(req) {
    const chunks = [];
    for await (const chunk of req)
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    return Buffer.concat(chunks);
}
async function writeChunk(res, chunk) {
    if (res.write(chunk))
        return;
    await new Promise((resolve) => {
        const done = () => {
            res.off("drain", done);
            res.off("close", done);
            resolve();
        };
        res.once("drain", done);
        res.once("close", done);
        if (res.destroyed)
            done();
    });
}
export async function startGoProxyServer(options = {}) {
    const host = options.host ?? "127.0.0.1";
    let port = options.port ?? Number(process.env.OMO_GO_PROXY_PORT ?? 44772);
    const upstream = new URL(options.upstream ?? process.env.OMO_GO_PROXY_UPSTREAM ?? "https://opencode.ai/inference/go");
    const rootPath = upstream.pathname.replace(/\/+$/, "");
    const key = options.key ?? process.env.OPENCODE_GO_API_KEY ?? process.env.OPENCODE_API_KEY ?? storedKey(options.agentDir ?? resolveAgentDir());
    const normalPolicy = { ...DEFAULT_RETRY, ...options.retry };
    const auxiliaryPolicy = { ...AUXILIARY_RETRY, ...options.auxiliaryRetry };
    const agent = upstream.protocol === "https:" ? new HttpsAgent({ keepAlive: true, maxSockets: 64 }) : new HttpAgent({ keepAlive: true, maxSockets: 64 });
    const server = createServer((req, res) => {
        void (async () => {
            const requestPath = req.url ?? "/";
            if (req.method === "GET" && /^\/healthz(?:\?.*)?$/.test(requestPath)) {
                return json(res, 200, {
                    ok: true, model: "opencode-go", port,
                    protocols: GO_PROXY_APIS,
                    startupTimeoutMs: { normal: normalPolicy.firstResponseTimeoutMs, auxiliary: auxiliaryPolicy.firstResponseTimeoutMs },
                });
            }
            const path = requestPath.split("?")[0] ?? "/";
            const route = routePath(path);
            if (!route)
                return json(res, 404, errorBody("Route not found.", "not_found"));
            const callerCredential = req.headers.authorization || req.headers["x-api-key"] || req.headers["x-goog-api-key"];
            if (!callerCredential && !key)
                return json(res, 401, errorBody("OpenCode Go API key is not configured.", "missing_key"));
            const body = req.method === "GET" || req.method === "HEAD" ? undefined : await collectBody(req);
            if (res.destroyed)
                return;
            const target = new URL(upstream);
            target.pathname = `${rootPath}${route.path}`;
            const headers = { ...req.headers, host: target.host };
            const policy = headers["x-omo-go-timeout-profile"] === "auxiliary" ? auxiliaryPolicy : normalPolicy;
            delete headers["x-omo-go-timeout-profile"];
            if (!callerCredential && key) {
                if (route.protocol === "anthropic")
                    headers["x-api-key"] = key;
                else if (route.protocol === "google")
                    headers["x-goog-api-key"] = key;
                else
                    headers.authorization = `Bearer ${key}`;
            }
            delete headers.connection;
            delete headers["keep-alive"];
            // SSE inspection requires decoded bytes; do not negotiate compression upstream.
            headers["accept-encoding"] = "identity";
            let current;
            let cancelled = false;
            const cancellation = new AbortController();
            res.once("close", () => {
                if (res.writableFinished)
                    return;
                cancelled = true;
                cancellation.abort();
                current?.destroy();
            });
            for (let attempt = 1; attempt <= Math.max(1, policy.attempts) && !cancelled; attempt++) {
                let canRetry = attempt < Math.max(1, policy.attempts);
                const transport = target.protocol === "https:" ? httpsRequest : httpRequest;
                let attemptTimer;
                let receivedStatus;
                let errorHeaders = {};
                try {
                    const result = await new Promise((resolve, reject) => {
                        const request = transport(target, { method: req.method, path: `${target.pathname}${requestPath.includes("?") ? `?${requestPath.split("?").slice(1).join("?")}` : ""}`, headers, agent }, (response) => resolve({ response, request }));
                        current = request;
                        attemptTimer = setTimeout(() => request.destroy(new Error("upstream first response timeout")), policy.firstResponseTimeoutMs);
                        request.once("error", reject);
                        request.end(body);
                    });
                    const response = result.response;
                    const clearAttemptTimer = () => {
                        if (attemptTimer)
                            clearTimeout(attemptTimer);
                        attemptTimer = undefined;
                    };
                    const status = response.statusCode ?? 502;
                    receivedStatus = status;
                    canRetry &&= status < 400 || RETRYABLE_STATUS.has(status);
                    if (typeof response.headers["retry-after"] === "string") {
                        errorHeaders = { "retry-after": response.headers["retry-after"] };
                    }
                    if (canRetry && RETRYABLE_STATUS.has(status)) {
                        clearAttemptTimer();
                        response.destroy();
                        await waitForBackoff(policy.backoffMs, cancellation.signal);
                        continue;
                    }
                    const sse = String(response.headers["content-type"] ?? "").includes("text/event-stream");
                    if (status >= 400 && !sse) {
                        const chunks = [];
                        for await (const chunk of response)
                            chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
                        clearAttemptTimer();
                        const data = sanitizedError(status, Buffer.concat(chunks));
                        let parsed;
                        try {
                            parsed = JSON.parse(data.toString("utf8"));
                        }
                        catch {
                            parsed = undefined;
                        }
                        const responseHeaders = {
                            ...(typeof response.headers["retry-after"] === "string" ? { "retry-after": response.headers["retry-after"] } : {}),
                        };
                        if (typeof parsed === "object" && parsed !== null && "error" in parsed)
                            json(res, status, parsed, responseHeaders);
                        else {
                            res.writeHead(status, { ...responseHeaders, "content-type": response.headers["content-type"] ?? "text/plain" });
                            res.end(data);
                        }
                        return;
                    }
                    if (cancelled) {
                        response.destroy();
                        return;
                    }
                    if (!sse) {
                        response.setTimeout(policy.idleTimeoutMs, () => response.destroy(new Error("upstream idle timeout")));
                        for await (const raw of response) {
                            if (!res.headersSent) {
                                clearAttemptTimer();
                                res.writeHead(status, response.headers);
                            }
                            await writeChunk(res, Buffer.isBuffer(raw) ? raw : Buffer.from(raw));
                        }
                        clearAttemptTimer();
                        if (!res.headersSent)
                            res.writeHead(status, response.headers);
                        res.end();
                        return;
                    }
                    res.once("close", () => {
                        if (!res.writableFinished)
                            response.destroy();
                    });
                    let committed = false;
                    let terminal = false;
                    let retryInitialEvent = false;
                    let frame = Buffer.alloc(0);
                    response.setTimeout(policy.idleTimeoutMs, () => response.destroy(new Error("upstream idle timeout")));
                    try {
                        for await (const raw of response) {
                            const chunk = Buffer.isBuffer(raw) ? raw : Buffer.from(raw);
                            frame = Buffer.concat([frame, chunk]);
                            if (frame.length > 64 * 1024 && !frame.includes(10))
                                throw new Error("oversized SSE line");
                            for (let match = /\r?\n\r?\n/.exec(frame.toString("latin1")); match; match = /\r?\n\r?\n/.exec(frame.toString("latin1"))) {
                                const boundary = match.index;
                                const eventFrame = frame.subarray(0, boundary + match[0].length);
                                frame = frame.subarray(boundary + match[0].length);
                                const block = eventFrame.toString("utf8");
                                const kind = responseEvent(block);
                                if (kind.error) {
                                    if (!committed && canRetry && status < 400) {
                                        retryInitialEvent = true;
                                        clearAttemptTimer();
                                        response.destroy();
                                        break;
                                    }
                                    clearAttemptTimer();
                                    const failure = streamError(block);
                                    if (!committed)
                                        json(res, status >= 400 ? status : 502, JSON.parse(failure.toString("utf8")), errorHeaders);
                                    else
                                        endStreamError(res, route.protocol, failure.toString("utf8"));
                                    response.destroy();
                                    return;
                                }
                                if (kind.terminal)
                                    terminal = true;
                                const hasData = /(?:^|\r?\n)data:/.test(block);
                                if (!committed && hasData) {
                                    committed = true;
                                    clearAttemptTimer();
                                    res.writeHead(status, response.headers);
                                }
                                if (committed) {
                                    await writeChunk(res, eventFrame);
                                }
                            }
                            if (frame.length > 64 * 1024)
                                throw new Error("oversized SSE event");
                        }
                    }
                    catch (error) {
                        clearAttemptTimer();
                        response.destroy();
                        if (!cancelled && !committed && canRetry) {
                            await waitForBackoff(policy.backoffMs, cancellation.signal);
                            continue;
                        }
                        if (!cancelled && !committed)
                            json(res, status >= 400 ? status : 502, errorBody("OpenCode Go upstream timed out before streaming data.", "upstream_timeout"), errorHeaders);
                        else if (!cancelled) {
                            const timedOut = error instanceof Error && error.message === "upstream idle timeout";
                            endStreamError(res, route.protocol, JSON.stringify(errorBody(timedOut ? "OpenCode Go upstream request timed out after streaming began." : "OpenCode Go upstream stream was interrupted.", timedOut ? "upstream_timeout" : "upstream_stream_failed")));
                        }
                        return;
                    }
                    clearAttemptTimer();
                    if (retryInitialEvent && !cancelled) {
                        await waitForBackoff(policy.backoffMs, cancellation.signal);
                        continue;
                    }
                    if (!committed && canRetry && !cancelled) {
                        await waitForBackoff(policy.backoffMs, cancellation.signal);
                        continue;
                    }
                    if (!cancelled && !committed) {
                        json(res, status >= 400 ? status : 502, errorBody("OpenCode Go upstream timed out before streaming data.", "upstream_timeout"), errorHeaders);
                        return;
                    }
                    if (!terminal) {
                        if (!cancelled)
                            endStreamError(res, route.protocol, JSON.stringify(errorBody("OpenCode Go upstream stream ended before completion.", "upstream_incomplete")));
                        return;
                    }
                    if (!cancelled)
                        res.end();
                    return;
                }
                catch {
                    if (attemptTimer)
                        clearTimeout(attemptTimer);
                    if (cancelled)
                        return;
                    if (canRetry && !res.headersSent) {
                        await waitForBackoff(policy.backoffMs, cancellation.signal);
                        continue;
                    }
                    if (!res.headersSent)
                        json(res, receivedStatus !== undefined && receivedStatus >= 400 && !RETRYABLE_STATUS.has(receivedStatus) ? receivedStatus : 502, errorBody("OpenCode Go upstream timed out or is unavailable.", "upstream_timeout"), errorHeaders);
                    else
                        res.destroy();
                    return;
                }
            }
        })().catch(() => {
            if (!res.headersSent)
                json(res, 502, errorBody("OpenCode Go proxy request failed.", "upstream_error"));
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
            server.closeAllConnections();
            server.close(() => resolve());
            agent.destroy();
        }),
    };
}
