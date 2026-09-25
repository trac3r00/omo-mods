import { join } from "node:path";
import type { PaneSize } from "../../shared/herdr.ts";
import { extensionPackageRoot } from "../../shared/paths.ts";

export function activityPaneSpec(): { title: string; command: string[]; size: PaneSize } {
	return { title: "OmO Activity", command: [process.execPath, join(extensionPackageRoot(), "bin", "omo-extension.ts"), "activity", "--watch"], size: "side" };
}
