import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { inHerdrCore } from "../../shared/herdr.js";
import { hcBin } from "../../shared/herdr-core.js";
import { isRecord } from "../usage/util.js";
import { herdrAppHome } from "../herdr/app-mods.js";
// A terminal on a machine reached through `hc machine` is shown by the Herdr.app window on another computer, whose
// panels read this session's files; this machine has no panels installed. That window labels the terminal it opens.
let shownByRemoteApp = false;
export function hasAppPanels() {
    return inHerdrCore() && (shownByRemoteApp || existsSync(join(herdrAppHome(), "mods", "omo-session")));
}
const readTerminal = (terminal) => new Promise((resolve, reject) => execFile(hcBin(), ["get", terminal, "--json"], { timeout: 5_000 }, (error, stdout) => (error ? reject(error) : resolve(stdout))));
/** Whether a Herdr.app window placed this terminal in one of its spaces; remembered for hasAppPanels(). */
export async function detectRemoteApp(terminal = process.env.HC_TERMINAL_ID, read = readTerminal) {
    if (!terminal || !inHerdrCore())
        return false;
    try {
        const parsed = JSON.parse(await read(terminal));
        const labels = isRecord(parsed) && isRecord(parsed.labels) ? parsed.labels : {};
        shownByRemoteApp = typeof labels["herdr.space"] === "string" && labels["herdr.space"] !== "";
    }
    catch {
        shownByRemoteApp = false;
    }
    return shownByRemoteApp;
}
export function footerMode(config, panels = hasAppPanels()) {
    return panels ? config.footer ?? "hidden" : "native";
}
/** Only the empty Herdr.app footer owns this provider; terminal Herdr keeps the engine's footer. */
export class DashboardFooter {
    data;
    ui;
    apply(ctx, config, changed) {
        if (ctx.mode !== "tui" || footerMode(config) !== "hidden") {
            this.restore();
            return;
        }
        if (this.ui === ctx.ui)
            return;
        this.restore();
        this.ui = ctx.ui;
        ctx.ui.setFooter((_tui, _theme, data) => {
            this.data = data;
            const stop = data.onBranchChange(changed);
            return {
                render: () => [],
                invalidate: () => { },
                dispose: () => { stop(); if (this.data === data)
                    this.data = undefined; },
            };
        });
    }
    restore() {
        this.ui?.setFooter(undefined);
        this.ui = undefined;
        this.data = undefined;
    }
}
