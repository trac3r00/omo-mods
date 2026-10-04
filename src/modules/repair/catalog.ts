import type { RepairRecipe } from "./types.ts";
import { recipe as release5112 } from "./recipes/2026.10.2.ts";
import { recipe as release5116 } from "./recipes/2026.10.7.ts";

// Keep the newest two reviewed OmO releases: the current one and the previous one as the port base.
export const RECIPES: readonly RepairRecipe[] = [release5112, release5116];
