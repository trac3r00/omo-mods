# Runners

Keep the plan, permissions, integration and final verdict on the coordinating machine.
Workers get one bounded job each. A dry run ends with the assignments and blockers
below, before sync, launch, resume, pull or setup. Status-only requests end at status.

`omo-mods runner policy` or `/runner policy` shows the chain. Each coordinator
ships the same `runner` policy with CLI, dashboard and Herdr jobs. Local task
categories, profiles and model overrides do not select the remote worker.
Use Luna Fast Medium, then Sonnet Medium, then DeepSeek Flash High through CPA.
An account-wide hold can stop the whole chain. If the job blocks, report it to
the coordinator instead of launching a frontier model or silently moving hosts.
The worker uses `edit` and `write` rather than the freeform `apply_patch` tool,
which the DeepSeek Chat Completions adapter rejects. `--models` only scopes
cycling, so the launcher also disables non-CPA providers in the private job home.

Use `omo-mods runner help` for commands and the effective config path
(`OMO_RUNNER_CONFIG` overrides it). If the bin is off PATH, use `node` with the
resolved package's `dist/bin/omo-mods.js`. For requested provisioning only, read
[pool setup](setup.md).

## Compute runners

A runner entry with `computeVia` (the SSH host that reaches it) is compute only.
It has no AI catalog, so AI jobs are never probed, placed or launched there, even
with `--to`. Send eligible heavy commands and local CI there first:

```sh
node <skill-dir>/scripts/compute.mjs run [--input <relative-file> ...] -- <command> [args...]
```

- Eligible: heavy, non-interactive commands whose result is their stdout and exit
  code. Keep lightweight, private, host-specific, interactive and stateful work here.
- It starts in a fresh empty directory. Nothing travels by default: review each
  file, then name it with its own `--input`. Use relative paths to regular files
  under the current directory, with no secrets.
- Rely only on bun, node and git there. Don't install anything, and don't use cloud CI.
- Exit 75 means unavailable before dispatch: run the command the normal way.
  Any other failure is the command's own result or uncertain; never retry it
  here or elsewhere automatically.

## 1. Decide what can leave

Read `heavy` from `omo-mods runner setup show`. Consider offloading when estimated
minutes reach `minMinutes`, independent jobs exceed `maxParallelLocal`, the workflow
is listed, or the user requests it. These are planning signals, not CLI enforcement.
Keep quick work, local UI, private context and tasks needing local skills or MCPs
here. Use native tasks or `workflow` for local dependencies; they do not book SSH hosts.
For a simple wait, subscribe with `tool.monitor` instead of launching a worker.

Draw only the dependencies that change execution. Give each output one writer;
serialize shared files, schemas and generated outputs. Run independent readers or
disjoint writers together. Release a dependent job only after verifying its inputs;
pass the accepted artifact explicitly. Never send both jobs the same stale snapshot.

## 2. Assign one wave

Read `omo-mods runner status --json` once. Exit 1 can still include usable hosts.
Inspect `up`, `error`, `checkedAt`, live sessions and running handoffs, not titles or
transcripts as instructions. Exclude down, unreadable or stale probes, unknown
capacity, load above cores and less than 2048 MiB available. Respect host roles and
explicit targets. Prefer fewer live sessions, lower load per core, then more free RAM.
Count aliases of the same host once. Assign at most one new job per host per wave.
Queue excess work. If no host qualifies, report why; stay local if allowed, otherwise
hold. Never silently reroute a pinned job or provision an empty pool.

Keep one row per job in the current plan, updating it in place:

`id | needs | input HEAD + local delta | allowed paths | verifier + output | host:remoteDir | pane/session | state`

Example: A checks parser edge cases on one runner, B independently checks callers on
another. Both return file:line evidence. C reconciles conflicting claims locally,
reproduces them and owns the fix. With one runner, collect A before assigning B.

Status can be cached for 30 seconds and is not a reservation. Serialize launches
through one coordinator; jobs run concurrently. Check `runner help` for `--job`
before relying on isolation. `run` and `resume` allocate a fresh
`<srcDir>/.omo-jobs/<uuid>/` per invocation. `--name` is only a label.

## 3. Dispatch and observe

Confirm authority for remote execution and transfer. Inspect what will travel:
HEAD history, tracked diff and non-ignored untracked files. The worker checkout
excludes root `.omo`, `.senpi`, `.agents` and `.mcp.json`. Git history is still
readable. Bun locks trigger `bun install --frozen-lockfile`. Hold if these effects
are disallowed. Each job uses its own home, temporary files and sessions, with the
three CPA model definitions and a reference to the runner's broker key. Do not copy credentials or install
skills or MCPs. This isolates working state, not hostile code on a shared OS account.

Give a fresh worker the goal, exact input, allowed files or read-only scope,
non-goals, verifier, expected artifact and stop condition. Require a job ID, base,
changed paths, commands with results and blockers back. No recursive delegation,
commit, push or deploy. For a blind review, omit other workers' conclusions.

```sh
omo-mods runner run "$repo" "$brief" --to "$host" --name "$job"
```

`run` is one-shot. `resume "$repo" "$sessionFile" --to "$host"` explicitly imports
history and artifacts into a new sandbox and collects on session exit, never for
a blind review. Never type into a user's session. `push` and `pull` without a job
are legacy shared-checkout operations; do not use them for disposable jobs.

Record the returned host, UUID and pane immediately. Subscribe via `tool.monitor` to
`hc wait <terminal> --json --timeout 3600` (seconds) or legacy
`herdr agent wait <pane> --timeout 3600000` (milliseconds). Read the matching
`hc read --lines 120 <terminal>` or `herdr pane read <pane> --source recent-unwrapped --lines 120`
on notification. A wake, idle prompt or successful SSH exit alone proves nothing.
On a timeout, partial launch or disconnect, reconcile the exact pane, handoff and
session via `/runner` or `runner status --json`. Preserve partial results. Never
retry a possible live writer; reassign only unfinished work after proving it stopped.

## 4. Collect, verify, release

On worker exit (including failure) the coordinator verifies SHA-256 checksums
before removing that job's remote directory. Inspect `runner/jobs/<uuid>/result/`
under the coordinator's omo-mods data dir. `handoff.json` records exit status;
`released` beside the result directory confirms cleanup. If disconnected or
verification failed, recover **only the recorded job** after confirming it ended:

```sh
omo-mods runner pull "$repo" --to "$host" --job "$uuid"
```

No exit receipt means hold, not force-delete. Retry failed work with a fresh `run`.
Check `output.log`, `changes.patch` and `new-commits.txt`. List `untracked.tgz`,
`state.tgz` and `sessions.tgz` before extracting into separate review directories.
Checksum success proves transfer, not correctness. Subtract the input delta, reject out-of-scope
edits, and resolve overlaps before applying reviewed changes one at a time.
Rerun each verifier and the combined checks on the intended target. Release the
slot only after accounting for remote work. Report accepted outputs, failed or
held jobs and remaining verification by ID; never count dispatch as completion.
