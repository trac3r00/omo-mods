import { execFile } from "node:child_process";
import { join } from "node:path";
import { promisify } from "node:util";
import { emitAlert } from "../../shared/alerts.js";
import { health } from "../../shared/health.js";
import { Herdr, inHerdr, ManagedPane, ownPaneId } from "../../shared/herdr.js";
import { extensionDataDir, extensionPackageRoot } from "../../shared/paths.js";
import { onBeforeAgentStart } from "../../shared/preview.js";
import { safeInterval, safeTimeout } from "../../shared/timers.js";
import { formatDuration, isRecord, readJson, writeJsonAtomic } from "../usage/util.js";
import { DEFAULT_STALL, parseStallArgs, StallWatch } from "./stall.js";
import { writeWatchdogState } from "./watch-state.js";
import { formatRemaining, formatWallClock, parseDuration } from "./duration.js";
import { isConnectionFailure, LaptopWatch, parsePmset, waitForNetwork } from "./laptop.js";
import { PauseGate, RESUME_NUDGE } from "./pause-gate.js";
import { isDue, readTimer, timerPath, writeTimer } from "./timer.js";
const STATUS_KEY = "omo-mods.control";
const TICK_MS = 5_000;
const POWER_EVERY_TICKS = 12;
const execFileAsync = promisify(execFile);
async function readPower() {
    if (process.platform !== "darwin")
        return undefined;
    return parsePmset((await execFileAsync("pmset", ["-g", "batt"], { timeout: 4_000 })).stdout);
}
export default function controlModule(pi, _hub) {
    const gate = new PauseGate();
    const herdr = new Herdr();
    let ctxRef;
    let dataDir;
    let ticker;
    let laptop;
    let ticks = 0;
    let wakeRetryPending = false;
    const stall = new StallWatch();
    let stallConfig = DEFAULT_STALL;
    let stallRetryPending = false;
    let stallRetries = 0;
    const configPath = () => join(dataDir ?? "", "control", "config.json");
    const readControlConfig = () => {
        const stored = readJson(configPath(), {});
        return isRecord(stored) ? stored : {};
    };
    const readStallConfig = () => {
        const stored = readControlConfig().stall;
        return isRecord(stored) ? { ...DEFAULT_STALL, ...stored } : DEFAULT_STALL;
    };
    /** Mirrors the watchdog into a file the dashboard's Herdr pane reads; the pane cannot see this process's memory. */
    function publishWatchdog() {
        const ctx = ctxRef;
        if (!ctx || !dataDir || ctx.mode !== "tui")
            return;
        const now = Date.now();
        const seen = stall.snapshot(now);
        const timer = ownTimer();
        writeWatchdogState(dataDir, ctx.sessionManager.getSessionId(), {
            minutes: stallConfig.minutes,
            action: stallConfig.action,
            mode: gate.mode,
            busy: seen.busy,
            lastProgressAt: now - seen.silentMs,
            inTool: seen.inTool,
            stalled: seen.fired,
            retries: stallRetries,
            ...(timer && timer.firedAt === undefined ? { timer: { deadline: timer.deadline, action: timer.action } } : {}),
            updatedAt: now,
        });
    }
    function checkStall() {
        const ctx = ctxRef;
        if (!ctx || gate.mode !== "running")
            return;
        const found = stall.check(Date.now(), stallConfig.minutes);
        if (!found)
            return;
        const what = found.inTool ? "A tool has shown no output" : "The model has sent nothing";
        const retrying = stallConfig.action === "retry" && stallRetries < 2;
        const body = `${what} for ${formatDuration(found.silentMs)}. ${retrying ? "Stopped the turn and asked OmO to continue." : "Esc ends it, or keep waiting."}`;
        if (retrying) {
            stallRetries++;
            stallRetryPending = true;
            ctx.abort("system");
        }
        ctx.ui.notify(`Watchdog: ${body}`, "warning");
        if (inHerdr())
            void herdr.notify("OmO looks stuck", body, "request");
        emitAlert({ kind: "stall", title: "OmO looks stuck", body, urgent: true, sessionId: ctx.sessionManager.getSessionId(), cwd: ctx.cwd });
    }
    const timerFile = () => timerPath(dataDir ?? "");
    const timerPane = () => new ManagedPane(herdr, join(dataDir ?? "", "control", "timer-pane.json"));
    const ownTimer = () => {
        const timer = readTimer(timerFile());
        return timer && ctxRef && timer.sessionId === ctxRef.sessionManager.getSessionId() ? timer : undefined;
    };
    function status() {
        if (!ctxRef?.hasUI)
            return;
        const timer = ownTimer();
        const parts = [
            gate.mode === "paused" ? `⏸ paused${gate.heldCount ? ` (${gate.heldCount} held)` : ""}` : gate.mode === "stopped" ? "■ stopped" : "",
            timer && timer.firedAt === undefined ? `⏲ ${formatRemaining(timer.deadline - Date.now()).replace(/^00:/, "")}` : "",
        ].filter(Boolean);
        ctxRef.ui.setStatus(STATUS_KEY, parts.length ? parts.join(" · ") : undefined);
        publishWatchdog();
    }
    function halt(ctx, mode, reason) {
        if (!health.enabled("control")) {
            ctx.ui.notify("Pause/stop is off: this OmO build changed the session controls it needs (/mods health)", "warning");
            return;
        }
        if (mode === "paused")
            gate.pause(!ctx.isIdle());
        else
            gate.stop();
        ctx.abort("user");
        status();
        ctx.ui.notify(reason, "info");
        if (inHerdr())
            void herdr.notify(mode === "paused" ? "OmO paused" : "OmO stopped", reason);
        emitAlert({ kind: mode, title: mode === "paused" ? "OmO paused" : "OmO stopped", body: reason });
    }
    function resume(ctx) {
        laptop?.forgetBatteryPause();
        const replay = gate.resume();
        replay.forEach((input, index) => pi.sendUserMessage(input.text, index === 0 && ctx.isIdle() ? undefined : { deliverAs: "followUp" }));
        status();
        ctx.ui.notify(replay.length ? `Resumed · sending ${replay.length} held message${replay.length === 1 ? "" : "s"}` : "Resumed", "info");
    }
    function checkTimer() {
        const ctx = ctxRef;
        const timer = ownTimer();
        if (!ctx || !timer || !isDue(timer, Date.now()))
            return status();
        writeTimer(timerFile(), { ...timer, firedAt: Date.now() });
        const mode = timer.action === "pause" ? "paused" : "stopped";
        halt(ctx, mode, `Timer finished · OmO ${mode} at ${formatWallClock(Date.now(), Date.now())}`);
        if (inHerdr())
            void herdr.notify("OmO timer finished", `Work ${mode}. Send a message to continue.`, "done");
    }
    async function checkPower() {
        const ctx = ctxRef;
        if (!ctx || !laptop)
            return;
        const power = ticks++ % POWER_EVERY_TICKS === 0 ? await readPower() : undefined;
        for (const event of laptop.tick(Date.now(), power)) {
            if (event.kind === "battery-low" && gate.mode === "running") {
                halt(ctx, "paused", `Paused · battery at ${event.percent}%. Plug in and OmO resumes by itself.`);
            }
            else if (event.kind === "power-restored" && gate.mode === "paused") {
                resume(ctx);
            }
        }
    }
    pi.on("session_start", async (_event, ctx) => {
        ctxRef = ctx;
        dataDir = extensionDataDir(ctx.agentDir);
        if (ctx.mode !== "tui" || ticker)
            return;
        const config = readJson(join(dataDir, "control", "config.json"), {});
        const pauseBelow = isRecord(config) && typeof config.pauseBelowBatteryPercent === "number" ? config.pauseBelowBatteryPercent : 10;
        laptop = new LaptopWatch(Date.now(), pauseBelow);
        stallConfig = readStallConfig();
        ticker = safeInterval("control tick", () => {
            checkTimer();
            checkStall();
            publishWatchdog();
            return checkPower();
        }, TICK_MS);
        checkTimer();
    });
    pi.on("message_end", async (event) => {
        const message = event.message;
        if (!laptop || !isRecord(message) || message.role !== "assistant" || message.stopReason !== "error")
            return undefined;
        if (typeof message.errorMessage === "string" && isConnectionFailure(message.errorMessage) && laptop.recentlyWoke(Date.now()))
            wakeRetryPending = true;
        return undefined;
    });
    pi.on("agent_start", async () => {
        stall.start(Date.now());
        publishWatchdog();
    });
    pi.on("turn_start", async () => stall.progress(Date.now()));
    pi.on("message_update", async () => stall.progress(Date.now()));
    pi.on("message_end", async () => stall.progress(Date.now()));
    pi.on("tool_execution_start", async () => stall.toolStart(Date.now()));
    pi.on("tool_execution_update", async () => stall.progress(Date.now()));
    pi.on("tool_execution_end", async () => stall.toolEnd(Date.now()));
    pi.on("agent_settled", async () => {
        stall.settle();
        if (!stallRetryPending)
            stallRetries = 0;
        publishWatchdog();
    });
    pi.on("agent_end", async (_event, ctx) => {
        if (stallRetryPending) {
            stallRetryPending = false;
            if (gate.mode === "running")
                safeTimeout("stall retry", () => pi.sendUserMessage(RESUME_NUDGE, ctx.isIdle() ? undefined : { deliverAs: "followUp" }), 0);
            return;
        }
        if (!wakeRetryPending)
            return;
        wakeRetryPending = false;
        if (gate.mode !== "running")
            return;
        ctx.ui.notify("Woke from sleep mid-turn · continuing once the network is back", "info");
        safeTimeout("wake recovery", async () => {
            if (!(await waitForNetwork(120_000)) || gate.mode !== "running")
                return;
            pi.sendUserMessage(RESUME_NUDGE, ctx.isIdle() ? undefined : { deliverAs: "followUp" });
        }, 0);
    });
    pi.on("session_shutdown", async (event) => {
        if (ticker)
            clearInterval(ticker);
        ticker = undefined;
        if (event.reason === "quit" && dataDir && inHerdr())
            await timerPane().close().catch((error) => health.recordError("timer pane at quit", error));
    });
    pi.on("input", async (event, ctx) => {
        const decision = gate.decide(event.source, { text: event.text, ...(event.images ? { images: event.images } : {}) });
        if (decision.kind === "pass")
            return { action: "continue" };
        if (decision.kind === "resume-then-pass") {
            const replay = gate.resume();
            laptop?.forgetBatteryPause();
            if (replay.length > 0)
                safeTimeout("replay held input", () => replay.forEach((input) => pi.sendUserMessage(input.text, { deliverAs: "followUp" })), 0);
            status();
            ctx.ui.notify("Resumed", "info");
            return { action: "continue" };
        }
        status();
        return { action: "handled" };
    });
    const blockWhileHalted = async (_event, ctx) => {
        if (gate.blockAgentStart())
            ctx.abort("system");
    };
    onBeforeAgentStart(pi, (ctx) => blockWhileHalted(undefined, ctx));
    pi.on("turn_start", blockWhileHalted);
    pi.registerCommand("watchdog", {
        description: "Warn (or stop and continue) when a turn makes no progress: /watchdog 10m notify, /watchdog 15m retry, /watchdog off",
        argumentHint: "[<minutes>m] [notify|retry] | off",
        getArgumentCompletions: (prefix) => ["10m notify", "15m retry", "off"].filter((c) => c.startsWith(prefix.trim())).map((c) => ({ value: c, label: c })),
        handler: async (args, ctx) => {
            ctxRef = ctx;
            dataDir ??= extensionDataDir(ctx.agentDir);
            try {
                const words = args.trim().split(/\s+/).filter(Boolean);
                if (words.length > 0) {
                    stallConfig = parseStallArgs(words, readStallConfig());
                    writeJsonAtomic(configPath(), { ...readControlConfig(), stall: stallConfig });
                    publishWatchdog();
                }
                ctx.ui.notify(stallConfig.minutes > 0
                    ? `Watchdog: after ${stallConfig.minutes}m without progress (${stallConfig.minutes * 3}m while a tool runs) it will ${stallConfig.action === "retry" ? "stop the turn and ask OmO to continue (twice at most)" : "warn you"}`
                    : "Watchdog off · /watchdog 10m to turn it on", "info");
            }
            catch (error) {
                ctx.ui.notify(error instanceof Error ? error.message : String(error), "error");
            }
        },
    });
    pi.registerCommand("pause", {
        description: "Pause OmO: stop the current turn and hold automatic follow-ups; /pause again to continue",
        handler: async (_args, ctx) => {
            ctxRef = ctx;
            if (gate.mode === "paused")
                return resume(ctx);
            halt(ctx, "paused", "Paused · /pause again (or just type) to continue");
        },
    });
    pi.registerCommand("timer", {
        description: "Stop (or pause) OmO after a duration, with a live countdown pane: /timer 25m, /timer 2h pause, /timer off",
        argumentHint: "<30s|25m|1h30m|2d|1w> [stop|pause] | off",
        getArgumentCompletions: (prefix) => ["25m", "1h", "2h pause", "off"].filter((c) => c.startsWith(prefix.trim())).map((c) => ({ value: c, label: c })),
        handler: async (args, ctx) => {
            ctxRef = ctx;
            dataDir ??= extensionDataDir(ctx.agentDir);
            const words = args.trim().split(/\s+/).filter(Boolean);
            try {
                if (words.length === 0) {
                    const timer = ownTimer();
                    ctx.ui.notify(timer && timer.firedAt === undefined ? `${formatRemaining(timer.deadline - Date.now())} left · OmO ${timer.action}s at ${formatWallClock(timer.deadline, Date.now())}` : "No timer · /timer 25m to start one", "info");
                    return;
                }
                if (words[0] === "off" || words[0] === "cancel") {
                    writeTimer(timerFile(), undefined);
                    await timerPane().close().catch(() => false);
                    status();
                    return ctx.ui.notify("Timer cancelled", "info");
                }
                const action = words.at(-1) === "pause" ? "pause" : "stop";
                const spec = words.filter((w) => w !== "pause" && w !== "stop").join(" ");
                const now = Date.now();
                const state = { sessionId: ctx.sessionManager.getSessionId(), pid: process.pid, startedAt: now, deadline: now + parseDuration(spec), action };
                writeTimer(timerFile(), state);
                status();
                ctx.ui.notify(`Timer set · OmO ${action}s at ${formatWallClock(state.deadline, now)} (${formatRemaining(state.deadline - now)})`, "info");
                if (inHerdr()) {
                    const bin = join(extensionPackageRoot(), "bin", "omo-mods.ts");
                    const ownPane = ownPaneId();
                    const owner = ownPane ? ["--owner", ownPane] : [];
                    await timerPane().ensure({ title: "OmO Timer", command: [process.execPath, bin, "timer", "--watch", ...owner, "--agent-dir", ctx.agentDir], size: "strip" });
                }
            }
            catch (error) {
                ctx.ui.notify(error instanceof Error ? error.message : String(error), "error");
            }
        },
    });
}
