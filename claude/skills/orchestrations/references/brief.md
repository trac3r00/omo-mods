# Brief and report templates

Copy the brief into `<run>/<job>/brief.md` and fill every section. The child sees only this file and the
repository: a fact missing here is a fact the child must rediscover or guess.

## Brief

```markdown
# <job id>: <goal in one line>

## Goal
<the outcome, as the user would check it>

## Context
- Repository: the assigned current directory; use relative paths only.
- Relevant files: <paths, with one line each on why they matter>
- Facts already established: <what the orchestrator found, with the command or file that shows it>
- Ruled out: <approaches tried or rejected, and why>

## You own
<the only files or globs you may change; ask nothing, change nothing else>

## Steps
1. <concrete step>
2. ...

## Acceptance checks
Each must pass; run them yourself before reporting.
- `<command>` -> <expected result>

## Must not
- No git commit, push, installs, delegation or network.
- Do not skip, delete or weaken an existing test.
- <job-specific limits>

## Report
Return your final response in the format below, then stop.
```

## Report

```markdown
STATUS: done | blocked | failed
<one sentence: what now works>

## Changed
- <path>: <what changed>

## Checks
- `<command>` -> <the literal result line>

## Open
<blockers, assumptions, anything unverified; "none" if none>
```

The first line is read by `scripts/orch.mjs status`; anything other than `STATUS: done`, `STATUS: blocked`
or `STATUS: failed` is treated as malformed and the job is sent back.
