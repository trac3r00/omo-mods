import { createHash, randomUUID } from "node:crypto";
import { createReadStream, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join, posix, resolve } from "node:path";
import { assertDispatchable, remoteOmo, remoteSrcDir, sshTarget } from "./config.js";
import { runnerPolicy } from "./policy.js";
import { ssh } from "./remote.js";
import { quoteRemotePath } from "../../shared/shell.js";
import { bash, must, quote } from "./sync.js";
export function jobDirectory(dataDir, id) {
    if (!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id))
        throw new Error("Invalid runner job id");
    return join(dataDir, "runner", "jobs", id);
}
const timeoutMs = 600_000;
// A fresh checkout has no shared refs, reflog, ignored build products or prior .omo state.
export async function prepareJob(dataDir, repo, runner, exec, input, log) {
    assertDispatchable(runner);
    const jobId = randomUUID();
    const cwd = resolve(repo);
    const name = basename(cwd);
    if (!name || /[\r\n]/.test(name))
        throw new Error("Invalid runner repository name");
    const git = "git --git-dir=.git --work-tree=.";
    const head = (await must(bash(exec, `${git} rev-parse --verify HEAD`, { cwd }), "runner HEAD")).trim();
    const target = sshTarget(runner);
    const parent = quoteRemotePath(`${remoteSrcDir(runner)}/.omo-jobs`);
    const root = (await must(ssh(runner, `set -eu; umask 077; mkdir -p ${parent}; cd ${parent}; mkdir ${jobId}; cd ${jobId}; pwd -P`, exec), "create sandbox")).trimEnd();
    if (!root.startsWith("/") || !root.endsWith(`/.omo-jobs/${jobId}`) || root.includes("\n"))
        throw new Error("Unexpected runner job directory");
    const remoteDir = `${root}/work/${name}`;
    const job = { jobId, cwd, name, head, remoteDir, host: runner.name, target };
    const local = jobDirectory(dataDir, jobId);
    const remote = (script) => `set -eu; umask 077; cd ${quote(root)}; ${script}`;
    const send = (source, script, label) => must(bash(exec, `${source} | ssh -o BatchMode=yes ${quote(target)} ${quote(remote(script))}`, { cwd, timeoutMs }), label);
    const work = quote(remoteDir);
    const exclude = "':(exclude).omo' ':(exclude).senpi' ':(exclude).agents' ':(exclude).mcp.json'";
    try {
        mkdirSync(local, { recursive: true, mode: 0o700 });
        writeFileSync(join(local, "job.json"), JSON.stringify(job), { flag: "wx", mode: 0o600 });
        log?.(`job ${jobId} -> ${runner.name}:${remoteDir}`);
        await send(`${git} bundle create - HEAD`, `cat > input.bundle; mkdir work home sessions tmp; git clone -q input.bundle ${work}; rm input.bundle; cd ${work}; test "$(git rev-parse HEAD)" = ${quote(head)}; git remote remove origin; git sparse-checkout set --no-cone '/*' '!/.omo/' '!/.senpi/' '!/.agents/' '!/.mcp.json'`, "runner checkout");
        await send(`${git} diff --binary ${head} -- . ${exclude}`, `cat > input.patch; if test -s input.patch; then git -C ${work} apply --whitespace=nowarn < input.patch; fi; rm input.patch`, "runner diff");
        await send(`${git} ls-files --others --exclude-standard -z -- . ${exclude} | COPYFILE_DISABLE=1 tar -czf - --null -T -`, `tar -xzf - -C ${work}`, "runner untracked files");
        if ("sessionFile" in input) {
            const file = resolve(input.sessionFile);
            if (!file.endsWith(".jsonl"))
                throw new Error("Expected a .jsonl transcript for runner resume");
            const artifacts = file.slice(0, -6) + "-artifacts";
            await send(`cd ${quote(dirname(file))} && COPYFILE_DISABLE=1 tar -czf - -- ${quote(basename(file))} ${existsSync(artifacts) ? quote(basename(artifacts)) : ""}`, "mkdir migrate; tar -xzf - -C migrate", "runner resume");
        }
        await must(ssh(runner, remote("cat > run.sh"), exec, { input: await jobCommand(job, runner, input) }), "upload worker command");
    }
    catch (error) {
        // No process has been launched and there is no worker output to recover.
        await must(ssh(runner, `cd ${parent} && test ! -e ${jobId}/started && rm -rf -- ${jobId}`, exec), `remove incomplete job ${jobId}`);
        throw error;
    }
    return job;
}
// The native OmO plugin contributes resources during startup, even with --no-skills/--no-extensions.
const blockedMcps = { mcpServers: { _ast_grep: { enabled: false }, context7: { enabled: false }, grep_app: { enabled: false } } };
async function jobCommand(job, runner, input) {
    const { runnerSetup, runnerArgs } = await runnerPolicy();
    const root = posix.resolve(job.remoteDir, "../..");
    const args = "prompt" in input ? `--print ${quote(`Assigned job:\n${input.prompt}`)} </dev/null` : `--rebind ${quote(`${root}/migrate/${basename(input.sessionFile)}`)}`;
    return `set -euo pipefail
umask 077
cd ${quote(root)}
job=$PWD
omo=${quoteRemotePath(remoteOmo(runner))}
export PATH="$HOME/.bun/bin:$PATH"
agent="$job/home/.omo/agent"
mkdir -p "$agent"
printf '%s\\n' '{"memory":{"enabled":false},"enabled_skills":[],"telemetry":{"enabled":false}}' > "$job/home/.omo/omo.json"
printf '%s\\n' ${quote(JSON.stringify(blockedMcps))} > "$agent/mcp.json"
{
${runnerSetup}
export HOME="$job/home" TMPDIR="$job/tmp" XDG_CACHE_HOME="$job/home/.cache" XDG_CONFIG_HOME="$job/home/.config" XDG_DATA_HOME="$job/home/.local/share"
export OMO_HOME="$HOME/.omo" OMO_MEMORY_HOME="$HOME/.omo/memory"
export OMO_CODING_AGENT_SESSION_DIR="$job/sessions"
export BUN_INSTALL_CACHE_DIR="$job/tmp/bun-cache" BUN_RUNTIME_TRANSPILER_CACHE_PATH="$job/tmp/bun-transpiler"
export XDG_STATE_HOME="$job/home/.local/state" TMP="$job/tmp" TEMP="$job/tmp" NODE_COMPILE_CACHE="$job/tmp/node-cache"
cd ${quote(job.remoteDir)}
  if test -f bun.lock || test -f bun.lockb; then bun install --frozen-lockfile; fi
  exec_runner_omo "$omo" ${runnerArgs.map(quote).join(" ")} \\
    --no-approve --no-skills --no-extensions --no-prompt-templates --no-context-files --no-nested-agents --exclude-tools memory --omo-senpi-builtin-mcps-disabled --omo-senpi-ast-grep-disabled --omo-senpi-memory-disabled --omo-senpi-bundled-skills-disabled --session-dir "$job/sessions" ${args}
} 2>&1 | tee "$job/output.log"`;
}
const outputs = ["changes.patch", "new-commits.txt", "untracked.tgz", "state.tgz", "sessions.tgz", "output.log"];
export function readJob(dataDir, id) {
    const job = JSON.parse(readFileSync(join(jobDirectory(dataDir, id), "job.json"), "utf8"));
    if (job.jobId !== id || job.name !== basename(job.cwd) || !job.remoteDir.endsWith(`/.omo-jobs/${id}/work/${job.name}`) ||
        !job.remoteDir.startsWith("/") || posix.resolve(job.remoteDir) !== job.remoteDir || !/^[a-f0-9]{40,64}$/.test(job.head)) {
        throw new Error("Invalid runner job receipt");
    }
    return job;
}
/** Never extract worker archives over a user's checkout. Publish the complete verified set atomically. */
export async function collectJob(dataDir, runner, repo, id, exec) {
    assertDispatchable(runner);
    const job = readJob(dataDir, id);
    if (runner.name !== job.host || sshTarget(runner) !== job.target || resolve(repo) !== job.cwd)
        throw new Error("Job does not match host or repository");
    const local = jobDirectory(dataDir, id);
    const result = join(local, "result");
    const root = posix.resolve(job.remoteDir, "../..");
    const handoff = `"$HOME/.omo/agent/runner-handoffs/${id}.json"`;
    const ended = await must(ssh(runner, `cat ${handoff}`, exec), "job not confirmed ended");
    const record = JSON.parse(ended);
    if (record.id !== id || record.cwd !== job.remoteDir || record.state !== "ended" || !Number.isInteger(record.exitCode)) {
        throw new Error("Job not confirmed ended; sandbox retained");
    }
    const parent = quoteRemotePath(`${remoteSrcDir(runner)}/.omo-jobs`);
    const guard = `set -eu; test "$(cat ${handoff})" = ${quote(ended.trimEnd())}; cd ${parent}; test ! -L ${id}; cd ${id}; test "$(pwd -P)" = ${quote(root)}; test -d started`;
    const pack = `set -euo pipefail
umask 077
${guard}
dest=$PWD
if test -f SHA256SUMS; then cat SHA256SUMS; exit 0; fi
tar -czf sessions.tgz sessions
cd ${quote(job.remoteDir)}
git diff --binary ${job.head} > "$dest/changes.patch"
git log --oneline ${job.head}..HEAD > "$dest/new-commits.txt"
git ls-files --others --exclude-standard -z -- . ':(exclude).omo' | tar -czf "$dest/untracked.tgz" --null -T -
if test -d .omo; then tar -czf "$dest/state.tgz" .omo; else tar -czf "$dest/state.tgz" -T /dev/null; fi
cd "$dest"
sha256sum ${outputs.join(" ")} > manifest.tmp
mv manifest.tmp SHA256SUMS
cat SHA256SUMS`;
    const manifest = await must(ssh(runner, `bash -c ${quote(pack)}`, exec, { timeoutMs }), "pack job results");
    const hashes = manifest.trimEnd().split("\n");
    if (hashes.length !== outputs.length)
        throw new Error("Invalid job checksum manifest");
    const published = existsSync(result);
    const stage = published ? result : mkdtempSync(join(local, "receiving-"));
    try {
        for (const [i, name] of outputs.entries()) {
            const path = join(stage, name);
            if (!published) {
                const cat = `cd ${quote(root)} && cat ${name}`;
                await must(bash(exec, `ssh -o BatchMode=yes ${quote(job.target)} ${quote(cat)} > ${quote(path)}`, { timeoutMs }), `receive ${name}`);
            }
            const digest = createHash("sha256");
            for await (const chunk of createReadStream(path))
                digest.update(chunk);
            if (hashes[i] !== `${digest.digest("hex")}  ${name}`)
                throw new Error(`Job checksum failed for ${name}; sandbox retained`);
        }
        if (!published) {
            writeFileSync(join(stage, "handoff.json"), ended);
            writeFileSync(join(stage, "SHA256SUMS"), manifest);
            renameSync(stage, result);
        }
    }
    finally {
        if (!published)
            rmSync(stage, { recursive: true, force: true });
    }
    await must(ssh(runner, `${guard}; test "$(cat SHA256SUMS)" = ${quote(manifest.trimEnd())}; sha256sum -c SHA256SUMS >/dev/null; cd ..; rm -rf -- ${id}; rm -f ${handoff}`, exec, { timeoutMs }), `verified ${result}, remote cleanup`);
    writeFileSync(join(local, "released"), "");
    return { result, exitCode: Number(record.exitCode) };
}
