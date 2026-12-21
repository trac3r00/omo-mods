import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { extensionPackageRoot } from "../../shared/paths.ts";

interface RunnerPolicy {
	readonly runnerArgs: readonly string[];
	readonly runnerScope: string;
	readonly runnerInstructions: string;
	readonly runnerSetup: string;
	readonly runnerCheck: string;
}

export function runnerPolicy(): Promise<RunnerPolicy> {
	const file = join(extensionPackageRoot(), "skills", "orchestrations", "scripts", "runner-policy.mjs");
	return import(pathToFileURL(file).href);
}

export async function describeRunnerPolicy(): Promise<string> {
	const { runnerScope, runnerInstructions } = await runnerPolicy();
	return `runner: ${runnerScope.split(",").join(" -> ")}\n${runnerInstructions}`;
}
