---
name: finish-pr
description: "Open a labeled PR and verify its head checks, or clean approved worktrees. Use when asked to finish a PR or clean worktrees. Not for history search (git)."
compatibility: "Instruction-only. Requires repository tools and GitHub CLI access for publication and CI monitoring."
metadata:
  version: "0.4.0"
  status: "unbenchmarked"
---

# Finish PR

Stop at the last action the user authorized. `$finish-pr cleanup` follows
the separate worktree procedure below.

| User said | Allowed | Not allowed |
| --- | --- | --- |
| create or update a PR | scoped commits, push, PR writes, without asking again | merge, workflow dispatch, scope growth |
| commit only | commits | push, PR |
| ship | whatever destination they named | deploy or merge by default |
| review, or authoring a skill about this work | nothing published | commit, push, PR |
| nothing explicit | inspect and prepare the exact payload | any write until approved |

Never infer authority to merge, dispatch a workflow, amend, force-push, or
expand scope. Never weaken a test or report an unverified check as passing.

## Cleanup mode (`$finish-pr cleanup`)

Only on an explicit request to clean local worktrees or branches (including
`~/.herdr/worktrees`). Follow [references/cleanup.md](references/cleanup.md):
read-only inventory, a dry-run table of exact targets, then removal of only the
targets the user approved, each rechecked right before removal. Publishing a PR
never authorizes cleanup. The `core.bare` rule below applies there too.

## 1. Inspect repository state

Read `AGENTS.md`, `CONTRIBUTING.md`, the PR template, and relevant workflow
files. Inspect `git status`, staged and unstaged diffs, recent commit messages,
remotes, the current branch and its base/head relationship, branch policy,
required checks, `gh auth status`, `gh pr list`, and `gh label list`.

- Use the host's `git`, `github` and `review-work` skills where available.
  Where `github` requires its SDK, use its equivalents for the `gh` operations
  below. On hosts with `git-master`, follow its `GIT_MASTER=1` convention.
- If `git config core.bare` prints `true` in a checkout with a worktree, run
  every Git command as `git --git-dir=.git --work-tree=.` and never change
  `core.bare`.
- Take the base from repository policy or the existing PR, not the default
  branch by assumption. Honor fork remotes.
- Keep unrelated and already-staged user changes. Never `git add .`.

Branching:

- On the default branch, a protected branch, or a detached HEAD, create a
  feature branch before committing.
- On an unrelated feature branch, create one only after identifying the intended
  starting ref, and keep the original branch.
- On a correctly scoped feature branch, reuse it.
- Name it by repository convention and the change. Confirm the name is unused
  and that the switch keeps the worktree state, then `git switch -c BRANCH`.
  Never stash, discard, or move unrelated changes.
- With preparation-only authority, don't create it; put the proposed name in the
  approval payload.

If auth or repository state makes publication unsafe, finish the independent
work and report the exact blocker.

## 2. Review, test, prepare

Review the diff for scope and correctness. max-build sits next to this
skill (both are core): run `node <skill-dir>/../max-build/scripts/slop.mjs check --base <base>`
and fix what it lists; `--accept "path:line reason"` is only for
keep-list comments, named in the PR. Write the PR body and commit bodies
to scratch files and run `slop.mjs prose` on them. Run the repository's existing tests
and real QA for the changed behavior; report exact commands and results, and
never claim a run that didn't happen. Tests assert machine behavior, not prose.
Fix in-scope failures without skipping, weakening, or deleting tests. Leave
unrelated findings out.

Commit messages follow repository convention. Use Conventional Commits (`feat`,
`fix`, `docs`, `refactor`, `test`, `build`, `ci`, `chore`) only when project
history or guidance uses them, or nothing else exists. Explain a breaking change
in the PR. Without commit authority, present the proposed message, paths,
PR title and body, base/head and labels for approval. Stop before staging.

When authorized, stage only reviewed paths, inspect the staged diff and
make scoped atomic commits. For “commit only”, report the commits and stop.

## 3. Publish or reuse the PR

With push authority, push the branch to its proper
remote. Push and PR events normally start CI per the workflow config; check
triggers, path and branch filters, and approval requirements.

For projects permitting hosted CI, `workflow_dispatch` is allowed only when
the workflow supports it and the user
explicitly authorized that CI scope: `gh workflow run WORKFLOW --ref HEAD` with
the inputs the workflow requires. Record the dispatch time and find the run by
workflow, event, ref and SHA. A successful dispatch is not a successful run.

Before creating a PR, look for an existing one and verify repository, head and
base. Update it instead of opening a duplicate.

```sh
gh pr list -R OWNER/REPO --head HEAD --base BASE --state open
gh pr view PR --json url,headRefName,baseRefName,headRefOid,labels
gh label list -R OWNER/REPO
gh pr create -R OWNER/REPO --base BASE --head HEAD --title TITLE --body BODY --label LABEL
gh pr edit PR --title TITLE --body BODY --add-label LABEL
```

Replace tokens with inspected values, quote arguments, and pass the full PR URL
as `PR` so forks don't collide. For a fork, verify the head owner and repository,
not just the branch name.

If `gh pr create` fails, look up the PR before retrying. The PR may exist
even if applying a label failed.

Labels: use only labels that exist. Pick the one matching the category (feature,
bug fix, documentation, maintenance). If none fits, omit `--label`, state the
category in the title or body, and report that no label matched. The body covers
purpose, scope, the QA actually run, and known risks, following the template,
with no check claimed before it's observed. Record the PR URL, base, branch,
head SHA, commit IDs, and labels.

## 4. Verify checks on the exact head

The user's own projects run checks locally with Bun and full suites on their
private Proxmox CI box (see `$max-test ci-test-rebuild`), not on GitHub Actions.
Never add a workflow or dispatch hosted CI to get a green badge. With no hosted
checks, the evidence is the local check command and its exit code on the pushed
head SHA, plus the CI box result when there is one; report "no hosted checks"
instead of waiting. The rest of this section applies only where hosted checks
exist.

Capture `headRefOid` from `gh pr view` first, then read the full check state:

```sh
gh pr checks PR --json name,state,bucket,link,workflow
gh pr checks PR --watch
```

The expected set comes from workflow config and repository policy, not from what
happens to be listed. Not success: empty or missing checks, skipped, cancelled,
pending (`gh pr checks` exits 8), or approval-blocked. Watch every relevant
check; don't fail fast.

Wait through an asynchronous monitor, never a child task or a foreground sleep
loop. In OmO, start `tool.monitor({description,command,filter})` inside `eval`
and return the handle (the host's equivalent only when `eval` is missing). Watch
`gh pr checks PR --watch`, or `gh run watch RUN_ID --exit-status` for one run.
For checks expected but not yet visible, monitor a bounded command that re-reads
`gh pr checks PR --json name,state,bucket,link,workflow` until one appears and
prints a sentinel matched by `filter`. If the bound passes, report the missing
coverage as a blocker.

Tie runs to this head. The first run on a branch may belong to an earlier push:

```sh
gh run list --branch HEAD --json databaseId,headSha,event,status,conclusion,workflowName,url
gh run view RUN_ID --json headSha,event,status,conclusion,url
```

A `pull_request` run can carry a merge-ref SHA that differs from the source
commit; match it through the PR and event, not a raw SHA comparison.

After all expected checks finish, re-read the head SHA. If it changed,
discard the stale verdict and watch the new head.

Failures: read `gh run view RUN_ID --log-failed`, fix only in-scope causes,
rerun the relevant tests and QA, and watch the new head when authorized. No blind
retries. Report permission, approval, or infrastructure failures that block
progress.

Stop when every expected check completed appropriately on an unchanged head, or
a real blocker is explained.

## 5. Report

PR URL, branch and base, final head SHA, commit IDs, labels, each check and run
link with its actual state, QA performed, and unverified gaps or blockers.
Missing, skipped, cancelled, or stale checks are never called green.

## Maintenance

Instruction-only: live PR and CI behavior stays unbenchmarked until exercised
with authorization. After installing or updating, reload the host's skills;
invoke with `/skill:finish-pr` or `$finish-pr`.

Revisit this procedure when GitHub CLI behavior, branch policy, required checks,
or workflow triggers change. Check `gh` syntax in the
[GitHub CLI manual](https://cli.github.com/manual/) (pages are named like
`gh_pr_checks`) and event behavior in
[Events that trigger workflows](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows).
These links are not evidence that a live command or workflow was exercised.
