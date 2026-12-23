import { join } from "node:path";
import type { ExtensionAPI } from "@code-yeongyu/senpi";
import type { Hub } from "../../hub/hub.ts";
import { Herdr, inHerdr, ManagedPane, ownPaneId, type PaneSize } from "../../shared/herdr.ts";
import { extensionDataDir, extensionPackageRoot, resolveAgentDir, scriptCommand } from "../../shared/paths.ts";
import { configPath, readRunnerConfig } from "./config.ts";
import { probeAll } from "./remote.ts";
import { statusLines } from "./cli.ts";
import { describeRunnerPolicy } from "./policy.ts";

export function switcherPaneSpec(ownerPane = ownPaneId(), agentDir = resolveAgentDir()): { title: string; command: string[]; size: PaneSize } {
	return { title: "OmO Runners", command: scriptCommand(join(extensionPackageRoot(), "bin", "omo-mods.ts"), "runner", "switch", ...(ownerPane ? ["--owner", ownerPane] : []), "--agent-dir", agentDir), size: "side" };
}

export function switcherPaneStatePath(dataDir: string): string {
	return join(dataDir, "runner", "pane.json");
}

export default function runnerModule(pi: ExtensionAPI, _hub: Hub): void {
	pi.registerCommand("runner", {
		description: "Remote omo-runner pool: status, or the switcher pane for every runner session (omo-mods)",
		argumentHint: "[status|policy|switch|close]",
		getArgumentCompletions: (prefix) => ["status", "policy", "switch", "close"].filter((c) => c.startsWith(prefix.trim())).map((c) => ({ value: c, label: c })),
		handler: async (args, ctx) => {
			const dataDir = extensionDataDir(ctx.agentDir);
			const sub = args.trim() || "switch";
			try {
				if (sub === "policy") {
					ctx.ui.notify(await describeRunnerPolicy(), "info");
					return;
				}
				if (sub === "status") {
					const config = readRunnerConfig(configPath(dataDir));
					if (config.runners.length === 0) {
						ctx.ui.notify(`No runners configured (${configPath(dataDir)}); see the omo-runner skill`, "warning");
						return;
					}
					ctx.ui.notify(statusLines(await probeAll(config.runners, undefined, undefined, configPath(dataDir))).join("\n"), "info");
					return;
				}
				if (!inHerdr()) {
					ctx.ui.notify("The runner switcher is a Herdr pane; run `omo-mods runner status` outside Herdr", "warning");
					return;
				}
				const pane = new ManagedPane(new Herdr(), switcherPaneStatePath(dataDir));
				if (sub === "close") {
					ctx.ui.notify((await pane.close()) ? "Runner pane closed" : "No runner pane open", "info");
					return;
				}
				const { paneId, created } = await pane.ensure(switcherPaneSpec(ownPaneId(), ctx.agentDir));
				ctx.ui.notify(created ? `Runner switcher is live in pane ${paneId}` : `Runner pane ${paneId} is already open`, "info");
			} catch (error) {
				ctx.ui.notify(`runner: ${String(error instanceof Error ? error.message : error)}`, "error");
			}
		},
	});
}
