/** Shows Claude the leftovers one edit added, using the same checker as the max-build skill. */
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { isRecord, type Json, text } from "./json.ts";

interface Finding {
	accepted?: string;
}

interface Checker {
	CONFIG_FILE: string;
	addedLines(before: string, after: string): unknown[];
	advisories(path: string, lines: unknown[], project?: unknown): Finding[];
	findings(path: string, lines: unknown[], project?: unknown): Finding[];
	loadProject(root: string): unknown;
	describe(finding: Finding): string;
}

const MAX_BYTES = 1_000_000;
const CHECKER = new URL("../skills/max-build/scripts/slop-core.mjs", import.meta.url);

export function projectRoot(file: string, config: string, fallback: string): string {
	for (let dir = dirname(file); ; dir = dirname(dir)) {
		if (existsSync(join(dir, config)) || existsSync(join(dir, ".git"))) return dir;
		if (dirname(dir) === dir) return fallback;
	}
}

export async function onEdited(input: Json, env = process.env): Promise<Json> {
	if (env.CLAUDE_PLUGIN_OPTION_SLOP_GATE === "false") return {};
	const target = isRecord(input.tool_input) ? text(input.tool_input.file_path) : undefined;
	const response = isRecord(input.tool_response) ? input.tool_response : {};
	if (!target) return {};
	const file = resolve(text(input.cwd) ?? process.cwd(), target);
	const info = statSync(file, { throwIfNoEntry: false });
	if (!info?.isFile() || info.size > MAX_BYTES) return {};
	const body = readFileSync(file);
	if (body.includes(0)) return {};
	const before = text(response.originalFile) ?? "";
	const checker = (await import(CHECKER.href)) as Checker;
	const root = projectRoot(file, checker.CONFIG_FILE, text(input.cwd) ?? dirname(file));
	const after = body.toString("utf8");
	const added = checker.addedLines(before, after);
	const path = relative(root, file).replaceAll("\\", "/");
	const project = checker.loadProject(root);
	const found = checker.findings(path, added, project).filter((finding) => !finding.accepted);
	const notes = checker.advisories(path, added, project).map((item) => `Review: ${checker.describe(item)}`);
	if (/\.[cm]?[jt]sx?$/.test(path) && before) {
		const core = await import(new URL("harness-core.mjs", CHECKER).href) as { removedExports(a: string, b: string): string[] };
		const removed = core.removedExports(before, after);
		if (removed.length) notes.push(`${path} no longer exports ${removed.join(", ")}. Check all callers before finishing.`);
	}
	if (found.length) notes.unshift(
		`claude-mods: ${found.length} line${found.length === 1 ? "" : "s"} this edit added to ${path} need a change. Fix the cause, not the wording. A line the user asked for stays, with \`slop-ok: user asked\` on it:`,
		...found.map((finding) => `- ${checker.describe(finding)}`),
	);
	if (!notes.length) return {};
	const note = notes.join("\n");
	return { hookSpecificOutput: { hookEventName: "PostToolUse", additionalContext: note } };
}
