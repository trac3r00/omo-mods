import { lookup } from "node:dns/promises";
import { setTimeout as delay } from "node:timers/promises";
import { TURN_RETRY_SUPPRESSION_PREFIX, classifyFailure } from "../usage/classify.js";
/** A tick arriving this much later than scheduled means the machine was asleep (timers do not run during sleep). */
export const SLEEP_GAP_MS = 30_000;
const WAKE_WINDOW_MS = 3 * 60_000;
export function parsePmset(output) {
    const source = /Now drawing from '([^']+)'/.exec(output)?.[1];
    if (!source)
        return undefined;
    const percent = /(\d{1,3})%/.exec(output)?.[1];
    return { onBattery: source === "Battery Power", ...(percent === undefined ? {} : { percent: Number(percent) }) };
}
/** `/sys/class/power_supply` as one record per supply; a mouse or headset battery is not the computer's. */
export function parsePowerSupplies(supplies) {
    const batteries = supplies.filter((supply) => supply.type === "Battery" && supply.scope !== "Device");
    if (!batteries.length)
        return undefined;
    const pluggedIn = supplies.some((supply) => supply.type !== "Battery" && supply.online === "1");
    const levels = batteries.map((battery) => Number(battery.capacity)).filter(Number.isFinite);
    return {
        onBattery: !pluggedIn && batteries.some((battery) => battery.status === "Discharging"),
        ...(levels.length ? { percent: Math.round(levels.reduce((sum, level) => sum + level, 0) / levels.length) } : {}),
    };
}
/** `PowerLineStatus BatteryChargeStatus BatteryLifePercent` from Windows; 128 means no battery and 255 an unknown one. */
export function parseWindowsPower(output) {
    const [line, charge, life] = output.trim().split(/\s+/);
    const status = Number(charge);
    if (!line || !Number.isInteger(status) || status === 255 || (status & 128) !== 0)
        return undefined;
    const level = Number(life?.replace(",", "."));
    return { onBattery: line === "Offline", ...(level >= 0 && level <= 1 ? { percent: Math.round(level * 100) } : {}) };
}
export class LaptopWatch {
    lastTick;
    wokeAt;
    batteryPaused = false;
    pauseBelow;
    constructor(now, pauseBelowPercent) {
        this.lastTick = now;
        this.pauseBelow = pauseBelowPercent;
    }
    get pausedForBattery() {
        return this.batteryPaused;
    }
    tick(now, power) {
        const events = [];
        const gap = now - this.lastTick;
        this.lastTick = now;
        if (gap > SLEEP_GAP_MS) {
            this.wokeAt = now;
            events.push({ kind: "woke", sleptMs: gap });
        }
        if (!power)
            return events;
        if (!this.batteryPaused && this.pauseBelow > 0 && power.onBattery && power.percent !== undefined && power.percent <= this.pauseBelow) {
            this.batteryPaused = true;
            events.push({ kind: "battery-low", percent: power.percent });
        }
        else if (this.batteryPaused && !power.onBattery) {
            this.batteryPaused = false;
            events.push({ kind: "power-restored" });
        }
        return events;
    }
    /** The user resumed by hand: a later plug-in must not resume again. */
    forgetBatteryPause() {
        this.batteryPaused = false;
    }
    /** True shortly after a wake, and also during a sleep gap the next tick has not noticed yet. */
    recentlyWoke(now) {
        return now - this.lastTick > SLEEP_GAP_MS || (this.wokeAt !== undefined && now - this.wokeAt < WAKE_WINDOW_MS);
    }
}
/** A turn that died on a network/server error or a stream timeout (possibly already rewritten into a pause by the usage module). */
export function isConnectionFailure(errorMessage) {
    if (errorMessage.startsWith(TURN_RETRY_SUPPRESSION_PREFIX))
        return true;
    const failure = classifyFailure(errorMessage);
    return failure === "server" || failure === "timeout";
}
export async function waitForNetwork(timeoutMs, probe = () => lookup("api.openai.com"), pause, signal) {
    const deadline = Date.now() + timeoutMs;
    while (!signal?.aborted) {
        try {
            await probe();
            return !signal?.aborted;
        }
        catch {
            if (signal?.aborted || Date.now() >= deadline)
                return false;
            if (pause)
                await pause(5_000);
            else
                await delay(5_000, undefined, { signal, ref: false }).catch((error) => {
                    if (!signal?.aborted)
                        throw error;
                });
        }
    }
    return false;
}
