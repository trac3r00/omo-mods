import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { isRecord, type Json, text } from "./json.ts";
import { publishChecks } from "./publish.ts";
import { projectRoot } from "./slop.ts";
import { detectTx } from "./tx.ts";

const scripts = new URL("../skills/max-build/scripts/", import.meta.url);
interface RuleHit { level: string; id: string; number: number; why: string; instead: string }
interface Core {
	loadHarness(root: string): unknown;
	baseHarnessAt(root: string): unknown;
	withBaseRules(now: unknown, base: unknown): unknown;
	addedLines(before: string, after: string): unknown[];
	directionFindings(path: string, lines: unknown[], rules: unknown, stage: "edit"): RuleHit[];
}

function deny(permissionDecisionReason: string): Json {
	return { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason } };
}

function publish(command: string, cwd: string): Json {
	const script = fileURLToPath(new URL("harness.mjs", scripts));
	const deadline = Date.now() + 10_000;
	for (const { folder, state } of publishChecks(command, cwd)) {
		const remaining = deadline - Date.now();
		if (remaining <= 0) return deny("Direction check timed out. Check each publication separately.");
		const check = spawnSync(process.execPath, [script, "direction", "--project", folder, ...state], {
			cwd: dirname(script), encoding: "utf8", timeout: remaining, killSignal: "SIGKILL",
		});
		if (check.status === 0 && /^direction\b/m.test(check.stdout)) continue;
		const root = projectRoot(join(folder, "x"), ".harness.json", folder);
		if (check.status === 1 || existsSync(join(root, ".harness.json")) || check.stderr?.includes(".harness.json") || check.error) {
			return deny(`Cannot publish: ${check.stderr?.trim().slice(0, 1500) || "direction check unavailable"}`);
		}
	}
	return {};
}

export async function beforeTool(input: Json): Promise<Json> {
	const args = input.tool_input;
	if (!isRecord(args)) return {};
	const cwd = text(input.cwd) ?? process.cwd();
	if (typeof args.command === "string") return publish(args.command, cwd);
	if (typeof args.file_path !== "string") return {};
	const file = resolve(cwd, args.file_path);
	const root = projectRoot(file, ".harness.json", cwd);
	if (!existsSync(join(root, ".harness.json")) && !existsSync(join(root, ".git"))) return {};
	const load = (name: string) => import(new URL(name, scripts).href);
	const core = Object.assign({}, ...await Promise.all(["harness-core.mjs", "harness-repo.mjs", "slop-core.mjs"].map(load))) as Core;
	const rules = core.withBaseRules(core.loadHarness(root), core.baseHarnessAt(root));
	const info = statSync(file, { throwIfNoEntry: false });
	if (info && (!info.isFile() || info.size > 1_000_000)) return {};
	const before = info ? readFileSync(file, "utf8") : "";
	const old = text(args.old_string);
	const replacement = text(args.new_string);
	let after = text(args.content);
	if (old !== undefined && replacement !== undefined) {
		after = args.replace_all ? before.replaceAll(old, () => replacement) : before.replace(old, () => replacement);
	}
	if (after === undefined) return {};
	const path = relative(root, file).replaceAll("\\", "/");
	const hits = core.directionFindings(path, core.addedLines(before, after), rules, "edit");
	if (!hits.length) return {};
	const note = (hit: RuleHit) => `${path}:${hit.number} ${hit.id}: ${hit.why} Instead: ${hit.instead}`;
	const blocking = hits.filter((hit) => hit.level === "block");
	if (blocking.length) return deny(blocking.slice(0, 10).map(note).join("\n"));
	return { hookSpecificOutput: { hookEventName: "PreToolUse", additionalContext: hits.slice(0, 10).map(note).join("\n") } };
}

export function promptContext(input: Json): Json {
	if (!detectTx(text(input.prompt) ?? "")) return {};
	return { hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext:
		"TX: Follow explicit skill choices first. Otherwise select the matching mods skill: max-build for implementation, max-test for tests, max-qa for product QA, max-fast for performance. Respect questions and review-only scope. Verify on the real path, clean up only your own temporary files, and report evidence and gaps. TX grants no extra permissions." } };
}
