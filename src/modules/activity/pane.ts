import { join } from "node:path";
import { ownPaneId, type PaneSize } from "../../shared/herdr.ts";
import { extensionPackageRoot, resolveAgentDir, scriptCommand } from "../../shared/paths.ts";

export function activityPaneSpec(ownerPane = ownPaneId(), agentDir = resolveAgentDir()): { title: string; command: string[]; size: PaneSize } {
	return { title: "OmO Activity", command: scriptCommand(join(extensionPackageRoot(), "bin", "omo-mods.ts"), "activity", "--watch", ...(ownerPane ? ["--owner", ownerPane] : []), "--agent-dir", agentDir), size: "side" };
}
