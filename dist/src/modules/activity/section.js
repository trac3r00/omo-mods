import { join } from "node:path";
import { collectActivity } from "./collect.js";
import { Herdr, ManagedPane } from "../../shared/herdr.js";
import { activityPaneSpec } from "./pane.js";
export function activityPaneStatePath(dataDir) {
    return join(dataDir, "activity", "pane.json");
}
export function activitySection(dataDir) {
    return {
        id: "activity",
        title: "Activity",
        state: () => collectActivity(),
        async action(name) {
            if (name !== "pane")
                throw new Error(`unknown action ${name}`);
            const result = await new ManagedPane(new Herdr(), activityPaneStatePath(dataDir())).ensure(activityPaneSpec());
            return { state: await collectActivity(), ...result };
        },
    };
}
