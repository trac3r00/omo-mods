---
name: finish-pr
description: "Open, babysit, modernize or take over a PR; clean approved worktrees. Use for finishing PRs, 'full send' or 'full stop'. Not for history search (git)."
compatibility: "Instruction-only. Needs git and an authenticated GitHub CLI (gh)."
metadata:
  version: "0.6.0"
  status: "unbenchmarked"
---

# Finish PR

Stop at the last action the user authorized. `/mods:finish-pr cleanup` follows
the separate worktree procedure below.

| User said | Allowed | Not allowed |
| --- | --- | --- |
| create or update a PR | scoped commits, push, PR writes, without asking again | merge, workflow dispatch, scope growth |
| commit only | commits | push, PR |
| ship | whatever destination they named | deploy or merge by default |
| `full send` | proof, scoped commits, push, PR and the merge, through the gate in [delivery.md](references/delivery.md) | `--admin`, scope growth, production |
| `full stop` | the same up to a PR that is ready to merge | any merge, auto-merge or merge queue |
| babysit, modernize, take over, catch up | what [delivery.md](references/delivery.md) lists for that phrase | merge, closing, anyone else's PR |
| review, or authoring a skill about this work | nothing published | commit, push, PR |
| nothing explicit | inspect and prepare the exact payload | any write until approved |

These phrases count only as the user's own words in this request. Read
[delivery.md](references/delivery.md) first for any of them, for the PR text
and before posting a comment.

Beyond that table, never infer authority to merge, dispatch a workflow, amend, force-push, or
expand scope. Never weaken a test or report an unverified check as passing.

## Cleanup mode (`/mods:finish-pr cleanup`)

Only on an explicit request to clean local worktrees or branches (including
`~/.herdr/worktrees`). Follow [references/cleanup.md](references/cleanup.md):
read-only inventory, a dry-run table of exact targets, then removal of only the
targets the user approved, each rechecked right before removal. Publishing a PR
never authorizes cleanup. The `core.bare` rule below applies there too.

## 1. Inspect repository state

Read `CLAUDE.md`, `AGENTS.md`, `CONTRIBUTING.md`, the PR template, and relevant workflow
files. Inspect `git status`, staged and unstaged diffs, recent commit messages,
remotes, the current branch and its base/head relationship, branch policy,
required checks, `gh auth status`, `gh pr list`, and `gh label list`.

- Use `gh` through `Bash` with `--repo owner/name` on every repository call, and check
  `gh <command> --help` before relying on a flag. If `gh` is missing or signed out, use a
  GitHub MCP server the session has, otherwise report the blocker.
- For an independent review before publishing, run the `mods:gate-reviewer` agent.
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

Asked only “커밋할까, PR 올릴까?” or “is this ready to commit?”: run
`node "${CLAUDE_PLUGIN_ROOT}/skills/max-build/scripts/harness.mjs" check`, answer with its `ship`
line and reasons, and stop. The question is not permission to do either.
If it cannot run, read `git status`, `git log <base>..HEAD` and the diff
yourself: uncommitted work with one purpose is a commit, several purposes are
several, and a clean branch with commits is ready for a PR.

Review the diff for scope and correctness. Run
`node "${CLAUDE_PLUGIN_ROOT}/skills/max-build/scripts/slop.mjs" check --base <base>`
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
explicitly authorized that CI scope: `gh workflow run` with
the inputs the workflow requires. Record the dispatch time and find the run by
workflow, event, ref and SHA. A successful dispatch is not a successful run.

Before creating a PR, look for an existing one and verify repository, head and
base. Update it instead of opening a duplicate.

Find candidates with `gh pr list --state all --head BRANCH`, raise `--limit` when the
result is full, and confirm the head owner, repository, branch and base with
`gh pr view --json` so forks don't collide. Check `gh label list` before
`gh pr create` or `gh pr edit`, then verify the result.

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
private Proxmox CI box (see `/mods:max-test ci-test-rebuild`), not on GitHub Actions.
Never add a workflow or dispatch hosted CI to get a green badge. With no hosted
checks, the evidence is the local check command and its exit code on the pushed
head SHA, plus the CI box result when there is one; report "no hosted checks"
instead of waiting. The rest of this section applies only where hosted checks
exist.

Capture the head SHA with `gh pr view NUMBER --json headRefOid` first, then read the
full `gh pr checks NUMBER` result.

The expected set comes from workflow config and repository policy, not from what
happens to be listed. Not success: empty or missing checks, skipped, cancelled,
pending, or approval-blocked. Watch every relevant
check; don't fail fast.

Wait with `gh pr checks NUMBER --repo owner/name --watch`, without `--fail-fast`, as a
`Bash` call with `run_in_background` (or under `Monitor`), and act on its completion
message. Never poll by hand or give the wait to an agent. Exit 8 means checks are still
pending. Treat no reported checks and a wait that ended early as missing coverage.
`--watch` does not pin a commit: compare `headRefOid` before and after, and restart
verification if the head moved.

Tie runs to this head. The first run on a branch may belong to an earlier push:

Use `gh run list --branch BRANCH` and `gh run view` to confirm the branch, SHA, event and conclusion.

A `pull_request` run can carry a merge-ref SHA that differs from the source
commit; match it through the PR and event, not a raw SHA comparison.

After all expected checks finish, re-read the head SHA. If it changed,
discard the stale verdict and watch the new head.

Failures: inspect `gh run view RUN --log-failed` including per-job errors, fix only in-scope causes,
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
with authorization. After installing or updating, run `/reload-plugins`;
invoke with `/mods:finish-pr`.

Revisit this procedure when GitHub CLI behavior, branch policy, required checks,
or workflow triggers change. Check `gh` syntax in the
[GitHub CLI manual](https://cli.github.com/manual/) (pages are named like
`gh_pr_checks`) and event behavior in
[Events that trigger workflows](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows).
These links are not evidence that a live command or workflow was exercised.
