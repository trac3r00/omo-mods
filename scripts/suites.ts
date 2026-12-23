import { spawnSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { delimiter, join } from "node:path";

/** Many tests start real programs, which a busy computer slows past Bun's 5 s default; this limit is only there to end a hang. */
export const BUN_TEST = ["test", "--timeout", "30000"] as const;

/** Skill suites use node:test, which Bun cannot run; Bun-managed shells may put a `node` shim for Bun first on PATH. */
export function nodeBinary(): string {
	for (const dir of (process.env.PATH ?? "").split(delimiter)) {
		const candidate = join(dir, process.platform === "win32" ? "node.exe" : "node");
		if (dir && existsSync(candidate) && spawnSync(candidate, ["-p", "typeof Bun"], { encoding: "utf8", timeout: 5_000 }).stdout.trim() === "undefined") return candidate;
	}
	return "node";
}

export function skillTestFiles(root: string): string[] {
	return readdirSync(join(root, "skills"))
		.map((skill) => join("skills", skill, "test"))
		.filter((dir) => existsSync(join(root, dir)))
		.flatMap((dir) => readdirSync(join(root, dir)).filter((file) => file.endsWith(".test.mjs")).map((file) => join(dir, file)));
}
