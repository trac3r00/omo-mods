import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import type { ExtensionAPI, ExtensionContext } from "@code-yeongyu/senpi";
import type { Hub } from "../../hub/hub.ts";
import { type Feature, type Health, health } from "../../shared/health.ts";
import { inHerdr } from "../../shared/herdr.ts";
import { hcBin, inHerdrCore } from "../../shared/herdr-core.ts";
import { extensionDataDir, extensionPackageRoot, runningStandaloneOmo } from "../../shared/paths.ts";
import { safeTimeout, setBackgroundErrorSink } from "../../shared/timers.ts";
import { PoolAdapter, type RegistryLike } from "../usage/pool.ts";
import { readJson, writeJsonAtomic } from "../../shared/data.ts";
import { startupRepairStatus } from "../repair/index.ts";
import { ensureHotfixes } from "../repair/hotfix.ts";
import type { RepairStatus } from "../repair/engine.ts";
import { armAutoRepair, autoRepairAction, autoRepairEnabled, autoRepairPaths, clearAutoRepair, type AutoRepairAction, type AutoRepairRecord } from "../repair/auto.ts";
import { processAlive } from "../herdr/runtime.ts";
import { affectedFeatures, probeContract, type ContractResult } from "./contract.ts";
import { STANDALONE_REPAIR, standaloneContract, standaloneVersions } from "./standalone.ts";
import { engineVersions, findEngineDir, ordersAccountsNatively, type EngineVersions } from "./seams.ts";

const STATUS_KEY = "omo-mods.guard";
const STARTUP_NOTICE_MS = 1_500;
const HOTFIX_DELAY_MS = 3_000;
const run = promisify(execFile);
let repairReport = "Runtime repairs: not inspected yet.";
let repairState: string | undefined = "unknown";
let hotfixReport = "Engine hotfixes: not inspected yet.";

export interface GuardInput {
	seams: readonly ContractResult[];
	poolReady: boolean;
	contextReady: boolean;
}

export interface GuardDeps {
	probe?: (engineDir: string) => readonly ContractResult[];
	findEngine?: (from: string | undefined) => string | undefined;
}

const ALWAYS_REPORTED: readonly Feature[] = ["server-pause", "steering", "control", "aside"];
const CONDITIONALLY_REPORTED: readonly Feature[] = ["herdr", "aside-app", "redaction"];
const KNOWN_FEATURES: ReadonlySet<string> = new Set<string>([...ALWAYS_REPORTED, ...CONDITIONALLY_REPORTED]);

/**
 * Folds static contract probes and live duck-typing into per-feature health. Only proven breakage switches a
 * feature off; failures naming a feature the health registry does not know are reported as background errors.
 */
export function applyChecks(target: Health, input: GuardInput): void {
	const failed = input.seams.filter((result) => !result.ok);
	const broken = (feature: string): string[] => failed.filter((result) => affectedFeatures(result).includes(feature)).map((result) => result.name);
	const verdict = (feature: Feature, extra: string[]): void => {
		const missing = [...broken(feature), ...extra];
		target.set(feature, missing.length === 0, missing.length === 0 ? "ok" : missing.join("; "));
	};
	verdict("server-pause", []);
	verdict("steering", input.poolReady ? [] : ["engine does not expose the credential pool to extensions"]);
	verdict("control", input.contextReady ? [] : ["session context lacks abort/isIdle"]);
	verdict("aside", []);
	for (const feature of CONDITIONALLY_REPORTED) if (broken(feature).length > 0) verdict(feature, []);
	const unknown = new Set(failed.flatMap(affectedFeatures).filter((feature) => !KNOWN_FEATURES.has(feature)));
	for (const feature of unknown) target.recordError("engine contract", `${feature}: ${broken(feature).join("; ")}`);
}

export function testedWith(): string[] {
	const pkg = readJson<{ omoMods?: { testedWith?: string[] } }>(join(extensionPackageRoot(), "package.json"), {});
	return pkg.omoMods?.testedWith ?? [];
}

export function guardNotice(versions: EngineVersions, failures: ReturnType<Health["failures"]>, tested: readonly string[]): string | undefined {
	if (failures.length === 0) return undefined;
	const label = versions.omo ? `OmO ${versions.omo}` : `engine ${versions.senpi}`;
	const why = tested.includes(versions.senpi) ? "" : " (not yet tested with this build)";
	const off = failures.map((f) => `${f.feature}: ${f.detail}`).join(" · ");
	return `omo-mods on ${label}${why}: switched off ${off}. Everything else keeps running.`;
}

/**
 * Only `patched` and `fixed` mean the repaired Codex/Claude account code is what runs. A repair that went
 * wrong is said out loud. `unsupported` - an OmO build with no reviewed recipe, where OmO's stock code runs
 * by design - stays in the status line, /mods health and `omo-mods doctor` instead of a startup warning.
 */
export function repairNotice(repair: RepairStatus, nativeRouting = false): string | undefined {
	if (repair.state === "unsupported") return undefined;
	// Where OmO orders accounts itself, routing does not depend on the recipe; only a broken repair is worth a word.
	if (repair.scope === "account-management" && nativeRouting) {
		return repair.state === "mixed" || repair.state === "recovery-needed"
			? `Anthropic account-management mods: ${repair.state}. ${repair.detail} Close OmO and run \`omo-mods repair apply\`.`.replace(/\s+/g, " ")
			: undefined;
	}
	if (repair.scope === "account-management") {
		return `Anthropic account-management mods: ${repair.state}. Full Codex/Claude account-routing repairs are not covered by this recipe.`;
	}
	if (repair.scope !== "account-routing" && (repair.state === "patched" || repair.state === "fixed")) return "Runtime mods are present, but their account-routing coverage is unverified.";
	if (repair.state === "patched" || repair.state === "fixed") return undefined;
	return `Runtime repairs: ${repair.state}. ${repair.detail} The Codex/Claude account fixes are not fully applied to this OmO build. Close OmO and run \`omo-mods upgrade\` in a terminal; it waits for OmO to exit, re-applies the repair and tells you when to restart.`;
}

export function autoRepairNotice(repair: RepairStatus, action: AutoRepairAction, nativeRouting = false): string | undefined {
	if (repair.scope === "account-management" && nativeRouting) {
		return action.kind === "done" ? "Anthropic account-management mods were re-applied automatically after OmO closed." : undefined;
	}
	if (repair.scope !== "account-routing") {
		const coverage = repair.scope === "account-management" ? "Anthropic account-management mods" : "Runtime mods with unverified coverage";
		if (action.kind === "done") return `${coverage} were re-applied automatically after OmO closed. Full Codex/Claude account-routing repairs remain unavailable.`;
		if (action.kind === "arm" || action.kind === "armed") return `${coverage}: ${repair.state}; re-apply is armed for when every OmO window closes (nothing is closed for you). Full account-routing repairs are not covered.`;
		return undefined;
	}
	if (action.kind === "done") return `Runtime repairs were re-applied automatically after OmO closed (armed ${action.record.armedAt}); the Codex/Claude account fixes are active.`;
	if (action.kind !== "arm" && action.kind !== "armed") return undefined;
	return `Runtime repairs: ${repair.state}. OmO's stock multi-account code runs in this session; the Codex/Claude account fixes are re-applied automatically once every OmO window is closed (nothing is closed for you). Log: ${action.kind === "armed" ? action.record.log : "repair/auto.log in the extension data folder"}. OMO_MODS_AUTO_REPAIR=0 turns this off.`;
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
		const built = join(root, "dist", "bin", "omo-mods.js");
		const cli = existsSync(built) ? built : join(root, "bin", "omo-mods.ts");
		try {
			const armed = armAutoRepair({ dataDir, engineRoot: engineDir, command: process.execPath, args: [cli, "upgrade", "installed", "--when-idle"], alive: processAlive });
			return { text: autoRepairNotice(repair, armed ? { kind: "armed", record: armed } : action, ordersAccountsNatively(engineDir)), level: "info" };
		} catch (error) {
			health.recordError("repair auto-apply", error);
			return undefined;
		}
	}
	return { text: autoRepairNotice(repair, action, ordersAccountsNatively(engineDir)), level: "info" };
}

export default function guardModule(pi: ExtensionAPI, _hub: Hub, deps: GuardDeps = {}): void {
	const probe = deps.probe ?? probeContract;
	let ctxRef: ExtensionContext | undefined;
	const refreshStatus = (): void => {
		if (!ctxRef?.hasUI) return;
		const errors = health.recentErrors().length;
		const text = [health.statusText(), repairState && `repair ${repairState}`, errors ? `ext ⚠ ${errors} background error${errors === 1 ? "" : "s"} (/mods health)` : undefined].filter(Boolean).join(" · ");
		ctxRef.ui.setStatus(STATUS_KEY, text || undefined);
	};
	setBackgroundErrorSink((scope, error) => {
		health.recordError(scope, error);
		refreshStatus();
	});

	// The startup notice is a one-shot timer; a session closed before it fires must not leave it behind.
	let noticeTimer: ReturnType<typeof setTimeout> | undefined;
	let hotfixTimer: ReturnType<typeof setTimeout> | undefined;
	pi.on("session_shutdown", async () => {
		if (noticeTimer) clearTimeout(noticeTimer);
		noticeTimer = undefined;
		if (hotfixTimer) clearTimeout(hotfixTimer);
		hotfixTimer = undefined;
	});

	pi.on("session_start", async (_event, ctx) => {
		ctxRef = ctx;
		const standalone = runningStandaloneOmo();
		const engineDir = standalone ? undefined : (deps.findEngine ?? findEngineDir)(process.argv[1]);
		const repair = await startupRepairStatus(engineDir);
		repairState = standalone ? undefined : repair.state;
		if (standalone) hotfixReport = `Engine hotfixes: ${STANDALONE_REPAIR}`;
		repairReport = `Runtime repairs: ${repair.state}. ${repair.detail}`;
		const auto = engineDir ? autoRepair(repair, engineDir, extensionDataDir(ctx.agentDir)) : undefined;
		if (auto?.text?.startsWith("Runtime repairs: ")) repairState = `${repair.state}, re-applied when OmO closes`;
		const nativeRouting = engineDir ? ordersAccountsNatively(engineDir) : false;
		const repairWarning = auto ?? { text: repairNotice(repair, nativeRouting), level: "warning" as const };
		const { text, level } = repairWarning;
		// OmO 5.1 drops some notices sent while the session is still starting (seen live: a notice sent one tick
		// into session_start never rendered), so the repair notice waits until startup has settled.
		const coverageWarning = repair.scope !== "account-routing" ? repairNotice(repair, nativeRouting) : undefined;
		const noticeText = text ?? coverageWarning;
		if (ctx.hasUI && noticeText) {
			if (noticeTimer) clearTimeout(noticeTimer);
			noticeTimer = safeTimeout("guard repair notice", () => {
				noticeTimer = undefined;
				ctx.ui.notify(noticeText, coverageWarning ? "warning" : level);
			}, STARTUP_NOTICE_MS);
		}
		if (!engineDir && !standalone) health.recordError("engine contract", "engine not found: dependency checks skipped");
		try {
			applyChecks(health, {
				seams: standalone ? await standaloneContract(standalone, extensionDataDir(ctx.agentDir)) : engineDir ? probe(engineDir) : [],
				poolReady: PoolAdapter.from(ctx.modelRegistry as unknown as RegistryLike) instanceof PoolAdapter,
				contextReady: typeof ctx.abort === "function" && typeof ctx.isIdle === "function",
			});
		} catch (error) {
			health.recordError("engine contract", error);
		}
		const versions = standalone ? await standaloneVersions(standalone, health.failures().length > 0) : engineDir ? engineVersions(engineDir) : { senpi: "unknown" };
		const notice = guardNotice(versions, health.failures(), testedWith());
		const statePath = join(extensionDataDir(ctx.agentDir), "guard.json");
		const state = readJson<{ notified?: string }>(statePath, {});
		if (notice && ctx.hasUI && state.notified !== versions.senpi) {
			ctx.ui.notify(notice, "warning");
			writeJsonAtomic(statePath, { notified: versions.senpi });
		}
		refreshStatus();
		// Re-applied after every OmO update, off the startup path: the bundle files are read only when the engine changed.
		if (engineDir) {
			if (hotfixTimer) clearTimeout(hotfixTimer);
			const dataDir = extensionDataDir(ctx.agentDir);
			hotfixTimer = safeTimeout("engine hotfixes", async () => {
				hotfixTimer = undefined;
				const statuses = await ensureHotfixes(engineDir, dataDir, ctx.agentDir);
				hotfixReport = statuses.map((status) => `Engine hotfix ${status.id}: ${status.state} - ${status.detail}`).join("\n");
				for (const status of statuses) if (status.state === "conflict" || status.state === "pending") health.recordError("engine hotfix", `${status.id}: ${status.detail}`);
			}, HOTFIX_DELAY_MS);
		}
		// Checked in the background: OmO runs session_start handlers one after another, so a busy Herdr
		// must not hold up every module after this one (the dashboard panes among them) for up to 4 s.
		if (inHerdr()) {
			const core = inHerdrCore();
			run(core ? hcBin() : process.env.HERDR_BIN_PATH || "herdr", ["--version"], { timeout: 4_000 })
				.then(() => {
					if (health.enabled("herdr")) health.set("herdr", true, "ok");
				})
				.catch(() => {
					health.set("herdr", false, core ? "herdr-core (hc) not reachable from this session" : "herdr CLI not reachable from this session");
					refreshStatus();
				});
		}
	});
}

export function healthReport(): string {
	const checks = health.all().map((check) => `${check.ok ? "✓" : "✗"} ${check.feature}${check.ok ? "" : ` - ${check.detail}`}`);
	const errors = health.recentErrors().map((error) => `! ${new Date(error.at).toLocaleTimeString()} ${error.scope}: ${error.message}`);
	return [...checks, repairReport, hotfixReport, ...(errors.length ? ["", "Background errors:", ...errors] : [])].join("\n");
}
