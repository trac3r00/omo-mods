import { truncateToWidth } from "./ansi.js";
export class Screen {
    out;
    last;
    active = false;
    writes = 0;
    constructor(out) {
        this.out = out;
    }
    enter() {
        if (this.active)
            return;
        this.active = true;
        this.out.write("\x1b[?1049h\x1b[?25l");
    }
    invalidate() {
        this.last = undefined;
    }
    draw(lines) {
        const width = Math.max(1, (this.out.columns || 80) - 1);
        const frame = `\x1b[H${lines.slice(0, this.out.rows || 40).map((line) => `${truncateToWidth(line, width)}\x1b[K`).join("\n")}\x1b[J`;
        if (frame === this.last)
            return false;
        this.last = frame;
        this.writes++;
        this.out.write(frame);
        return true;
    }
    leave() {
        if (!this.active)
            return;
        this.active = false;
        this.out.write("\x1b[?25h\x1b[?1049l");
    }
}
export function errorLines(error, width) {
    const message = error instanceof Error ? error.message : String(error);
    return [" omo-extension: this view hit an error and keeps retrying", "", ` ${message.split("\n")[0]?.slice(0, Math.max(10, width - 2)) ?? ""}`];
}
