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

	/** `edge` names the border the pane moves: `start` (left/top, the default) or `end` (right/bottom). */
	constructor(herdr: Herdr, paneId: string, axis: "width" | "height", intervalMs = 3_000, edge: "start" | "end" = "start") {
		this.herdr = herdr;
		this.paneId = paneId;
		this.axis = axis;
		this.intervalMs = intervalMs;
		this.edge = edge;
	}

	get heldByUser(): boolean {
		return this.heldFor !== undefined;
	}

	/** `setting` names the configured size; changing it (a new `/dashboard size`) ends a hand-resize hold too. */
	async tick(now: number, wantFor: (area: PaneRect) => number, setting = "auto"): Promise<void> {
		if (this.busy || now - this.checkedAt < this.intervalMs) return;
		this.checkedAt = now;
		if (setting !== this.setting) {
			this.setting = setting;
			this.heldFor = undefined;
			this.applied = undefined;
		}
		this.busy = true;
		try {
			const { area, rects, zoomed } = await this.herdr.tabLayout(this.paneId);
			if (zoomed || compactViewport(area)) return;
			const rect = rects[this.paneId];
			if (!rect || area.width === 0) return;
			const size = this.axis === "width" ? rect.width : rect.height;
			const sameWindow = (a: { areaWidth: number; areaHeight: number } | undefined): boolean => a !== undefined && a.areaWidth === area.width && a.areaHeight === area.height;
			if (sameWindow(this.heldFor)) return;
			this.heldFor = undefined;
			if (this.applied && sameWindow(this.applied) && Math.abs(size - this.applied.size) >= 2) {
				this.heldFor = { areaWidth: area.width, areaHeight: area.height };
				return;
			}
			const want = wantFor(area);
			const reached = Math.abs(size - want) < 2 ? size : ((await this.herdr.resizeTo(this.paneId, this.axis, want, this.edge)) ?? size);
			this.applied = { size: reached, areaWidth: area.width, areaHeight: area.height };
		} finally {
			this.busy = false;
		}
	}
}
