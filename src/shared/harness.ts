import { execFile } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { commandOnPath, extensionPackageRoot } from "./paths.ts";
import { isRecord } from "./data.ts";

export function patchTargets(input: unknown, cwd: string) {
	if (!isRecord(input)) return [];
	const patch = [input.input, input.patch].find((value): value is string => typeof value === "string") ?? "";
	return patch.split(/^\*\*\* (?:Add|Update|Delete) File: /m).slice(1).flatMap(part => {
		const [path = "", ...body] = part.split("\n");
		const move = /^\*\*\* Move to: (.+)/.exec(body[0] ?? "")?.[1];
		return (move ? [path, move] : [path]).map(name => ({ path: resolve(cwd, name.trim()), from: resolve(cwd, path.trim()), body }));
	});
}

export interface HarnessTerm { readonly said: readonly string[]; readonly ko: string; readonly en: string; readonly means: string; readonly path?: string }
export interface Harness { readonly present: boolean; readonly goals: readonly string[]; readonly avoid: readonly string[]; readonly rules: readonly unknown[]; readonly terms: readonly HarnessTerm[]; readonly maxLines: number }
export interface DirectionFinding { readonly path: string; readonly number: number; readonly id: string; readonly level: "block" | "warn"; readonly text: string }
export interface HarnessCore {
	readonly CONFIG_FILE: string;
	readonly EMPTY_HARNESS: Harness;
	isCode(path: string): boolean;
	isTest(path: string): boolean;
	loadHarness(root: string): Harness;
	directionFindings(path: string, lines: readonly { number: number; text: string }[], harness: Harness, stage: "edit" | "diff"): DirectionFinding[];
	describeDirection(finding: DirectionFinding): string;
	removedExports(before: string, after: string): string[];
	baseHarnessAt(folder: string): Harness;
	withBaseRules(now: Harness, before: Harness): Harness;
}

export const harnessScript = (): string => join(extensionPackageRoot(), "skills/max-build/scripts/harness.mjs");

export interface CheckResult { readonly code: number; readonly stdout: string; readonly stderr: string }
export interface CheckOptions { readonly timeoutMs?: number; readonly signal?: AbortSignal }
export type RunCheck = (args: readonly string[], cwd: string, options?: CheckOptions) => Promise<CheckResult>;
const CHECK_TIMEOUT_MS = 30_000;

/**
 * Runs on OmO's own runtime: a standalone OmO needs no node, and acts as plain Bun when BUN_BE_BUN is set. It starts
 * in the script's folder because Bun reads bunfig.toml and .env from where it starts, and the project owns those.
 */
export const runCheck: RunCheck = ([command = "", ...args], cwd, { timeoutMs = CHECK_TIMEOUT_MS, signal } = {}) => new Promise((done) => {
	execFile(process.execPath, [harnessScript(), command, "--project", cwd, ...args], { cwd: dirname(harnessScript()), env: { ...process.env, BUN_BE_BUN: "1" }, timeout: timeoutMs, signal, maxBuffer: 16 * 1024 * 1024 }, (error, stdout, stderr) => {
		const code = error ? (typeof error.code === "number" ? error.code : 2) : 0;
		done({ code, stdout, stderr: stderr || (code === 2 && error ? error.message : "") });
	});
});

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
