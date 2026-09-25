import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { isRecord } from "../usage/util.js";
export const REPORTER_SOURCE = "omo-extension";
export const REPORTER_AGENT = "pi";
export function selectReport(state) {
    const blocked = state.blocked.values().next();
    if (!blocked.done)
        return { state: "blocked", ...(blocked.value ? { message: blocked.value } : {}) };
    const parts = [];
    if (state.children > 0)
        parts.push(`${state.children} subagent${state.children === 1 ? "" : "s"} running`);
    if (state.monitors > 0)
        parts.push(`${state.monitors} monitor${state.monitors === 1 ? "" : "s"} live`);
    if (state.turnActive || parts.length > 0)
        return { state: "working", ...(parts.length ? { message: parts.join(" + ") } : {}) };
    return { state: "idle" };
}
/** Herdr shows a finished turn as `done` until the pane is viewed, so `done` satisfies an `idle` report. */
export function herdrAgrees(reported, herdrStatus) {
    if (herdrStatus === undefined)
        return false;
    if (reported === "idle")
        return herdrStatus === "idle" || herdrStatus === "done";
    return herdrStatus === reported;
}
export function countRunningChildren(taskDirs, sessionId) {
    let count = 0;
    const seen = new Set();
    for (const dir of taskDirs) {
        let names;
        try {
            names = readdirSync(dir);
        }
        catch {
            continue;
        }
        for (const name of names) {
            if (!name.endsWith(".json") || seen.has(name))
                continue;
            seen.add(name);
            try {
                const record = JSON.parse(readFileSync(join(dir, name), "utf8"));
                if (!isRecord(record) || (record.status !== "running" && record.status !== "pending"))
                    continue;
                if (record.root_session_id === sessionId || record.parent_session_id === sessionId)
                    count++;
            }
            catch {
                // A record mid-write is counted on the next poll.
            }
        }
    }
    return count;
}
/**
 * Reports an OmO session's lifecycle to Herdr under its own source. Herdr applies a report only
 * when its agent label matches the agent it detects in the pane, and OmO's Claude Code sidecar
 * makes the pane read as `claude` while it runs. So the reporter speaks with whatever label Herdr
 * currently detects; `verify()` picks up a label change and re-sends the real state under it.
 */
export class HerdrReporter {
    paneId;
    send;
    now;
    repairCooldownMs;
    agentLabel = REPORTER_AGENT;
    seq;
    state = { turnActive: false, children: 0, monitors: 0, blocked: new Map() };
    sessionRef = {};
    lastKey;
    lastTitle;
    chain = Promise.resolve();
    disagreements = 0;
    lastRepairAt = Number.NEGATIVE_INFINITY;
    repairs = 0;
    stopped = false;
    constructor(options) {
        this.paneId = options.paneId;
        this.send = options.send;
        this.now = options.now ?? Date.now;
        this.repairCooldownMs = options.repairCooldownMs ?? 15_000;
        this.seq = this.now() * 1000;
    }
    nextSeq() {
        this.seq += 1;
        return this.seq;
    }
    /** Requests run one at a time in submission order; the promise never rejects. */
    enqueue(method, params) {
        const run = this.chain.then(async () => {
            if (this.stopped && method !== "pane.release_agent")
                return false;
            const result = await this.send(method, { pane_id: this.paneId, source: REPORTER_SOURCE, agent: this.agentLabel, seq: this.nextSeq(), ...params });
            return result !== undefined;
        });
        this.chain = run.then(() => undefined, () => undefined);
        return run.catch(() => false);
    }
    current() {
        return selectReport(this.state);
    }
    claim(sessionRef, startSource) {
        this.sessionRef = sessionRef;
        return this.enqueue("pane.report_agent_session", { ...sessionRef, ...(startSource ? { session_start_source: startSource } : {}) });
    }
    publish(force = false) {
        const report = this.current();
        const key = JSON.stringify(report);
        if (!force && key === this.lastKey)
            return Promise.resolve(true);
        this.lastKey = key;
        return this.enqueue("pane.report_agent", { ...report, ...this.sessionRef }).then((ok) => {
            if (!ok && this.lastKey === key)
                this.lastKey = undefined;
            return ok;
        });
    }
    title(name) {
        if (name === this.lastTitle)
            return Promise.resolve(true);
        this.lastTitle = name;
        return this.enqueue("pane.report_metadata", { title: name, display_agent: name });
    }
    setTurn(active) {
        this.state = { ...this.state, turnActive: active };
    }
    setChildren(count) {
        this.state = { ...this.state, children: count };
    }
    setMonitors(count) {
        this.state = { ...this.state, monitors: count };
    }
    setBlocked(id, active, label) {
        if (this.state.blocked.has(id) === active)
            return;
        const blocked = new Map(this.state.blocked);
        if (active)
            blocked.set(id, label);
        else
            blocked.delete(id);
        this.state = { ...this.state, blocked };
    }
    label() {
        return this.agentLabel;
    }
    /**
     * Compares Herdr's view of the pane with what this session reported. A new detected label is
     * adopted and the real state re-sent under it at once; a status mismatch must persist across
     * two checks, because Herdr applies reports asynchronously.
     */
    async verify() {
        if (this.stopped)
            return "ok";
        await this.chain;
        const result = await this.send("agent.get", { target: this.paneId });
        const agent = isRecord(result) && isRecord(result.agent) ? result.agent : undefined;
        if (!agent)
            return "unavailable";
        const detected = typeof agent.agent === "string" && agent.agent !== "" ? agent.agent : undefined;
        if (detected && detected !== this.agentLabel) {
            this.agentLabel = detected;
            this.disagreements = 0;
            this.repairs++;
            await this.claim(this.sessionRef);
            await this.publish(true);
            return "relabelled";
        }
        const agrees = herdrAgrees(this.current().state, typeof agent.agent_status === "string" ? agent.agent_status : undefined);
        this.disagreements = agrees ? 0 : this.disagreements + 1;
        if (this.disagreements < 2)
            return "ok";
        if (this.now() - this.lastRepairAt < this.repairCooldownMs)
            return "cooldown";
        this.lastRepairAt = this.now();
        this.disagreements = 0;
        this.repairs++;
        await this.publish(true);
        return "republished";
    }
    async release() {
        this.stopped = true;
        await this.enqueue("pane.release_agent", {});
    }
}
