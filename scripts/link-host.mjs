#!/usr/bin/env node
// Links the locally installed OmO runtime (omo-ai -> @code-yeongyu/senpi) into
// ./.host so typechecking and the pool integration test run against the exact
// engine this extension will be loaded into. Nothing here is published.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { linkHostDeps } from "./host-deps.mjs";
import { cachedStandaloneRoot, standaloneRelease } from "./standalone-engine.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const hostDir = join(root, ".host");

function isOmoAi(dir) {
	try {
		return JSON.parse(readFileSync(join(dir, "package.json"), "utf8")).name === "omo-ai";
	} catch {
		return false;
	}
}

function findOmoRoot() {
	if (process.env.OMO_AI_ROOT) return process.env.OMO_AI_ROOT;
	const release = standaloneRelease();
	if (release) {
		console.log(`standalone OmO ${release.version}: engine senpi ${release.engine}, kept in .host/standalone`);
		return cachedStandaloneRoot(release, hostDir);
	}
	const candidates = [];
	const bin = execFileSync("sh", ["-c", "command -v omo || true"], { encoding: "utf8" }).trim();
	// npm links bin/omo.js at <omo-ai>/bin/omo.js; bun installs a shell shim instead, so also
	// look where bun and npm keep global packages.
	if (bin) candidates.push(dirname(dirname(realpathSync(bin))));
	candidates.push(join(process.env.BUN_INSTALL ?? join(homedir(), ".bun"), "install", "global", "node_modules", "omo-ai"));
	try {
		candidates.push(join(execFileSync("npm", ["root", "-g"], { encoding: "utf8" }).trim(), "omo-ai"));
	} catch {
		// npm absent: the bun location above is the remaining candidate.
	}
	const found = candidates.find(isOmoAi);
	if (!found) throw new Error(`omo-ai not found (tried ${candidates.join(", ")}); set OMO_AI_ROOT to the omo-ai package directory`);
	return found;
}

const omoRoot = findOmoRoot();
const senpi = [join(omoRoot, "node_modules", "@code-yeongyu", "senpi"), join(dirname(omoRoot), "@code-yeongyu", "senpi")].find((dir) =>
	existsSync(join(dir, "dist", "index.d.ts")),
);
if (!senpi) throw new Error(`senpi not found nested in or hoisted beside ${omoRoot}`);

mkdirSync(hostDir, { recursive: true });
const link = join(hostDir, "senpi");
rmSync(link, { force: true });
symlinkSync(senpi, link);
console.log(`${link} -> ${senpi}`);
const missing = linkHostDeps(realpathSync(senpi), hostDir);
if (missing.length) throw new Error(`the engine's dependencies were not found: ${missing.join(", ")}`);
