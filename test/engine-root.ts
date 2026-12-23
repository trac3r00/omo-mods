import { existsSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { omoAiRootFrom } from "../src/shared/paths.ts";

/** Every test loads the engine .host links to, not whichever OmO happens to be installed. */
const linked = join(import.meta.dir, "../.host/senpi/package.json");
const root = existsSync(linked) ? omoAiRootFrom(realpathSync(linked)) : undefined;
if (root) process.env.OMO_AI_ROOT ??= root;
