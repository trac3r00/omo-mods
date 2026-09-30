// Senpi-derived repair data; see ../THIRD_PARTY_NOTICES.md and ./PROVENANCE.md.
import type { RepairRecipe } from "../types.ts";
import { recipe as release514 } from "./2026.9.29-5.ts";

// 5.1.5 retains the exact engine/AI/TUI build; only the plugin preimage changed.
export const recipe = {
	...release514,
	omoVersion: "5.1.5",
	files: release514.files.map((file) => file.path === "plugin/extensions/omo-task.js" ? {
		path: file.path,
		beforeSha256: "3f860b12c25c26340db6959e8c9bee14a25d6498461e9316b841beaa07437249",
		afterSha256: "edc84c4eb8b3cef3b6609b272570dc884a39bc5edd18b0fd1a5643da7bbd0ae9",
		edits: file.edits.map((edit) => ({
			before: edit.before.replaceAll("db()", "Ib()").replaceAll("map(aF)", "map(SF)"),
			after: edit.after.replaceAll("db()", "Ib()").replaceAll("map(aF)", "map(SF)"),
		})),
	} : file),
} as const satisfies RepairRecipe;
