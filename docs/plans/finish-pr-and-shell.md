# Herdr shell cleanup and finish-pr skill

## Users and ideal state

The terminal user launches coding clients in the directory they chose, without
the custom zsh hook automatically creating a Herdr worktree. Other shell setup
remains byte-for-byte intact. Existing shells may retain functions until replaced.

The developer invokes `finish-pr` after implementation. The agent preserves
unrelated changes, follows the repository's commit and PR conventions, publishes
only with the user's authority, and follows CI to a result bound to the current
PR head. Reviewers receive a categorized PR with purpose, scope and actual test
evidence, not an unexplained diff or a stale green badge.

## Initial gaps and scope

- `~/.zshrc` sources `scripts/agent-worktree.zsh`; its nine client functions call
  the automatic worktree launcher inside Herdr.
- The repository has skill-authoring and review skills but no `finish-pr`.
- CI commands must distinguish pending, missing, skipped, cancelled, failed and
  successful checks, including PR heads that change while monitoring.
- This request authors the procedure. It does not publish a PR, make commits,
  trigger remote workflows, change Herdr settings or delete existing worktrees.

## Execution checklist

- [x] Inspect the exact shell hook and neighboring skill conventions.
- [x] Check official GitHub CLI commands and CI trigger behavior.
- [x] Remove only the hook comment and source line from `~/.zshrc`.
- [x] Create `skills/finish-pr/SKILL.md` and install an identical user copy.
- [x] Validate metadata, host loading, shell behavior and scenario coverage.
- [x] Report evidence and distinguish procedure review from live GitHub execution.

Run local work because both requested changes touch local user configuration;
the configured runner probe also reports no runners. Do not provision unrelated
infrastructure. Use two disjoint quick implementation lanes (shell and skill),
followed by a read-only verification node consuming both resulting files. The
lead independently checks the results. No team is needed: write scopes do not
overlap. Keep the current worktree; new worktrees and commits are outside scope.

## QA scenarios

1. Compare the resulting zshrc to the captured original with exactly the hook
   comment/source removed. Run `zsh -n ~/.zshrc`; require exit 0.
2. Start fresh interactive zsh with `HERDR_ENV=1`. Check `_omo_mods_agent` and
   `omo pi claude codex opencode gemini kimi grok hermes` are not hook functions.
   Do not launch an actual coding client merely to test this.
3. Parse frontmatter; require `name: finish-pr`, a nonempty quoted description,
   directory agreement, valid local reference paths, and one host-loaded skill.
   Compare repository and installed copies exactly.
4. Successful shipping: explicit authority, correct base/head, scoped staging,
   conventional message only where appropriate, existing labels, PR template,
   current-head CI completion and evidence links.
5. Existing PR: reuse by verified repository/head/base rather than duplicate.
6. Failed CI: collect failure logs, fix only in-scope causes, revalidate, push
   only with authority, then monitor the new head; never weaken checks.
7. Empty, skipped, cancelled or approval-blocked checks: explain their actual
   state and expected coverage; absence is never green.
8. Head changes during monitoring: invalidate old success and observe the new
   head. PR merge-ref runs must be associated through the PR, not assumed equal
   to the source commit.
9. No publication authority or review-only request: prepare a reviewable result
   without committing, pushing, posting or dispatching.
10. Record live PR/CI execution and implicit routing as untested unless actually
    exercised with authorization. This is an instruction-only package, not a
    benchmark claim.

## Accepted follow-up: branches and worktree cleanup

The user also requested new branches and another cleanup skill. Create
`feat/finish-pr-cleanup-skills` from this checkout's current HEAD without
resetting or moving files, and teach `finish-pr` to create or reuse an
appropriately scoped feature branch before committing.

Create `skills/cleanup-worktrees/SKILL.md` and an identical installed user copy.
Its user is a developer reclaiming completed local worktrees, including
`~/.herdr/worktrees`, without losing work or interrupting agents. Inventory and
propose exact targets first; ask for explicit approval before removals unless
those exact removals are already authorized. Creating the skill does not
authorize executing cleanup now.

- [x] Create the dedicated feature branch.
- [x] Add branch selection/creation to `finish-pr`.
- [x] Author and install `cleanup-worktrees`.
- [x] Verify clean merged candidates, dirty/untracked/ignored files, active
  processes, current/main/locked worktrees, unmerged and squash-merged branches,
  stale metadata, symlink/path boundaries, and unavailable Herdr discovery.

Cleanup procedure must inventory registered Git worktrees and Herdr workspace,
pane and agent state. Directory naming and age are not deletion evidence.
Use native non-force worktree removal and `git branch -d`, preserve remote
branches, and recheck state immediately before each approved deletion.
No `rm -rf`, forced deletion, broad pruning, session termination or actual
cleanup belongs to this authoring task.

## Verification evidence (2026-10-21)

- Captured original zshrc compared in the resident kernel with the final file:
  exact equality after removing only the two hook lines. No other bytes changed.
- `/bin/zsh -n /Users/cminseo/.zshrc` passed. Fresh `HERDR_ENV=1 /bin/zsh -ic`
  checked `_omo_mods_agent` and all nine client function names: none defined;
  output `PASS fresh interactive shell: no worktree wrapper functions`, exit 0.
- `git switch -c feat/finish-pr-cleanup-skills` exited 0, and
  `git branch --show-current` confirmed that branch. Existing branches remain.
- Both repository skills and installed copies loaded through the installed
  Senpi `loadSkillsFromDir` implementation without diagnostics. Full custom
  skill-root discovery returned each new name exactly once. Installed files
  compared equal to their repository sources.
- Installed `gh pr checks --help`, `gh run watch --help`, `gh pr create --help`
  and `herdr worktree remove --help` exited 0; used flags match their help.
- Independent workflow reviews covered the written scenarios. The first
  review lacked the original shell snapshot, fresh-shell result and installed
  copies; the lead supplied those checks above. Cleanup review gaps for
  uncertain ignored content, symlink registrations, missing mounts and explicit
  current/main exclusions were addressed. Standalone local branch inventory
  and two-level Herdr checkout discovery were also added.
- Lead walkthrough: commit-only authority does not publish; no matching label
  omits labels; ambiguous PR creation checks for an existing PR before retry;
  failed/missing/stale-head checks cannot produce green; cleanup retains
  dirty/active/current/main/locked/unknown/missing-mount/symlink targets, uses
  separate branch-removal approval, and keeps squash merges without ancestry.
- A child request with both names in `load_skills` completed six dry-run
  scenarios: commit-only did not publish, stale/absent CI was not done,
  unsafe/current cleanup candidates were retained, an approved standalone
  branch used non-force `branch -d`, and review-only authorized neither action.
  It confirmed the instruction names were present but could not distinguish
  host prepending from prompt content. Interactive slash-command dispatch and
  already-open-session reload were not exercised.

These are shell behavior, loader checks and instruction walkthroughs. No PR
was created, CI dispatched, branch deleted, or worktree removed. Live remote
execution, actual deletion and implicit skill selection are untested.
No new helper code or prose-pinning tests were added; the application build
and full suite were not run for these instruction-only additions.
No task-owned disposable scratch files or long-running processes remain.

### Final lead review

Recommendation: APPROVE for the scoped shell edit and instruction-only skills.
All five durable goal criteria have captured evidence. The final skill review
and loader checks were performed after the corrections described above; no
remaining blocker was found for authoring and installation. The six-case
instruction walkthrough is additional evidence, not a live integration test.
The shell check remains valid because its file has not changed since that run.
Publication, destructive cleanup and automatic routing remain explicitly
outside the exercised behavior.
