import { join } from "node:path";
import type { HubSection } from "../../hub/hub.ts";
import { collectActivity } from "./collect.ts";
import { Herdr, ManagedPane } from "../../shared/herdr.ts";
import { activityPaneSpec } from "./pane.ts";

export function activityPaneStatePath(dataDir: string): string {
	return join(dataDir, "activity", "pane.json");
}

export function activitySection(dataDir: () => string): HubSection {
	return {
		id: "activity",
		title: "Activity",
		state: () => collectActivity(),
		async action(name) {
			if (name !== "pane") throw new Error(`unknown action ${name}`);
			const result = await new ManagedPane(new Herdr(), activityPaneStatePath(dataDir())).ensure(activityPaneSpec());
			return { state: await collectActivity(), ...result };
		},
	};
}
