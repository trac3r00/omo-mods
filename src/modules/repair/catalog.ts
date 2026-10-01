import type { RepairRecipe } from "./types.ts";
import { recipe as beta88 } from "./recipes/2026.9.23-5.ts";
import { recipe as beta90 } from "./recipes/2026.9.24-3.ts";
import { recipe as release500 } from "./recipes/2026.9.26.ts";
import { recipe as release501 } from "./recipes/2026.9.27.ts";
import { recipe as release510 } from "./recipes/2026.9.28-7.ts";
import { recipe as release514 } from "./recipes/2026.9.29-5.ts";
import { recipe as release515 } from "./recipes/omo-5.1.5.ts";
import { recipe as release516 } from "./recipes/2026.9.30.ts";
import { recipe as release517 } from "./recipes/omo-5.1.7.ts";

export const RECIPES: readonly RepairRecipe[] = [beta88, beta90, release500, release501, release510, release514, release515, release516, release517];
