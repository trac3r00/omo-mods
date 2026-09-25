#!/usr/bin/env node
// Links the locally installed OmO runtime (omo-ai -> @code-yeongyu/senpi) into
// ./.host so typechecking and the pool integration test run against the exact
// engine this extension will be loaded into. Nothing here is published.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const hostDir = join(root, ".host");

function findOmoRoot() {
	if (process.env.OMO_AI_ROOT) return process.env.OMO_AI_ROOT;
	const bin = execFileSync("sh", ["-c", "command -v omo"], { encoding: "utf8" }).trim();
	if (!bin) throw new Error("omo is not on PATH; set OMO_AI_ROOT to the omo-ai package directory");
	// bin/omo.js lives at <omo-ai>/bin/omo.js
	return dirname(dirname(realpathSync(bin)));
}

const omoRoot = findOmoRoot();
const senpi = join(omoRoot, "node_modules", "@code-yeongyu", "senpi");
if (!existsSync(join(senpi, "dist", "index.d.ts"))) throw new Error(`senpi not found under ${omoRoot}`);

mkdirSync(hostDir, { recursive: true });
const link = join(hostDir, "senpi");
rmSync(link, { force: true });
symlinkSync(senpi, link);
console.log(`${link} -> ${senpi}`);
