import type { Herdr, PaneRect } from "../../shared/herdr.ts";

/** Available Herdr tab cells, excluding its sidebar/tab bar. Chat reserves include its two border cells. */
export const COMPACT_VIEWPORT = { width: 128, height: 36 } as const;

export function compactViewport(area: PaneRect): boolean {
	return area.width < COMPACT_VIEWPORT.width || area.height < COMPACT_VIEWPORT.height;
}

/** Reserve 24 content rows plus borders for the main chat. */
export function wantedStripRows(areaHeight: number): number {
	return Math.max(0, Math.min(areaHeight - 26, Math.max(Math.floor(areaHeight * 0.1), Math.min(18, Math.max(8, Math.round(areaHeight * 0.18))))));
}

/** Reserve 80 content columns plus borders for the main chat. */
export function wantedColumnCols(areaWidth: number): number {
	return Math.max(0, Math.min(areaWidth - 82, Math.max(Math.floor(areaWidth * 0.1), Math.min(110, Math.max(40, Math.round(areaWidth * 0.3))))));
}

export function dashboardSize(area: PaneRect, setting: number | "auto", axis: "width" | "height"): number {
	const span = axis === "width" ? area.width : area.height;
	const reserve = axis === "width" ? 82 : 26;
	return setting === "auto"
		? axis === "width" ? wantedColumnCols(span) : wantedStripRows(span)
		: Math.max(0, Math.min(Math.max(setting, Math.floor(span * 0.1)), span - reserve));
}

interface Applied {
	size: number;
	areaWidth: number;
	areaHeight: number;
}

/** What a tick found; two identical ones in a row mean nothing is changing and Herdr need not be asked again. */
interface Outcome {
	key: string;
	area: PaneRect;
	/** The size wanted for `area`; absent when the tick wanted nothing (zoomed, compact, held by hand). */
	want?: number;
}

export const SIZER_QUIET_MS = 30_000;

const resizeListeners = new Set<() => void>();
let resizeHooked = false;

/** Calls `listener` when this process's terminal is resized (SIGWINCH): a pane or window size changed. */
export function onTerminalResize(listener: () => void): void {
	if (!resizeHooked) {
		resizeHooked = true;
		process.stdout.on("resize", () => {
			for (const each of resizeListeners) each();
		});
	}
	resizeListeners.add(listener);
}

/**
 * Keeps one pane at a wanted size without fighting the person: checks at most every `intervalMs`,
 * ignores differences under 2 cells, and once the pane was resized by hand (it moved away from the
 * size last applied while the window stayed the same) leaves it alone until the window changes.
 */
export class AutoSizer {
	private readonly herdr: Herdr;
	private readonly paneId: string;
	private readonly axis: "width" | "height";
	private readonly intervalMs: number;
	private checkedAt = Number.NEGATIVE_INFINITY;
	private busy = false;
	private applied: Applied | undefined;
	private heldFor: { areaWidth: number; areaHeight: number } | undefined;
	private setting: string | undefined;
	private readonly edge: "start" | "end";
	private readonly quietMs: number;
	private previous: Outcome | undefined;
	private settled: Outcome | undefined;
	private woken = false;

	/**
	 * `edge` names the border the pane moves: `start` (left/top, the default) or `end` (right/bottom).
	 * Once two checks in a row find the same thing, it stops asking Herdr until `wake()` (a resize), a
	 * changed wanted size, or `quietMs` passes.
	 */
	constructor(herdr: Herdr, paneId: string, axis: "width" | "height", intervalMs = 3_000, edge: "start" | "end" = "start", quietMs = SIZER_QUIET_MS) {
		this.herdr = herdr;
		this.paneId = paneId;
		this.axis = axis;
		this.intervalMs = intervalMs;
		this.edge = edge;
		this.quietMs = quietMs;
	}

	/** Ends the quiet period: the pane or window was resized, so the next tick asks Herdr again. */
	wake(): void {
		this.woken = true;
	}

	get heldByUser(): boolean {
		return this.heldFor !== undefined;
	}

	/** `setting` names the configured size; changing it (a new `/dashboard size`) ends a hand-resize hold too. */
	async tick(now: number, wantFor: (area: PaneRect) => number, setting = "auto"): Promise<void> {
		if (this.busy || now - this.checkedAt < this.intervalMs) return;
		if (setting !== this.setting) {
			this.setting = setting;
			this.heldFor = undefined;
			this.applied = undefined;
			this.previous = undefined;
			this.settled = undefined;
		}
		if (this.settled && !this.woken && now - this.checkedAt < this.quietMs && (this.settled.want === undefined || wantFor(this.settled.area) === this.settled.want)) return;
		this.woken = false;
		this.checkedAt = now;
		this.busy = true;
		try {
			const outcome = await this.check(wantFor);
			this.settled = outcome && this.previous?.key === outcome.key ? outcome : undefined;
			this.previous = outcome;
		} finally {
			this.busy = false;
		}
	}

	private async check(wantFor: (area: PaneRect) => number): Promise<Outcome | undefined> {
		const { area, rects, zoomed } = await this.herdr.tabLayout(this.paneId);
		const at = `${area.width}x${area.height}`;
		if (zoomed || compactViewport(area)) return { key: `${at}:idle:${zoomed}`, area };
		const rect = rects[this.paneId];
		if (!rect || area.width === 0) return undefined;
		const size = this.axis === "width" ? rect.width : rect.height;
		const sameWindow = (a: { areaWidth: number; areaHeight: number } | undefined): boolean => a !== undefined && a.areaWidth === area.width && a.areaHeight === area.height;
		if (sameWindow(this.heldFor)) return { key: `${at}:held:${size}`, area };
		this.heldFor = undefined;
		if (this.applied && sameWindow(this.applied) && Math.abs(size - this.applied.size) >= 2) {
			this.heldFor = { areaWidth: area.width, areaHeight: area.height };
			return { key: `${at}:held:${size}`, area };
		}
		const want = wantFor(area);
		const reached = Math.abs(size - want) < 2 ? size : ((await this.herdr.resizeTo(this.paneId, this.axis, want, this.edge)) ?? size);
		this.applied = { size: reached, areaWidth: area.width, areaHeight: area.height };
		return { key: `${at}:${size}:${want}:${reached}`, area, want };
	}
}
