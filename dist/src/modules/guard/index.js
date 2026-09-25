import { execFile } from "node:child_process";
import { join } from "node:path";
import { promisify } from "node:util";
import { health } from "../../shared/health.js";
import { inHerdr } from "../../shared/herdr.js";
import { extensionDataDir, extensionPackageRoot } from "../../shared/paths.js";
import { setBackgroundErrorSink } from "../../shared/timers.js";
import { PoolAdapter } from "../usage/pool.js";
import { readJson, writeJsonAtomic } from "../usage/util.js";
import { startupRepairStatus } from "../repair/index.js";
import { engineVersions, findEngineDir, probeSeams } from "./seams.js";
const STATUS_KEY = "omo-extension.guard";
const run = promisify(execFile);
let repairReport = "Runtime repairs: not inspected yet.";
let repairState = "unknown";
/** Folds static seam probes and live duck-typing into per-feature health. Only proven breakage switches a feature off. */
export function applyChecks(target, input) {
    const broken = (feature) => input.seams.filter((seam) => seam.feature === feature && !seam.ok).map((seam) => seam.name);
    const verdict = (feature, extra) => {
        const missing = [...broken(feature), ...extra];
        target.set(feature, missing.length === 0, missing.length === 0 ? "ok" : missing.join("; "));
    };
    verdict("server-pause", []);
    verdict("steering", input.poolReady ? [] : ["engine does not expose the credential pool to extensions"]);
    verdict("control", input.contextReady ? [] : ["session context lacks abort/isIdle"]);
    verdict("aside", []);
}
export function testedWith() {
    const pkg = readJson(join(extensionPackageRoot(), "package.json"), {});
    return pkg.omoExtension?.testedWith ?? [];
}
export function guardNotice(versions, failures, tested) {
    if (failures.length === 0)
        return undefined;
    const label = versions.omo ? `OmO ${versions.omo}` : `engine ${versions.senpi}`;
    const why = tested.includes(versions.senpi) ? "" : " (not yet tested with this build)";
    const off = failures.map((f) => `${f.feature}: ${f.detail}`).join(" · ");
    return `omo-extension on ${label}${why}: switched off ${off}. Everything else keeps running.`;
}
export default function guardModule(pi, _hub) {
    let ctxRef;
    const refreshStatus = () => {
        if (!ctxRef?.hasUI)
            return;
        const errors = health.recentErrors().length;
        const text = [health.statusText(), `repair ${repairState}`, errors ? `ext ⚠ ${errors} background error${errors === 1 ? "" : "s"} (/ext health)` : undefined].filter(Boolean).join(" · ");
        ctxRef.ui.setStatus(STATUS_KEY, text || undefined);
    };
    setBackgroundErrorSink((scope, error) => {
        health.recordError(scope, error);
        refreshStatus();
    });
    pi.on("session_start", async (_event, ctx) => {
        ctxRef = ctx;
        const engineDir = findEngineDir(process.argv[1]);
        const repair = startupRepairStatus(engineDir);
        repairState = repair.state;
        repairReport = `Runtime repairs: ${repair.state}. ${repair.detail}`;
        if (ctx.hasUI && ["pristine", "mixed", "recovery-needed"].includes(repair.state)) {
            ctx.ui.notify(`${repairReport} Run omo-extension repair status outside OmO; applying requires a launch/update maintenance window and a full restart.`, "warning");
        }
        applyChecks(health, {
            seams: engineDir ? probeSeams(engineDir) : [],
            poolReady: PoolAdapter.from(ctx.modelRegistry) instanceof PoolAdapter,
            contextReady: typeof ctx.abort === "function" && typeof ctx.isIdle === "function",
        });
        const versions = engineDir ? engineVersions(engineDir) : { senpi: "unknown" };
        const notice = guardNotice(versions, health.failures(), testedWith());
        const statePath = join(extensionDataDir(ctx.agentDir), "guard.json");
        const state = readJson(statePath, {});
        if (notice && ctx.hasUI && state.notified !== versions.senpi) {
            ctx.ui.notify(notice, "warning");
            writeJsonAtomic(statePath, { notified: versions.senpi });
        }
        refreshStatus();
        if (inHerdr()) {
            try {
                await run("herdr", ["--version"], { timeout: 4_000 });
                health.set("herdr", true, "ok");
            }
            catch {
                health.set("herdr", false, "herdr CLI not reachable from this session");
                refreshStatus();
            }
        }
    });
}
export function healthReport() {
    const checks = health.all().map((check) => `${check.ok ? "✓" : "✗"} ${check.feature}${check.ok ? "" : ` - ${check.detail}`}`);
    const errors = health.recentErrors().map((error) => `! ${new Date(error.at).toLocaleTimeString()} ${error.scope}: ${error.message}`);
    return [...checks, repairReport, ...(errors.length ? ["", "Background errors:", ...errors] : [])].join("\n");
}
