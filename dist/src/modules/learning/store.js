var __addDisposableResource = (this && this.__addDisposableResource) || function (env, value, async) {
    if (value !== null && value !== void 0) {
        if (typeof value !== "object" && typeof value !== "function") throw new TypeError("Object expected.");
        var dispose, inner;
        if (async) {
            if (!Symbol.asyncDispose) throw new TypeError("Symbol.asyncDispose is not defined.");
            dispose = value[Symbol.asyncDispose];
        }
        if (dispose === void 0) {
            if (!Symbol.dispose) throw new TypeError("Symbol.dispose is not defined.");
            dispose = value[Symbol.dispose];
            if (async) inner = dispose;
        }
        if (typeof dispose !== "function") throw new TypeError("Object not disposable.");
        if (inner) dispose = function() { try { inner.call(this); } catch (e) { return Promise.reject(e); } };
        env.stack.push({ value: value, dispose: dispose, async: async });
    }
    else if (async) {
        env.stack.push({ async: true });
    }
    return value;
};
var __disposeResources = (this && this.__disposeResources) || (function (SuppressedError) {
    return function (env) {
        function fail(e) {
            env.error = env.hasError ? new SuppressedError(e, env.error, "An error was suppressed during disposal.") : e;
            env.hasError = true;
        }
        var r, s = 0;
        function next() {
            while (r = env.stack.pop()) {
                try {
                    if (!r.async && s === 1) return s = 0, env.stack.push(r), Promise.resolve().then(next);
                    if (r.dispose) {
                        var result = r.dispose.call(r.value);
                        if (r.async) return s |= 2, Promise.resolve(result).then(next, function(e) { fail(e); return next(); });
                    }
                    else s |= 1;
                }
                catch (e) {
                    fail(e);
                }
            }
            if (s === 1) return env.hasError ? Promise.reject(env.error) : Promise.resolve();
            if (env.hasError) throw env.error;
        }
        return next();
    };
})(typeof SuppressedError === "function" ? SuppressedError : function (error, suppressed, message) {
    var e = new Error(message);
    return e.name = "SuppressedError", e.error = error, e.suppressed = suppressed, e;
});
import { createHash, randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { mkdir, open, readFile, rename, unlink } from "node:fs/promises";
import { dirname } from "node:path";
import { isRecord } from "../../shared/data.js";
const MAX_PROPOSALS = 200;
const MAX_OBSERVATIONS = 16;
function validObservation(value) {
    return isRecord(value) && typeof value.sessionId === "string" && typeof value.entryId === "string"
        && typeof value.tool === "string" && typeof value.excerpt === "string" && typeof value.at === "string";
}
function validProposal(value) {
    return isRecord(value) && typeof value.id === "string" && typeof value.cwd === "string"
        && typeof value.task === "string" && typeof value.lesson === "string"
        && (value.outcome === "pass" || value.outcome === "fail")
        && (value.status === "pending" || value.status === "acknowledged" || value.status === "dismissed")
        && Array.isArray(value.observations) && value.observations.length > 0
        && value.observations.length <= MAX_OBSERVATIONS && value.observations.every(validObservation);
}
/** Local review queue only: never written to OmO's native memory. */
export class LearningStore {
    path;
    constructor(path) {
        this.path = path;
    }
    async read() {
        let source;
        try {
            const handle = await open(this.path, constants.O_RDONLY | constants.O_NOFOLLOW);
            try {
                source = await readFile(handle, "utf8");
            }
            finally {
                await handle.close();
            }
        }
        catch (error) {
            if (error instanceof Error && "code" in error && error.code === "ENOENT")
                return [];
            throw error;
        }
        const parsed = JSON.parse(source);
        if (!Array.isArray(parsed) || parsed.length > MAX_PROPOSALS || !parsed.every(validProposal)) {
            throw new Error("Invalid learning queue; no proposals were changed.");
        }
        return parsed;
    }
    async lock() {
        await mkdir(dirname(this.path), { recursive: true, mode: 0o700 });
        const path = `${this.path}.lock`;
        try {
            const handle = await open(path, "wx", 0o600);
            await handle.close();
        }
        catch (error) {
            if (error instanceof Error && "code" in error && error.code === "EEXIST") {
                throw new Error(`Learning queue is busy; if the owner exited, remove ${path} manually.`);
            }
            throw error;
        }
        return { [Symbol.asyncDispose]: () => unlink(path) };
    }
    async write(proposals) {
        const env_1 = { stack: [], error: void 0, hasError: false };
        try {
            const temp = `${this.path}.${randomUUID()}.tmp`;
            const handle = __addDisposableResource(env_1, await open(temp, "wx", 0o600), true);
            await handle.writeFile(JSON.stringify(proposals), "utf8");
            await rename(temp, this.path);
        }
        catch (e_1) {
            env_1.error = e_1;
            env_1.hasError = true;
        }
        finally {
            const result_1 = __disposeResources(env_1);
            if (result_1)
                await result_1;
        }
    }
    async record(input, observation) {
        const env_2 = { stack: [], error: void 0, hasError: false };
        try {
            const lock = __addDisposableResource(env_2, await this.lock(), true);
            void lock;
            const proposals = await this.read();
            const key = [input.cwd, input.outcome, input.task, input.lesson].map((part) => part.trim().replace(/\s+/g, " ").toLowerCase());
            const id = createHash("sha256").update(JSON.stringify(key)).digest("hex").slice(0, 16);
            const existing = proposals.find((proposal) => proposal.id === id);
            if (existing) {
                if (existing.observations.some((item) => item.sessionId === observation.sessionId && item.entryId === observation.entryId)) {
                    return { proposal: existing, added: false };
                }
                if (existing.observations.length >= MAX_OBSERVATIONS)
                    throw new Error("Proposal has 16 observations; review it before recording more.");
                const updated = { ...existing, observations: [...existing.observations, observation] };
                await this.write(proposals.map((proposal) => proposal.id === id ? updated : proposal));
                return { proposal: updated, added: true };
            }
            if (proposals.length >= MAX_PROPOSALS)
                throw new Error("Learning queue has 200 proposals; review it before recording more.");
            const proposal = { ...input, id, status: "pending", observations: [observation] };
            await this.write([...proposals, proposal]);
            return { proposal, added: true };
        }
        catch (e_2) {
            env_2.error = e_2;
            env_2.hasError = true;
        }
        finally {
            const result_2 = __disposeResources(env_2);
            if (result_2)
                await result_2;
        }
    }
    async decide(id, status, cwd) {
        const env_3 = { stack: [], error: void 0, hasError: false };
        try {
            const lock = __addDisposableResource(env_3, await this.lock(), true);
            void lock;
            const proposals = await this.read();
            const existing = proposals.find((proposal) => proposal.id === id && proposal.cwd === cwd);
            if (!existing || existing.status !== "pending")
                throw new Error("No pending proposal with that ID in this project.");
            const updated = { ...existing, status };
            await this.write(proposals.map((proposal) => proposal.id === id ? updated : proposal));
            return updated;
        }
        catch (e_3) {
            env_3.error = e_3;
            env_3.hasError = true;
        }
        finally {
            const result_3 = __disposeResources(env_3);
            if (result_3)
                await result_3;
        }
    }
}
