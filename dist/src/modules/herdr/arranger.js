import { join } from "node:path";
import { appWindowReady, defaultCoreExec, parseAppLs, SPACE_NAME_LABEL, parseCoreTerminal, sizeCoreSplit } from "../../shared/herdr-core.js";
import { isRecord, readJson, writeJsonAtomic } from "../../shared/data.js";
import { herdrDir, takeLease } from "./runtime.js";
const NAME_READ_MS = 30_000;
const SPLIT_READ_MS = 9_000;
function intent(labels, machine) {
    const from = labels["omo.split.from"];
    const direction = labels["omo.split.direction"];
    if (!from || labels["omo.owner"] !== from || (direction !== "right" && direction !== "down"))
        return undefined;
    // Remote hc addresses are normally tN; do not double-qualify an already qualified address.
    const address = from.includes("/") ? from : `${machine}/${from}`;
    if (!address.startsWith(`${machine}/`))
        return undefined;
    const ratio = Number(labels["omo.split.ratio"]);
    return { from: address, direction, ...(ratio > 0 && ratio < 1 ? { ratio } : {}) };
}
function pendingSplit(raw) {
    if (!isRecord(raw) || typeof raw.terminal !== "string" || typeof raw.oldPane !== "string" || typeof raw.from !== "string"
        || typeof raw.tabId !== "string" || typeof raw.spaceId !== "string" || typeof raw.focus !== "string"
        || (raw.direction !== "right" && raw.direction !== "down")
        || (raw.phase !== "park" && raw.phase !== "parking" && raw.phase !== "keep" && raw.phase !== "keeping" && raw.phase !== "recover"))
        return undefined;
    return {
        terminal: raw.terminal, oldPane: raw.oldPane, from: raw.from, tabId: raw.tabId, spaceId: raw.spaceId, focus: raw.focus,
        direction: raw.direction, phase: raw.phase,
        attempts: typeof raw.attempts === "number" && raw.attempts >= 0 ? raw.attempts : 0,
        ...(typeof raw.focusTerminal === "string" ? { focusTerminal: raw.focusTerminal } : {}),
        ...(typeof raw.ratio === "number" && raw.ratio > 0 && raw.ratio < 1 ? { ratio: raw.ratio } : {}),
    };
}
/** One leased arranger on the window's machine. Pending park/keep replies finish on later ticks, never on a sleep. */
export class RemotePaneArranger {
    statePath;
    exec;
    available;
    lease;
    arranged = new Set();
    noSplitAt = new Map();
    namesPath;
    pending;
    running;
    constructor(dataDir, options = {}) {
        this.statePath = join(herdrDir(dataDir), "arranged.json");
        this.namesPath = join(herdrDir(dataDir), "space-names.json");
        this.exec = options.exec ?? defaultCoreExec;
        this.available = options.hasApp ?? (() => appWindowReady());
        this.lease = options.lease ?? (() => takeLease(join(herdrDir(dataDir), "arranger-lease.json"), process.pid, Date.now()));
    }
    tick() {
        this.running ??= this.step().finally(() => { this.running = undefined; });
        return this.running;
    }
    async settled() {
        await this.running;
    }
    save() {
        writeJsonAtomic(this.statePath, { arranged: [...this.arranged], ...(this.pending ? { pending: this.pending } : {}) });
    }
    async readLabels(all) {
        const intents = new Map();
        const stored = readJson(this.namesPath, {});
        const reads = {};
        if (isRecord(stored))
            for (const [terminal, entry] of Object.entries(stored)) {
                if (isRecord(entry) && typeof entry.readAt === "number")
                    reads[terminal] = { readAt: entry.readAt, ...(typeof entry.name === "string" ? { name: entry.name } : {}) };
            }
        const now = Date.now();
        const next = {};
        let changed = false;
        for (const t of all) {
            const machine = t.terminal.substring(0, t.terminal.lastIndexOf("/"));
            if (!machine)
                continue;
            const previous = reads[t.terminal];
            const last = this.noSplitAt.get(t.terminal);
            const checkSplit = !this.pending && !this.arranged.has(t.terminal);
            const cached = last !== undefined && now >= last && now - last < SPLIT_READ_MS;
            const nameFresh = previous && now >= previous.readAt && now - previous.readAt < NAME_READ_MS;
            if (nameFresh)
                next[t.terminal] = previous;
            if (nameFresh && (!checkSplit || cached))
                continue;
            const core = parseCoreTerminal(JSON.parse(await this.exec("hc", ["get", t.terminal, "--json"])));
            if (checkSplit && core?.state === "live") {
                const split = intent(core.labels, machine);
                if (split) {
                    this.noSplitAt.delete(t.terminal);
                    intents.set(t.terminal, split);
                }
                else
                    this.noSplitAt.set(t.terminal, now);
            }
            if (nameFresh)
                continue;
            const name = core?.state === "live" ? core.labels[SPACE_NAME_LABEL] : undefined;
            if (name && name !== previous?.name && name !== t.spaceName)
                await this.command("space.rename", { id: t.spaceId, name });
            next[t.terminal] = { readAt: now, ...(name ? { name } : {}) };
            changed = true;
        }
        if (changed || Object.keys(next).length !== Object.keys(reads).length)
            writeJsonAtomic(this.namesPath, next);
        return intents;
    }
    async list() {
        return parseAppLs(await this.exec("app", ["ls"]));
    }
    async command(name, params) {
        const reply = JSON.parse(await this.exec("app", ["do", name, JSON.stringify(params)]));
        if (isRecord(reply) && typeof reply.error === "string")
            throw new Error(`herdr-app ${name}: ${reply.error}`);
    }
    async step() {
        if (!(await this.available()) || !this.lease())
            return;
        // Reload on each lease holder's tick so a takeover sees the previous holder's completed and pending moves.
        const state = readJson(this.statePath, {});
        this.arranged.clear();
        if (isRecord(state) && Array.isArray(state.arranged))
            for (const address of state.arranged)
                if (typeof address === "string")
                    this.arranged.add(address);
        this.pending = pendingSplit(isRecord(state) ? state.pending : undefined);
        const all = await this.list();
        const live = new Set(all.map((t) => t.terminal));
        for (const address of this.noSplitAt.keys())
            if (!live.has(address))
                this.noSplitAt.delete(address);
        for (const address of this.arranged)
            if (!live.has(address))
                this.arranged.delete(address);
        if (this.pending && !live.has(this.pending.terminal)) {
            const terminal = parseCoreTerminal(JSON.parse(await this.exec("hc", ["get", this.pending.terminal, "--json"])));
            if (terminal?.state === "finished") {
                this.pending = undefined;
                this.save();
            }
        }
        const intents = await this.readLabels(all);
        if (!this.pending) {
            for (const t of all) {
                const split = intents.get(t.terminal);
                // Arrange anchors before their descendants; moving an anchor does not carry its adjacent panes.
                if (!split || intents.has(split.from))
                    continue;
                const from = all.find((p) => p.terminal === split.from && p.tabId === t.tabId && p.spaceId === t.spaceId);
                if (!from || from.pane === t.pane)
                    continue;
                const status = JSON.parse(await this.exec("app", ["status"]));
                if (!isRecord(status) || typeof status.focused_pane !== "string")
                    return;
                const focusTerminal = all.find((p) => p.pane === status.focused_pane)?.terminal;
                this.pending = { ...split, terminal: t.terminal, oldPane: t.pane, tabId: t.tabId, spaceId: t.spaceId,
                    focus: status.focused_pane, ...(focusTerminal ? { focusTerminal } : {}), attempts: 0, phase: "park" };
                this.save();
                break;
            }
        }
        if (!this.pending || !this.lease())
            return;
        await this.advance(all, this.pending);
    }
    async advance(initial, move) {
        let all = initial;
        const anchor = all.find((t) => t.terminal === move.from && t.tabId === move.tabId && t.spaceId === move.spaceId);
        // Persist the budget before commands: errors and reloads must not restart a stuck move forever.
        if (!anchor || move.attempts >= 5)
            move.phase = "recover";
        move.attempts++;
        this.save();
        try {
            if (move.phase === "recover") {
                // A late park can still remove its old pane: do not declare recovery until that reply lands.
                if (all.some((t) => t.terminal === move.terminal && t.pane === move.oldPane))
                    return;
                if (!all.some((t) => t.terminal === move.terminal)) {
                    // A failed split must not strand a live terminal without a pane. Keep it in a tab instead.
                    const machine = move.terminal.slice(0, move.terminal.lastIndexOf("/") + 1);
                    const target = anchor ?? all.find((t) => t.terminal.startsWith(machine));
                    if (target)
                        await this.command("pane.focus", { pane: target.pane });
                    else
                        await this.command("space.select", { id: move.spaceId });
                    await this.command("terminal.keep", { terminal: move.terminal, place: "tab" });
                    all = await this.list();
                }
                if (all.some((t) => t.terminal === move.terminal)) {
                    this.arranged.add(move.terminal);
                    this.pending = undefined;
                    this.save();
                }
                return;
            }
            if (!anchor)
                return;
            if (move.phase === "park") {
                await this.command("pane.focus", { pane: anchor.pane });
                await this.command("terminal.park", { terminal: move.terminal });
                move.phase = "parking";
                this.save();
                all = await this.list();
            }
            if (move.phase === "parking") {
                if (all.some((t) => t.terminal === move.terminal))
                    return;
                move.phase = "keep";
                this.save();
            }
            if (move.phase === "keep") {
                // keep captures the active space and pane, not the pane focused when park was requested.
                await this.command("pane.focus", { pane: anchor.pane });
                await this.command("terminal.keep", { terminal: move.terminal, place: move.direction });
                move.phase = "keeping";
                this.save();
                all = await this.list();
            }
            if (move.phase === "keeping") {
                const placed = all.find((t) => t.terminal === move.terminal && t.tabId === move.tabId && t.spaceId === move.spaceId && t.pane !== move.oldPane);
                if (!placed)
                    return;
                // The window may not have flushed its per-machine layout document yet.
                if (move.ratio !== undefined && !await sizeCoreSplit(this.exec, move.from, move.terminal, 1 - move.ratio))
                    return;
                this.arranged.add(move.terminal);
                this.pending = undefined;
                this.save();
            }
        }
        finally {
            // The original focus may have been the terminal we just parked; its pane id has changed.
            const current = await this.list();
            const focus = move.focusTerminal ? current.find((t) => t.terminal === move.focusTerminal)?.pane : move.focus;
            if (focus)
                await this.command("pane.focus", { pane: focus });
        }
    }
}
