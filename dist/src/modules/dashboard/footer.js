import { existsSync } from "node:fs";
import { join } from "node:path";
import { inHerdrCore } from "../../shared/herdr.js";
import { herdrAppHome } from "../herdr/app-mods.js";
export function hasAppPanels() {
    return inHerdrCore() && existsSync(join(herdrAppHome(), "mods", "omo-session"));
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
