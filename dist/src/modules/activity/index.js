import { extensionDataDir } from "../../shared/paths.js";
import { openInBrowser } from "../../shared/open.js";
import { collectActivity } from "./collect.js";
import { health } from "../../shared/health.js";
import { Herdr, inHerdr, ManagedPane, ownPaneId } from "../../shared/herdr.js";
import { activityPaneSpec } from "./pane.js";
import { renderActivity } from "./render.js";
import { activityPaneStatePath, activitySection } from "./section.js";
export default function activityModule(pi, hub) {
    let dataDir;
    const pane = () => new ManagedPane(new Herdr(), activityPaneStatePath(dataDir ?? ""));
    async function showPane(ctx) {
        if (!dataDir)
            return;
        const { paneId, created } = await pane().ensure(activityPaneSpec(ownPaneId(), ctx.agentDir));
        ctx.ui.notify(created ? `Background activity is live in pane ${paneId}` : `Activity pane ${paneId} is already open`, "info");
    }
    pi.on("session_start", async (_event, ctx) => {
        dataDir = extensionDataDir(ctx.agentDir);
        hub.register(activitySection(() => dataDir));
    });
    pi.on("session_shutdown", async (event) => {
        if (event.reason === "quit" && dataDir && inHerdr())
            await pane().close().catch((error) => health.recordError("activity pane at quit", error));
    });
    pi.registerCommand("activity", {
        description: "Live view of background tasks and Herdr agents (omo-mods)",
        argumentHint: "[close|web]",
        getArgumentCompletions: (prefix) => ["close", "web"].filter((c) => c.startsWith(prefix.trim())).map((c) => ({ value: c, label: c })),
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
                if (inHerdr()) {
                    await showPane(ctx);
                    return;
                }
                const snapshot = await collectActivity();
                const plain = renderActivity(snapshot, 100).map((line) => line.replace(/\x1b\[[0-9;]*m/g, ""));
                ctx.ui.notify(plain.join("\n"), "info");
            }
            catch (error) {
                ctx.ui.notify(error instanceof Error ? error.message : String(error), "error");
            }
        },
    });
}
