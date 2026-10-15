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
	return async () => {
		const at = now();
		if (at - checkedAt < 1_000) return false;
		checkedAt = at;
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
