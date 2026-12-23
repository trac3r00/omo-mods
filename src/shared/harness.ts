import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { commandOnPath, extensionPackageRoot } from "./paths.ts";
import { isRecord } from "./data.ts";

export function patchTargets(input: unknown, cwd: string) {
	if (!isRecord(input)) return [];
	const patch = [input.input, input.patch].find((value): value is string => typeof value === "string") ?? "";
	return patch.split(/^\*\*\* (?:Add|Update) File: /m).slice(1).flatMap(part => {
		const [path = "", ...body] = part.split("\n");
		const move = /^\*\*\* Move to: (.+)/.exec(body[0] ?? "")?.[1];
		return (move ? [path, move] : [path]).map(name => ({ path: resolve(cwd, name.trim()), body }));
	});
}

export interface HarnessTerm { readonly said: readonly string[]; readonly ko: string; readonly en: string; readonly means: string; readonly path?: string }
export interface Harness { readonly present: boolean; readonly goals: readonly string[]; readonly avoid: readonly string[]; readonly rules: readonly unknown[]; readonly terms: readonly HarnessTerm[]; readonly maxLines: number }
export interface DirectionFinding { readonly path: string; readonly number: number; readonly id: string; readonly level: "block" | "warn"; readonly text: string }
export interface HarnessCore {
	readonly CONFIG_FILE: string;
	readonly EMPTY_HARNESS: Harness;
	loadHarness(root: string): Harness;
	directionFindings(path: string, lines: readonly { number: number; text: string }[], harness: Harness, stage: "edit" | "diff"): DirectionFinding[];
	describeDirection(finding: DirectionFinding): string;
	removedExports(before: string, after: string): string[];
	baseHarnessAt(folder: string): Harness;
	withBaseRules(now: Harness, before: Harness): Harness;
}

export const harnessScript = (): string => join(extensionPackageRoot(), "skills/max-build/scripts/harness.mjs");

/**
 * A shell command that checks the current folder with `node`, or with OmO's own runtime on a computer without it. It
 * starts beside the script: `node` can be a link to Bun, which would load the project's bunfig.toml.
 */
export function harnessCommand(command: string): string {
	const script = harnessScript();
	const runtime = commandOnPath("node") ? "node" : `BUN_BE_BUN=1 "${process.execPath}"`;
	return `(cd "${dirname(script)}" && ${runtime} "${script}" ${command} --project "$OLDPWD")`;
}

export async function loadHarnessCore(): Promise<HarnessCore> {
	const load = (file: string) => import(pathToFileURL(join(extensionPackageRoot(), "skills/max-build/scripts", file)).href);
	return { ...(await load("harness-core.mjs")), ...(await load("harness-repo.mjs")) } as HarnessCore;
}
