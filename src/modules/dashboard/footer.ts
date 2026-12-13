import type { ExtensionContext } from "@code-yeongyu/senpi";
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { inHerdrCore } from "../../shared/herdr.ts";
import { hcBin } from "../../shared/herdr-core.ts";
import { isRecord } from "../usage/util.ts";
import { herdrAppHome } from "../herdr/app-mods.ts";
import type { DashboardConfig } from "./config.ts";

type FooterData = Parameters<NonNullable<Parameters<ExtensionContext["ui"]["setFooter"]>[0]>>[2];

// A terminal on a machine reached through `hc machine` is shown by the Herdr.app window on another computer, whose
// panels read this session's files; this machine has no panels installed. That window labels the terminal it opens.
let shownByRemoteApp = false;

export function hasAppPanels(): boolean {
	return inHerdrCore() && (shownByRemoteApp || existsSync(join(herdrAppHome(), "mods", "omo-session")));
}

export type TerminalReader = (terminal: string) => Promise<string>;
const readTerminal: TerminalReader = (terminal) => new Promise((resolve, reject) =>
	execFile(hcBin(), ["get", terminal, "--json"], { timeout: 5_000 }, (error, stdout) => (error ? reject(error) : resolve(stdout))));

/** Whether a Herdr.app window placed this terminal in one of its spaces; remembered for hasAppPanels(). */
export async function detectRemoteApp(terminal = process.env.HC_TERMINAL_ID, read: TerminalReader = readTerminal): Promise<boolean> {
	if (!terminal || !inHerdrCore()) return false;
	try {
		const parsed: unknown = JSON.parse(await read(terminal));
		const labels = isRecord(parsed) && isRecord(parsed.labels) ? parsed.labels : {};
		shownByRemoteApp = typeof labels["herdr.space"] === "string" && labels["herdr.space"] !== "";
	} catch {
		shownByRemoteApp = false;
	}
	return shownByRemoteApp;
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
