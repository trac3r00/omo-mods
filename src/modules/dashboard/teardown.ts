import { execFileSync } from "node:child_process";
import { readdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { type Herdr, Herdr as HerdrClient, ManagedPane } from "../../shared/herdr.ts";
import { processAlive } from "../herdr/runtime.ts";
import { closeAgentPanes } from "./agents.ts";
import { actionsPaneStatePath, clockPaneStatePath, hudPaneStatePath, readOwner, rosterPaneStatePath, todoPaneStatePath } from "./config.ts";

export interface ClosedPanes {
	huds: boolean;
	agents: number;
	errors: unknown[];
}

/**
 * Closes every pane and agent tab the dashboard opened for the OmO session in `herdr.selfPane`, for
 * `/dashboard close` and for a quit. The closes run together so one slow Herdr call cannot hold up
 * OmO's exit; a refused close is returned, and that pane's own owner watch still ends it later.
 */
export async function closeSessionPanes(herdr: Herdr, dataDir: string): Promise<ClosedPanes> {
	const ownerPane = herdr.selfPane;
	if (!ownerPane) return { huds: false, agents: 0, errors: [] };
	const close = (path: string): Promise<boolean> => new ManagedPane(herdr, path).close();
	const [agents, ...panes] = await Promise.allSettled([
		closeAgentPanes({ herdr, dataDir, ownerPane }),
		close(hudPaneStatePath(dataDir, "todo")),
		close(hudPaneStatePath(dataDir, "stats")),
		close(hudPaneStatePath(dataDir, "quota")),
		close(todoPaneStatePath(dataDir)),
		close(rosterPaneStatePath(dataDir)),
		close(clockPaneStatePath(dataDir)),
		close(actionsPaneStatePath(dataDir)),
	]);
	return {
		huds: panes.slice(0, 4).some((result) => result.status === "fulfilled" && result.value),
		agents: agents.status === "fulfilled" ? agents.value : 0,
		errors: [agents, ...panes].flatMap((result) => (result.status === "rejected" ? [result.reason] : [])),
	};
}

/** A pane view (`omo-mods.ts|js <view> ... --owner PANE`) that belongs to the OmO session in `ownerPane`. */
export function isSessionPaneView(argv: readonly string[], ownerPane: string): boolean {
	const owner = argv.indexOf("--owner");
	return owner >= 0 && argv[owner + 1] === ownerPane && argv.some((part) => /(^|\/)omo-mods\.(ts|js)$/.test(part));
}

export interface RestartDeps {
	alive?: (pid: number) => boolean;
	kill?: (pid: number) => void;
	wait?: (ms: number) => Promise<void>;
	/** When the view process started (ms); unknown restarts it to be safe. */
	startedAt?: (pid: number) => number | undefined;
	/** Newest change to the code the view runs (ms); unknown restarts it to be safe. */
	codeChangedAt?: (argv: readonly string[]) => number | undefined;
}

/** `ps -o etime` reads `[[dd-]hh:]mm:ss`; the start is now minus that, to the second. */
export function startFromElapsed(elapsed: string, now: number): number | undefined {
	const match = /^\s*(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+)\s*$/.exec(elapsed);
	if (!match) return undefined;
	const [, days = "0", hours = "0", minutes = "0", seconds = "0"] = match;
	return now - ((Number(days) * 24 + Number(hours)) * 3_600 + Number(minutes) * 60 + Number(seconds)) * 1_000;
}

function processStartedAt(pid: number): number | undefined {
	try {
		return startFromElapsed(execFileSync("ps", ["-o", "etime=", "-p", String(pid)], { encoding: "utf8", timeout: 2_000 }), Date.now());
	} catch {
		return undefined;
	}
}

function newestMtime(dir: string): number {
	let newest = 0;
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		const path = join(dir, entry.name);
		if (entry.isDirectory()) newest = Math.max(newest, newestMtime(path));
		else if (/\.(ts|js|mjs|json|html)$/.test(entry.name)) newest = Math.max(newest, statSync(path).mtimeMs);
	}
	return newest;
}

/** The view's code is `bin/omo-mods.ts` beside `src/` (a checkout) or `dist/bin/omo-mods.js` beside `dist/src/`. */
function viewCodeChangedAt(argv: readonly string[]): number | undefined {
	const entry = argv.find((part) => /(^|\/)omo-mods\.(ts|js)$/.test(part));
	if (!entry) return undefined;
	const root = dirname(dirname(entry));
	try {
		return Math.max(newestMtime(join(root, "bin")), newestMtime(join(root, "src")));
	} catch {
		return undefined;
	}
}

/**
 * Restarts, in place, the pane views the OmO session in `herdr.selfPane` opened (HUD, clock, roster, agent
 * tabs, timer and the rest) that run code older than what is on disk, so `/omo-mods reload` brings them onto
 * the current code without closing the dashboard; a view started after the last change is left running.
 * Each view is stopped with SIGTERM (its own handler restores the terminal), then the same command line runs
 * again in the same pane. The panes restart together; one that fails is returned and leaves the others alone.
 */
export async function restartSessionPanes(herdr: Herdr, deps: RestartDeps = {}): Promise<{ restarted: number; current: number; errors: unknown[] }> {
	const ownerPane = herdr.selfPane;
	if (!ownerPane) return { restarted: 0, current: 0, errors: [] };
	const startedAt = deps.startedAt ?? processStartedAt;
	const codeChangedAt = deps.codeChangedAt ?? viewCodeChangedAt;
	let current = 0;
	const alive = deps.alive ?? processAlive;
	const kill = deps.kill ?? ((pid: number) => process.kill(pid, "SIGTERM"));
	const wait = deps.wait ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
	const panes = (await herdr.paneIds()).filter((id) => id !== ownerPane);
	const results = await Promise.allSettled(
		panes.map(async (paneId) => {
			const view = (await herdr.foreground(paneId)).find((p) => isSessionPaneView(p.argv, ownerPane));
			if (!view) return false;
			const started = startedAt(view.pid);
			const changed = codeChangedAt(view.argv);
			// ps reports whole seconds: a view counts as current only when it started a full second after the change.
			if (started !== undefined && changed !== undefined && started >= changed + 1_000) {
				current++;
				return false;
			}
			kill(view.pid);
			for (let i = 0; i < 60 && alive(view.pid); i++) await wait(50);
			if (alive(view.pid)) throw new Error(`the pane view in ${paneId} did not stop`);
			await herdr.relaunch(paneId, view.argv);
			return true;
		}),
	);
	return {
		restarted: results.filter((result) => result.status === "fulfilled" && result.value).length,
		current,
		errors: results.flatMap((result) => (result.status === "rejected" ? [result.reason] : [])),
	};
}

export const ORPHAN_GRACE_MS = 5_000;

export interface OwnerWatch {
	dataDir: string;
	ownerPane: string;
	selfPane?: string;
	herdr?: Herdr;
	now?: () => number;
	alive?: (pid: number) => boolean;
	graceMs?: number;
}

/**
 * A killed or crashed OmO runs no shutdown code, so each pane process watches its session's owner
 * pointer too: a dead pid for the whole grace period means nobody took the Herdr pane over (a session
 * resumed there rewrites the pointer with its own live pid well within it), and the pane closes itself.
 * A pointer that stays missing for the grace period counts the same way: nothing owns the pane any more.
 * Resolves true once the process should exit, which also covers a close Herdr refused.
 */
export function leaveWhenOwnerGone(watch: OwnerWatch): () => Promise<boolean> {
	const now = watch.now ?? Date.now;
	const alive = watch.alive ?? processAlive;
	const grace = watch.graceMs ?? ORPHAN_GRACE_MS;
	let checkedAt = Number.NEGATIVE_INFINITY;
	let deadSince: number | undefined;
	let paneCheckedAt = Number.NEGATIVE_INFINITY;
	let paneGoneSince: number | undefined;
	return async () => {
		const at = now();
		if (at - checkedAt < 1_000) return false;
		checkedAt = at;
		// Closing an agent tab need not end its owner session or deliver terminal HUP.
		// The view must stop even while that owner remains alive.
		if (watch.selfPane && watch.selfPane !== watch.ownerPane && at - paneCheckedAt >= 10_000) {
			paneCheckedAt = at;
			const present = await (watch.herdr ?? new HerdrClient()).alive(watch.selfPane);
			if (present) paneGoneSince = undefined;
			else paneGoneSince ??= at;
			// alive() also reports read errors as false; require consecutive absent readings.
			if (paneGoneSince !== undefined && at - paneGoneSince >= grace) return true;
		}
		// A probe failure is not evidence the session ended: a pane that exits keeps its last frame in
		// Herdr, so one unlucky read must never answer "gone".
		try {
			const owner = readOwner(watch.dataDir, watch.ownerPane);
			if (owner && alive(owner.pid)) {
				deadSince = undefined;
				return false;
			}
		} catch {
			deadSince = undefined;
			return false;
		}
		deadSince ??= at;
		if (at - deadSince < grace) return false;
		// Never the session's own pane: it holds the person's shell once OmO is gone.
		if (watch.selfPane && watch.selfPane !== watch.ownerPane) {
			await (watch.herdr ?? new HerdrClient()).close(watch.selfPane).catch(() => undefined);
		}
		return true;
	};
}
