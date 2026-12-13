import type { ExtensionContext } from "@code-yeongyu/senpi";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { inHerdrCore } from "../../shared/herdr.ts";
import { herdrAppHome } from "../herdr/app-mods.ts";
import type { DashboardConfig } from "./config.ts";

type FooterData = Parameters<NonNullable<Parameters<ExtensionContext["ui"]["setFooter"]>[0]>>[2];

export function hasAppPanels(): boolean {
	return inHerdrCore() && existsSync(join(herdrAppHome(), "mods", "omo-session"));
}

export function footerMode(config: DashboardConfig, panels = hasAppPanels()): "native" | "hidden" {
	return panels ? config.footer ?? "hidden" : "native";
}

/** Only the empty Herdr.app footer owns this provider; terminal Herdr keeps the engine's footer. */
export class DashboardFooter {
	data: FooterData | undefined;
	private ui: ExtensionContext["ui"] | undefined;

	apply(ctx: ExtensionContext, config: DashboardConfig, changed: () => void): void {
		if (ctx.mode !== "tui" || footerMode(config) !== "hidden") { this.restore(); return; }
		if (this.ui === ctx.ui) return;
		this.restore();
		this.ui = ctx.ui;
		ctx.ui.setFooter((_tui, _theme, data) => {
			this.data = data;
			const stop = data.onBranchChange(changed);
			return {
				render: () => [],
				invalidate: () => {},
				dispose: () => { stop(); if (this.data === data) this.data = undefined; },
			};
		});
	}

	restore(): void {
		this.ui?.setFooter(undefined);
		this.ui = undefined;
		this.data = undefined;
	}
}
