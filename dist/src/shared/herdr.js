import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { isRecord, readJson, writeJsonAtomic } from "../modules/usage/util.js";
import { isSessionHost } from "./paths.js";
const execFileAsync = promisify(execFile);
export const defaultRunner = async (args) => (await execFileAsync("herdr", args, { timeout: 8_000 })).stdout;
export function inHerdr(env = process.env, argv = process.argv) {
    return !isSessionHost(argv) && env.HERDR_ENV === "1" && typeof env.HERDR_PANE_ID === "string" && env.HERDR_PANE_ID !== "";
}
/** Terminal cells are about twice as tall as wide, so a pane is visually wide when columns exceed twice its rows. */
export function chooseDirection(rect) {
    return rect.width >= rect.height * 2 ? "right" : "down";
}
/** Share of the split the new pane gets. Herdr's --ratio is the share the original pane keeps, so the split call passes 1 - ratio. */
export function splitRatio(direction, size, rect) {
    if (size === "side")
        return direction === "right" ? 0.36 : 0.4;
    if (direction === "right")
        return clamp(38 / rect.width, 0.18, 0.4);
    return clamp(9 / rect.height, 0.12, 0.4);
}
function clamp(value, min, max) {
    return Math.min(max, Math.max(min, Number(value.toFixed(2))));
}
export function shellLine(argv) {
    return argv.map((part) => (/^[\w./:=@%+-]+$/.test(part) ? part : `'${part.replace(/'/g, "'\\''")}'`)).join(" ");
}
export class Herdr {
    run;
    selfPane;
    startPollMs;
    startAttempts;
    wait;
    constructor(run = defaultRunner, selfPane = process.env.HERDR_PANE_ID, options = {}) {
        this.run = run;
        this.selfPane = selfPane;
        this.startPollMs = options.startPollMs ?? 250;
        this.startAttempts = options.startAttempts ?? 12;
        this.wait = options.wait ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    }
    /** True once a foreground process in the pane carries `marker` on its command line. */
    async started(paneId, marker) {
        for (let attempt = 0; attempt < this.startAttempts; attempt++) {
            const info = await this.json(["pane", "process-info", "--pane", paneId]).catch(() => ({}));
            const processes = isRecord(info.process_info) && Array.isArray(info.process_info.foreground_processes) ? info.process_info.foreground_processes : [];
            if (processes.some((p) => isRecord(p) && Array.isArray(p.argv) && p.argv.includes(marker)))
                return true;
            await this.wait(this.startPollMs);
        }
        return false;
    }
    async json(args) {
        const json = JSON.parse(await this.run(args));
        return isRecord(json) && isRecord(json.result) ? json.result : {};
    }
    async rectOf(paneId) {
        const layout = (await this.json(["pane", "layout", "--pane", paneId])).layout;
        if (!isRecord(layout) || !Array.isArray(layout.panes))
            return undefined;
        const pane = layout.panes.find((p) => isRecord(p) && p.pane_id === paneId);
        const rect = isRecord(pane) && isRecord(pane.rect) ? pane.rect : undefined;
        return rect && typeof rect.width === "number" && typeof rect.height === "number" ? { width: rect.width, height: rect.height } : undefined;
    }
    async alive(paneId) {
        try {
            const pane = (await this.json(["pane", "get", paneId])).pane;
            return isRecord(pane) && pane.pane_id === paneId;
        }
        catch {
            return false;
        }
    }
    /** Splits beside this session's own pane (never the pane the user happens to focus), picking the direction from its shape. */
    async split(options) {
        if (!this.selfPane)
            throw new Error("not running inside Herdr");
        const rect = (await this.rectOf(this.selfPane)) ?? { width: 160, height: 48 };
        const direction = chooseDirection(rect);
        const ratio = splitRatio(direction, options.size, rect);
        const created = (await this.json(["pane", "split", "--pane", this.selfPane, "--direction", direction, "--ratio", String(Number((1 - ratio).toFixed(2))), "--no-focus"])).pane;
        const paneId = isRecord(created) && typeof created.pane_id === "string" ? created.pane_id : undefined;
        if (!paneId)
            throw new Error("herdr did not report the new pane id");
        await this.run(["pane", "rename", paneId, options.title]).catch(() => "");
        const line = shellLine(options.command);
        const marker = options.command[1] ?? options.command[0] ?? "";
        await this.run(["pane", "run", paneId, line]);
        // Herdr 0.9.1 can drop input sent to a fresh --no-focus pane before its shell is ready (herdr#4537).
        if (marker && !(await this.started(paneId, marker))) {
            await this.run(["pane", "run", paneId, line]);
            if (!(await this.started(paneId, marker)))
                throw new Error(`herdr did not start the command in pane ${paneId}`);
        }
        return { paneId, direction };
    }
    async paneOfProcess(pid) {
        const list = (await this.json(["pane", "list"])).panes;
        for (const pane of Array.isArray(list) ? list : []) {
            if (!isRecord(pane) || typeof pane.pane_id !== "string")
                continue;
            const info = await this.json(["pane", "process-info", "--pane", pane.pane_id]).catch(() => ({}));
            const processes = isRecord(info.process_info) && Array.isArray(info.process_info.foreground_processes) ? info.process_info.foreground_processes : [];
            if (processes.some((p) => isRecord(p) && p.pid === pid))
                return pane.pane_id;
        }
        return undefined;
    }
    async close(paneId) {
        await this.run(["pane", "close", paneId]);
    }
    async focusAgent(paneId) {
        await this.run(["agent", "focus", paneId]);
    }
    async promptAgent(paneId, text) {
        try {
            await this.run(["agent", "prompt", paneId, text]);
        }
        catch (error) {
            // Herdr refuses when OmO's MCP servers share its foreground process group (agent_not_ready) or when it has not registered an agent in a pane yet (agent_not_found); the pane still takes typed input.
            if (!/agent_not_ready|agent_not_found/.test(String(error instanceof Error ? error.message : error)))
                throw error;
            await this.run(["pane", "send-text", paneId, text]);
            await this.run(["pane", "send-keys", paneId, "enter"]);
        }
    }
    async interruptAgent(paneId) {
        await this.run(["agent", "send-keys", paneId, "esc"]);
    }
    async notify(title, body, sound = "none") {
        await this.run(["notification", "show", title, "--body", body, "--sound", sound]).catch(() => "");
    }
}
/**
 * A pane owned by one feature of one OmO session, remembered on disk: reused while alive,
 * re-created when the user closed it. Entries are keyed by the session's own pane, so sessions
 * in other workspaces never reuse or close each other's panes.
 */
export class ManagedPane {
    herdr;
    statePath;
    constructor(herdr, statePath) {
        this.herdr = herdr;
        this.statePath = statePath;
    }
    owner() {
        return this.herdr.selfPane ?? "unknown";
    }
    read() {
        const doc = readJson(this.statePath, {});
        return isRecord(doc.owners) ? { ...doc.owners } : {};
    }
    write(owners) {
        writeJsonAtomic(this.statePath, { owners });
    }
    async ensure(spec) {
        const known = this.read()[this.owner()]?.paneId;
        if (known && (await this.herdr.alive(known)))
            return { paneId: known, created: false };
        const { paneId } = await this.herdr.split(spec);
        this.write({ ...this.read(), [this.owner()]: { paneId, openedAt: Date.now() } });
        return { paneId, created: true };
    }
    async close() {
        const owners = this.read();
        const known = owners[this.owner()]?.paneId;
        delete owners[this.owner()];
        this.write(owners);
        if (!known || !(await this.herdr.alive(known)))
            return false;
        await this.herdr.close(known);
        return true;
    }
}
