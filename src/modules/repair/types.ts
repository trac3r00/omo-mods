/** Exact, reviewed installation bytes. No version ranges or marker heuristics. */
export type RepairFile = {
	path: string;
	beforeSha256: string | null;
	afterSha256: string;
	edits: readonly { before: string; after: string }[];
	content?: string;
};

export type RepairRecipe = {
	engineVersion: string;
	aiVersion: string;
	files: readonly RepairFile[];
};
