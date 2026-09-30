import { join } from "node:path";
import type { PaneSize } from "../../shared/herdr.ts";
import { extensionPackageRoot, resolveAgentDir } from "../../shared/paths.ts";

export function activityPaneSpec(ownerPane = process.env.HERDR_PANE_ID, agentDir = resolveAgentDir()): { title: string; command: string[]; size: PaneSize } {
	return { title: "OmO Activity", command: [process.execPath, join(extensionPackageRoot(), "bin", "omo-extension.ts"), "activity", "--watch", ...(ownerPane ? ["--owner", ownerPane] : []), "--agent-dir", agentDir], size: "side" };
}
