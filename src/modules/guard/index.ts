import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import type { ExtensionAPI, ExtensionContext } from "@code-yeongyu/senpi";
import type { Hub } from "../../hub/hub.ts";
import { type Feature, type Health, health } from "../../shared/health.ts";
import { inHerdr } from "../../shared/herdr.ts";
import { extensionDataDir, extensionPackageRoot } from "../../shared/paths.ts";
import { safeTimeout, setBackgroundErrorSink } from "../../shared/timers.ts";
import { PoolAdapter, type RegistryLike } from "../usage/pool.ts";
import { readJson, writeJsonAtomic } from "../usage/util.ts";
import { RECIPES } from "../repair/catalog.ts";
import { startupRepairStatus } from "../repair/index.ts";
import type { RepairStatus } from "../repair/engine.ts";
import { armAutoRepair, autoRepairAction, autoRepairEnabled, autoRepairPaths, clearAutoRepair, type AutoRepairAction, type AutoRepairRecord } from "../repair/auto.ts";
import { processAlive } from "../herdr/runtime.ts";
import { engineVersions, findEngineDir, probeSeams, type EngineVersions, type SeamResult } from "./seams.ts";

const STATUS_KEY = "omo-extension.guard";
const STARTUP_NOTICE_MS = 1_500;
const run = promisify(execFile);
let repairReport = "Runtime repairs: not inspected yet.";
let repairState = "unknown";

export interface GuardInput {
	seams: readonly SeamResult[];
	poolReady: boolean;
	contextReady: boolean;
}

/** Folds static seam probes and live duck-typing into per-feature health. Only proven breakage switches a feature off. */
export function applyChecks(target: Health, input: GuardInput): void {
	const broken = (feature: Feature): string[] => input.seams.filter((seam) => seam.feature === feature && !seam.ok).map((seam) => seam.name);
	const verdict = (feature: Feature, extra: string[]): void => {
		const missing = [...broken(feature), ...extra];
		target.set(feature, missing.length === 0, missing.length === 0 ? "ok" : missing.join("; "));
	};
	verdict("server-pause", []);
	verdict("steering", input.poolReady ? [] : ["engine does not expose the credential pool to extensions"]);
	verdict("control", input.contextReady ? [] : ["session context lacks abort/isIdle"]);
	verdict("aside", []);
}

export function testedWith(): string[] {
	const pkg = readJson<{ omoExtension?: { testedWith?: string[] } }>(join(extensionPackageRoot(), "package.json"), {});
	return pkg.omoExtension?.testedWith ?? [];
}

export function guardNotice(versions: EngineVersions, failures: ReturnType<Health["failures"]>, tested: readonly string[]): string | undefined {
	if (failures.length === 0) return undefined;
	const label = versions.omo ? `OmO ${versions.omo}` : `engine ${versions.senpi}`;
	const why = tested.includes(versions.senpi) ? "" : " (not yet tested with this build)";
	const off = failures.map((f) => `${f.feature}: ${f.detail}`).join(" · ");
	return `omo-extension on ${label}${why}: switched off ${off}. Everything else keeps running.`;
}

/**
 * Only `patched` and `fixed` mean the repaired Codex/Claude account code is what runs. Every other
 * state - including `unsupported`, what an OmO update to a build without a reviewed recipe reports -
 * means OmO's stock account code is running, so it must be said out loud rather than shown only in /ext health.
 */
export function repairNotice(repair: RepairStatus): string | undefined {
	if (repair.state === "patched" || repair.state === "fixed") return undefined;
	const reviewed = RECIPES.flatMap((recipe) => (recipe.omoVersion ? [recipe.omoVersion] : [])).join(", ");
	const fix = repair.state === "unsupported"
		? `There is no reviewed repair recipe for this OmO build, so OmO's stock multi-account code is running; the Codex/Claude account fixes are not active. Reviewed builds: ${reviewed}. Close OmO and run \`omo-extension upgrade <version>\` in a terminal to move to one.`
		: "The Codex/Claude account fixes are not fully applied to this OmO build. Close OmO and run `omo-extension upgrade` in a terminal; it waits for OmO to exit, re-applies the repair and tells you when to restart.";
	return `Runtime repairs: ${repair.state}. ${repair.detail} ${fix}`;
}

export function autoRepairNotice(repair: RepairStatus, action: AutoRepairAction): string | undefined {
	if (action.kind === "done") return `Runtime repairs were re-applied automatically after OmO closed (armed ${action.record.armedAt}); the Codex/Claude account fixes are active.`;
	if (action.kind !== "arm" && action.kind !== "armed") return undefined;
	return `Runtime repairs: ${repair.state}. OmO's stock multi-account code runs in this session; the Codex/Claude account fixes are re-applied automatically once every OmO window is closed (nothing is closed for you). Log: ${action.kind === "armed" ? action.record.log : "repair/auto.log in the extension data folder"}. OMO_EXTENSION_AUTO_REPAIR=0 turns this off.`;
}

/** Arms, reports or leaves alone the automatic re-apply; undefined falls back to the manual repair notice. */
function autoRepair(repair: RepairStatus, engineDir: string, dataDir: string): { text: string | undefined; level: "info" } | undefined {
	const paths = autoRepairPaths(dataDir);
	const record = readJson<AutoRepairRecord | undefined>(paths.record, undefined);
	const action = autoRepairAction(repair, record, processAlive, autoRepairEnabled());
	if (action.kind === "none") return repair.state === "patched" || repair.state === "fixed" ? { text: undefined, level: "info" } : undefined;
	if (action.kind === "done") clearAutoRepair(dataDir);
	if (action.kind === "arm") {
		const root = extensionPackageRoot();
		const built = join(root, "dist", "bin", "omo-extension.js");
		const cli = existsSync(built) ? built : join(root, "bin", "omo-extension.ts");
		try {
			const armed = armAutoRepair({ dataDir, engineRoot: engineDir, command: process.execPath, args: [cli, "upgrade", "installed", "--when-idle"], alive: processAlive });
			return { text: autoRepairNotice(repair, armed ? { kind: "armed", record: armed } : action), level: "info" };
		} catch (error) {
			health.recordError("repair auto-apply", error);
			return undefined;
		}
	}
	return { text: autoRepairNotice(repair, action), level: "info" };
}

export default function guardModule(pi: ExtensionAPI, _hub: Hub): void {
	let ctxRef: ExtensionContext | undefined;
	const refreshStatus = (): void => {
		if (!ctxRef?.hasUI) return;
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
		const auto = engineDir ? autoRepair(repair, engineDir, extensionDataDir(ctx.agentDir)) : undefined;
		if (auto?.text?.startsWith("Runtime repairs: ")) repairState = `${repair.state}, re-applied when OmO closes`;
		const repairWarning = auto ?? { text: repairNotice(repair), level: "warning" as const };
		const { text, level } = repairWarning;
		// OmO 5.1 drops some notices sent while the session is still starting (seen live: a notice sent one tick
		// into session_start never rendered), so the repair notice waits until startup has settled.
		if (ctx.hasUI && text) safeTimeout("guard repair notice", () => ctx.ui.notify(text, level), STARTUP_NOTICE_MS);
		applyChecks(health, {
			seams: engineDir ? probeSeams(engineDir) : [],
			poolReady: PoolAdapter.from(ctx.modelRegistry as unknown as RegistryLike) instanceof PoolAdapter,
			contextReady: typeof ctx.abort === "function" && typeof ctx.isIdle === "function",
		});
		const versions = engineDir ? engineVersions(engineDir) : { senpi: "unknown" };
		const notice = guardNotice(versions, health.failures(), testedWith());
		const statePath = join(extensionDataDir(ctx.agentDir), "guard.json");
		const state = readJson<{ notified?: string }>(statePath, {});
		if (notice && ctx.hasUI && state.notified !== versions.senpi) {
			ctx.ui.notify(notice, "warning");
			writeJsonAtomic(statePath, { notified: versions.senpi });
		}
		refreshStatus();
		if (inHerdr()) {
			try {
				await run("herdr", ["--version"], { timeout: 4_000 });
				health.set("herdr", true, "ok");
			} catch {
				health.set("herdr", false, "herdr CLI not reachable from this session");
				refreshStatus();
			}
		}
	});
}

export function healthReport(): string {
	const checks = health.all().map((check) => `${check.ok ? "✓" : "✗"} ${check.feature}${check.ok ? "" : ` - ${check.detail}`}`);
	const errors = health.recentErrors().map((error) => `! ${new Date(error.at).toLocaleTimeString()} ${error.scope}: ${error.message}`);
	return [...checks, repairReport, ...(errors.length ? ["", "Background errors:", ...errors] : [])].join("\n");
}
