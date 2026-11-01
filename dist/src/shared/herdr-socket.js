import { createConnection } from "node:net";
import { isRecord } from "../modules/usage/util.js";
let requestCounter = 0;
/**
 * One request over Herdr's API socket. Resolves to the `result` object, or undefined on any
 * failure or timeout; it never rejects, so callers on OmO's event loop can fire and forget.
 */
export function socketSend(socketPath, timeoutMs = 1_500, signal) {
    return (method, params) => new Promise((resolve) => {
        if (signal?.aborted)
            return resolve(undefined);
        const id = `omo-mods:${process.pid}:${++requestCounter}`;
        let buffer = "";
        let settled = false;
        const socket = createConnection(socketPath);
        const finish = (value) => {
            if (settled)
                return;
            settled = true;
            clearTimeout(timer);
            signal?.removeEventListener("abort", aborted);
            socket.destroy();
            resolve(value);
        };
        const aborted = () => finish(undefined);
        signal?.addEventListener("abort", aborted, { once: true });
        const timer = setTimeout(() => finish(undefined), timeoutMs);
        timer.unref?.();
        socket.on("error", () => finish(undefined));
        socket.on("end", () => finish(undefined));
        socket.on("connect", () => socket.write(`${JSON.stringify({ id, method, params })}\n`));
        socket.on("data", (chunk) => {
            buffer += chunk.toString("utf8");
            const newline = buffer.indexOf("\n");
            if (newline === -1)
                return;
            try {
                const parsed = JSON.parse(buffer.slice(0, newline));
                finish(isRecord(parsed) && isRecord(parsed.result) ? parsed.result : undefined);
            }
            catch {
                finish(undefined);
            }
        });
    });
}
