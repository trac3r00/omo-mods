import { join } from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@code-yeongyu/senpi";
import type { Hub } from "../../hub/hub.ts";
import { extensionDataDir } from "../../shared/paths.ts";
import { openInBrowser } from "../../shared/open.ts";
import { readJson, writeJsonAtomic } from "../usage/util.ts";
import { readDashboardConfig } from "../dashboard/config.ts";
import { collectActivity, collectTasks, sessionTasks, taskDirs } from "./collect.ts";
import { health } from "../../shared/health.ts";
import { Herdr, inHerdr, ManagedPane } from "../../shared/herdr.ts";
import { safeInterval } from "../../shared/timers.ts";
import { activityPaneSpec } from "./pane.ts";
import { renderActivity } from "./render.ts";
import { activityPaneStatePath, activitySection } from "./section.ts";

interface ActivityConfig {
	autoPane: boolean;
}

export default function activityModule(pi: ExtensionAPI, hub: Hub): void {
	let dataDir: string | undefined;
	let watcher: ReturnType<typeof setInterval> | undefined;
	const announced = new Set<string>();

	const config = (): ActivityConfig => ({ autoPane: true, ...readJson<Partial<ActivityConfig>>(join(dataDir ?? "", "activity", "config.json"), {}) });

	const pane = (): ManagedPane => new ManagedPane(new Herdr(), activityPaneStatePath(dataDir ?? ""));

	async function showPane(ctx: ExtensionContext, quiet: boolean): Promise<void> {
		if (!dataDir) return;
		const { paneId, created } = await pane().ensure(activityPaneSpec(process.env.HERDR_PANE_ID, ctx.agentDir));
		if (!quiet || created) ctx.ui.notify(created ? `Background activity is live in pane ${paneId}` : `Activity pane ${paneId} is already open`, "info");
	}

	pi.on("session_start", async (_event, ctx) => {
		dataDir = extensionDataDir(ctx.agentDir);
		hub.register(activitySection(() => dataDir as string));
		if (ctx.mode !== "tui" || !inHerdr() || watcher) return;
		const sessionId = ctx.sessionManager.getSessionId();
		watcher = safeInterval("activity auto-pane", () => {
			if (!config().autoPane || !health.enabled("herdr") || readDashboardConfig(dataDir ?? "").subagentPane) return;
			const dirs = taskDirs(ctx.cwd);
			const fresh = sessionTasks(collectTasks(Date.now(), dirs), sessionId, dirs)
				.filter((task) => task.state === "running" && !announced.has(task.id))
				.map((task) => task.id);
			if (fresh.length === 0) return;
			for (const id of fresh) announced.add(id);
			return showPane(ctx, true);
		}, 4_000);
	});

	pi.on("session_shutdown", async (event) => {
		if (watcher) clearInterval(watcher);
		watcher = undefined;
		if (event.reason === "quit" && dataDir && inHerdr()) await pane().close().catch((error: unknown) => health.recordError("activity pane at quit", error));
	});

	pi.registerCommand("activity", {
		description: "Live view of background tasks and Herdr agents (omo-extension)",
		argumentHint: "[close|web|auto on|auto off]",
		getArgumentCompletions: (prefix) => ["close", "web", "auto on", "auto off"].filter((c) => c.startsWith(prefix.trim())).map((c) => ({ value: c, label: c })),
		handler: async (args, ctx) => {
			dataDir ??= extensionDataDir(ctx.agentDir);
			const sub = args.trim();
			try {
				if (sub === "close") {
					ctx.ui.notify((await pane().close()) ? "Activity pane closed" : "No activity pane open", "info");
					return;
				}
				if (sub === "web") {
					const url = await hub.open("activity");
					openInBrowser(url);
					ctx.ui.notify(`Activity dashboard: ${url}`, "info");
					return;
				}
				if (sub === "auto on" || sub === "auto off") {
					writeJsonAtomic(join(dataDir, "activity", "config.json"), { autoPane: sub === "auto on" });
					ctx.ui.notify(`Auto-open activity pane ${sub === "auto on" ? "on" : "off"}`, "info");
					return;
				}
				if (inHerdr()) {
					await showPane(ctx, false);
					return;
				}
				const snapshot = await collectActivity();
				const plain = renderActivity(snapshot, 100).map((line) => line.replace(/\x1b\[[0-9;]*m/g, ""));
				ctx.ui.notify(plain.join("\n"), "info");
			} catch (error) {
				ctx.ui.notify(error instanceof Error ? error.message : String(error), "error");
			}
		},
	});
}
