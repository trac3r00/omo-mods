import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { extensionPackageRoot } from "./paths.ts";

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

export async function loadHarnessCore(): Promise<HarnessCore> {
	const load = (file: string) => import(pathToFileURL(join(extensionPackageRoot(), "skills/max-build/scripts", file)).href);
	return { ...(await load("harness-core.mjs")), ...(await load("harness-repo.mjs")) } as HarnessCore;
}
