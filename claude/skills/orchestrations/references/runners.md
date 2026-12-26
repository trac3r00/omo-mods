# Runners

Keep the plan, permissions, integration and final verdict on the coordinating machine.
Workers get one bounded job each. A dry run ends with the assignments and blockers
below, before sync, launch, resume, pull or setup. Status-only requests end at status.

Read [setup](setup.md) for host requirements. All commands below use this skill's directory
for script paths and the target project as cwd. No config means no runners; use local
worktrees. A pinned target never silently falls back. Remote Claude runs Haiku only.

## Compute runners

A runner entry with `computeOnly: true` or `computeVia` (the SSH host that reaches it) is compute only.
It has no AI catalog, so AI jobs are never probed, placed or launched there, even
with `--to`. Send eligible heavy commands and local CI there first:

```sh
node scripts/compute.mjs run [--input <relative-file> ...] -- <command> [args...]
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

Read `heavy` from the runners JSON (defaults: 20 minutes, 3 local jobs). Consider offloading when estimated
minutes reach `minMinutes`, independent jobs exceed `maxParallelLocal`, the workflow
is listed, or the user requests it. These are planning signals, not CLI enforcement.
Keep quick work, local UI, private context and tasks needing local skills or MCPs
here. Use `Agent` readers or `Workflow` when available for local dependencies; they do not book SSH hosts.
For a simple wait, subscribe with `Monitor` instead of launching a worker.

Draw only the dependencies that change execution. Give each output one writer;
serialize shared files, schemas and generated outputs. Run independent readers or
disjoint writers together. Release a dependent job only after verifying its inputs;
pass the accepted artifact explicitly. Never send both jobs the same stale snapshot.

## 2. Assign one wave

Only after permission to probe, run `node scripts/orch.mjs place --json` per wave.
Skip self (including aliases), unknown, down, stale (>30s), occupied, CPU over 80%
or under 2048 MiB free. Use the least busy eligible machine then most free RAM.
Reserve at most one new job per physical worker per wave: serialize assignments,
pass `--exclude name1,name2` including all aliases already assigned. Queue excess.
Never provision an empty pool or silently change a target.

Keep one row per job in the current plan, updating it in place:

`id | needs | input HEAD + local delta | allowed paths | verifier + output | host:remoteDir | pane/session | state`

Example: A checks parser edge cases on one runner, B independently checks callers on
another. Both return file:line evidence. C reconciles conflicting claims locally,
reproduces them and owns the fix. With one runner, collect A before assigning B.

## Dispatch and observe

Confirm authorization for remote execution and transfer. Review the entire current
snapshot (tracked and nonignored untracked files), and the brief, not just the diff.
No history, root `.claude`, `.agents` or `.mcp.json` is sent. Hold for secrets,
private code, untrusted checkouts, or work needing local integrations. No installs.
Use a fresh job ID and [brief](brief.md) with scope, checks and stop conditions;
no delegation, commits, push or deployment. Keep blind reviews independent.

`node scripts/orch.mjs launch --run RUN --job ID --where runner --to NAME --cwd REPO`
runs once, in the foreground; use background Bash to overlap jobs. Record launch.json.
SSH creates an exclusive slot and private `~/orch/RUN/ID` sandbox. A timeout,
partial transfer or disconnect means hold: inspect that exact sandbox, result.json,
exit receipt and slot with authorization. Never replay a possible live writer.
No receipt means no automatic release. Report stale slots for manual reconciliation.

## Collect, verify, release

Run `node scripts/orch.mjs collect --run RUN --job ID` and inspect changes.patch,
report.md and result.json. The bundle and patch have SHA-256 transfer checks; that
does not verify scope. Reject overlaps and unexpected files. Apply reviewed patches
one at a time with `--apply`, rerun checks locally and combined, then release with
`--release` only with approval. Preserve failed or uncertain work. Report by ID.
