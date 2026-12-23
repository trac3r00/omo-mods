#!/usr/bin/env bun
// Local CI: the merge gate for this repository (there is no hosted CI).
//   bun scripts/ci.ts            typecheck, build + dist parity, Bun tests, bundled skills' Node tests
//   bun scripts/ci.ts --changed  the same, without the skill tests when nothing under skills/ changed
// Needs a prepared host (`npm run link-host`). Every step runs even after a failure, so one run
// reports everything; the exit code is 1 when any step failed. `npm run ci:hook` runs it before each push.
// Typecheck and build start together; the test steps follow them one at a time: tests read dist/, and
// both suites already use every core (run together they slowed each other past a 5 s test timeout).
// With rtk (github.com/rtk-ai/rtk) on PATH a failed step prints rtk's failures-only view and its
// `rtk recall` id for the full output; without it, the last 40 raw lines.
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readdirSync, existsSync, readFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { loadModels, selectedModels } from "../src/modules/intelligence/formal.ts";
import { linkedEngineNote } from "./standalone-engine.ts";

const root = join(import.meta.dir, "..");
// Run as a git hook, git exports GIT_DIR and GIT_WORK_TREE for this repository (a push with --work-tree sets
// both). Tests that build their own repositories must not inherit them; this script names its own with flags.
for (const key of Object.keys(process.env)) if (/^GIT_(?:DIR|WORK_TREE|INDEX_FILE|PREFIX|COMMON_DIR|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES|NAMESPACE)$/.test(key)) delete process.env[key];

function distSnapshot(directory: string, prefix = ""): Map<string, string> {
	const snapshot = new Map<string, string>();
	for (const entry of readdirSync(directory, { withFileTypes: true })) {
		const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
		const path = join(directory, entry.name);
		if (entry.isDirectory()) {
			for (const [file, hash] of distSnapshot(path, relative)) snapshot.set(file, hash);
		} else if (entry.isFile()) {
			snapshot.set(relative, createHash("sha256").update(readFileSync(path)).digest("hex"));
		}
	}
	return snapshot;
}

interface Step {
	name: string;
	argv: string[];
	/** Wrapper used when rtk is installed: same command, same exit code, failures-only output. */
	rtk?: string[];
	/** Runs after typecheck and the build have ended, one such step at a time. */
	afterBuild?: boolean;
	after?: () => Promise<string | undefined>;
}

const hasRtk = spawnSync("rtk", ["--version"], { encoding: "utf8", timeout: 5_000 }).status === 0;

/** Paths that differ from the upstream branch, committed or not; undefined when git cannot say. */
function changedPaths(): string[] | undefined {
	const git = (...args: string[]) => spawnSync("git", ["--git-dir=.git", "--work-tree=.", ...args], { cwd: root, encoding: "utf8", timeout: 10_000 });
	const base = git("merge-base", "HEAD", "@{upstream}");
	const committed = base.status === 0 ? git("diff", "--name-only", "--no-renames", base.stdout.trim(), "HEAD") : base;
	const local = git("status", "--porcelain", "--no-renames", "--untracked-files=all");
	if (committed.status !== 0 || local.status !== 0) return undefined;
	return [...committed.stdout.split("\n"), ...local.stdout.split("\n").map((line) => line.slice(3))].filter(Boolean);
}

function run(argv: string[]): Promise<{ code: number; out: string }> {
	return new Promise((resolve) => {
		const [cmd, ...args] = argv as [string, ...string[]];
		const child = spawn(cmd, args, { cwd: root, env: { ...process.env, FORCE_COLOR: "0" } });
		let out = "";
		child.stdout.on("data", (chunk) => (out += String(chunk)));
		child.stderr.on("data", (chunk) => (out += String(chunk)));
		child.on("error", (error) => resolve({ code: 127, out: `${out}${error.message}\n` }));
		child.on("close", (code) => resolve({ code: code ?? 1, out }));
	});
}

// Skill suites use node:test, which Bun cannot run; Bun-managed shells may put a `node` shim for Bun first on PATH.
function realNode(): string {
	for (const dir of (process.env.PATH ?? "").split(delimiter)) {
		const candidate = join(dir, "node");
		if (dir && existsSync(candidate) && spawnSync(candidate, ["-p", "typeof Bun"], { encoding: "utf8", timeout: 5_000 }).stdout.trim() === "undefined") return candidate;
	}
	return "node";
}

const skillTests = readdirSync(join(root, "skills"))
	.map((skill) => join("skills", skill, "test"))
	.filter((dir) => existsSync(join(root, dir)))
	.flatMap((dir) => readdirSync(join(root, dir)).filter((f) => f.endsWith(".test.mjs")).map((f) => join(dir, f)));
const distBeforeBuild = distSnapshot(join(root, "dist"));

// The skill suites depend only on skills/ (skills are standalone) and on how this runner starts them.
const changed = process.argv.includes("--changed") ? changedPaths() : undefined;
const formal = selectedModels(loadModels(root), changed?.some((file) =>
	/^(scripts\/(ci|formal(-update)?)\.ts|src\/modules\/intelligence\/(formal(-hook|-tools|-python)?|unified-tla)\.ts)$/.test(file)) ? undefined : changed);
const skipSkills = changed !== undefined && !changed.some((path) => /^(skills\/|scripts\/ci\.ts$|package\.json$)/.test(path));
const node = realNode();

function slopBase(): string | undefined {
	for (const ref of ["@{upstream}", "origin/main"]) {
		const r = spawnSync("git", ["--git-dir=.git", "--work-tree=.", "merge-base", "HEAD", ref], { cwd: root, encoding: "utf8", timeout: 10_000 });
		if (r.status === 0) return r.stdout.trim();
	}
	return undefined;
}
const slopFrom = slopBase();

const steps: Step[] = [
	// Not through `rtk tsc`: it ran 3-10x longer here (13-24 s against 2-4 s), and tsc output is short already.
	{ name: "typecheck", argv: ["npx", "tsc", "--noEmit", "-p", "tsconfig.json"] },
	...(formal.length ? [{ name: `unified-TLA (${formal.length} bounded models)`, argv: ["bun", "scripts/formal.ts", "--changed", ...formal], afterBuild: true }] : []),
	{ name: "commit messages", argv: ["bun", "scripts/commit-messages.ts"] },
	...(slopFrom ? [{ name: "slop in new lines", argv: [node, "skills/max-build/scripts/slop.mjs", "check", "--git-dir", ".git", "--work-tree", ".", "--base", slopFrom] }] : []),
	...(slopFrom ? [{ name: "project direction", argv: [node, "skills/max-build/scripts/harness.mjs", "direction", "--git-dir", ".git", "--work-tree", ".", "--base", slopFrom] }] : []),
	{
		name: "build + dist parity",
		argv: ["npm", "run", "--silent", "build"],
		after: async () => {
			const after = distSnapshot(join(root, "dist"));
			const changed = [...new Set([...distBeforeBuild.keys(), ...after.keys()])]
				.filter((file) => distBeforeBuild.get(file) !== after.get(file));
			return changed.length > 0 ? `build changed dist/; rebuild and commit the generated files:\n${changed.map((file) => `  ${file}`).join("\n")}` : undefined;
		},
	},
	{ name: "bun tests", argv: ["bun", "test"], rtk: ["rtk", "test", "bun", "test"], afterBuild: true },
	// `rtk test` keeps only the last lines of node:test output; `rtk err` keeps each failure.
	...(skillTests.length && !skipSkills ? [{ name: "skill tests", argv: [node, "--test", ...skillTests], rtk: ["rtk", "err", node, "--test", ...skillTests], afterBuild: true }] : []),
];

let failed = 0;
const wallStart = performance.now();
async function runStep(step: Step): Promise<string> {
	const started = performance.now();
	process.stdout.write(`▶ ${step.name}\n`);
	const result = await run(hasRtk && step.rtk ? step.rtk : step.argv);
	const problem = result.code !== 0 ? `exit ${result.code}` : await step.after?.();
	const seconds = ((performance.now() - started) / 1000).toFixed(1);
	if (problem) {
		failed++;
		const lines = (result.code !== 0 ? result.out : problem).trimEnd().split("\n");
		// rtk output is already failures only, so it is shown whole up to a bound; raw output keeps its tail.
		const shown = (hasRtk && step.rtk ? lines.slice(0, 200) : lines.slice(-40)).join("\n");
		process.stdout.write(`${shown}\n✗ ${step.name} (${seconds}s): ${problem.split("\n")[0]}\n\n`);
	}
	return `  ${problem ? "✗" : "✓"} ${step.name}  ${seconds}s`;
}

const runs = new Map<Step, Promise<string>>();
for (const step of steps.filter((s) => !s.afterBuild)) runs.set(step, runStep(step));
let previous = Promise.all(runs.values()).then(() => "");
for (const step of steps.filter((s) => s.afterBuild)) {
	previous = previous.then(() => runStep(step));
	runs.set(step, previous);
}
const summary = await Promise.all(steps.map((step) => runs.get(step)!));
if (skipSkills) summary.push("  - skill tests  skipped (no change under skills/)");
const engineNote = linkedEngineNote(join(root, ".host", "senpi"));
if (engineNote) summary.push(`  ! ${engineNote}`);
const wall = ((performance.now() - wallStart) / 1000).toFixed(1);
process.stdout.write(`\nLocal CI (${wall}s${hasRtk ? ", rtk" : ""})\n${summary.join("\n")}\n${failed ? `FAIL · ${failed} step${failed === 1 ? "" : "s"} failed` : "PASS"}\n`);
process.exit(failed ? 1 : 0);
