#!/usr/bin/env bun
// Local CI: the merge gate for this repository (there is no hosted CI).
//   bun scripts/ci.ts            typecheck, build + dist parity, Bun tests, bundled skills' Node tests
// Needs a prepared host (`npm run link-host`). Every step runs even after a failure, so one run
// reports everything; the exit code is 1 when any step failed. `npm run ci:hook` runs it before each push.
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readdirSync, existsSync, readFileSync } from "node:fs";
import { delimiter, join } from "node:path";

const root = join(import.meta.dir, "..");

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
	after?: () => Promise<string | undefined>;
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

const steps: Step[] = [
	{ name: "typecheck", argv: ["npx", "tsc", "--noEmit", "-p", "tsconfig.json"] },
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
	{ name: "bun tests", argv: ["bun", "test"] },
	...(skillTests.length ? [{ name: "skill tests", argv: [realNode(), "--test", ...skillTests] }] : []),
];

let failed = 0;
const summary: string[] = [];
for (const step of steps) {
	const started = performance.now();
	process.stdout.write(`▶ ${step.name}\n`);
	const result = await run(step.argv);
	const problem = result.code !== 0 ? `exit ${result.code}` : await step.after?.();
	const seconds = ((performance.now() - started) / 1000).toFixed(1);
	if (problem) {
		failed++;
		const tail = (result.code !== 0 ? result.out : problem).trimEnd().split("\n").slice(-40).join("\n");
		process.stdout.write(`${tail}\n✗ ${step.name} (${seconds}s): ${problem.split("\n")[0]}\n\n`);
	}
	summary.push(`  ${problem ? "✗" : "✓"} ${step.name}  ${seconds}s`);
}
process.stdout.write(`\nLocal CI\n${summary.join("\n")}\n${failed ? `FAIL · ${failed} step${failed === 1 ? "" : "s"} failed` : "PASS"}\n`);
process.exit(failed ? 1 : 0);
