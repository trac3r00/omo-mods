import { join } from "node:path";
import { extensionPackageRoot } from "../../shared/paths.js";
export function activityPaneSpec() {
    return { title: "OmO Activity", command: [process.execPath, join(extensionPackageRoot(), "bin", "omo-extension.ts"), "activity", "--watch"], size: "side" };
}
