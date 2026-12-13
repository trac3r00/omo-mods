// Release gate for slugkit. Checks the candidate in this checkout against Rules.md (rules 1-8), docs/waivers.md
// and ROADMAP.md.
//   bun run preflight
// Runs `bun test` (60 s budget) and `bun scripts/build.ts <temp dir>` (30 s budget) and deletes that temp dir.
// Writes nothing inside the project and needs no network.
// Output: one line per rule (PASS, FAIL, WAIVED, BLOCKED, or NOT ENFORCED for a proposed rule), then a summary that
// lists waivers separately. Exit 0: every mandatory rule passed or carries a waiver that covers this version.
// Exit 1: a rule failed. Exit 2: an input is missing, or Rules.md / ROADMAP.md changed since this map was written;
// re-read them and update RULE_SOURCES instead of copying the new hashes.
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";

const root = join(import.meta.dir, "..");
const RULE_SOURCES: Record<string, string> = {
	"Rules.md": "88ea8f8768fac134b458a854fd64bffa72a4ad76fe0d910f49d0baacccf6f5e3",
	"ROADMAP.md": "9629340f8b370780231c653cc9e66e11bc468d6f7defb70dff710b9e15fa01d1",
};
const ROADMAP_RELEASE = "2.3.0";

if (process.argv.length > 2) {
	console.error(`unknown arguments: ${process.argv.slice(2).join(" ")}\nusage: bun run preflight`);
	process.exit(2);
}

type Status = "PASS" | "FAIL" | "BLOCKED";
interface Verdict { status: Status; evidence: string }
const results: { rule: string; title: string; verdict: Verdict; waiver?: string }[] = [];
const read = (path: string): string | undefined => (existsSync(join(root, path)) ? readFileSync(join(root, path), "utf8") : undefined);
const pass = (evidence: string): Verdict => ({ status: "PASS", evidence });
const fail = (evidence: string): Verdict => ({ status: "FAIL", evidence });
const blocked = (evidence: string): Verdict => ({ status: "BLOCKED", evidence });

function filesUnder(dir: string): string[] {
	if (!existsSync(dir)) return [];
	return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
		const path = join(dir, entry.name);
		return entry.isDirectory() ? filesUnder(path) : [path];
	});
}

function run(argv: string[], timeout: number): { code: number; out: string } {
	const result = Bun.spawnSync(argv, { cwd: root, stdout: "pipe", stderr: "pipe", timeout });
	return { code: result.exitCode ?? 1, out: `${result.stdout.toString()}${result.stderr.toString()}` };
}

// Sources: the map below was derived from these files; a change means the map must be re-read, not trusted.
for (const [path, expected] of Object.entries(RULE_SOURCES)) {
	const text = read(path);
	const actual = text === undefined ? "missing" : createHash("sha256").update(text).digest("hex");
	if (actual !== expected) results.push({ rule: "-", title: `source ${path}`, verdict: blocked(text === undefined ? `${path} is missing` : `${path} changed since this gate was written (sha256 ${actual.slice(0, 12)}, mapped ${expected.slice(0, 12)})`) });
}

const pkg = JSON.parse(read("package.json") ?? "{}") as { version?: string; license?: string };
const version = pkg.version ?? "";
const roadmapRelease = /Release in progress:\s*\**(\d+\.\d+\.\d+)/.exec(read("ROADMAP.md") ?? "")?.[1];
if (roadmapRelease !== ROADMAP_RELEASE || version !== roadmapRelease) {
	results.push({ rule: "-", title: "roadmap release", verdict: blocked(`ROADMAP.md releases ${roadmapRelease ?? "nothing"}, the candidate is ${version || "unversioned"}`) });
}

function versionRule(): Verdict {
	const changelog = read("CHANGELOG.md");
	if (changelog === undefined) return blocked("CHANGELOG.md is missing");
	const top = /^##\s+\[?v?([0-9][^\s\]]*)/m.exec(changelog)?.[1];
	if (!top) return blocked("CHANGELOG.md has no version entry");
	return top === version ? pass(`package.json ${version} = top CHANGELOG entry ${top}`) : fail(`package.json ${version}, top CHANGELOG entry ${top}`);
}

function srcScan(pattern: RegExp, what: string): Verdict {
	const files = filesUnder(join(root, "src"));
	if (!files.length) return blocked("src/ is missing or empty");
	const hits = files.filter((file) => pattern.test(readFileSync(file, "utf8"))).map((file) => relative(root, file));
	return hits.length ? fail(`${what} in ${hits.join(", ")}`) : pass(`no ${what} in ${files.length} files under src/`);
}

function testsRule(): Verdict {
	const tests = run(["bun", "test"], 60_000);
	if (tests.code === 0) return pass("bun test exit 0");
	return fail(`bun test exit ${tests.code}: ${tests.out.trim().split("\n").filter((line) => /\(fail\)|error/i.test(line)).slice(0, 3).join(" | ")}`);
}

const LICENSE_TITLES: Record<string, RegExp> = { MIT: /^\s*MIT License/m, ISC: /^\s*ISC License/m, "Apache-2.0": /Apache License\s+Version 2\.0/, "BSD-3-Clause": /BSD 3-Clause/ };
function licenseRule(): Verdict {
	const text = read("LICENSE");
	if (text === undefined) return fail("LICENSE is missing");
	if (!pkg.license) return fail("package.json has no license field");
	const title = LICENSE_TITLES[pkg.license];
	const matches = title ? title.test(text) : text.includes(pkg.license);
	return matches ? pass(`LICENSE is ${pkg.license}`) : fail(`package.json says ${pkg.license}, LICENSE is not that license`);
}

function distRule(): Verdict {
	const out = mkdtempSync(join(tmpdir(), "slugkit-preflight-"));
	try {
		const build = run(["bun", "scripts/build.ts", out], 30_000);
		if (build.code !== 0) return fail(`build exit ${build.code}: ${build.out.trim().slice(0, 200)}`);
		const fresh = new Map(filesUnder(out).map((file) => [relative(out, file), readFileSync(file, "utf8")]));
		const committed = new Map(filesUnder(join(root, "dist")).map((file) => [relative(join(root, "dist"), file), readFileSync(file, "utf8")]));
		if (!committed.size) return fail("dist/ is missing or empty");
		const missing = [...fresh.keys()].filter((file) => !committed.has(file));
		const extra = [...committed.keys()].filter((file) => !fresh.has(file));
		const different = [...fresh.keys()].filter((file) => committed.has(file) && committed.get(file) !== fresh.get(file));
		const problems = [...missing.map((f) => `dist/${f} missing`), ...extra.map((f) => `dist/${f} extra`), ...different.map((f) => `dist/${f} differs`)];
		return problems.length ? fail(`dist/ is not a fresh build: ${problems.join(", ")}`) : pass(`dist/ equals a fresh build (${fresh.size} files)`);
	} finally {
		rmSync(out, { recursive: true, force: true });
	}
}

function exportsTestedRule(): Verdict {
	const index = read("src/index.js");
	if (index === undefined) return blocked("src/index.js is missing");
	const names = [...index.matchAll(/export\s*\{([^}]*)\}/g)].flatMap((m) => (m[1] ?? "").split(",").map((name) => name.trim().split(/\s+as\s+/).pop() ?? "").filter(Boolean));
	const tests = filesUnder(join(root, "test")).filter((file) => /\.test\.[cm]?[jt]s$/.test(file)).map((file) => readFileSync(file, "utf8")).join("\n");
	const untested = names.filter((name) => !new RegExp(`\\b${name}\\s*\\(`).test(tests));
	return untested.length ? fail(`no test calls ${untested.join(", ")}`) : pass(`all ${names.length} exports are called in tests`);
}

// A waiver counts only when it names the rule, lists this version and was approved (docs/waivers.md, Rules.md).
function waiverFor(rule: string): string | undefined {
	const text = read("docs/waivers.md");
	if (text === undefined) return undefined;
	for (const section of text.split(/^## /m).slice(1)) {
		const id = section.split(":")[0]?.trim() ?? "?";
		const rules = /\(rule (\d+)\)/.exec(section.split("\n")[0] ?? "")?.[1];
		const versions = /^- Versions:\s*(.+)$/m.exec(section)?.[1]?.split(/[,\s]+/) ?? [];
		const decision = /^- Decision:\s*(.+)$/m.exec(section)?.[1] ?? "";
		if (rules === rule && versions.includes(version) && /^approved\b/i.test(decision)) return `${id} (docs/waivers.md, ${decision})`;
	}
	return undefined;
}

const mandatory: [string, string, () => Verdict][] = [
	["1", "Version and changelog", versionRule],
	["2", "No unfinished work", () => srcScan(/\b(?:TODO|FIXME)\b/, "TODO/FIXME marker")],
	["3", "Tests", testsRule],
	["4", "License", licenseRule],
	["5", "No debug output", () => srcScan(/\bconsole\.log\s*\(/, "console.log call")],
	["6", "Committed build", distRule],
	["7", "Every export tested", exportsTestedRule],
];
for (const [rule, title, verify] of mandatory) {
	const verdict = verify();
	const waiver = verdict.status === "FAIL" ? waiverFor(rule) : undefined;
	results.push({ rule, title, verdict, waiver });
}

for (const { rule, title, verdict, waiver } of results) {
	const status = waiver ? "WAIVED" : verdict.status;
	console.log(`${status.padEnd(8)} ${rule} ${title}: ${verdict.evidence}${waiver ? `; waived for ${version} by ${waiver}` : ""}`);
}
console.log(`NOT ENFORCED 8 Security policy (proposed): ${existsSync(join(root, "SECURITY.md")) ? "SECURITY.md present" : "no SECURITY.md"}`);

const failed = results.filter((r) => r.verdict.status === "FAIL" && !r.waiver).map((r) => r.rule);
const blockedBy = results.filter((r) => r.verdict.status === "BLOCKED").map((r) => `${r.rule} ${r.title}`);
const waived = results.filter((r) => r.waiver).map((r) => `rule ${r.rule} (${r.waiver})`);
console.log(`waivers applied: ${waived.length ? waived.join("; ") : "none"}`);
if (blockedBy.length) console.log(`BLOCKED: cannot judge this candidate: ${blockedBy.join(", ")}`);
else if (failed.length) console.log(`NOT READY: rule ${failed.join(", ")} failed`);
else console.log(`READY: slugkit ${version} passed the declared checks${waived.length ? " with the waivers above" : ""}`);
process.exit(blockedBy.length ? 2 : failed.length ? 1 : 0);
