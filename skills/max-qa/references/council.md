# Council and second-model review

`council` asks three models from different providers and repeats until they
agree. `sol loop` asks one other model, a GPT Sol unless the user names another.
Both read only. A plain code review stays with `review-work`; use this when the
user asks for a council, a sol loop, or models from other providers.

The request covers review calls and, when the user also asked for the change,
fixes to it. It does not cover commits, pushes or PR comments: on an open PR,
leave the fixes local and say they wait for a push.

## Before the first round

Run the checks. If the user also asked for the change, fix what you already know
is wrong; otherwise list it in the brief. Take the base from
`git merge-base <target branch> HEAD`. Write the brief and the diff, untracked
files included, to a scratch folder. Leave secrets and unrelated changes out:
every reviewer's provider receives what you put there.

```text
Review only. Do not edit, commit, push, comment or start other agents.
Repo: <absolute path>   Diff: <scratch>/diff.patch against <base sha>
Intent: <one or two sentences>   Out of scope: <list>
Checks: <results, including missing or already failing ones>
Read the surrounding code. Find real bugs, broken callers and mismatches with
the intent. Prefer the smallest change. Name code, guards or tests that should
go. Ask for a test only with the realistic regression it catches.
Reply:
VERDICT: APPROVE or CHANGES   SCORE: <n>/10
S1 [blocker|should|nit] [new|pre-existing] <file>:<line> <problem>. Fix: <suggestion>
Report a kind of bug once and list every place in the diff that has it.
Pre-existing means the base commit has it too.
APPROVE when no new blocker or should is open; nits and pre-existing bugs may remain.
```

## Calling the models

`omo --list-models` shows what this machine can reach. Take one strong model per
provider family (for example Claude Opus, GPT Sol or Astra, Gemini Pro), reached
through a subscription where there is one. A pay-per-use provider needs the
user's consent. Check quota before the call and use the next model of that
family when it is spent.

```sh
omo -p --no-session --no-skills --no-model-fallback --permission-preset read-only \
  --tools read,grep,glob --model <provider/model>:high "$(cat <scratch>/brief.txt)" < /dev/null
```

`--no-model-fallback` keeps a second Claude from answering as the GPT reviewer.
Run the three in parallel, from the repository. If fewer than three families
answer, report how many did; never present two as a council.

## Rounds

For a review without permission to edit, do one round, check the findings and
report. Otherwise:

1. Wait for every reviewer before editing. Check each finding against the code
   meanwhile, and set its severity yourself. Check `pre-existing` against the
   base commit. Such a finding does not block: report it, and fix it only when
   the user asked or this change makes it worse.
2. Fix blockers and `should` findings with the smallest change, and prove each
   one. Search the diff for the same mistake and fix every place, not only the
   line a reviewer named. Answer a wrong finding with the line or output that
   refutes it. Decline nits in one line. Never add code or tests to raise a score.
3. Rerun the checks and compare `git diff --shortstat <base>`. If the change
   grew well beyond the request, stop and ask.
4. Send the next round the original brief and a list of closed findings, each
   with its fix or refutation. Round 2 gets the whole new diff. From round 3 send
   only what changed since the last round. Open findings come back as `resolved`
   or `still open: <reason>`.
5. A closed finding stays closed unless a reviewer brings new evidence. From
   round 3, a new finding on code that did not change since the last round counts
   only as a blocker.

A council ends when every reviewer approves, a sol loop when no blocker or
`should` is open. Limit: 3 rounds, or 5 for security, permissions, data loss
or concurrency. Reaching the limit is not approval: give both sides in two lines
each, say whether the approach itself is the problem, and let the user decide.

## Report

One table with real scores and a column for every round. Write `no score` where a reviewer gave none.

| Reviewer | Round 1 | Round 2 |
| --- | --- | --- |
| `<provider/model>` | 7/10 CHANGES | 9/10 APPROVE |

Add what changed, what was declined and why, pre-existing bugs left alone, and
the diff size before and after.
With an open PR and permission to edit it, put the table in its description,
not in a comment. Delete the scratch folder.
