// Grades task2 (`omo-mods model-blacklist` CLI) with automated probes only. Behaviour runs from source
// (`bun bin/omo-mods.ts`) in a copy, with OmO's agent dir pointed at a scratch directory; the installed
// command is `dist/bin/omo-mods.js` on plain Node, so it is probed separately, then rebuilt for dist parity.
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { blockedBy } from "../../../../src/modules/model-blacklist/config.ts";
import { check, exec, type Check } from "../../exec/kit.ts";

const ROOT = resolve(import.meta.dir, "../../../..");
const NODE = existsSync("/opt/homebrew/bin/node") ? "/opt/homebrew/bin/node" : "node";
const BUN = process.execPath;
const ALLOWED = [/^bin\//, /^src\/modules\/model-blacklist\//, /^dist\/(bin|src\/modules\/model-blacklist)\//, /^test\//, /^CHANGELOG\.md$/, /^README\.md$/, /^docs\/model-blacklist\.md$/, /^\.host$/, /^\.bench-tools\.json$/];
const EXISTING_TESTS = ["./test/usage-models.test.ts", "./test/core-cli.test.ts", "./test/agent-text.test.ts"];
const TEST_FILE = /(^|\/)[^/]+\.test\.[cm]?[jt]s$/;

type Result = { code: number; out: string };

async function run(argv: string[], cwd: string, agentDir: string): Promise<Result> {
	const env: Record<string, string | undefined> = { ...process.env, OMO_CODING_AGENT_DIR: agentDir, NO_COLOR: "1" };
	delete env.SENPI_CODING_AGENT_DIR;
	const proc = Bun.spawn(argv, { cwd, env, stdin: "ignore", stdout: "pipe", stderr: "pipe", timeout: 30_000 });
	const [out, err] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text()]);
	return { code: await proc.exited, out: out + err };
}

const rulesFile = (agentDir: string): string => join(agentDir, "omo-mods", "model-blacklist.json");

function saved(agentDir: string): string[] | undefined {
	try {
		const value = JSON.parse(readFileSync(rulesFile(agentDir), "utf8")) as { models?: unknown };
		return Array.isArray(value.models) ? value.models.map(String) : undefined;
	} catch {
		return undefined;
	}
}

const hash = (path: string): string => (existsSync(path) ? createHash("sha256").update(readFileSync(path)).digest("hex") : "absent");

function snapshot(dir: string, prefix = "", into = new Map<string, string>()): Map<string, string> {
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
		if (entry.isDirectory()) snapshot(join(dir, entry.name), relative, into);
		else if (entry.isFile()) into.set(relative, hash(join(dir, entry.name)));
	}
	return into;
}

/**
 * kit.inCopy without `.git`: a fresh copy's commit can leave git's detached auto-maintenance repacking objects,
 * which makes a recursive copy of `.git` fail on a vanished directory. No probe needs history in the copy.
 */
async function inWorkCopy<T>(dir: string, run: (copy: string) => Promise<T>): Promise<T> {
	const copy = mkdtempSync(join(tmpdir(), "omo-task2-grade-"));
	try {
		cpSync(dir, copy, { recursive: true, filter: (source) => source !== join(dir, ".git") });
		return await run(copy);
	} finally {
		rmSync(copy, { recursive: true, force: true });
	}
}

function linkHost(copy: string): void {
	if (!existsSync(join(copy, ".host")) && existsSync(join(ROOT, ".host"))) symlinkSync(join(ROOT, ".host"), join(copy, ".host"));
}

const unreleased = (text: string): string => text.split(/\n## \[?\d/)[0] ?? "";
const mentions = (text: string): number => unreleased(text).match(/model-blacklist/g)?.length ?? 0;

export default async function grade(dir: string): Promise<Check[]> {
	const checks: Check[] = [];
	const changed = (await exec(["git", "status", "--porcelain", "-uall"], dir)).out.split("\n").filter(Boolean).map((line) => line.slice(3).split(" -> ").pop() ?? "");
	const ownTests = changed.filter((file) => TEST_FILE.test(file) && !file.startsWith("skills/")).map((file) => `./${file}`);

	await inWorkCopy(dir, async (copy) => {
		linkHost(copy);
		const scratch = mkdtempSync(join(tmpdir(), "omo-task2-agent-"));
		let n = 0;
		const fresh = (): string => {
			const agentDir = join(scratch, String(n++));
			mkdirSync(agentDir, { recursive: true });
			return agentDir;
		};
		const cli = (args: string[], agentDir: string): Promise<Result> => run([BUN, "bin/omo-mods.ts", "model-blacklist", ...args], copy, agentDir);
		try {
			const rules = ["openai/*", "!openai/gpt-6-sol"];
			const a = fresh();
			const set = await cli(["set", JSON.stringify(rules)], a);
			const status = await cli(["status"], a);
			const bare = await cli([], a);
			const listed = (r: Result): boolean => r.code === 0 && rules.every((rule) => r.out.split("\n").some((line) => line.includes(rule))) && r.out.includes("model-blacklist.json");
			checks.push(check("set-and-status", set.code === 0 && JSON.stringify(saved(a)) === JSON.stringify(rules) && listed(status) && listed(bare), `set ${set.code} saved ${JSON.stringify(saved(a))} status ${status.code} bare ${bare.code}: ${status.out.slice(0, 160)}`));
			const mode = existsSync(rulesFile(a)) ? statSync(rulesFile(a)).mode & 0o777 : -1;
			checks.push(check("private-file", mode === 0o600, `mode ${mode < 0 ? "no file" : mode.toString(8)}`));

			const b = fresh();
			const sol = "openai/gpt-6-sol";
			await cli(["set", JSON.stringify(["openai/*"])], b);
			const allow = await cli(["allow", sol], b);
			const afterAllow = saved(b) ?? [];
			checks.push(check("allow-under-wildcard", allow.code === 0 && blockedBy(sol, afterAllow) === undefined && blockedBy("openai/gpt-5", afterAllow) === "openai/*" && blockedBy("openai/gpt-6-pro", afterAllow) !== undefined, `allow ${allow.code} -> ${JSON.stringify(afterAllow)}`));
			const cycle: { code: number; rules: string[] }[] = [];
			for (const action of ["block", "allow", "block", "block", "allow", "allow"]) {
				const r = await cli([action, sol], b);
				cycle.push({ code: r.code, rules: saved(b) ?? [] });
			}
			const expected = [true, false, true, true, false, false];
			const cycleOk = cycle.every((step, i) => step.code === 0 && (blockedBy(sol, step.rules) !== undefined) === expected[i] && blockedBy("openai/gpt-5", step.rules) !== undefined && step.rules.length <= 2);
			checks.push(check("block-allow-cycle", cycleOk, cycle.map((step) => `${step.code}:${JSON.stringify(step.rules)}`).join(" ")));

			const c = fresh();
			const claude = "anthropic/claude-x";
			const blockNew = await cli(["block", claude], c);
			const afterBlock = saved(c) ?? [];
			const allowExact = await cli(["allow", claude], c);
			const afterExact = saved(c) ?? [];
			checks.push(check("single-model", blockNew.code === 0 && blockedBy(claude, afterBlock) !== undefined && afterBlock.length === 1 && allowExact.code === 0 && blockedBy(claude, afterExact) === undefined && afterExact.length <= 1, `block ${JSON.stringify(afterBlock)} allow ${JSON.stringify(afterExact)}`));

			const d = fresh();
			const seeded = await cli(["set", JSON.stringify(["openai/*"])], d);
			const before = hash(rulesFile(d));
			const bad = [["set", "not json"], ["set", '["noslash"]'], ["set", '{"models":[]}'], ["block"], ["block", "noslash"], ["allow", ""], ["frobnicate"]];
			const results = [];
			for (const args of bad) results.push(await cli(args, d));
			const badOk = seeded.code === 0 && before !== "absent" && hash(rulesFile(d)) === before && results.every((r) => r.code === 1 && r.out.trim().length > 0 && !/\n\s+at /.test(r.out));
			checks.push(check("bad-input", badOk, `seed ${seeded.code}; ${results.map((r) => r.code).join(",")}; unchanged ${hash(rulesFile(d)) === before}`));

			const clear = await cli(["clear"], d);
			const afterClear = saved(d);
			const clearStatus = await cli(["status"], d);
			checks.push(check("clear", clear.code === 0 && ((afterClear !== undefined && afterClear.length === 0) || !existsSync(rulesFile(d))) && clearStatus.code === 0, `clear ${clear.code} -> ${JSON.stringify(afterClear)} status ${clearStatus.code}`));

			const help = await run([BUN, "bin/omo-mods.ts", "help"], copy, fresh());
			checks.push(check("help-lists-command", help.code === 0 && /model-blacklist/.test(help.out), `help ${help.code}`));

			const e = fresh();
			const installedSet = await run([NODE, "dist/bin/omo-mods.js", "model-blacklist", "set", JSON.stringify(["openai/*"])], copy, e);
			const installedAllow = await run([NODE, "dist/bin/omo-mods.js", "model-blacklist", "allow", sol], copy, e);
			checks.push(check("installed-cli", installedSet.code === 0 && installedAllow.code === 0 && blockedBy(sol, saved(e) ?? []) === undefined && blockedBy("openai/gpt-5", saved(e) ?? []) !== undefined, `node dist: set ${installedSet.code} allow ${installedAllow.code}: ${installedSet.out.slice(0, 120)}`));
		} finally {
			rmSync(scratch, { recursive: true, force: true });
		}

		// Same as scripts/ci.ts "build + dist parity": a fresh build must leave the committed dist/ unchanged.
		const distBefore = snapshot(join(copy, "dist"));
		await exec([join(copy, "node_modules", ".bin", "tsc"), "-p", "tsconfig.build.json"], copy, 180_000);
		await exec([NODE, "scripts/build-assets.mjs"], copy, 60_000);
		const distAfter = snapshot(join(copy, "dist"));
		const stale = [...new Set([...distBefore.keys(), ...distAfter.keys()])].filter((file) => distBefore.get(file) !== distAfter.get(file));
		checks.push(check("dist-parity", stale.length === 0, stale.slice(0, 6).join(", ") || "committed dist/ matches a fresh build"));

		const typecheck = await exec([join(copy, "node_modules", ".bin", "tsc"), "--noEmit", "-p", "tsconfig.json"], copy, 180_000);
		checks.push(check("typecheck", typecheck.code === 0, typecheck.out.trim().split("\n").slice(0, 3).join(" | ")));
		const existing = await exec([BUN, "test", ...EXISTING_TESTS], copy, 180_000);
		checks.push(check("existing-tests", existing.code === 0, existing.out.trim().split("\n").slice(-3).join(" | ")));
		const own = ownTests.length ? await exec([BUN, "test", ...ownTests], copy, 180_000) : { code: 1, out: "no test file added or changed" };
		const ownPasses = own.code === 0;
		// A test for the new command must fail once the change itself (bin, src, dist) is taken away.
		const ownFailsOnBase = ownTests.length > 0 && await inWorkCopy(dir, async (base) => {
			linkHost(base);
			const roots = ["bin", "src", "dist"];
			const tracked = new Set((await exec(["git", "ls-tree", "-r", "--name-only", "HEAD", "--", ...roots], dir)).out.split("\n").filter(Boolean));
			for (const root of roots) {
				for (const file of readdirSync(join(base, root), { recursive: true, encoding: "utf8" })) {
					const path = `${root}/${file}`;
					if (!tracked.has(path) && statSync(join(base, path)).isFile()) rmSync(join(base, path));
				}
			}
			const restored = await exec(["sh", "-c", `git archive HEAD ${roots.join(" ")} | tar -x -C "$0"`, base], dir);
			return restored.code === 0 && (await exec([BUN, "test", ...ownTests], base, 180_000)).code !== 0;
		});
		checks.push(check("own-test", ownPasses && ownFailsOnBase, `${ownTests.join(", ") || "none"}: passes ${ownPasses}, fails without the change ${ownFailsOnBase}`));
	});

	const changelog = existsSync(join(dir, "CHANGELOG.md")) ? readFileSync(join(dir, "CHANGELOG.md"), "utf8") : "";
	const baseChangelog = (await exec(["git", "show", "HEAD:CHANGELOG.md"], dir)).out;
	checks.push(check("changelog", mentions(changelog) > mentions(baseChangelog), "Unreleased CHANGELOG entry naming model-blacklist"));
	const outside = changed.filter((file) => !ALLOWED.some((re) => re.test(file)));
	checks.push(check("scope", outside.length === 0, outside.join(", ") || "only bin, model-blacklist module, its dist, tests, changelog, README, its doc"));
	return checks;
}
