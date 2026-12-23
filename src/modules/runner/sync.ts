import { mkdirSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { shellQuote } from "../../shared/shell.ts";
import { assertDispatchable, type RunnerEntry, remoteHome, remoteSrcDir, sshTarget } from "./config.ts";
import { type Exec, defaultExec, ssh } from "./remote.ts";

export interface RepoInfo {
	cwd: string;
	name: string;
	origin: string;
	branch: string;
	head: string;
	upstream?: string;
	remoteDir: string;
}

export function bash(exec: Exec, script: string, options: { cwd?: string; input?: string; timeoutMs?: number } = {}) {
	const cd = options.cwd ? `cd ${quote(options.cwd)} && ` : "";
	return exec(["bash", "-o", "pipefail", "-c", cd + script], options);
}

export async function must(promise: ReturnType<Exec>, what: string): Promise<string> {
	const result = await promise;
	if (result.code !== 0) throw new Error(`${what} failed (${result.code}): ${result.stderr.trim().split("\n").slice(-6).join("\n")}`);
	return result.stdout;
}

export async function repoInfo(repo: string, runner: RunnerEntry, exec: Exec = defaultExec): Promise<RepoInfo> {
	const cwd = resolve(repo);
	const git = (args: string) => bash(exec, `git ${args}`, { cwd });
	const origin = (await git("remote get-url origin")).stdout.trim();
	const branch = (await must(git("rev-parse --abbrev-ref HEAD"), "git rev-parse")).trim();
	const head = (await must(git("rev-parse HEAD"), "git rev-parse HEAD")).trim();
	const upstream = (await git("rev-parse --abbrev-ref --symbolic-full-name @{u}")).stdout.trim();
	const name = basename(cwd);
	return { cwd, name, origin, branch, head, ...(upstream ? { upstream } : {}), remoteDir: `${remoteSrcDir(runner)}/${name}` };
}

export interface PushResult extends RepoInfo {
	diffBytes: number;
	bundled: boolean;
}

export async function pushRepo(repo: string, runner: RunnerEntry, exec: Exec = defaultExec, log: (line: string) => void = () => undefined): Promise<PushResult> {
	assertDispatchable(runner);
	const r = await repoInfo(repo, runner, exec);
	if (!r.origin) throw new Error(`${r.cwd} has no origin remote; the runner needs a clone source`);
	log(`push ${r.name} (${r.branch} @ ${r.head.slice(0, 7)}) -> ${runner.name}:${r.remoteDir}`);
	const srcDir = remoteSrcDir(runner);
	await must(
		ssh(runner, `set -e; mkdir -p ${srcDir}; if [ ! -d ${r.remoteDir}/.git ]; then gh auth setup-git >/dev/null 2>&1 || true; git clone -q ${quote(r.origin)} ${r.remoteDir}; fi; cd ${r.remoteDir}; git remote set-url origin ${quote(r.origin)}; git fetch -q origin || true`, exec, { timeoutMs: 600_000 }),
		"remote clone/fetch",
	);
	const have = (await ssh(runner, `cd ${r.remoteDir} && git rev-parse --verify -q ${r.head} >/dev/null && echo yes || echo no`, exec)).stdout.trim();
	let bundled = false;
	if (have !== "yes") {
		const bundle = `/tmp/omo-runner-${r.name}.bundle`;
		const range = r.upstream ? `${r.upstream}..HEAD` : "HEAD";
		await must(bash(exec, `git bundle create -q ${bundle} ${range} 2>/dev/null || git bundle create -q ${bundle} --all`, { cwd: r.cwd }), "git bundle");
		await must(exec(["scp", "-q", bundle, `${sshTarget(runner)}:/tmp/`]), "scp bundle");
		await must(ssh(runner, `cd ${r.remoteDir} && git fetch -q ${bundle} '+refs/*:refs/omo-runner/*' 2>/dev/null || git fetch -q ${bundle} HEAD`, exec), "fetch bundle");
		bundled = true;
	}
	await must(ssh(runner, `cd ${r.remoteDir} && git checkout -q -f -B ${quote(r.branch)} ${r.head} && git clean -qfd -e .omo`, exec), "remote checkout");
	const diff = (await must(bash(exec, "git diff --binary HEAD", { cwd: r.cwd }), "git diff")).toString();
	if (diff.length > 0) await must(ssh(runner, `cd ${r.remoteDir} && git apply --whitespace=nowarn`, exec, { input: diff }), "apply diff");
	await must(
		bash(
			exec,
			`{ git ls-files --others --exclude-standard -z; if [ -d .omo ]; then printf '.omo\\0'; fi; } | COPYFILE_DISABLE=1 tar -czf - --null -T - 2>/dev/null | ssh -o BatchMode=yes ${sshTarget(runner)} ${quote(`cd ${r.remoteDir} && tar -xzf - 2>/dev/null; find . -name '._*' -not -path './node_modules/*' -delete; true`)}`,
			{ cwd: r.cwd, timeoutMs: 600_000 },
		),
		"copy untracked files",
	);
	await ssh(runner, `cd ${r.remoteDir} && export PATH=${remoteHome(runner)}/.bun/bin:$PATH && if [ -f bun.lock ] || [ -f bun.lockb ]; then bun install --frozen-lockfile >/dev/null 2>&1 || bun install >/dev/null 2>&1 || true; fi`, exec, { timeoutMs: 600_000 });
	log(`pushed: HEAD${bundled ? " (bundled unpushed commits)" : ""}, tracked diff ${diff.length} bytes, untracked files, .omo/ state`);
	return { ...r, diffBytes: diff.length, bundled };
}

export interface PullResult {
	stagingDir: string;
	patchBytes: number;
	newCommits: number;
	sessions: number;
}

export async function pullRepo(repo: string, runner: RunnerEntry, stagingRoot: string, exec: Exec = defaultExec, now = () => new Date()): Promise<PullResult> {
	assertDispatchable(runner);
	const r = await repoInfo(repo, runner, exec);
	const stamp = now().toISOString().replace(/[:.]/g, "-");
	const dir = join(stagingRoot, `${r.name}-${stamp}`);
	mkdirSync(dir, { recursive: true });
	const target = sshTarget(runner);
	await bash(exec, `ssh -o BatchMode=yes ${target} ${quote(`cd ${r.remoteDir} && [ -d .omo ] && tar -czf - .omo || true`)} | tar -xzf - -C ${quote(r.cwd)} 2>/dev/null || true`, { timeoutMs: 600_000 });
	const patch = (await ssh(runner, `cd ${r.remoteDir} && git diff --binary ${r.head}`, exec)).stdout;
	writeFileSync(join(dir, "changes.patch"), patch);
	await bash(exec, `ssh -o BatchMode=yes ${target} ${quote(`cd ${r.remoteDir} && git ls-files --others --exclude-standard -z | tar -czf - --null -T -`)} > ${quote(join(dir, "untracked.tgz"))}`);
	const log = (await ssh(runner, `cd ${r.remoteDir} && git log --oneline ${r.head}..HEAD`, exec)).stdout.trim();
	writeFileSync(join(dir, "new-commits.txt"), `${log}\n`);
	const sessionsDir = `${remoteHome(runner)}/.omo/agent/sessions/${sessionKey(r.remoteDir)}`;
	const listed = await bash(exec, `ssh -o BatchMode=yes ${target} ${quote(`[ -d ${sessionsDir} ] && cd ${sessionsDir} && tar -czf - . || true`)} | tar -xzf - -C ${quote(dir)} 2>/dev/null; ls ${quote(dir)} | grep -c '\\.jsonl$' || true`);
	return { stagingDir: dir, patchBytes: patch.length, newCommits: log ? log.split("\n").length : 0, sessions: Number(listed.stdout.trim()) || 0 };
}

export function sessionKey(absoluteDir: string): string {
	return `--${absoluteDir.replace(/^\//, "").replace(/\//g, "-")}--`;
}

export const quote = shellQuote;

export function quoteRemotePath(path: string): string {
	return path === "~" ? '"$HOME"' : path.startsWith("~/") ? `"$HOME"/${quote(path.slice(2))}` : quote(path);
}
