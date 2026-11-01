import { homedir } from "node:os";
import { extensionDataDir } from "../../shared/paths.js";
import { MODULE_INFO } from "../registry.js";
import { consoleSection } from "./section.js";
export default function consoleModule(pi, hub) {
    let registered = false;
    pi.on("session_start", async (_event, ctx) => {
        if (registered)
            return;
        registered = true;
        const agentDir = ctx.agentDir;
        const dataDir = extensionDataDir(agentDir);
        const home = homedir();
        const remoteWords = (word) => async () => {
            const remote = await import("../remote/index.js");
            return remote.remoteCommand(remote.remoteService(hub, dataDir), [word]);
        };
        const remote = { status: remoteWords("status"), on: remoteWords("on"), off: remoteWords("off") };
        hub.register(consoleSection({
            agentDir,
            dataDir,
            home,
            moduleInfo: () => MODULE_INFO,
            remote: () => remote,
            exportSetup: async (o) => (await import("./bundle.js")).exportSetup({ agentDir, home, withCredentials: o.withCredentials }),
            importSetup: async (data, o) => (await import("./bundle.js")).importSetup(data, { agentDir, home, dryRun: o.dryRun, withCredentials: o.withCredentials }),
        }));
    });
}
