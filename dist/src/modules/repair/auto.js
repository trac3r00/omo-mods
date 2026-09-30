import { spawn } from "node:child_process";
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
/** Only states a reviewed recipe can move to `patched` are armed; `unsupported` needs a new recipe, `mixed`/recovery need a person. */
const REPAIRABLE = new Set(["pristine", "outdated"]);
export function autoRepairEnabled(env = process.env) {
    return env.OMO_EXTENSION_AUTO_REPAIR !== "0";
}
export function autoRepairAction(repair, record, alive, enabled) {
    const live = record !== undefined && alive(record.pid);
    if (repair.state === "patched" || repair.state === "fixed")
        return record && !live ? { kind: "done", record } : { kind: "none" };
    if (!enabled || !REPAIRABLE.has(repair.state))
        return { kind: "none" };
    return live ? { kind: "armed", record } : { kind: "arm" };
}
export function autoRepairPaths(dataDir) {
    return { record: join(dataDir, "repair", "auto.json"), log: join(dataDir, "repair", "auto.log") };
}
/**
 * Starts the detached job and records it. The record is created exclusively first, holding the arming
 * process's pid, so windows starting together arm one job; undefined means another window got there first.
 */
export function armAutoRepair(options) {
    const paths = autoRepairPaths(options.dataDir);
    mkdirSync(join(options.dataDir, "repair"), { recursive: true });
    const armedAt = (options.now ?? new Date()).toISOString();
    if (existsSync(paths.record)) {
        let pid;
        try {
            pid = JSON.parse(readFileSync(paths.record, "utf8")).pid;
        }
        catch {
            // A torn or foreign record is replaced below.
        }
        if (typeof pid === "number" && options.alive(pid))
            return undefined;
        unlinkSync(paths.record);
    }
    try {
        writeFileSync(paths.record, JSON.stringify({ pid: process.pid, armedAt, engineRoot: options.engineRoot, log: paths.log }), { flag: "wx", mode: 0o600 });
    }
    catch (error) {
        if (error.code === "EEXIST")
            return undefined;
        throw error;
    }
    const out = openSync(paths.log, "a", 0o600);
    try {
        const child = spawn(options.command, [...options.args], {
            detached: true,
            stdio: ["ignore", out, out],
            env: { ...process.env, OMO_EXTENSION_ENGINE_ROOT: options.engineRoot },
        });
        child.unref();
        if (!child.pid)
            throw new Error("the repair job did not start");
        const record = { pid: child.pid, armedAt, engineRoot: options.engineRoot, log: paths.log };
        writeFileSync(paths.record, JSON.stringify(record), { mode: 0o600 });
        return record;
    }
    catch (error) {
        unlinkSync(paths.record);
        throw error;
    }
    finally {
        closeSync(out);
    }
}
export function clearAutoRepair(dataDir) {
    const { record } = autoRepairPaths(dataDir);
    if (existsSync(record))
        unlinkSync(record);
}
