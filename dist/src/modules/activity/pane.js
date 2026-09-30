import { join } from "node:path";
import { extensionPackageRoot, resolveAgentDir } from "../../shared/paths.js";
export function activityPaneSpec(ownerPane = process.env.HERDR_PANE_ID, agentDir = resolveAgentDir()) {
    return { title: "OmO Activity", command: [process.execPath, join(extensionPackageRoot(), "bin", "omo-extension.ts"), "activity", "--watch", ...(ownerPane ? ["--owner", ownerPane] : []), "--agent-dir", agentDir], size: "side" };
}
