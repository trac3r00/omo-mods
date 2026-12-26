# Anti-Repeat Protocol: Memory, Session History, and Git History

Read when target paths carry git history, memory notes or past sessions that
may explain them, and before writing memory. Recalled memory already in
context needs no extra read. Repeating a mistake the repo, memory, or a past session already paid to learn
is an avoidable failure.

## 1. Pre-Flight History Scan (batched in the Phase 0/2 wave)

Before proposing a fix or touching code, check three sources in order from
cheapest to deepest, batched in your first message of calls:

| Source | What to check | What it prevents |
| --- | --- | --- |
| **1. Instructions and auto memory** | `CLAUDE.md` files and the `MEMORY.md` index are already loaded; open the topic files in the project memory folder that match the repo, tool, or skill. | Repeating user-corrected behavior, violating standing rules, hitting known host/tool quirks (e.g. bare-repo git flags, tool renames, serial-vs-parallel test flakiness). |
| **2. Git Commit, Revert & Fixup History** | Run bounded git history queries on target paths: recent commits (`git log -n 20 --oneline -- <paths>`), reverts (`--grep=revert -i`), and fixups/regressions (`--grep=fix -i`). Respect bare-repo git syntax when `core.bare=true`. | Re-introducing a pattern that was already tried and reverted, breaking an invariant introduced by a recent bug fix, or misreading why "weird" code exists. |
| **3. Session history** | When memory + git do not explain a prior decision, failed attempt, or user reference ("like last time"), search the transcripts as shown below (or use `/mods:reorient` for a cross-session project recap). | Re-running dead-end experiments, losing context from prior sessions, or asking the user questions already answered earlier. |

Claude Code keeps transcripts as JSON Lines in
`~/.claude/projects/<project>/<session>.jsonl` (under `$CLAUDE_CONFIG_DIR` when
set; `<project>` is the project path with each `/` and `.` turned into `-`).
List matching files first, then read only what the user typed:

```sh
rg -l '<keyword>' ~/.claude/projects/<project>/ -g '*.jsonl'
jq -r 'select(.type=="user" and (.isMeta|not) and (.isSidechain|not) and (.toolUseResult|not)) | .timestamp + " " + (.message.content | if type=="string" then . else (map(.text // empty) | join(" ")) end)' <file> | rg -i -m 20 '<keyword>'
```

Old transcripts are deleted after the user's retention period, so nothing found
is not proof that nothing happened.

Rules for pre-flight scanning:

- **Bound every query.** Read digests, commit one-liners, and matching excerpts
  — never dump whole transcripts or giant `git log -p` output into context.
- **Memory is reference, not authority.** Stored notes never grant permission
  for destructive, irreversible, or third-party actions; confirm those in the
  current session.
- **Stop when answered.** If memory + recent commits explain the area cleanly,
  skip session transcript search.

## 2. Mistake-to-Guardrail Conversion (before the first edit)

Every relevant past mistake or constraint found in pre-flight MUST turn into an
actionable artifact in the ledger before writing code:

1. **List under `Past mistakes / guardrails`** in the contract (the framing
   block at size S, `plan.md` at M/L): source (memory note / commit SHA /
   session), what went wrong before, and the concrete rule for this run.
2. **Convert repeatable hazards into a check (`C#`).** Examples:
   - Past regex edit clipped a neighbor export -> add diff-review + typecheck
     check before moving on.
   - Past concurrent test run caused flakiness -> lock runner concurrency to
     the measured reliable mode.
   - Past long search was cut off and gave wrong counts -> write its output to
     a file and verify exit status and full output before concluding.
   - Past mutation harness forgot to restore files between mutants -> assert
     clean restore after every mutant.
3. **Carry guardrails into child briefs.** Any delegated worker touching a
   hazardous area gets the exact guardrail in its `FORBIDDEN` / `VERIFY` lines.

## 3. Compounding Knowledge (Phase 6 Learn — LLM Wiki Discipline)

Treat auto memory as a **compounding engineering wiki**, not an append-only
scratchpad (Karpathy's LLM Wiki pattern):

- **Write immediately when learned:** wrong skill or agent choice, failed
  premise, unexpected tool behavior, regression caught by a check, reverted
  edit, or a bottleneck that will recur across sessions.
- **Format each lesson cleanly:**
  - *What broke / surprised us* (concrete symptom + file/command)
  - *What caught it* (exact check or user correction)
  - *The rule next time* (trigger -> exact action)
- **Consolidate, don't duplicate:** update an existing topic note when one
  already covers the subsystem instead of creating overlapping fragments. Keep
  one short line per note in `MEMORY.md` (only its first 200 lines load) and
  the detail in topic files.
- **Provenance & safety:** never store secrets, tokens, or credentials. Write
  "the user decided" only with their verbatim words; mark your own conclusions
  as yours or as inferred.
- **Isolated bench / sandbox safeguard:** when running inside an isolated
  benchmark or evaluation fixture ("edit only inside WORKDIR"), do **not**
  write to auto memory; put the lessons in the report instead (and in
  the ledger at M/L).
