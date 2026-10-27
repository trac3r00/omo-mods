import type { RepairRecipe } from "./types.ts";
import { recipe as release5124 } from "./recipes/2026.10.10-6.ts";
import { recipe as release5128 } from "./recipes/2026.10.10-10.ts";
import { recipe as accountManagement5145 } from "./recipes/2026.10.23-1.ts";

// Full routing keeps its two reviewed releases; scoped native mods have independent coverage.
export const RECIPES: readonly RepairRecipe[] = [release5124, release5128, accountManagement5145];
export const ACCOUNT_ROUTING_RECIPES: readonly RepairRecipe[] = RECIPES.filter((recipe) => recipe.scope === "account-routing");
