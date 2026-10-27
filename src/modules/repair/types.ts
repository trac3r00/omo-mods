/** Exact, reviewed installation bytes. No version ranges or marker heuristics. */
export type RepairFile = {
	path: string;
	beforeSha256: string | null;
	afterSha256: string;
	edits: readonly { before: string; after: string }[];
	content?: string;
	/** Earlier reviewed postimages, each with the bounded edits that bring it to `afterSha256`. */
	superseded?: readonly { afterSha256: string; edits: readonly { before: string; after: string }[] }[];
};

export type RepairRecipe = {
	/** Coverage, independent of whether this recipe's files are patched. */
	scope: "account-routing" | "account-management";
	engineVersion: string;
	aiVersion: string;
	/** Required when any path starts with `plugin/`: those files belong to the omo-ai package owning the engine. */
	omoVersion?: string;
	/** Required when any path targets `node_modules/@earendil-works/pi-tui/`. */
	tuiVersion?: string;
	files: readonly RepairFile[];
};
