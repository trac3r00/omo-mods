import { osc7501 } from "../../shared/herdr-core.js";
import { releaseDialogBlocks, selectReport } from "./reporter.js";
/** The app name Herdr.app shows (and picks the OmO icon from); terminal herdr still knows OmO as "pi". */
export const CORE_REPORTER_APP = "omo";
export function blockKind(id, label) {
    return /permission|approv|allow/i.test(`${id} ${label ?? ""}`) ? "permission" : "question";
}
/**
 * Reports an OmO session's state to herdr-core (Herdr.app) as OSC 7501 records written into its own
 * terminal, the way herdr-core reads agent status. It reports the same state as the terminal-herdr
 * reporter; a record is written only when the state changes.
 */
export class CoreReporter {
    write;
    state = { turnActive: false, children: 0, monitors: 0, blocked: new Map() };
    last;
    questions = new Set();
    constructor(write) {
        this.write = write;
    }
    sequence() {
        const report = selectReport(this.state);
        const first = this.state.blocked.entries().next();
        const kind = report.state === "blocked" && !first.done ? blockKind(first.value[0], first.value[1]) : undefined;
        return osc7501({ state: report.state, app: CORE_REPORTER_APP, ...(kind ? { kind } : {}), ...(report.message ? { msg: report.message } : {}) });
    }
    publish(force = false) {
        const sequence = this.sequence();
        if (!force && sequence === this.last)
            return;
        this.last = sequence;
        this.write(sequence);
    }
    clear() {
        this.last = osc7501({ state: "clear" });
        this.write(this.last);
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
    setWakeSource(source, count) {
        const wakeSources = new Map(this.state.wakeSources);
        if (count > 0)
            wakeSources.set(source, count);
        else
            wakeSources.delete(source);
        this.state = { ...this.state, wakeSources };
    }
    setBlocked(id, active, label, kind) {
        if (active && kind === "question")
            this.questions.add(id);
        else if (!active)
            this.questions.delete(id);
        if (this.state.blocked.has(id) === active)
            return;
        const blocked = new Map(this.state.blocked);
        if (active)
            blocked.set(id, label);
        else
            blocked.delete(id);
        this.state = { ...this.state, blocked };
    }
    releaseDialogs() {
        const blocked = releaseDialogBlocks(this.state.blocked, this.questions);
        if (blocked)
            this.state = { ...this.state, blocked };
    }
    setGoalWait(kind) {
        this.state = { ...this.state, goalWait: kind };
    }
}
