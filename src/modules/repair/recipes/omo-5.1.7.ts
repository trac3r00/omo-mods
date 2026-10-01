// Senpi-derived repair data; see ../THIRD_PARTY_NOTICES.md and ./PROVENANCE.md.
import type { RepairRecipe } from "../types.ts";
import { recipe as release516 } from "./2026.9.30.ts";

// 5.1.7 retains the exact engine/AI/TUI build; only the plugin preimage changed.
export const recipe = {
	...release516,
	omoVersion: "5.1.7",
	files: release516.files.map((file) => file.path === "plugin/extensions/omo-task.js" ? {
		path: file.path,
		beforeSha256: "3698964116d627202f0f7bcfb754bea791fb723ecadc74ce7079cf5fda2c43e2",
		afterSha256: "4972565b4267b3690f410abca39ef15cf456e38633220a85899f6222c5a18a65",
		edits: file.edits,
	} : file),
} as const satisfies RepairRecipe;
