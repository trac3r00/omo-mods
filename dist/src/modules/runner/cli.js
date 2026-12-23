import { join } from "node:path";
import { extensionDataDir, resolveAgentDir } from "../../shared/paths.js";
import { assertDispatchable, configPath, DEFAULT_CONFIG, findRunner, readRunnerConfig, remoteOmo, userHome, writeRunnerConfig } from "./config.js";
import { writeStatusCache } from "./handoffs.js";
import { collectJob } from "./jobs.js";
import { jumpToSession, resumeOnRunner, runOnRunner, spacesPath } from "./launch.js";
import { describeRunnerPolicy, runnerPolicy } from "./policy.js";
import { defaultExec, probeAll, probeRunner, rankRunners, ssh } from "./remote.js";
import { quoteRemotePath } from "../../shared/shell.js";
import { pullRepo, pushRepo, quote } from "./sync.js";
import { switcherPane } from "./switch.js";
export const RUNNER_HELP = `omo-mods runner - heavy OmO work on remote runners (config: ${configPath(extensionDataDir(resolveAgentDir()))})
  runner policy                                Show the execution-only worker chain and coordinator responsibilities
  runner status [--json]                       Each runner: reachable, load, memory, omo version, live sessions and their workflow
  runner run <repo> <prompt...> [--to NAME] [--name LABEL]
                                               Run one isolated job, verify results locally, then discard its remote files
  runner resume <repo> <session.jsonl> [--to NAME]
                                               Continue a transcript in its own sandbox; collect when the session exits
  runner push <repo> [--to NAME]               Sync only (HEAD, unpushed commits, diff, untracked files, .omo/)
  runner pull <repo> --to NAME --job ID        Recover an ended job; retain remote files if verification fails
  runner pull <repo> [--to NAME]               Legacy shared checkout only: bring back .omo/ and stage changes
  runner switch                                Pane: every runner and session; Enter jumps to its space or opens one
  runner setup provider pve|ssh                Write the provider into config-omo-runner.json
  runner setup add NAME [host=H] [ip=IP] [user=U] [vmid=N] [cores=N] [memGb=N] [computeVia=ALIAS]
  runner setup remove NAME | setup show | setup check
                                               Register, drop, print or verify runners (check = ssh, omo, bun, gh on each)`;
function flag(argv, name) {
    const index = argv.indexOf(name);
    return index >= 0 ? argv[index + 1] : undefined;
}
function positional(argv) {
    const out = [];
    for (let i = 0; i < argv.length; i++) {
        if (argv[i] === "--to" || argv[i] === "--name" || argv[i] === "--job" || argv[i] === "--data-dir") {
            i++;
            continue;
        }
        if (argv[i]?.startsWith("--"))
            continue;
        out.push(argv[i]);
    }
    return out;
}
export function statusLines(statuses, now = Date.now()) {
    const lines = [];
    for (const s of statuses) {
        if (!s.up) {
            lines.push(`${s.runner.name}: DOWN${s.error ? ` (${s.error})` : ""}`);
            continue;
        }
        const live = s.sessions.filter((x) => x.live);
        const work = s.runner.computeVia ? `compute only via ${s.runner.computeVia}` : `${s.omoVersion ?? "omo not found"}, ${live.length} live session${live.length === 1 ? "" : "s"}`;
        lines.push(`${s.runner.name}: up, load ${s.load1?.toFixed(1) ?? "?"}/${s.cores ?? "?"} cores, ${s.availMb !== undefined ? `${(s.availMb / 1024).toFixed(0)} GB free` : "memory ?"}, ${work}`);
        for (const session of s.sessions.slice(0, 6)) {
            const repo = session.cwd.split("/").pop() ?? session.cwd;
            const age = Math.max(0, Math.round((now - session.lastAt) / 60000));
            lines.push(`  ${session.live ? "running" : "idle   "} ${repo}${session.workflow ? ` [${session.workflow}]` : ""} ${session.id.slice(0, 8)} "${session.title.slice(0, 60)}" (${age}m ago)${session.last ? `\n           ${session.last.slice(0, 110)}` : ""}`);
        }
    }
    return lines;
}
async function choose(config, to, exec) {
    if (to) {
        const named = findRunner(config, to);
        assertDispatchable(named);
        return named;
    }
    const runners = config.runners.filter((r) => !r.computeVia);
    if (runners.length === 0)
        throw new Error("no runners configured; run `omo-mods runner setup add NAME ...` or read skills/orchestrations/references/runners.md");
    const ranked = rankRunners(await probeAll(runners, exec));
    const best = ranked[0];
    if (!best || !best.up)
        throw new Error(`no runner reachable (${runners.map((r) => r.name).join(", ")})`);
    return best.runner;
}
export async function runnerCommand(argv, deps = {}) {
    const exec = deps.exec ?? defaultExec;
    const out = deps.out ?? ((text) => process.stdout.write(`${text}\n`));
    const dataDir = deps.dataDir ?? (argv[0] === "pull" ? flag(argv, "--data-dir") : undefined) ?? extensionDataDir(resolveAgentDir());
    const path = configPath(dataDir);
    const [command, ...rest] = argv;
    try {
        const config = readRunnerConfig(path);
        switch (command) {
            case "policy": {
                out(await describeRunnerPolicy());
                return 0;
            }
            case "status": {
                const statuses = await probeAll(config.runners, exec, Date.now, path);
                if (statuses.length > 0)
                    writeStatusCache(dataDir, statuses);
                if (argv.includes("--json"))
                    out(JSON.stringify(statuses, null, 2));
                else if (statuses.length === 0)
                    out(`no runners configured in ${path}`);
                else
                    out(statusLines(statuses).join("\n"));
                return statuses.every((s) => s.up) ? 0 : 1;
            }
            case "run": {
                const [repo, ...words] = positional(rest);
                const prompt = words.join(" ");
                if (!repo || !prompt) {
                    out(RUNNER_HELP);
                    return 2;
                }
                const runner = await choose(config, flag(rest, "--to"), exec);
                const name = flag(rest, "--name");
                const result = await runOnRunner({ repo, prompt, runner, ...(name ? { name } : {}), exec, log: out, spaces: spacesPath(dataDir) });
                out(`started on ${runner.name} in ${result.core ? "hc terminal" : "Herdr pane"} ${result.paneId} (space "${result.label}")`);
                out(`watch: ${result.core ? `hc read ${result.paneId}` : `herdr pane read ${result.paneId}`} | tail -20   automatic collection; recovery: omo-mods runner pull ${quote(result.cwd)} --to ${runner.name} --job ${result.jobId}`);
                return 0;
            }
            case "resume": {
                const [repo, sessionFile] = positional(rest);
                if (!repo || !sessionFile) {
                    out(RUNNER_HELP);
                    return 2;
                }
                const runner = await choose(config, flag(rest, "--to"), exec);
                const result = await resumeOnRunner({ repo, sessionFile, runner, exec, log: out, spaces: spacesPath(dataDir) });
                out(`resumed on ${runner.name} in ${result.core ? "hc terminal" : "Herdr pane"} ${result.paneId} (space "${result.label}")`);
                out(`automatic collection on exit; recovery: omo-mods runner pull ${quote(result.cwd)} --to ${runner.name} --job ${result.jobId}`);
                return 0;
            }
            case "push": {
                const [repo] = positional(rest);
                if (!repo) {
                    out(RUNNER_HELP);
                    return 2;
                }
                await pushRepo(repo, await choose(config, flag(rest, "--to"), exec), exec, out);
                return 0;
            }
            case "pull": {
                const [repo] = positional(rest);
                if (!repo) {
                    out(RUNNER_HELP);
                    return 2;
                }
                if (rest.includes("--job")) {
                    const id = flag(rest, "--job");
                    const to = flag(rest, "--to");
                    if (!id || !to)
                        throw new Error("Job recovery needs --to NAME --job ID");
                    const result = await collectJob(dataDir, findRunner(config, to), repo, id, exec);
                    out(`job ${id} exited ${result.exitCode}; verified ${result.result}; remote sandbox removed`);
                    return 0;
                }
                const runner = await choose(config, flag(rest, "--to"), exec);
                const result = await pullRepo(repo, runner, join(userHome(), ".omo", "mods", "runner-staging"), exec);
                out(`pulled .omo/ from ${runner.name}; staged in ${result.stagingDir}:`);
                out(`  changes.patch (${result.patchBytes} bytes) -> git apply; untracked.tgz -> tar -xzf ... -C <repo>; new-commits.txt (${result.newCommits}); ${result.sessions} session transcript(s) -> omo --rebind <file>`);
                return 0;
            }
            case "switch": {
                if (config.runners.length === 0) {
                    out(`no runners configured in ${path}`);
                    return 1;
                }
                const pane = switcherPane({
                    refresh: () => probeAll(config.runners, exec, Date.now, path),
                    jump: async (row) => {
                        if (!row.session)
                            return "nothing selected";
                        const result = await jumpToSession({ runner: row.runner, session: row.session, localCwd: userHome(), spaces: spacesPath(dataDir) });
                        return result.action === "focused" ? `focused pane ${result.paneId}` : `opened pane ${result.paneId} with omo --session ${row.session.id.slice(0, 8)}${result.attach ? `; show it with: ${result.attach}` : ""}`;
                    },
                });
                if (!deps.watch)
                    throw new Error("switch needs a terminal pane (run inside Herdr: omo-mods runner switch)");
                await deps.watch(pane);
                return 0;
            }
            case "setup":
                return setup(rest, config, path, exec, out);
            default:
                out(RUNNER_HELP);
                return command === undefined || command === "help" || command === "--help" ? 0 : 2;
        }
    }
    catch (error) {
        out(String(error instanceof Error ? error.message : error));
        return 1;
    }
}
async function setup(argv, config, path, exec, out) {
    const [action, ...rest] = argv;
    if (action === "provider") {
        const provider = rest[0];
        if (provider !== "pve" && provider !== "ssh") {
            out("usage: omo-mods runner setup provider pve|ssh");
            return 2;
        }
        writeRunnerConfig(path, { ...config, provider: provider });
        out(`provider = ${provider} (${path})`);
        return 0;
    }
    if (action === "add") {
        const [name, ...pairs] = rest;
        if (!name) {
            out("usage: omo-mods runner setup add NAME [host=H] [ip=IP] [user=U] [vmid=N] [cores=N] [memGb=N] [omo=PATH] [srcDir=PATH] [computeVia=ALIAS]");
            return 2;
        }
        const entry = { name };
        for (const pair of pairs) {
            const [key, value] = pair.split("=", 2);
            if (value === undefined)
                continue;
            if (key === "vmid" || key === "cores" || key === "memGb")
                entry[key] = Number(value);
            else if (key === "host" || key === "ip" || key === "user" || key === "omo" || key === "srcDir" || key === "computeVia")
                entry[key] = value;
        }
        const runners = config.runners.filter((r) => r.name !== name).concat(entry);
        writeRunnerConfig(path, { ...config, runners });
        out(`${config.runners.some((r) => r.name === name) ? "updated" : "added"} ${name} (${runners.length} runner${runners.length === 1 ? "" : "s"}) in ${path}`);
        return 0;
    }
    if (action === "remove") {
        const name = rest[0];
        if (!name) {
            out("usage: omo-mods runner setup remove NAME");
            return 2;
        }
        writeRunnerConfig(path, { ...config, runners: config.runners.filter((r) => r.name !== name) });
        out(`removed ${name}`);
        return 0;
    }
    if (action === "show" || action === undefined) {
        out(JSON.stringify(config, null, 2));
        return 0;
    }
    if (action === "check") {
        const { runnerCheck } = await runnerPolicy();
        let failures = 0;
        for (const runner of config.runners) {
            if (runner.computeVia) {
                const status = await probeRunner(runner, exec, Date.now, undefined, path);
                if (!status.up)
                    failures++;
                out(`${runner.name}: ${status.up ? `${status.hostname} | compute only via ${runner.computeVia}` : status.error}`);
                continue;
            }
            const result = await ssh(runner, `hostname; export PATH=$HOME/.bun/bin:$PATH; omo=${quoteRemotePath(remoteOmo(runner))}
"$omo" --version 2>/dev/null || echo "omo missing"
bun --version 2>/dev/null || echo "bun missing"
gh auth status >/dev/null 2>&1 && echo "gh ok" || echo "gh not logged in"
${runnerCheck} 2>&1 || echo "runner policy missing prerequisites"`, exec, { timeoutMs: 30_000 });
            if (result.code !== 0) {
                failures++;
                out(`${runner.name}: unreachable (${result.stderr.trim().split("\n")[0] ?? `ssh exit ${result.code}`})`);
                continue;
            }
            const lines = result.stdout.trim().split("\n");
            const bad = lines.some((l) => /missing|not logged/.test(l));
            if (bad)
                failures++;
            out(`${runner.name}: ${lines.join(" | ")}`);
        }
        return failures === 0 ? 0 : 1;
    }
    if (action === "init") {
        writeRunnerConfig(path, structuredClone(DEFAULT_CONFIG));
        out(`wrote defaults to ${path}`);
        return 0;
    }
    out("usage: omo-mods runner setup provider|add|remove|show|check|init");
    return 2;
}
