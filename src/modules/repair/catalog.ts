import type { RepairRecipe } from "./types.ts";
import { recipe as release5124 } from "./recipes/2026.10.10-6.ts";
import { recipe as release5128 } from "./recipes/2026.10.10-10.ts";
import { recipe as release5151 } from "./recipes/2026.10.27-1.ts";
import { recipe as accountManagement5145 } from "./recipes/2026.10.23-1.ts";
import { recipe as accountManagement5190 } from "./recipes/2026.11.30-3.ts";
import { recipe as accountManagement51101 } from "./recipes/2026.12.6.ts";
import { recipe as accountManagement51106 } from "./recipes/2026.12.9.ts";

// Each full-routing recipe includes every reviewed account fix for its exact runtime.
export const RECIPES: readonly RepairRecipe[] = [release5124, release5128, accountManagement5145, release5151, accountManagement5190, accountManagement51101, accountManagement51106];
export const ACCOUNT_ROUTING_RECIPES: readonly RepairRecipe[] = RECIPES.filter((recipe) => recipe.scope === "account-routing");
