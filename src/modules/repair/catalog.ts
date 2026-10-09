import type { RepairRecipe } from "./types.ts";
import { recipe as release5124 } from "./recipes/2026.10.10-6.ts";
import { recipe as release5128 } from "./recipes/2026.10.10-10.ts";

// Keep the newest two reviewed OmO releases: the current one and the previous one as the port base.
export const RECIPES: readonly RepairRecipe[] = [release5124, release5128];
