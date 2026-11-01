import { socketSend } from "../../shared/herdr-socket.js";
import { isRecord } from "../usage/util.js";
import { compactViewport } from "./autosize.js";
/** Herdr layout checks: quick right after a change (maximize, restore, resize), then a slower steady pace. */
export const WINDOW_QUICK_MS = 500;
export const WINDOW_STEADY_MS = 2_000;
export const WINDOW_SETTLE_MS = 5_000;
export function windowRefreshDelay(lastChangeAt, now, socket) {
    if (!socket)
        return 3_000;
    return now - lastChangeAt < WINDOW_SETTLE_MS ? WINDOW_QUICK_MS : WINDOW_STEADY_MS;
}
/** Native widget mouse coordinates keep the controls usable as the editor/HUD changes height. */
export class ChatWindow {
    /** Last zoom, maximize, compact or size change (or a button press): the layout is checked quickly around it. */
    lastChangeAt = Date.now();
    zoomed = false;
    maximized = false;
    compact = false;
    summary = "";
    /** The buttons are drawn only while the widget holds mouse capture (`/dashboard mouse on`). */
    clickable = true;
    area = { width: 0, height: 0 };
    autoCompact = false;
    compactOverride = false;
    busy = false;
    reading = false;
    width = 0;
    mousePressMode;
    readSocket;
    options;
    constructor(options) {
        this.options = options;
        this.readSocket = options.socketPath ? socketSend(options.socketPath, undefined, options.signal) : undefined;
    }
    async refresh() {
        if (this.reading)
            return;
        this.reading = true;
        try {
            let zoomed;
            let focused;
            let area;
            let paneCount;
            if (this.readSocket) {
                const result = await this.readSocket("pane.layout", { pane_id: this.options.paneId });
                if (!result || !isRecord(result.layout))
                    return;
                zoomed = result.layout.zoomed === true;
                focused = typeof result.layout.focused_pane_id === "string" ? result.layout.focused_pane_id : undefined;
                if (!isRecord(result.layout.area) || typeof result.layout.area.width !== "number" || typeof result.layout.area.height !== "number")
                    return;
                area = { width: result.layout.area.width, height: result.layout.area.height };
                paneCount = Array.isArray(result.layout.panes) ? result.layout.panes.length : 0;
            }
            else {
                const layout = await this.options.herdr.tabLayout(this.options.paneId);
                zoomed = layout.zoomed;
                focused = layout.focusedPane;
                area = layout.area;
                paneCount = Object.keys(layout.rects).length;
            }
            if (area.width <= 0 || area.height <= 0)
                return;
            const resized = area.width !== this.area.width || area.height !== this.area.height;
            if (resized)
                this.lastChangeAt = Date.now();
            this.area = area;
            const compact = compactViewport(area) && (this.options.compactEnabled?.() ?? true);
            const wasCompact = this.compact;
            this.compact = compact;
            if (this.autoCompact && (!zoomed || focused !== this.options.paneId)) {
                this.autoCompact = false;
                this.compactOverride = compact;
            }
            if (!compact)
                this.compactOverride = false;
            if (compact && paneCount > 1 && !zoomed && !this.compactOverride && !this.busy) {
                await this.options.herdr.zoom(this.options.paneId, "on");
                this.autoCompact = true;
                zoomed = true;
                focused = this.options.paneId;
            }
            else if (!compact && this.autoCompact && !this.busy) {
                await this.options.herdr.zoom(this.options.paneId, "off");
                this.autoCompact = false;
                zoomed = false;
            }
            const maximized = zoomed && focused === this.options.paneId;
            if (this.zoomed === zoomed && this.maximized === maximized && wasCompact === compact) {
                if (resized)
                    this.options.redraw();
                return;
            }
            this.zoomed = zoomed;
            this.maximized = maximized;
            this.lastChangeAt = Date.now();
            await this.options.changed();
            this.options.redraw();
        }
        finally {
            this.reading = false;
        }
    }
    async action(mode) {
        if (this.busy)
            return;
        this.busy = true;
        this.lastChangeAt = Date.now();
        try {
            this.autoCompact = false;
            this.compactOverride = compactViewport(this.area);
            await this.options.herdr.zoom(this.options.paneId, mode);
            await this.refresh();
        }
        catch (error) {
            this.options.error(error instanceof Error ? error.message : String(error));
        }
        finally {
            this.busy = false;
        }
    }
    render(width) {
        this.width = width;
        const label = this.compact ? `compact ${this.area.width}×${this.area.height}` : this.maximized ? "main chat maximized" : "main chat";
        return [` ${this.clickable ? "[−] [□] " : ""}${label}${(this.maximized || this.compact) && this.summary ? ` · ${this.summary}` : ""}`.slice(0, width)];
    }
    handleMouse(event) {
        if (event.button !== "left" || event.y !== 0 || event.x >= this.width)
            return;
        const mode = event.x >= 1 && event.x <= 3 ? "off" : event.x >= 5 && event.x <= 7 ? "toggle" : undefined;
        if (!mode)
            return;
        switch (event.type) {
            case "press":
                this.mousePressMode = mode;
                void this.action(mode);
                break;
            case "click": {
                const suppressClick = this.mousePressMode === mode;
                this.mousePressMode = undefined;
                if (!suppressClick)
                    void this.action(mode);
                break;
            }
            case "release":
                return { handled: true, render: false };
            case "move":
            case "drag":
            case "wheel":
                return;
            default: {
                const exhaustive = event.type;
                return exhaustive;
            }
        }
        return { handled: true, render: false };
    }
    invalidate() { }
}
