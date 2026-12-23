import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { resolveOmoHome, standaloneInstall } from "../src/shared/paths.ts";
import { npmCommand } from "../src/shared/shell.ts";
import { compareVersions, newestVersion } from "./omo-versions.mjs";

const ENGINE = "@code-yeongyu/senpi";

export interface StandaloneRelease { readonly version: string; readonly engine: string; readonly files: string }

export function parseOmoVersion(text: string): { version: string; engine: string } | undefined {
	const match = /^omo (\S+) \(engine: senpi ([^;)\s]+)/m.exec(text);
	return match?.[1] && match[2] ? { version: match[1], engine: match[2] } : undefined;
}

/** The standalone OmO this computer runs; undefined when `omo` is an npm or Bun package. */
export function standaloneRelease(): StandaloneRelease | undefined {
	const install = standaloneInstall();
	if (!install) return undefined;
	const text = execFileSync(install.command, ["--version"], { encoding: "utf8", timeout: 30_000 });
	const found = parseOmoVersion(text);
	if (!found) throw new Error(`${install.command} --version did not name its engine: ${text.trim()}`);
	return { ...found, files: join(resolveOmoHome(), "binary-runtime", found.version) };
}

/** Says so when the tests ran on another engine than the one `omo` starts. */
export function linkedEngineNote(linked: string, running: () => StandaloneRelease | undefined = standaloneRelease): string | undefined {
	try {
		const { version } = JSON.parse(readFileSync(join(linked, "package.json"), "utf8")) as { version?: string };
		const release = running();
		return release && release.engine !== version ? `tested on engine ${version}, but omo ${release.version} runs ${release.engine}; run npm run link-host` : undefined;
	} catch (error) {
		return `could not compare the tested engine with the one omo runs: ${error instanceof Error ? error.message : String(error)}`;
	}
}

/** Which build a compat run checks: the standalone one when it is asked for, or when npm has nothing newer. */
export function chooseCandidate(target: string, distTags: Readonly<Record<string, string>>, standalone?: StandaloneRelease): { version: string; standalone?: StandaloneRelease } {
	const newest = newestVersion(distTags);
	const version = target !== "latest" ? target : standalone && (!newest || compareVersions(standalone.version, newest) >= 0) ? standalone.version : newest;
	if (!version) throw new Error("omo-ai has no dist-tags");
	return standalone?.version === version ? { version, standalone } : { version };
}

/**
 * A standalone OmO has no engine package on disk and may never reach npm as omo-ai, but its engine does. This fills
 * `folder` like an omo-ai package of that release and returns the engine folder. No package scripts run.
 */
export function installStandaloneEngine(release: StandaloneRelease, folder: string, env: NodeJS.ProcessEnv = process.env): string {
	mkdirSync(folder, { recursive: true });
	const omoRoot = realpathSync(folder);
	writeFileSync(join(omoRoot, "package.json"), `${JSON.stringify({ name: "omo-ai", version: release.version, private: true })}\n`);
	const [npm, ...args] = npmCommand(["i", "--prefix", omoRoot, `${ENGINE}@${release.engine}`, "--save-exact", "--ignore-scripts", "--omit=optional", "--no-audit", "--no-fund"]);
	execFileSync(npm, args, { cwd: omoRoot, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
	cpSync(join(release.files, "plugin"), join(omoRoot, "plugin"), { recursive: true });
	return join(omoRoot, "node_modules", ...ENGINE.split("/"));
}

/** The engine kept under .host/standalone, a folder only this function writes; downloads of other releases are removed. */
export function cachedStandaloneRoot(release: StandaloneRelease, hostDir: string, install: typeof installStandaloneEngine = installStandaloneEngine): string {
	const cache = join(hostDir, "standalone");
	const folder = join(cache, release.version);
	const omoRoot = join("node_modules", "omo-ai");
	if (!existsSync(folder)) {
		const partial = `${folder}.partial`;
		rmSync(partial, { recursive: true, force: true });
		install(release, join(partial, omoRoot));
		renameSync(partial, folder);
	}
	for (const name of readdirSync(cache)) if (name !== release.version) rmSync(join(cache, name), { recursive: true, force: true });
	return join(folder, omoRoot);
}
