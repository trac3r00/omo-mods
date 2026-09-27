/** Strip rows: about a sixth of the window, enough for three short columns, never crowding the session. */
export function wantedStripRows(areaHeight) {
    return Math.min(18, Math.max(10, Math.round(areaHeight * 0.18)));
}
/** Agent column width: about three tenths of the window, enough to read an agent's feed without wrapping it to shreds. */
export function wantedColumnCols(areaWidth) {
    return Math.min(110, Math.max(56, Math.round(areaWidth * 0.3)));
}
/**
 * Keeps one pane at a wanted size without fighting the person: checks at most every `intervalMs`,
 * ignores differences under 2 cells, and once the pane was resized by hand (it moved away from the
 * size last applied while the window stayed the same) leaves it alone until the window changes.
 */
export class AutoSizer {
    herdr;
    paneId;
    axis;
    intervalMs;
    checkedAt = Number.NEGATIVE_INFINITY;
    busy = false;
    applied;
    heldFor;
    setting;
    constructor(herdr, paneId, axis, intervalMs = 3_000) {
        this.herdr = herdr;
        this.paneId = paneId;
        this.axis = axis;
        this.intervalMs = intervalMs;
    }
    get heldByUser() {
        return this.heldFor !== undefined;
    }
    /** `setting` names the configured size; changing it (a new `/dashboard size`) ends a hand-resize hold too. */
    async tick(now, wantFor, setting = "auto") {
        if (this.busy || now - this.checkedAt < this.intervalMs)
            return;
        this.checkedAt = now;
        if (setting !== this.setting) {
            this.setting = setting;
            this.heldFor = undefined;
            this.applied = undefined;
        }
        this.busy = true;
        try {
            const { area, rects } = await this.herdr.tabLayout(this.paneId);
            const rect = rects[this.paneId];
            if (!rect || area.width === 0)
                return;
            const size = this.axis === "width" ? rect.width : rect.height;
            const sameWindow = (a) => a !== undefined && a.areaWidth === area.width && a.areaHeight === area.height;
            if (sameWindow(this.heldFor))
                return;
            this.heldFor = undefined;
            if (this.applied && sameWindow(this.applied) && Math.abs(size - this.applied.size) >= 2) {
                this.heldFor = { areaWidth: area.width, areaHeight: area.height };
                return;
            }
            const want = wantFor(area);
            const reached = Math.abs(size - want) < 2 ? size : ((await this.herdr.resizeTo(this.paneId, this.axis, want)) ?? size);
            this.applied = { size: reached, areaWidth: area.width, areaHeight: area.height };
        }
        finally {
            this.busy = false;
        }
    }
}
