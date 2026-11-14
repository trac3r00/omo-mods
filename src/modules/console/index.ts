import { homedir } from "node:os";
import type { ExtensionAPI } from "@code-yeongyu/senpi";
import type { Hub } from "../../hub/hub.ts";
import { extensionDataDir } from "../../shared/paths.ts";
import { MODULE_INFO } from "../registry.ts";
import { consoleSection } from "./section.ts";

export default function consoleModule(pi: ExtensionAPI, hub: Hub): void {
	let registered = false;
	pi.on("session_start", async (_event, ctx) => {
		if (registered) return;
		registered = true;
		const agentDir = ctx.agentDir;
		const dataDir = extensionDataDir(agentDir);
		const home = homedir();
		hub.register(
			consoleSection({
				agentDir,
				dataDir,
				home,
				moduleInfo: () => MODULE_INFO,
				exportSetup: async (o) => (await import("./bundle.ts")).exportSetup({ agentDir, home, withCredentials: o.withCredentials }),
				importSetup: async (data, o) => (await import("./bundle.ts")).importSetup(data, { agentDir, home, dryRun: o.dryRun, withCredentials: o.withCredentials }),
			}),
		);
	});
}
