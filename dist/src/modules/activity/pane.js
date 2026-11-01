import { join } from "node:path";
import { ownPaneId } from "../../shared/herdr.js";
import { extensionPackageRoot, resolveAgentDir } from "../../shared/paths.js";
export function activityPaneSpec(ownerPane = ownPaneId(), agentDir = resolveAgentDir()) {
    return { title: "OmO Activity", command: [process.execPath, join(extensionPackageRoot(), "bin", "omo-mods.ts"), "activity", "--watch", ...(ownerPane ? ["--owner", ownerPane] : []), "--agent-dir", agentDir], size: "side" };
}
