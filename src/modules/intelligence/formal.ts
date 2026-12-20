import { execFile } from "node:child_process";
import { readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, relative, resolve } from "node:path";
import { stripVTControlCharacters } from "node:util";
import { isRecord } from "../../shared/data.ts";

export const MANIFEST = "formal/models.json";
export type Models = ReadonlyMap<string, readonly string[]>;

function projectPath(value: unknown): value is string {
	return typeof value === "string" && /^[\w@.-]+(?:\/[\w@.-]+)*$/u.test(value)
		&& value.split("/").every((part) => part !== ".." && part !== ".");
}

export function loadModels(root: string): Models {
	const value: unknown = JSON.parse(readFileSync(join(root, MANIFEST), "utf8"));
	if (!isRecord(value) || !Object.keys(value).length) throw new Error(`Expected model mappings in ${MANIFEST}`);
	const models = new Map<string, readonly string[]>();
	for (const [model, sources] of Object.entries(value)) {
		if (!projectPath(model) || !model.endsWith(".tla.ts") || !Array.isArray(sources) || !sources.length || !sources.every(projectPath)) {
			throw new Error(`Expected relative *.tla.ts paths mapped to nonempty source lists in ${MANIFEST}`);
		}
		models.set(model, sources);
	}
	return models;
}

export function selectedModels(models: Models, changed?: readonly string[]): string[] {
	const edits = new Set(changed);
	if (!changed || edits.has(MANIFEST)) return [...models.keys()];
	return [...models].filter(([model, sources]) => edits.has(model) || sources.some((file) => edits.has(file))).map(([model]) => model);
}

export interface CheckOptions {
	readonly root: string;
	readonly signal?: AbortSignal;
	readonly timeoutMs?: number;
	readonly binary?: string;
}

export type CheckResult = {
	readonly status: "bounded" | "violation" | "inconclusive";
	readonly detail: string;
};

function verdict(code: number | string | undefined, output: string): CheckResult {
	const skipped = /^tla-ts (?:calls no |checks \d+ of the ).+$/m.exec(output);
	if (code === 0 && skipped) return { status: "inconclusive", detail: skipped[0].slice(0, 600) };
	const summary = /^\d+ states? generated, [1-9]\d* distinct states? found, 0 states? left on queue\.$/m.exec(output);
	if (code === 0 && summary && output.includes("Model checking completed. No error has been found.")) {
		return { status: "bounded", detail: summary[0] };
	}
	const trace = output.indexOf("Error:");
	if (typeof code === "number" && code >= 10 && code <= 14 && trace >= 0 && /^State 1:/m.test(output)) {
		return { status: "violation", detail: output.slice(trace, trace + 4000) };
	}
	return { status: "inconclusive", detail: `exit ${code ?? "unknown"}; ${output.slice(0, 600) || "no completion evidence"}` };
}

/** Run a trusted, finite model only. Never install, invoke a shell or execute a project-selected command. */
export async function checkModel(model: string, options: CheckOptions): Promise<CheckResult> {
	const { root, signal, timeoutMs = 30_000, binary = process.env.OMO_TLA_BIN } = options;
	const home = join(homedir(), ".omo", "tools", "tla-0.0.22");
	const file = resolve(root, model);
	if (!projectPath(model) || !model.endsWith(".tla.ts") || !projectPath(relative(realpathSync(root), realpathSync(file)))) {
		throw new Error("Model must be a project-local .tla.ts file");
	}
	if (binary !== undefined && !isAbsolute(binary)) throw new Error("OMO_TLA_BIN must be an absolute executable path");
	const args = ["-noGenerateSpecTE", file];
	if (!binary) args.unshift(join(home, "tla/dist/cli.js"));
	const env = {
		PATH: process.env.PATH, HOME: homedir(), TMPDIR: process.env.TMPDIR,
		...(binary ? {} : { NODE_PATH: home }),
	};
	return new Promise((done) => {
		execFile(binary ?? join(home, "node"), args, {
			cwd: root, env, signal, timeout: timeoutMs, killSignal: "SIGKILL", maxBuffer: 256 * 1024, encoding: "utf8",
		}, (error, stdout, stderr) => {
			if (error?.code === "ENOENT") {
				done({ status: "inconclusive", detail: "tla missing; set OMO_TLA_BIN to an absolute tla executable" });
			} else if (error?.killed || signal?.aborted) {
				done({ status: "inconclusive", detail: signal?.aborted ? "cancelled" : "checker timed out or exceeded its output limit" });
			} else {
				done(verdict(error ? error.code : 0, stripVTControlCharacters(`${stdout}\n${stderr}`).trim()));
			}
		});
	});
}
