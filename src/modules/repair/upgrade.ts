import { execFile, execFileSync, spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, relative, resolve } from "node:path";
import { promisify } from "node:util";
import { ACCOUNT_ROUTING_RECIPES, RECIPES } from "./catalog.ts";
import { standaloneInstall, type StandaloneInstall } from "../../shared/paths.ts";
import { processTable } from "../../shared/process-table.ts";
import { npmCommand } from "../../shared/shell.ts";
import { detectLiveConsumers, locateRepairEngine, omoPackageRoot, repair, type RepairStatus, isOmoFile } from "./engine.ts";

/** Where omo-ai lives and which package manager owns it; `prefix` is npm's --prefix or bun's BUN_INSTALL. */
export interface OmoInstall {
	version: string;
	prefix: string;
	manager: "npm" | "bun";
}

export interface UpgradeDeps {
	reviewedVersions: readonly string[];
	/** Includes scoped mods, usable only for maintaining the already installed release. */
	maintainableVersions: readonly string[];
	/** Set when `omo` is the compiled build, which updates itself and cannot be repaired. */
	standalone?(): StandaloneInstall | undefined;
	resolveVersion(spec: string): Promise<string>;
	current(): OmoInstall;
	consumers(): Promise<readonly string[]>;
	install(target: OmoInstall, version: string): Promise<void>;
	apply(): Promise<RepairStatus>;
	wait(ms: number): Promise<void>;
	/** A service's immediate parent and, when safe to pause, the user's service that restarts it. */
	supervisor(pid: number): Promise<{ parent: string; job?: ServiceJob }>;
	pauseJob(job: ServiceJob): void;
	/** Synchronous so a signal can restore the job before exiting. */
	restoreJob(job: ServiceJob): void;
	/** Stops OmO background services only; called once no OmO window is left. */
	stopServices(running: readonly string[]): Promise<void>;
	/** SIGTERM to each pid, then SIGKILL to those still alive after `graceMs`; resolves to the pids that needed SIGKILL. */
	terminate(pids: readonly number[], graceMs: number): Promise<number[]>;
	/** This process and its ancestors: --force must never close the OmO session the upgrade runs in. */
	ownAncestry(): Promise<ReadonlySet<number>>;
	/** Reads single keys from an interactive terminal; returns the function that stops reading, or undefined without one. */
	listenForKeys?(onKey: (key: string) => void): (() => void) | undefined;
	write(text: string): void;
}

export interface LaunchAgent {
	readonly label: string;
	readonly plistPath: string;
}

/** A `pid command` line of an OmO service, which restarts on OmO's next launch; anything else is a window the user may still be using. */
export function isBackgroundService(processLine: string): boolean {
	const command = processLine.trim().replace(/^\d+\s+/, "");
	return isOmoFile(command) && /--internal-rpc-host-supervisor|--mode rpc\b|lsp-daemon\/dist\/cli\.js daemon|memory-run-supervisor|(?:omo|senpi)(?:\.exe|\.js)?\s+app-server(?:\s|$)/i.test(command);
}

/** `launchctl list` rows are PID, last exit status (negative after a signal, `-` before any exit) and label. */
function launchdLabel(pid: number, listing: string): string | undefined {
	return listing.split("\n").map((line) => /^\s*(\d+)\s+(?:-?\d+|-)\s+(\S+)\s*$/.exec(line))
		.find((match) => match && Number(match[1]) === pid)?.[2];
}

/** A launchd PID alone is insufficient: only a loaded user plist can be safely booted out temporarily. */
export function parseLaunchAgent(pid: number, listing: string, printed: string, home: string): LaunchAgent | undefined {
	const label = launchdLabel(pid, listing);
	if (!label || label.startsWith("application.")) return undefined;
	const path = /^\s*path = (.+?)\s*$/m.exec(printed)?.[1];
	if (!path || !path.endsWith(".plist")) return undefined;
	const plistPath = resolve(path);
	const within = relative(join(home, "Library", "LaunchAgents"), plistPath);
	if (!within || within.startsWith("..") || within.startsWith("/")) return undefined;
	return { label, plistPath };
}

export interface SystemdUnit {
	readonly label: string;
	readonly unit: string;
}

/** What restarts OmO's background host: a LaunchAgent on macOS, a systemd user unit on Linux. Windows has neither. */
export type ServiceJob = LaunchAgent | SystemdUnit;

const jobName = (job: ServiceJob): string => `${"unit" in job ? "systemd unit" : "launchd job"} ${job.label}`;

/** The unit in `/proc/<pid>/cgroup`; only a user's own unit can be stopped without root. */
export function parseCgroup(text: string): { unit: string; own: boolean } | undefined {
	const path = /^0::(.+)$/m.exec(text)?.[1] ?? "";
	const units = path.split("/").filter((part) => part.endsWith(".service"));
	const unit = units.at(-1);
	if (!unit || /^user@\d+\.service$/.test(unit)) return undefined;
	return { unit, own: units.length > 1 && /^user@\d+\.service$/.test(units[0] ?? "") };
}

/** An editor's or terminal's unit also holds the OmO started inside it; only a unit whose main program is OmO may be stopped. */
export function isOmoProgram(argv: readonly string[]): boolean {
	const [program = "", script = ""] = argv;
	return /(?:^|\/)(?:omo|senpi)$/.test(program) || (/(?:^|\/)(?:node|bun|deno)$/.test(program) && /(?:^|\/)(?:omo|senpi)$|\/omo-ai\//.test(script));
}

function runsOnlyOmo(unit: string): boolean {
	try {
		const main = Number(execFileSync("systemctl", ["--user", "show", "--property=MainPID", "--value", unit], { encoding: "utf8", timeout: 5_000 }).trim());
		return main > 1 && isOmoProgram(readFileSync(`/proc/${main}/cmdline`, "utf8").split("\0"));
	} catch {
		return false;
	}
}

function systemdSupervisor(pid: number): { parent: string; job?: SystemdUnit } {
	const unitOf = (id: number | "self"): ReturnType<typeof parseCgroup> => {
		try {
			return parseCgroup(readFileSync(`/proc/${id}/cgroup`, "utf8"));
		} catch {
			return undefined;
		}
	};
	const found = unitOf(pid);
	if (!found) return { parent: "unknown" };
	const parent = `systemd unit ${found.unit}`;
	return found.own && unitOf("self")?.unit !== found.unit && runsOnlyOmo(found.unit) ? { parent, job: { label: found.unit, unit: found.unit } } : { parent };
}

async function processParents(): Promise<Map<number, number>> {
	return new Map((await processTable()).map(({ pid, ppid }) => [pid, ppid]));
}

/** Walk to launchd's direct child rather than mistaking an RPC host's immediate parent for its job. */
export async function findServiceSupervisor(pid: number): Promise<{ parent: string; job?: ServiceJob }> {
	if (process.platform === "linux") return systemdSupervisor(pid);
	if (process.platform !== "darwin") return { parent: "unknown" };
	const parents = await processParents();
	const parentPid = parents.get(pid);
	const command = parentPid ? await run("ps", ["-p", String(parentPid), "-o", "command="]).then(({ stdout: text }) => text.trim(), () => "<exited>") : "unknown";
	const parent = parentPid ? `${parentPid} ${command}` : "unknown";
	let ancestor = pid;
	const visited = new Set<number>();
	while (parents.has(ancestor) && parents.get(ancestor) !== 1 && !visited.has(ancestor)) {
		visited.add(ancestor);
		ancestor = parents.get(ancestor) ?? 0;
	}
	if (parents.get(ancestor) !== 1) return { parent };
	const listing = (await run("launchctl", ["list"])).stdout;
	const label = launchdLabel(ancestor, listing);
	if (!label || label.startsWith("application.")) return { parent };
	const domain = `gui/${process.getuid?.() ?? 0}`;
	const printed = await run("launchctl", ["print", `${domain}/${label}`]).then(({ stdout: text }) => text, () => "");
	const job = parseLaunchAgent(ancestor, listing, printed, homedir());
	return job ? { parent, job } : { parent };
}

export function pauseService(job: ServiceJob): void {
	if ("unit" in job) execFileSync("systemctl", ["--user", "stop", job.unit]);
	else execFileSync("launchctl", ["bootout", `gui/${process.getuid?.() ?? 0}/${job.label}`]);
}

export function restoreService(job: ServiceJob): void {
	if ("unit" in job) execFileSync("systemctl", ["--user", "start", job.unit]);
	else execFileSync("launchctl", ["bootstrap", `gui/${process.getuid?.() ?? 0}`, job.plistPath]);
}

/** Explicitly signal service PIDs after the supervisor has been paused and OmO's stop commands run. */
export function stopServicesByPid(running: readonly string[]): void {
	for (const line of running) {
		const pid = Number(/^\s*(\d+)/.exec(line)?.[1]);
		if (pid && isBackgroundService(line)) {
			try { process.kill(pid, "SIGTERM"); } catch { /* already gone after the stop commands */ }
		}
	}
}

/** SIGTERM first, so OmO can save its session and close its panes; whatever is still alive after `graceMs` gets SIGKILL. */
export async function terminateProcesses(pids: readonly number[], graceMs: number): Promise<number[]> {
	const alive = (pid: number): boolean => {
		try {
			process.kill(pid, 0);
			return true;
		} catch (error) {
			return (error as NodeJS.ErrnoException).code === "EPERM";
		}
	};
	for (const pid of pids) {
		try { process.kill(pid, "SIGTERM"); } catch { /* already gone */ }
	}
	const until = Date.now() + graceMs;
	while (pids.some(alive) && Date.now() < until) await new Promise((done) => setTimeout(done, 200));
	const survivors = pids.filter(alive);
	for (const pid of survivors) {
		try { process.kill(pid, "SIGKILL"); } catch { /* exited in the meantime */ }
	}
	// A killed process lingers until it is reaped; returning at once let the next poll count it again.
	const gone = Date.now() + 2_000;
	while (survivors.some(alive) && Date.now() < gone) await new Promise((done) => setTimeout(done, 100));
	return survivors;
}

/** Fails rather than guessing: without the process tree, --force could not tell its own OmO session apart. */
export async function ownAncestry(): Promise<ReadonlySet<number>> {
	const parents = await processParents();
	const chain = new Set<number>();
	for (let pid = process.pid; pid > 1 && !chain.has(pid); pid = parents.get(pid) ?? 0) chain.add(pid);
	return chain;
}

/** Raw mode hands over each key at once, Ctrl-C included (as a key, not a signal). */
export function listenForKeys(onKey: (key: string) => void): (() => void) | undefined {
	const input = process.stdin;
	if (!input.isTTY) return undefined;
	const listener = (data: Buffer): void => onKey(data.toString("utf8"));
	input.setRawMode(true);
	input.on("data", listener);
	input.resume();
	return () => {
		input.off("data", listener);
		input.setRawMode(false);
		input.pause();
	};
}

const USAGE = "omo-mods upgrade [version|latest|beta|installed|reviewed] [--no-wait | --force | --when-idle] [--allow-unreviewed]";

/** --when-idle runs unattended in the background: it polls gently and gives up after a day rather than lingering. */
const IDLE_POLL_MS = 15_000;
const IDLE_DEADLINE_MS = 24 * 60 * 60 * 1_000;

/** Polls (2s apart) a stopped service gets to exit: an RPC host pair can outlive its first SIGTERM for a while. */
const STOPPING_POLLS = 15;

/** How long force-closed OmO processes get to save and close before SIGKILL. */
const FORCE_GRACE_MS = 10_000;

/** Force rounds before giving up on OmO that keeps starting again, e.g. a session resumed in its pane. */
const FORCE_ROUNDS = 3;

const pidOf = (line: string): number => Number(/^\s*(\d+)/.exec(line)?.[1]);

/**
 * Moves OmO and applies a reviewed repair in the same maintenance window. Explicit manual
 * --allow-unreviewed upgrades may install stock OmO instead, without applying any recipe.
 */
export async function upgradeOmo(argv: readonly string[], deps: UpgradeDeps): Promise<number> {
	if (argv.includes("--help") || argv.includes("-h")) {
		deps.write(`${USAGE}\n\nreviewed selects the newest locally reviewed release without a registry lookup.\n--allow-unreviewed permits a manual stock OmO upgrade without runtime repairs; it cannot be combined with --when-idle.\n--no-wait refuses while OmO is open; --force closes it; --when-idle waits unattended without closing windows.\n`);
		return 0;
	}
	const noWait = argv.includes("--no-wait");
	const force = argv.includes("--force");
	const whenIdle = argv.includes("--when-idle");
	const allowUnreviewed = argv.includes("--allow-unreviewed");
	const specs = argv.filter((arg) => !arg.startsWith("--"));
	const flags = ["--no-wait", "--force", "--when-idle", "--allow-unreviewed"];
	if (specs.length > 1 || argv.some((arg) => arg.startsWith("--") && !flags.includes(arg)) || [noWait, force, whenIdle].filter(Boolean).length > 1 || (allowUnreviewed && whenIdle)) throw new Error(USAGE);
	const standalone = deps.standalone?.();
	if (standalone) {
		deps.write(`${standalone.command} is the standalone OmO ${standalone.version}: it updates itself and takes no runtime repairs. Run omo update. Nothing was changed.\n`);
		return 2;
	}
	const spec = specs[0] ?? "latest";
	const target = spec === "reviewed" ? [...deps.reviewedVersions].sort((a, b) => {
		const [coreA, preA] = a.split("-");
		const [coreB, preB] = b.split("-");
		const core = (coreA ?? "").localeCompare(coreB ?? "", "en", { numeric: true });
		if (core !== 0) return core;
		if (preA === undefined || preB === undefined) return preA === preB ? 0 : preA === undefined ? 1 : -1;
		return a.localeCompare(b, "en", { numeric: true });
	}).at(-1) : spec === "installed" ? deps.current().version : await deps.resolveVersion(spec);
	if (target === undefined) {
		deps.write("No reviewed OmO releases are available in this omo-mods checkout. Nothing was changed.\n");
		return 2;
	}
	const reviewed = deps.reviewedVersions.includes(target);
	const applyRepair = reviewed || (spec === "installed" && deps.maintainableVersions.includes(target));
	const pollMs = whenIdle ? IDLE_POLL_MS : 2_000;
	const giveUpAt = whenIdle ? Date.now() + IDLE_DEADLINE_MS : Number.POSITIVE_INFINITY;
	if (!applyRepair && !allowUnreviewed) {
		deps.write(`omo-ai ${target} has no reviewed repair recipe yet (reviewed: ${deps.reviewedVersions.join(", ")}). Nothing was changed: on ${target} the Codex/Claude account fixes would not be active.\nRun omo-mods upgrade reviewed for the newest reviewed build, or omo-mods upgrade ${target} --allow-unreviewed to install stock OmO without runtime repairs.\n`);
		return 2;
	}
	const current = deps.current();
	const paused: ServiceJob[] = [];
	const handled = new Set<number>();
	let lastRunning = "";
	let rounds = 0;
	let stalled = 0;
	let forcing = force;
	let forceRounds = 0;
	let stopKeys: (() => void) | undefined;
	// Raw mode must end before the installer inherits the terminal, and on every way out.
	const keysDone = (): void => {
		stopKeys?.();
		stopKeys = undefined;
	};
	const restorePaused = (): boolean => {
		let failed = false;
		for (const job of paused.splice(0).reverse()) {
			try {
				deps.restoreJob(job);
				deps.write(`Restored ${jobName(job)}.\n`);
			} catch {
				failed = true;
				const command = "unit" in job ? `systemctl --user start ${job.unit}` : `launchctl bootstrap gui/${process.getuid?.() ?? 0} '${job.plistPath.replaceAll("'", "'\\''")}'`;
				deps.write(`Could not restore ${jobName(job)}; run: ${command}\n`);
			}
		}
		return failed;
	};
	const interrupted = (): never => {
		keysDone();
		restorePaused();
		process.exit(130);
	};
	const supervisorsOf = (lines: readonly string[]): Promise<Array<{ parent: string; job?: ServiceJob }>> => Promise.all(lines.map((line) => deps.supervisor(pidOf(line))));
	const pauseJobs = (supervisors: ReadonlyArray<{ job?: ServiceJob }>): void => {
		for (const { job } of supervisors) {
			if (job && !paused.some((entry) => entry.label === job.label)) {
				deps.pauseJob(job);
				paused.push(job);
				deps.write(`Paused ${jobName(job)} (it restarts its OmO host as soon as the host stops); it starts again after the upgrade.\n`);
			}
		}
	};
	/** Closes every running OmO process for --force or the f key; false when it has to give up instead. */
	const forceClose = async (running: readonly string[]): Promise<boolean> => {
		const own = await deps.ownAncestry();
		const mine = running.filter((line) => own.has(pidOf(line)));
		if (mine.length > 0) {
			deps.write(`--force cannot close the OmO session this upgrade runs in; run omo-mods upgrade from a terminal outside OmO:\n  ${mine.join("\n  ")}\n`);
			return false;
		}
		if (++forceRounds > FORCE_ROUNDS) {
			deps.write(`OmO keeps starting again after being closed ${FORCE_ROUNDS} times; stop what restarts it, then retry:\n  ${running.join("\n  ")}\n`);
			return false;
		}
		const services = running.filter(isBackgroundService);
		pauseJobs(await supervisorsOf(services));
		deps.write(`Force-closing ${running.length} OmO process${running.length === 1 ? "" : "es"} (SIGTERM, then SIGKILL after ${FORCE_GRACE_MS / 1_000}s; their sessions can be resumed later):\n  ${running.join("\n  ")}\n`);
		if (services.length > 0) await deps.stopServices(services);
		const killed = await deps.terminate(running.map(pidOf).filter((pid) => pid > 0), FORCE_GRACE_MS);
		if (killed.length > 0) deps.write(`Killed with SIGKILL: ${killed.join(", ")}.\n`);
		return true;
	};
	process.on("SIGINT", interrupted);
	process.on("SIGTERM", interrupted);
	let appliedScope: RepairStatus["scope"];
	const upgrade = async (): Promise<number | undefined> => {
		if (!force && !noWait && !whenIdle) {
			stopKeys = deps.listenForKeys?.((key) => {
				if (key === "\u0003") interrupted();
				else if (key === "f" || key === "F") forcing = true;
			});
		}
		const hint = whenIdle ? " Nothing is closed for you: this runs by itself once you are done." : noWait ? " --force closes them instead." : ` Ctrl-C cancels.${stopKeys ? " Press f to force-close them now." : " Rerun with --force to close them now."}`;
		for (;;) {
			const running = await deps.consumers();
			if (running.length === 0) break;
			if (Date.now() >= giveUpAt) {
				deps.write("OmO stayed open for a whole day; the repair is armed again the next time OmO starts.\n");
				return 1;
			}
			if (forcing) {
				if (!(await forceClose(running))) return 1;
				continue;
			}
			const windows = running.filter((line) => !isBackgroundService(line));
			const snapshot = [...running].sort().join("\n");
			if ((windows.length > 0 || handled.size > 0 || noWait) && snapshot !== lastRunning) {
				deps.write(`${noWait ? "OmO is still running" : "Waiting for OmO to close"}: close ${windows.length > 0 ? `every OmO window (${windows.length} open)` : "the OmO background services below"}; background services are stopped for you once no window is left.${hint}\n  ${running.join("\n  ")}\n`);
				lastRunning = snapshot;
			}
			if (windows.length > 0) {
				if (noWait) return 1;
				await deps.wait(pollMs);
				continue;
			}
			const fresh = running.filter((line) => {
				const pid = pidOf(line);
				return pid > 0 && !handled.has(pid);
			});
			if (fresh.length > 0) {
				const supervisors = await supervisorsOf(fresh);
				if (handled.size > 0 && (rounds >= 3 || supervisors.every(({ job }) => !job))) {
					deps.write(`OmO background service restarted by ${supervisors[0]?.parent ?? "an unknown process"}; stop that process first, then retry the upgrade.\n`);
					return 1;
				}
				pauseJobs(supervisors);
				deps.write(`Every OmO window is closed; stopping ${fresh.length} OmO background service${fresh.length === 1 ? "" : "s"} (they start again with OmO).\n`);
				await deps.stopServices(fresh);
				for (const line of fresh) handled.add(pidOf(line));
				rounds++;
				stalled = 0;
				continue;
			}
			if (++stalled >= STOPPING_POLLS) {
				const { parent } = await deps.supervisor(pidOf(running[0] ?? ""));
				deps.write(`OmO background service is still running under ${parent}; stop that process (or rerun with --force to kill it), then retry the upgrade.\n`);
				return 1;
			}
			if (noWait) return 1;
			await deps.wait(pollMs);
		}
		keysDone();
		if (current.version === target) deps.write(`omo-ai ${target} is already installed; ${applyRepair ? "applying the repair" : "leaving runtime files unchanged"}.\n`);
		else {
			deps.write(`Installing omo-ai ${target} with ${current.manager} into ${current.prefix} (was ${current.version}) ...\n`);
			await deps.install(current, target);
		}
		// A session resumed while the package was installing would make the repair refuse; forcing closes it first.
		if (forcing) {
			const late = await deps.consumers();
			if (late.length > 0 && !(await forceClose(late))) return 1;
		}
		if (applyRepair) {
			const result = await deps.apply();
			appliedScope = result.scope;
			if (result.state !== "patched" && result.state !== "fixed") {
				deps.write(`Runtime repairs: ${result.state}. ${result.detail}\n`);
				return 2;
			}
			deps.write(`Runtime repairs: ${result.state} (${result.changed} file${result.changed === 1 ? "" : "s"} updated).\n`);
		}
		return undefined;
	};
	let stopped: number | undefined;
	let restoreFailed: boolean;
	try {
		stopped = await upgrade();
	} finally {
		keysDone();
		restoreFailed = restorePaused();
		process.off("SIGINT", interrupted);
		process.off("SIGTERM", interrupted);
	}
	if (restoreFailed) throw new Error("One or more background services could not be restored; run the printed command.");
	if (stopped !== undefined) return stopped;
	const coverage = appliedScope === "account-routing" ? "the repaired Codex/Claude account code"
		: appliedScope === "account-management" ? "the Anthropic account-management mods; full Codex/Claude routing repairs are not covered"
		: "runtime mods with unreported coverage";
	deps.write(applyRepair
		? `Done: OmO ${target} is running ${coverage}. Start OmO again.\n`
		: `Done: OmO ${target} is installed without runtime repairs. No reviewed recipe is available; the Codex/Claude account fixes are not active. Start OmO again.\n`);
	return 0;
}

const run = promisify(execFile);

/** bun's global layout: <BUN_INSTALL>/install/global/node_modules/omo-ai; npm's: <prefix>/lib/node_modules/omo-ai, on Windows <prefix>/node_modules/omo-ai beside its omo.cmd. */
export function classifyInstall(omo: string, version: string, platform: NodeJS.Platform = process.platform): OmoInstall {
	const modules = dirname(omo);
	if (basename(modules) === "node_modules" && basename(dirname(modules)) === "global" && basename(dirname(dirname(modules))) === "install") {
		return { version, prefix: resolve(modules, "..", "..", ".."), manager: "bun" };
	}
	if (basename(modules) === "node_modules" && basename(dirname(modules)) === "lib") {
		return { version, prefix: resolve(omo, "..", "..", ".."), manager: "npm" };
	}
	if (platform === "win32" && basename(modules) === "node_modules" && existsSync(join(dirname(modules), "omo.cmd"))) {
		return { version, prefix: dirname(modules), manager: "npm" };
	}
	throw new Error(`omo-ai at ${omo} is neither a global bun nor a global npm install; update it yourself (bun add -g omo-ai@latest), then run omo-mods repair apply`);
}

function installedOmo(): OmoInstall {
	const omo = omoPackageRoot(locateRepairEngine());
	if (!omo) throw new Error("cannot find the omo-ai package that owns the running engine");
	return classifyInstall(omo, JSON.parse(readFileSync(join(omo, "package.json"), "utf8")).version);
}

/** The command that moves `target` to `version` with the package manager that owns it. */
export function installCommand(target: OmoInstall, version: string): { command: string; args: string[]; env: NodeJS.ProcessEnv } {
	if (target.manager === "bun") {
		const bundled = join(target.prefix, "bin", process.platform === "win32" ? "bun.exe" : "bun");
		return { command: existsSync(bundled) ? bundled : "bun", args: ["add", "--global", `omo-ai@${version}`], env: { ...process.env, BUN_INSTALL: target.prefix } };
	}
	const [command, ...args] = npmCommand(["install", "--global", "--prefix", target.prefix, "--no-audit", "--no-fund", `omo-ai@${version}`]);
	return { command, args, env: process.env };
}

async function publishedVersion(spec: string): Promise<string> {
	try {
		const [npm, ...args] = npmCommand(["view", `omo-ai@${spec}`, "version"]);
		const version = /^[\w.+-]+$/.test(spec) && (await run(npm, args, { timeout: 60_000 })).stdout.trim();
		if (version) return version;
	} catch {
		// npm prints a multi-line 404; the one-line reason below is what the user needs.
	}
	throw new Error(`no published omo-ai version matches "${spec}"`);
}

export async function upgradeCommand(argv: readonly string[], overrides: Partial<UpgradeDeps> = {}): Promise<number> {
	try {
		return await upgradeOmo(argv, {
			reviewedVersions: ACCOUNT_ROUTING_RECIPES.flatMap((recipe) => (recipe.omoVersion ? [recipe.omoVersion] : [])),
			maintainableVersions: RECIPES.flatMap((recipe) => (recipe.omoVersion ? [recipe.omoVersion] : [])),
			standalone: () => process.env.OMO_MODS_ENGINE_ROOT ? undefined : standaloneInstall(),
			resolveVersion: publishedVersion,
			current: installedOmo,
			consumers: () => detectLiveConsumers(locateRepairEngine()),
			install: (target, version) => new Promise((done, fail) => {
				const { command, args, env } = installCommand(target, version);
				const child = spawn(command, args, { stdio: "inherit", env });
				child.on("error", fail);
				child.on("exit", (code) => (code === 0 ? done() : fail(new Error(`${target.manager} install exited with ${code}`))));
			}),
			apply: () => repair("apply", { engineRoot: locateRepairEngine(), recipes: RECIPES }),
			wait: (ms) => new Promise((done) => setTimeout(done, ms)),
			supervisor: findServiceSupervisor,
			pauseJob: pauseService,
			restoreJob: restoreService,
			stopServices: async (running) => {
				// OmO's own stop commands first - from the install being repaired, not whichever omo is on PATH;
				// a service without one (the LSP daemon) gets SIGTERM.
				const omo = omoPackageRoot(locateRepairEngine());
				const script = omo ? join(omo, "bin", "omo.js") : undefined;
				const [command, ...prefix] = script && existsSync(script) ? [process.execPath, script] : ["omo"];
				for (const args of [["host", "stop"], ["app-server", "daemon", "stop"]]) {
					await run(command!, [...prefix, ...args], { timeout: 30_000 }).catch(() => undefined);
				}
				stopServicesByPid(running);
			},
			terminate: terminateProcesses,
			ownAncestry,
			listenForKeys,
			write: (text) => process.stdout.write(text),
			...overrides,
		});
	} catch (error) {
		process.stderr.write(`Upgrade refused: ${error instanceof Error ? error.message : String(error)}\n`);
		return 1;
	}
}
