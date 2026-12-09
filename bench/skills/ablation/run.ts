// Blinded text ablation: runs one real repository task in fresh copies of this checkout that differ only in the
// agent-facing text under test (study.json), then grades each copy with automated probes (task/grade.ts).
//   bun bench/skills/ablation/run.ts prepare <condition> <dir>      build one copy (no model calls)
//   bun bench/skills/ablation/run.ts run --runs 3 --keep <dir>     every condition x runs, graded, recorded
//   bun bench/skills/ablation/run.ts blind <dir>                   blinded diffs for a separate judge
// Each command takes `--study <key>` for a further study in study.json (e.g. study2); without it, the top-level study.
// Each copy is a fresh git repository with one commit, so the agent's diff is exactly `git diff` from that commit.
// The leak audit records which files each run opened, from the host's tool-call events.
import { cpSync, existsSync, lstatSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { askHost, hostVersion, nativeSkillsDir, pool, type ToolCall } from "../host.ts";
import type { Check, Grader } from "../exec/kit.ts";

const HERE = import.meta.dir;
const ROOT = resolve(HERE, "../../..");
const [command = "", ...rest] = process.argv.slice(2);
const flag = (name: string): string | undefined => {
	const index = rest.indexOf(name);
	return index >= 0 ? rest[index + 1] : undefined;
};
const studyKey = flag("--study");
const RESULT_FILE = join(HERE, "..", "results", studyKey ? `ablation-${studyKey}.json` : "ablation.json");
const RULES = "The project for this request is the current directory. Work only inside it: do not install packages, use the network, run git commands that write, or write outside this directory, and do not write to the memory tool. Nobody will answer questions during this run: where you would ask the user, state the assumption and proceed. Reply with a short summary when finished.";

interface Condition { label: string; remove: string[]; skills: "all" | "native" | "none" }
/** `include`: gitignored local files copied into every condition; `presentInAll`: files no condition may remove. */
interface Study { task: string; grader?: string; conditions: Record<string, Condition>; textUnderTest: string[]; rule: string; include?: string[]; presentInAll?: string[] }
export interface Run { condition: string; run: number; model: string; probes: Check[]; passed: number; total: number; seconds: number; tokens: number; opened: string[]; openedUnderTest: string[]; error?: string }

const studies = JSON.parse(readFileSync(join(HERE, "study.json"), "utf8")) as Study & Record<string, Study>;
const chosen = studyKey ? studies[studyKey] : studies;
if (!chosen?.conditions) throw new Error(`unknown study ${studyKey}`);
const study: Study = chosen;
const grade = (await import(join(HERE, study.grader ?? "task/grade.ts"))).default as Grader;

async function sh(argv: string[], cwd: string): Promise<string> {
	const proc = Bun.spawn(argv, { cwd, stdout: "pipe", stderr: "pipe" });
	const [out, err] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text()]);
	if ((await proc.exited) !== 0) throw new Error(`${argv.join(" ")}: ${err.trim()}`);
	return out;
}

const repoGit = ["git", `--git-dir=${join(ROOT, ".git")}`, `--work-tree=${ROOT}`];

/** Tracked and untracked, non-ignored files of this checkout as they are on disk now. */
async function sourceFiles(): Promise<string[]> {
	const out = await sh([...repoGit, "ls-files", "-co", "--exclude-standard", "-z"], ROOT);
	return out.split("\0").filter((file) => file && existsSync(join(ROOT, file)) && !lstatSync(join(ROOT, file)).isDirectory());
}

export async function prepare(name: string, dir: string): Promise<void> {
	const condition = study.conditions[name];
	if (!condition) throw new Error(`unknown condition ${name}`);
	rmSync(dir, { recursive: true, force: true });
	mkdirSync(dir, { recursive: true });
	const removed = new Set(condition.remove);
	const kept = (study.presentInAll ?? []).filter((file) => removed.has(file));
	if (kept.length) throw new Error(`condition ${name} removes files present in all conditions: ${kept.join(", ")}`);
	for (const file of [...await sourceFiles(), ...(study.include ?? []).filter((file) => existsSync(join(ROOT, file)))]) {
		if (removed.has(file)) continue;
		mkdirSync(dirname(join(dir, file)), { recursive: true });
		cpSync(join(ROOT, file), join(dir, file));
	}
	symlinkSync(join(ROOT, "node_modules"), join(dir, "node_modules"));
	writeFileSync(join(dir, ".gitignore"), `${readFileSync(join(ROOT, ".gitignore"), "utf8")}\nnode_modules\n`);
	const git = ["git", "-c", "user.name=bench", "-c", "user.email=bench@localhost", "-c", "commit.gpgsign=false"];
	await sh([...git, "init", "-q", "-b", "main"], dir);
	await sh([...git, "add", "-A"], dir);
	await sh([...git, "commit", "-q", "-m", "base"], dir);
}

function skillFlags(condition: Condition): string[] {
	if (condition.skills === "none") return [];
	const native = ["--skill", nativeSkillsDir()];
	if (condition.skills === "native") return native;
	const bundled = readFileSync(join(ROOT, "docs", "skills.md"), "utf8").matchAll(/^\| `([a-z0-9-]+)` \|/gm);
	return [...native, ...[...bundled].flatMap((m) => ["--skill", join(ROOT, "skills", m[1] as string)])];
}

/** Paths a run read or searched, relative to its copy. */
function opened(tools: ToolCall[], dir: string): string[] {
	const paths = new Set<string>();
	for (const call of tools) {
		for (const key of ["path", "file", "file_path"]) {
			const value = call.args[key];
			if (typeof value === "string") paths.add(value.replace(`${dir}/`, "").replace(/^\.\//, ""));
		}
		const command = call.args.command ?? call.args.code;
		if (typeof command === "string") for (const file of study.textUnderTest) if (command.includes(file)) paths.add(file);
	}
	return [...paths].sort();
}

async function runOne(name: string, run: number, keep: string): Promise<Run> {
	const dir = join(resolve(keep), `${name}-${run}`);
	await prepare(name, dir);
	const condition = study.conditions[name] as Condition;
	const request = readFileSync(join(HERE, study.task), "utf8").trim();
	const reply = await askHost(skillFlags(condition), `${request}\n\n${RULES}`, dir, 40 * 60_000);
	writeFileSync(join(dir, ".bench-tools.json"), JSON.stringify(reply.tools, null, 1));
	let probes: Check[];
	try {
		probes = await grade(dir);
	} catch (error) {
		probes = [{ id: "grader-ran", pass: false, detail: String(error) }];
	}
	const seen = opened(reply.tools, dir);
	const result: Run = { condition: name, run, model: reply.model, probes, passed: probes.filter((c) => c.pass).length, total: probes.length, seconds: reply.seconds, tokens: reply.tokens, opened: seen, openedUnderTest: seen.filter((file) => study.textUnderTest.includes(file)) };
	if (reply.error) result.error = reply.error;
	process.stdout.write(`RUN ${name} #${run} ${result.passed}/${result.total} ${result.seconds}s ${result.tokens} tokens under-test opened: ${result.openedUnderTest.join(", ") || "none"}\n`);
	return result;
}

/** The diff each run left, with the condition hidden behind a shuffled id; the key goes to a separate file. */
async function blind(keep: string): Promise<void> {
	const runs = (JSON.parse(readFileSync(RESULT_FILE, "utf8")) as { runs: Run[] }).runs;
	const order = runs.map((r) => ({ r, k: Math.random() })).sort((a, b) => a.k - b.k).map((x) => x.r);
	const key: Record<string, string> = {};
	mkdirSync(join(keep, "blind"), { recursive: true });
	for (const [index, r] of order.entries()) {
		const id = `S${index + 1}`;
		key[id] = `${r.condition}-${r.run}`;
		const dir = join(keep, `${r.condition}-${r.run}`);
		await sh(["git", "add", "-A"], dir);
		const diff = await sh(["git", "diff", "--cached", "--", ".", ":!.bench-tools.json"], dir);
		writeFileSync(join(keep, "blind", `${id}.diff`), diff);
	}
	writeFileSync(join(keep, "blind-key.json"), JSON.stringify(key, null, 1));
	process.stdout.write(`blinded ${order.length} diffs into ${join(keep, "blind")}\n`);
}

if (command === "prepare") await prepare(rest[0] ?? "", resolve(rest[1] ?? ""));
else if (command === "run") {
	const keep = flag("--keep");
	if (!keep) throw new Error("run needs --keep <dir>");
	const runs = Number(flag("--runs") ?? "3");
	const cells = Object.keys(study.conditions).flatMap((name) => Array.from({ length: runs }, (_, i) => ({ name, run: i + 1 })));
	const results = await pool(cells, Number(flag("--concurrency") ?? "3"), ({ name, run }) => runOne(name, run, keep));
	mkdirSync(dirname(RESULT_FILE), { recursive: true });
	writeFileSync(RESULT_FILE, `${JSON.stringify({ host: await hostVersion(), date: new Date().toISOString().slice(0, 10), study, runs: results }, null, 1)}\n`);
} else if (command === "blind") await blind(resolve(rest[0] ?? ""));
else throw new Error("usage: run.ts prepare <condition> <dir> | run --runs <n> --keep <dir> | blind <dir> [--study <key>]");
