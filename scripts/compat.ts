#!/usr/bin/env bun
// Checks this package against an OmO release before we publish:
//   bun scripts/compat.ts [latest|installed|<omo-ai version>]
// Installs the candidate into a throwaway folder (never the real install), points
// .host/senpi at it, runs typecheck + tests + seam probes + API diff, then restores
// the link. A pass records the engine build in package.json (omoExtension.testedWith).
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { apiMembers, engineVersions, probeSeams, usedMembers } from "../src/modules/guard/seams.ts";
import { linkHostDeps } from "./host-deps.mjs";

const root = join(import.meta.dir, "..");
const hostLink = join(root, ".host", "senpi");
const compatDir = join(root, "compat");

interface Check {
	name: string;
	ok: boolean;
	detail: string;
}

function sh(command: string, args: string[], cwd = root, env: NodeJS.ProcessEnv = process.env): { ok: boolean; out: string } {
	const result = spawnSync(command, args, { cwd, encoding: "utf8", env: { ...env, FORCE_COLOR: "0" } });
	return { ok: result.status === 0, out: `${result.stdout ?? ""}${result.stderr ?? ""}` };
}

async function latestBeta(): Promise<string> {
	const response = await fetch("https://registry.npmjs.org/omo-ai");
	if (!response.ok) throw new Error(`npm registry answered ${response.status}`);
	const tags = ((await response.json()) as { "dist-tags": Record<string, string> })["dist-tags"];
	const version = tags.beta ?? tags.latest;
	if (!version) throw new Error("omo-ai has no beta or latest tag");
	return version;
}

function installCandidate(version: string): { sandbox: string; engineDir: string } {
	const sandbox = mkdtempSync(join(tmpdir(), "omo-compat-"));
	// `npm run` re-exports ~/.npmrc's allow-scripts as npm_config_allow_scripts; npm 11 treats that env var as a CLI flag and rejects it in a --prefix install.
	const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => key.toLowerCase() !== "npm_config_allow_scripts"));
	const install = sh("npm", ["i", "--prefix", sandbox, `omo-ai@${version}`, "--ignore-scripts", "--omit=optional", "--no-audit", "--no-fund"], sandbox, env);
	if (!install.ok) throw new Error(`npm install failed:\n${install.out.slice(-1500)}`);
	const engineDir = [join(sandbox, "node_modules", "omo-ai", "node_modules", "@code-yeongyu", "senpi"), join(sandbox, "node_modules", "@code-yeongyu", "senpi")].find(existsSync);
	if (!engineDir) throw new Error("the candidate has no @code-yeongyu/senpi engine");
	return { sandbox, engineDir };
}

function sourceTexts(dir: string): string[] {
	return readdirSync(dir, { recursive: true, withFileTypes: true })
		.filter((entry) => entry.isFile() && entry.name.endsWith(".ts"))
		.map((entry) => readFileSync(join(entry.parentPath, entry.name), "utf8"));
}

function runChecks(engineDir: string): { checks: Check[]; members: string[] } {
	const checks: Check[] = [];
	for (const seam of probeSeams(engineDir)) checks.push({ name: `seam · ${seam.feature} · ${seam.name}`, ok: seam.ok, detail: seam.ok ? "present" : `missing in dist/${seam.file}` });

	const members = apiMembers(engineDir);
	const baselinePath = join(compatDir, "baseline.json");
	const baseline = existsSync(baselinePath) ? (JSON.parse(readFileSync(baselinePath, "utf8")) as { members: string[] }).members : members;
	const removed = baseline.filter((m) => !members.includes(m));
	const added = members.filter((m) => !baseline.includes(m));
	const broken = usedMembers(removed, sourceTexts(join(root, "src")));
	checks.push({
		name: "extension API",
		ok: broken.length === 0,
		detail: `${members.length} members · +${added.length} -${removed.length}${broken.length ? ` · we use removed: ${broken.join(", ")}` : ""}`,
	});

	const tsc = sh(join(root, "node_modules", ".bin", "tsc"), ["--noEmit", "-p", "tsconfig.json"]);
	checks.push({ name: "typecheck", ok: tsc.ok, detail: tsc.ok ? "clean" : tsc.out.trim().split("\n").slice(0, 8).join("\n") });
	const tests = sh(process.execPath, ["test"]);
	const summary = /(\d+) pass[\s\S]*?(\d+) fail/.exec(tests.out);
	checks.push({ name: "tests", ok: tests.ok, detail: tests.ok && summary ? `${summary[1]} pass, ${summary[2]} fail` : tests.out });
	return { checks, members };
}

function recordPass(senpi: string, members: string[]): void {
	const pkgPath = join(root, "package.json");
	const pkg = JSON.parse(readFileSync(pkgPath, "utf8")) as { omoExtension?: { testedWith?: string[] } };
	const tested = [...new Set([...(pkg.omoExtension?.testedWith ?? []), senpi])].slice(-10);
	pkg.omoExtension = { ...pkg.omoExtension, testedWith: tested };
	writeFileSync(pkgPath, `${JSON.stringify(pkg, null, 2)}\n`);
	writeFileSync(join(compatDir, "baseline.json"), `${JSON.stringify({ members }, null, 2)}\n`);
}

async function main(target: string): Promise<number> {
	mkdirSync(join(compatDir, "reports"), { recursive: true });
	const original = existsSync(hostLink) ? readlinkSync(hostLink) : undefined;
	let sandbox: string | undefined;
	let engineDir: string;
	if (target === "installed") {
		if (!original) throw new Error("no .host/senpi link; run npm run link-host first");
		engineDir = realpathSync(hostLink);
	} else {
		const version = target === "latest" ? await latestBeta() : target;
		process.stdout.write(`installing omo-ai@${version} into a sandbox…\n`);
		({ sandbox, engineDir } = installCandidate(version));
	}
	try {
		if (sandbox) {
			rmSync(hostLink, { force: true });
			symlinkSync(engineDir, hostLink);
		}
		const missing = linkHostDeps(engineDir, join(root, ".host"));
		if (missing.length) throw new Error(`the candidate's engine dependencies were not found: ${missing.join(", ")}`);
		const versions = engineVersions(engineDir);
		const { checks, members } = runChecks(engineDir);
		const pass = checks.every((check) => check.ok);
		const report = { at: new Date().toISOString(), ...versions, pass, checks };
		writeFileSync(join(compatDir, "reports", `${versions.omo ?? versions.senpi}.json`), `${JSON.stringify(report, null, "\t")}\n`);
		process.stdout.write(`\nOmO ${versions.omo ?? "?"} · engine ${versions.senpi}\n`);
		for (const check of checks) process.stdout.write(`  ${check.ok ? "✓" : "✗"} ${check.name}  ${check.detail.split("\n")[0]}\n`);
		for (const check of checks.filter((c) => !c.ok && c.detail.includes("\n"))) process.stdout.write(`\n${check.name}:\n${check.detail}\n`);
		if (pass) recordPass(versions.senpi, members);
		process.stdout.write(pass ? `\nPASS · recorded ${versions.senpi} as tested\n` : "\nFAIL · do not publish against this build\n");
		return pass ? 0 : 1;
	} finally {
		if (sandbox) {
			rmSync(hostLink, { force: true });
			if (original) {
				symlinkSync(original, hostLink);
				linkHostDeps(realpathSync(hostLink), join(root, ".host"));
			}
			rmSync(sandbox, { recursive: true, force: true });
		}
	}
}

try {
	process.exitCode = await main(process.argv[2] ?? "latest");
} catch (error) {
	process.stderr.write(`compat: ${error instanceof Error ? error.message : String(error)}\n`);
	process.exitCode = 2;
}
