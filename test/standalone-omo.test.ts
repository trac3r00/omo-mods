import { expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { delimiter, dirname, join } from "node:path";
import { linkHostDeps } from "../scripts/host-deps.mjs";
import { cachedStandaloneRoot, chooseCandidate, installStandaloneEngine, linkedEngineNote, parseOmoVersion } from "../scripts/standalone-engine.ts";
import { engineVersions } from "../src/modules/guard/seams.ts";
import { standaloneInstall } from "../src/shared/paths.ts";
import { useTempDir } from "./tmp.ts";
import { linkFile, posixTest, windows } from "./platform.ts";

const OMO = windows ? "omo.exe" : "omo";
const temp = useTempDir("standalone-omo-");
const release = { version: "5.1.184", engine: "2026.12.22-7", files: "/fixture" };
const put = (path: string, text: string): string => {
	mkdirSync(dirname(path), { recursive: true });
	writeFileSync(path, text);
	return path;
};

test("the standalone build counts only when it is the omo that PATH starts", () => {
	const home = temp();
	const binPath = put(join(home, `bin/${OMO}`), "binary");
	chmodSync(binPath, 0o755);
	const receipt = (value: object): string => put(join(home, ".omo/install.json"), JSON.stringify(value));
	const env = { HOME: home, OMO_HOME: join(home, ".omo"), PATH: join(home, "bin") };
	expect(standaloneInstall(env)).toBeUndefined();
	receipt({ method: "standalone", version: "5.1.184", binPath });
	expect(standaloneInstall(env)).toEqual({ command: binPath, version: "5.1.184" });
	put(join(home, `notes/${OMO}`), "not executable");
	mkdirSync(join(home, `folder/${OMO}`), { recursive: true });
	expect(standaloneInstall({ ...env, PATH: [join(home, "folder"), ...(windows ? [] : [join(home, "notes")]), env.PATH].join(delimiter) })?.command).toBe(binPath);
	chmodSync(put(join(home, `npm/${OMO}`), "package shim"), 0o755);
	expect(standaloneInstall({ ...env, PATH: [join(home, "npm"), env.PATH].join(delimiter) })).toBeUndefined();
	mkdirSync(join(home, "linked"));
	if (linkFile(binPath, join(home, `linked/${OMO}`))) expect(standaloneInstall({ ...env, PATH: join(home, "linked") })?.version).toBe("5.1.184");
	receipt({ method: "npm", version: "5.1.184", binPath });
	expect(standaloneInstall(env)).toBeUndefined();
	put(join(home, ".omo/install.json"), "{");
	expect(standaloneInstall(env)).toBeUndefined();
});

test("on Windows the standalone build is omo.exe", () => {
	const home = temp();
	const binPath = put(join(home, "bin/omo.exe"), "binary");
	chmodSync(binPath, 0o755);
	put(join(home, ".omo/install.json"), JSON.stringify({ method: "standalone", version: "5.1.184", binPath }));
	const env = { OMO_HOME: join(home, ".omo"), PATH: join(home, "bin") };
	expect(standaloneInstall(env, "win32")).toEqual({ command: binPath, version: "5.1.184" });
	expect(standaloneInstall(env, "linux")).toBeUndefined();
});

test("a compat run checks the standalone build when npm has nothing as new", () => {
	const npm = { latest: "5.1.164", beta: "5.1.0" };
	expect(chooseCandidate("latest", npm, release)).toEqual({ version: "5.1.184", standalone: release });
	expect(chooseCandidate("5.1.184", {}, release)).toEqual({ version: "5.1.184", standalone: release });
	expect(chooseCandidate("5.1.164", {}, release)).toEqual({ version: "5.1.164" });
	expect(chooseCandidate("latest", npm)).toEqual({ version: "5.1.164" });
	expect(chooseCandidate("latest", { latest: "5.1.190" }, release)).toEqual({ version: "5.1.190" });
	expect(() => chooseCandidate("latest", {})).toThrow("no dist-tags");
});

posixTest("the engine is laid out as an omo-ai package, so version checks name the right release", () => {
	const home = temp();
	put(join(home, "runtime/plugin/skills/x/SKILL.md"), "skill");
	const npm = put(join(home, "bin/npm"), `#!/bin/sh
spec="$4"
dir="$3/node_modules/@code-yeongyu/senpi"
mkdir -p "$dir"
printf '{"version":"%s"}' "\${spec##*@}" > "$dir/package.json"
`);
	chmodSync(npm, 0o755);
	const omoRoot = join(home, "tree/node_modules/omo-ai");
	const engine = installStandaloneEngine({ ...release, files: join(home, "runtime") }, omoRoot, { ...process.env, PATH: `${join(home, "bin")}:/usr/bin:/bin` });
	expect(engineVersions(engine)).toEqual({ senpi: "2026.12.22-7", omo: "5.1.184" });
	expect(existsSync(join(omoRoot, "plugin/skills/x/SKILL.md"))).toBe(true);
	expect(linkedEngineNote(engine, () => release)).toBeUndefined();
	expect(linkedEngineNote(engine, () => ({ ...release, engine: "2026.12.23-1" }))).toContain("npm run link-host");
	expect(linkedEngineNote(engine, () => { throw new Error("omo did not start"); })).toContain("omo did not start");
});

test("an engine whose packages were hoisted beside it is linked with all of them", () => {
	const home = temp();
	const engine = join(home, "omo-ai/node_modules/@code-yeongyu/senpi"), host = join(home, ".host");
	for (const name of ["@earendil-works/pi-agent-core", "@earendil-works/pi-ai", "@earendil-works/pi-tui", "typebox"]) put(join(home, "omo-ai/node_modules", name, "package.json"), "{}");
	put(join(engine, "package.json"), "{}");
	expect(linkHostDeps(engine, host)).toEqual([]);
	expect(linkHostDeps(engine, host)).toEqual([]);
	expect(existsSync(join(host, "node_modules/@earendil-works/pi-agent-core/package.json"))).toBe(true);
	expect(existsSync(join(host, "deps/typebox/package.json"))).toBe(true);
});

test("the downloaded engine is kept once, and only other downloads are replaced", () => {
	const host = temp();
	const mine = put(join(host, "omo-5.1.164-backup/preserve"), "mine");
	const old = put(join(host, "standalone/5.1.180/node_modules/omo-ai/package.json"), "{}");
	const installs: string[] = [];
	const install = (_release: unknown, folder: string): string => { installs.push(folder); return put(join(folder, "package.json"), "{}"); };
	const root = cachedStandaloneRoot(release, host, install);
	expect(cachedStandaloneRoot(release, host, install)).toBe(root);
	expect([installs.length, existsSync(join(root, "package.json")), existsSync(mine), existsSync(old)]).toEqual([1, true, true, false]);
});

test("omo --version names the release and its engine", () => {
	expect(parseOmoVersion("omo 5.1.184 (engine: senpi 2026.12.22-7; scheme nodef)\n")).toEqual({ version: "5.1.184", engine: "2026.12.22-7" });
	expect(parseOmoVersion("omo 5.1.184")).toBeUndefined();
});
