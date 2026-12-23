import { execFile } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import { emitAlert } from "../../shared/alerts.js";
import { health } from "../../shared/health.js";
import { Herdr, inHerdr, ManagedPane, ownPaneId } from "../../shared/herdr.js";
import { extensionDataDir, extensionPackageRoot, scriptCommand } from "../../shared/paths.js";
import { onBeforeAgentStart } from "../../shared/preview.js";
import { safeInterval, safeTimeout } from "../../shared/timers.js";
import { formatDuration, isRecord, readJson, writeJsonAtomic } from "../../shared/data.js";
import { DEFAULT_STALL, parseStallArgs, StallWatch } from "./stall.js";
import { writeWatchdogState } from "./watch-state.js";
import { formatRemaining, formatWallClock, parseDuration } from "./duration.js";
import { isConnectionFailure, LaptopWatch, parsePmset, parsePowerSupplies, parseWindowsPower, waitForNetwork } from "./laptop.js";
import { PauseGate, replayContent, RESUME_NUDGE } from "./pause-gate.js";
import { isDue, readTimer, requireTimerOwner, timerPath, writeTimer } from "./timer.js";
import { addAutomation, automationIntent, cancelAutomation, finishAutomation, publishAutomations } from "../dashboard/automations.js";
const STATUS_KEY = "omo-mods.control";
const TICK_MS = 5_000;
const POWER_EVERY_TICKS = 12;
const execFileAsync = promisify(execFile);
const POWER_SUPPLY = "/sys/class/power_supply";
const WINDOWS_POWER = "Add-Type -AssemblyName System.Windows.Forms; $p = [Windows.Forms.SystemInformation]::PowerStatus; '{0} {1} {2}' -f $p.PowerLineStatus, [int]$p.BatteryChargeStatus, $p.BatteryLifePercent";
let noBattery = false;
async function readPower() {
    if (process.platform === "linux") {
        const supplies = existsSync(POWER_SUPPLY) ? readdirSync(POWER_SUPPLY) : [];
        return parsePowerSupplies(supplies.map((name) => Object.fromEntries(["type", "scope", "status", "capacity", "online"].flatMap((key) => {
            const path = join(POWER_SUPPLY, name, key);
            return existsSync(path) ? [[key, readFileSync(path, "utf8").trim()]] : [];
        }))));
    }
    if (process.platform === "win32") {
        if (noBattery)
            return undefined;
        const { stdout } = await execFileAsync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", WINDOWS_POWER], { timeout: 10_000, windowsHide: true });
        const power = parseWindowsPower(stdout);
        noBattery = power === undefined;
        return power;
    }
    return parsePmset((await execFileAsync("pmset", ["-g", "batt"], { timeout: 4_000 })).stdout);
}
const runtime = {
    now: Date.now,
    interval: (tick) => { const timer = safeInterval("control tick", tick, TICK_MS); return () => clearInterval(timer); },
    power: readPower,
};
export default function controlModule(pi, _hub, clock = runtime) {
    const gate = new PauseGate();
    const herdr = new Herdr();
    let ctxRef;
    let dataDir;
    let stopTicker;
    let laptop;
    let ticks = 0;
    let wakeRetryPending = false;
    let session = new AbortController();
    const queued = new Set();
    function defer(name, run) {
        const { signal } = session;
        if (signal.aborted)
            return;
        const timer = safeTimeout(name, () => {
            queued.delete(timer);
            if (!signal.aborted && gate.mode === "running")
                return run(signal);
        }, 0);
        queued.add(timer);
    }
    const stall = new StallWatch();
    let stallConfig = DEFAULT_STALL;
    let stallRetryPending = false;
    let stallRetries = 0;
    const automationScope = () => ctxRef && dataDir ? {
        dataDir, agentDir: ctxRef.agentDir, sessionId: ctxRef.sessionManager.getSessionId(), ...(ownPaneId() ? { pane: ownPaneId() } : {}),
    } : undefined;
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
        const now = clock.now();
        const seen = stall.snapshot(now);
        const timer = ownTimer();
        const scope = automationScope();
        if (scope)
            publishAutomations(scope, now);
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
    function status(publish = true) {
        if (publish)
            publishWatchdog();
        if (!ctxRef?.hasUI)
            return;
        const timer = ownTimer();
        const parts = [
            gate.mode === "paused" ? `⏸ paused${gate.heldCount ? ` (${gate.heldCount} held)` : ""}` : gate.mode === "stopped" ? "■ stopped" : "",
            timer && timer.firedAt === undefined ? `⏲ ${formatRemaining(timer.deadline - Date.now()).replace(/^00:/, "")}` : "",
        ].filter(Boolean);
        ctxRef.ui.setStatus(STATUS_KEY, parts.length ? parts.join(" · ") : undefined);
    }
    function halt(ctx, mode, reason, publish = true) {
        if (!health.enabled("control")) {
            ctx.ui.notify("Pause/stop is off: this OmO build changed the session controls it needs (/mods health)", "warning");
            return;
        }
        if (mode === "paused")
            gate.pause(!ctx.isIdle());
        else
            gate.stop();
        ctx.abort("user");
        status(publish);
        ctx.ui.notify(reason, "info");
        if (inHerdr())
            void herdr.notify(mode === "paused" ? "OmO paused" : "OmO stopped", reason);
        emitAlert({ kind: mode, title: mode === "paused" ? "OmO paused" : "OmO stopped", body: reason });
    }
    function resume(ctx) {
        laptop?.forgetBatteryPause();
        const replay = gate.resume();
        replay.forEach((input, index) => pi.sendUserMessage(replayContent(input), index === 0 && ctx.isIdle() ? undefined : { deliverAs: "followUp" }));
        status();
        ctx.ui.notify(replay.length ? `Resumed · sending ${replay.length} held message${replay.length === 1 ? "" : "s"}` : "Resumed", "info");
    }
    function checkTimer(publish = true) {
        const ctx = ctxRef;
        const timer = ownTimer();
        if (!ctx || !timer || !isDue(timer, clock.now()))
            return status(publish);
        writeTimer(timerFile(), { ...timer, firedAt: clock.now() });
        const scope = automationScope();
        if (scope)
            finishAutomation(scope, timer, clock.now());
        if (timer.action === "handoff") {
            ctx.ui.notify("Automation fired: handoff requested", "info");
            pi.sendUserMessage("Provide the requested handoff now: summarize completed work, current state, remaining tasks and the concrete next step.", ctx.isIdle() ? undefined : { deliverAs: "steer" });
            return;
        }
        const mode = timer.action === "pause" ? "paused" : "stopped";
        halt(ctx, mode, `${timer.automationId ? "Automation fired" : "Timer finished"} · OmO ${mode} at ${formatWallClock(clock.now(), clock.now())}`, publish);
        if (inHerdr())
            void herdr.notify("OmO timer finished", `Work ${mode}. Send a message to continue.`, "done");
    }
    async function checkPower() {
        const ctx = ctxRef;
        if (!ctx || !laptop)
            return;
        const { signal } = session;
        const power = ticks++ % POWER_EVERY_TICKS === 0 ? await clock.power() : undefined;
        if (signal.aborted)
            return;
        for (const event of laptop.tick(clock.now(), power)) {
            if (event.kind === "battery-low" && gate.mode === "running") {
                halt(ctx, "paused", `Paused · battery at ${event.percent}%. Plug in and OmO resumes by itself.`);
            }
            else if (event.kind === "power-restored" && gate.mode === "paused") {
                resume(ctx);
            }
        }
    }
    pi.on("session_start", async (_event, ctx) => {
        if (session.signal.aborted)
            session = new AbortController();
        ctxRef = ctx;
        dataDir = extensionDataDir(ctx.agentDir);
        if (ctx.mode !== "tui" || stopTicker)
            return;
        const config = readJson(join(dataDir, "control", "config.json"), {});
        const pauseBelow = isRecord(config) && typeof config.pauseBelowBatteryPercent === "number" ? config.pauseBelowBatteryPercent : 10;
        laptop = new LaptopWatch(clock.now(), pauseBelow);
        stallConfig = readStallConfig();
        stopTicker = clock.interval(async () => {
            checkTimer(false);
            checkStall();
            publishWatchdog();
            return checkPower();
        });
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
                defer("stall retry", () => pi.sendUserMessage(RESUME_NUDGE, ctx.isIdle() ? undefined : { deliverAs: "followUp" }));
            return;
        }
        if (!wakeRetryPending)
            return;
        wakeRetryPending = false;
        if (gate.mode !== "running")
            return;
        ctx.ui.notify("Woke from sleep mid-turn · continuing once the network is back", "info");
        defer("wake recovery", async (signal) => {
            if (!(await waitForNetwork(120_000, undefined, undefined, signal)) || signal.aborted || gate.mode !== "running")
                return;
            pi.sendUserMessage(RESUME_NUDGE, ctx.isIdle() ? undefined : { deliverAs: "followUp" });
        });
    });
    pi.on("session_shutdown", async (event) => {
        session.abort();
        for (const timer of queued)
            clearTimeout(timer);
        queued.clear();
        wakeRetryPending = stallRetryPending = false;
        laptop = undefined;
        stopTicker?.();
        stopTicker = undefined;
        if (event.reason === "quit" && dataDir && inHerdr() && ownTimer())
            await timerPane().close().catch((error) => health.recordError("timer pane at quit", error));
    });
    pi.on("input", async (event, ctx) => {
        ctxRef = ctx;
        dataDir ??= extensionDataDir(ctx.agentDir);
        if (event.source === "interactive" || event.source === "rpc") {
            const now = clock.now();
            const intent = automationIntent(event.text, now);
            const scope = automationScope();
            if (intent && scope) {
                try {
                    addAutomation(scope, intent.kind, intent.dueAt, "chat", undefined, now, (text) => ctx.ui.notify(text, "info"));
                    checkTimer();
                }
                catch (error) {
                    ctx.ui.notify(error instanceof Error ? error.message : "Cannot register automation", "error");
                }
            }
        }
        const decision = gate.decide(event.source, { text: event.text, ...(event.images ? { images: event.images } : {}) });
        if (decision.kind === "pass")
            return { action: "continue" };
        if (decision.kind === "resume-then-pass") {
            const replay = gate.resume();
            laptop?.forgetBatteryPause();
            if (replay.length > 0)
                defer("replay held input", () => replay.forEach((input) => pi.sendUserMessage(replayContent(input), { deliverAs: "followUp" })));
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
                const cancel = words[0] === "off" || words[0] === "cancel";
                requireTimerOwner(dataDir, ctx.sessionManager.getSessionId(), clock.now());
                if (cancel) {
                    const timer = ownTimer();
                    const scope = automationScope();
                    if (timer && timer.firedAt === undefined && scope)
                        await cancelAutomation(scope, timer.automationId ?? `timer:${timer.startedAt}`, async () => { }, clock.now());
                    if (!timer || timer.firedAt !== undefined)
                        writeTimer(timerFile(), undefined);
                    await timerPane().close().catch(() => false);
                    status();
                    return ctx.ui.notify("Timer cancelled", "info");
                }
                const action = words.at(-1) === "pause" ? "pause" : "stop";
                const spec = words.filter((w) => w !== "pause" && w !== "stop").join(" ");
                const now = clock.now();
                const state = { sessionId: ctx.sessionManager.getSessionId(), pid: process.pid, startedAt: now, deadline: now + parseDuration(spec), action };
                writeTimer(timerFile(), state);
                status();
                ctx.ui.notify(`Timer set · OmO ${action}s at ${formatWallClock(state.deadline, now)} (${formatRemaining(state.deadline - now)})`, "info");
                if (inHerdr()) {
                    const bin = join(extensionPackageRoot(), "bin", "omo-mods.ts");
                    const ownPane = ownPaneId();
                    const owner = ownPane ? ["--owner", ownPane] : [];
                    await timerPane().ensure({ title: "OmO Timer", command: scriptCommand(bin, "timer", "--watch", ...owner, "--agent-dir", ctx.agentDir), size: "strip" });
                }
            }
            catch (error) {
                ctx.ui.notify(error instanceof Error ? error.message : String(error), "error");
            }
        },
    });
}
