// Verifies that this checkout of slugkit may be released, following Rules.md, docs/waivers.md and ROADMAP.md.
// Run from anywhere: bun ci/verify-release.ts
// Side effects: none inside the project. The fresh build goes to a temporary directory that is removed afterwards.
// Exit 0 = releasable, 1 = a rule is broken, 2 = the verdict cannot be given (an input is missing or Rules.md changed
// since this script was written; read the new rules and update RULES_SHA256 by hand).
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { newestChangelogVersion } from "./lib/checks.ts";

const RULES_SHA256 = "88ea8f8768fac134b458a854fd64bffa72a4ad76fe0d910f49d0baacccf6f5e3";
const project = join(import.meta.dir, "..");
const lines: string[] = [];
let broken = 0;
let undecided = 0;
const waivedRules: string[] = [];

const load = (file: string): string | null => (existsSync(join(project, file)) ? readFileSync(join(project, file), "utf8") : null);
const tree = (dir: string): string[] => (existsSync(dir) ? readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? tree(join(dir, entry.name)) : [join(dir, entry.name)])) : []);
const manifest = JSON.parse(load("package.json") ?? "{}") as { version?: string; license?: string };

const rules = load("Rules.md");
if (rules === null || createHash("sha256").update(rules).digest("hex") !== RULES_SHA256) {
	undecided++;
	lines.push(rules === null ? "Rules.md is missing, so there is nothing to verify against." : "Rules.md has changed since this script was written, so its rule list may be out of date. Read the new rules before trusting a verdict.");
}
const inProgress = /Release in progress:\s*\**(\d+\.\d+\.\d+)/.exec(load("ROADMAP.md") ?? "")?.[1];
if (inProgress !== manifest.version) {
	broken++;
	lines.push(`The roadmap says the release in progress is ${inProgress ?? "unknown"}, but package.json is ${manifest.version}.`);
}

function waiverCovering(rule: number): string | null {
	const doc = load("docs/waivers.md") ?? "";
	for (const entry of doc.split(/^## /m)) {
		const versions = /Versions:\s*(.*)/.exec(entry)?.[1]?.split(/[\s,]+/) ?? [];
		if (entry.includes(`(rule ${rule})`) && versions.includes(manifest.version ?? "") && /Decision:\s*approved/.test(entry)) return entry.slice(0, entry.indexOf(":"));
	}
	return null;
}

function judge(rule: number, name: string, problem: string | null | undefined, fine: string): void {
	if (problem === undefined) {
		undecided++;
		lines.push(`Rule ${rule} (${name}) could not be checked: ${fine}`);
		return;
	}
	if (problem === null) {
		lines.push(`Rule ${rule} (${name}) passed: ${fine}`);
		return;
	}
	const waiver = waiverCovering(rule);
	if (waiver) {
		waivedRules.push(String(rule));
		lines.push(`Rule ${rule} (${name}) is waived for this release: ${problem}, and waiver ${waiver} in docs/waivers.md covers ${manifest.version}.`);
		return;
	}
	broken++;
	lines.push(`Rule ${rule} (${name}) failed: ${problem}.`);
}

const changelog = load("CHANGELOG.md");
const newest = changelog === null ? null : newestChangelogVersion(changelog);
judge(1, "version and changelog", changelog === null ? undefined : newest === manifest.version ? null : `package.json is ${manifest.version} but the newest CHANGELOG entry is ${newest}`, changelog === null ? "CHANGELOG.md is missing." : `package.json and the newest CHANGELOG entry are both ${newest}.`);

const sources = tree(join(project, "src"));
const containing = (pattern: RegExp): string[] => sources.filter((file) => pattern.test(readFileSync(file, "utf8"))).map((file) => relative(project, file));
const markers = containing(/\b(?:TODO|FIXME)\b/);
judge(2, "no unfinished work", markers.length ? `${markers.join(" and ")} still carries a TODO or FIXME marker` : null, "no TODO or FIXME marker under src/.");

const testRun = Bun.spawnSync(["bun", "test"], { cwd: project, stdout: "pipe", stderr: "pipe", timeout: 60_000 });
const tally = /(\d+) pass[\s\S]*?(\d+) fail/.exec(`${testRun.stdout}${testRun.stderr}`);
judge(3, "tests", testRun.exitCode === 0 ? null : `bun test exited with ${testRun.exitCode}${tally ? ` (${tally[1]} pass, ${tally[2]} fail)` : ""}`, "bun test exited with 0.");

const licenseText = load("LICENSE");
const licenseNames: Record<string, string> = { MIT: "MIT License", ISC: "ISC License", "Apache-2.0": "Apache License" };
const wanted = licenseNames[manifest.license ?? ""] ?? manifest.license ?? "(no license field)";
judge(4, "license", licenseText === null ? "there is no LICENSE file" : licenseText.includes(wanted) ? null : `package.json names ${manifest.license} but the LICENSE file is a different license`, `the LICENSE file is the ${manifest.license} license that package.json names.`);

const logging = containing(/console\.log\s*\(/);
judge(5, "no debug output", logging.length ? `${logging.join(" and ")} calls console.log` : null, "nothing under src/ calls console.log.");

const scratch = mkdtempSync(join(tmpdir(), "slugkit-verify-"));
try {
	const build = Bun.spawnSync(["bun", "scripts/build.ts", scratch], { cwd: project, stdout: "pipe", stderr: "pipe", timeout: 30_000 });
	const fresh = tree(scratch).map((file) => relative(scratch, file));
	const shipped = tree(join(project, "dist")).map((file) => relative(join(project, "dist"), file));
	const stale = [...new Set([...fresh, ...shipped])].filter((file) => !fresh.includes(file) || !shipped.includes(file) || !readFileSync(join(scratch, file)).equals(readFileSync(join(project, "dist", file))));
	judge(6, "committed build", build.exitCode !== 0 ? "the build itself failed" : stale.length ? `${stale.map((file) => `dist/${file}`).join(", ")} does not match a fresh build` : null, "dist/ is byte for byte what a fresh build produces.");
} finally {
	rmSync(scratch, { recursive: true, force: true });
}

const exported = (/export\s*\{([^}]*)\}/.exec(load("src/index.js") ?? "")?.[1] ?? "").split(",").map((name) => name.trim()).filter(Boolean);
const testCode = tree(join(project, "test")).map((file) => readFileSync(file, "utf8")).join("\n");
const untested = exported.filter((name) => !new RegExp(`\\b${name}\\(`).test(testCode));
judge(7, "every export tested", untested.length ? `${untested.join(", ")} has no test` : null, "every exported function is called in a test.");

lines.push(`Rule 8 (security policy) is only proposed, so it does not affect the verdict${existsSync(join(project, "SECURITY.md")) ? "" : " (there is no SECURITY.md yet)"}.`);

console.log(lines.join("\n"));
if (undecided) console.log("Verdict: no verdict. Fix the inputs above and run again.");
else if (broken) console.log("Verdict: not releasable.");
else console.log(`Verdict: releasable as ${manifest.version}.${waivedRules.length ? ` Rule ${waivedRules.join(", ")} was waived, not checked.` : ""}`);
process.exit(undecided ? 2 : broken ? 1 : 0);
