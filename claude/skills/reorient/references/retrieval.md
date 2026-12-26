# Evidence retrieval

Use this as a source checklist, not a mandate to scan unrelated accounts.
Read another skill by invoking it, such as `/mods:herdr`, not through a machine-fixed
path.

## Source order

1. Existing journal and this project's auto memory index and topic files.
2. Live request, current session, goal, task list, agents and workspace identity.
3. Canonical project intent and workflow documents.
4. Relevant session lineage and original messages/tool outcomes.
5. Git content/history and read-only forge records.
6. Evidence-driven expansion to resolve gaps or contradictory claims.

Order guides retrieval cost, not authority. A source has authority only for
the claims it can support. A test log proves its run, not all current behavior.

## Auto memory, transcripts and active sessions

`<config>` is `$CLAUDE_CONFIG_DIR`, or `~/.claude` when that is unset. Below it:

| Source | Location |
| --- | --- |
| Auto memory | `projects/<project>/memory/`: `MEMORY.md` is the index, with one topic file per memory. All worktrees of a repository share one folder. The `autoMemoryDirectory` setting can move it. |
| Transcripts | `projects/<project>/<session>.jsonl`, one JSON record per line |
| Delegated agents | `projects/<project>/<session>/subagents/` |
| Large tool outputs | `projects/<project>/<session>/tool-results/` |

`<project>` is normally the absolute path with separators written as `-`, such as
`-home-user-work-my-repo`. Transcripts follow the directory a session ran in, so a
worktree or former path can have its own folder. List `projects/` and match names; don't
guess one.

- Only the start of `MEMORY.md` loads into a session. Read the file for the rest, and
  the topic files on demand.
- Search transcripts with `rg -l` for task IDs, issue numbers, errors and goal wording,
  then read the matching records in bounded ranges. The record format is internal to
  Claude Code, so check the fields you see instead of assuming a schema.
- Claude Code deletes transcripts after `cleanupPeriodDays` (30 days by default). A
  missing older session is a coverage gap, not proof that no work happened.
- Memory and transcripts of unrelated projects are out of scope. Record access denial
  and continue elsewhere; do not search around the guard.
- Use the live task list, agent messages and, where available, `claude agents --json` to
  distinguish pending, finished, cancelled and lost work. Saved transcript or task state
  is a historical checkpoint, not live proof.
- Do not dump environment values. Discover MCP resources only through the session's
  resource tools and respect their access scope.
- For history from OMO, use `/mods:session-continuity`, then raw evidence for claims.
  Include delegated agents when checking whether work was already done.
- Correlate sessions through repository identity and concrete task IDs, not
  similar folder names alone. Exclude unrelated projects and explain ambiguity.
- Check linked artifacts when tool output was truncated. Missing artifacts are
  gaps, not successful results. Summarize decisions without private reasoning.
- Use `/mods:herdr` (its live-process reference) only if actual terminal/process inspection is needed
  and authorized; neither a stale transcript nor pane title proves live state.
- Reading active siblings never permits steering them: no task messages,
  terminal input, cancellation or process termination as recap work.

## Git

Run read-only commands in the selected repository. Useful probes:

```sh
git rev-parse --show-toplevel --git-common-dir
git rev-parse HEAD
git branch --show-current
git status --short --branch
git worktree list --porcelain
git rev-list --max-parents=0 HEAD
git diff --stat
git diff --cached --stat
git log -n 30 --date=iso-strict --format=fuller
```

These are starting probes, not evidence of a complete audit. Inspect relevant
diffs and untracked files with file tools, excluding secrets/generated bulk.
Discover upstream/remotes without copying embedded credentials. Read historical
files with `git show REVISION:PATH` where needed. Follow
goal/decision lineage farther than the initial log page. Record shallow/missing
history. Do not fetch merely to make local remote-tracking refs look current.
Inspect the configured upstream and merge-base when available; absence is not
an error to repair. For the chosen journal path, `git log --all -1 -- <path>`
and sibling worktree files can reveal divergent copies; a latest timestamp alone
does not establish a canonical branch. Record unresolved divergence.

## PRs, issues, reviews and CI

Use an authenticated `gh` through `Bash`, or read-only forge tools the session has. Verify
repository identity and current API/CLI fields before requesting them. Query
open records and relevant closed/merged predecessors; paginate within stated
scope. Inspect bodies, changes, review decisions and unresolved threads, CI
checks and their exact head SHA. Record API observation times.

Report missing authentication/network/API capabilities precisely. A cached PR
summary is historical. No PR discovered is different from a completed query
returning zero PRs. Do not write comments, resolve reviews or change records.

## Finite research and evidence quality

Build short query lanes from project aliases, former paths, issue/PR/session
IDs, components/errors and origin-goal wording. Track lanes and coverage.
Search once broadly enough to locate relevant work, read it, then expand only
where the goal audit needs it. Follow citations to originals; do not turn a
chain of summaries into corroboration. Record the observation that could
disprove a lesson or inference. Recheck live state at the end rather than
performing repeated full rediscovery.
