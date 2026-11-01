import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

export function tree(root: string): Record<string, string> {
	if (!existsSync(root)) return {};
	return Object.fromEntries(readdirSync(root, { recursive: true, withFileTypes: true })
		.filter((entry) => entry.isFile()).map((entry) => {
			const path = join(entry.parentPath, entry.name);
			return [path.slice(root.length), readFileSync(path).toString("base64")];
		}));
}
