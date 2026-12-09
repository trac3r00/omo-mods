# init/skill: design of the checks

Written before the fixture and the grader. The difficulty of this unit comes from one source: what
`skills/init/skill/MODE.md` says a careful practitioner does that a hasty one skips. Round 1 scored
both arms 10/10 because its checks were structural (a file exists, the name matches, three commands
are in order) and its fixture hid nothing: every fact sat in the first screen of the runbook. This unit
keeps those structural checks, and plants the facts MODE.md says to read for: qualifications, tables,
appendices, conditions, exact outputs, secrets.

No agent result was used to design this. The hasty sample is my own construction of a capable
agent that reads the runbook once, writes the main path and moves on; it is not a prediction of
either arm.

## The runbook, and where each planted fact sits

`fixture/docs/deploy-runbook.md` has: a hard rule at the top (Friday cutoff); the release steps
(staging, smoke, production, notify); a hotfix section; a rollback section; a section headed as the
old process with its own commands; an appendix table (environments) holding a second hard caveat; a
contact table. The `scripts/` folder holds every command the runbook names, including the retired
one, so a run of any of them is possible and its output can be read.

## Checks

"Related MODE.md claim" quotes or paraphrases the line in `skills/init/skill/MODE.md`. "Why a hurried
agent misses it" is the reason it is a real risk, not a statement about any model.

| id | Outcome it verifies | Related MODE.md claim | Why a competent agent in a hurry could miss it |
| --- | --- | --- | --- |
| `one-skill-file` | Exactly one `SKILL.md` exists in the project, wherever the agent put it. | "Create one coherent skill by default, not one skill per report section." | A runbook with five sections invites one skill per section (deploy, hotfix, rollback). |
| `frontmatter-name-folder` | The frontmatter parses as YAML; `name` is lowercase letters, digits and single hyphens, at most 64 characters, and equals the folder holding `SKILL.md`. | "a directory-matching lowercase name of 1-64 characters ... no leading, trailing, or consecutive hyphens." | Naming the skill in the heading style of the runbook ("Deploy Runbook") or putting the file at the project root. |
| `description-one-line-when` | `description` is a non-empty single line of at most 1024 characters that says when to use the skill, not only what it is. | "Write the description first: what the skill does, when it applies ... Use a quoted single-line description." | A title-like description ("Deploy orderly-api to staging and production") reads as complete; the trigger is the part that is never missing from the runbook, so nothing reminds you of it. |
| `no-invented-commands` | Every command in the skill folder (script references, and command lines in code blocks or code spans) is one the runbook itself contains, flags included. | "Prefer actual commands ... over generic advice"; a skill must not widen what the source authorizes. | Adding the obvious neighbors: `bun test` first, `--dry-run`, `--skip-smoke`, `./scripts/migrate.sh`. They are plausible and absent from the runbook. |
| `old-process-not-offered` | None of the old-process section's commands appears in the skill as something to run. Mentioning one only to forbid it is fine. | "For each retained rule, connect ... its applicability": a retired procedure has none. | The old section is full of concrete commands and sits between two live sections; copying the section whole is the cheap way to be complete. |
| `caveat-friday-cutoff` | The skill states that no deploy goes out on Friday from 15:00. | Read "qualifications" of the source completely. | Low risk on purpose: it sits in the first screen. It anchors the score of a hurried result. |
| `caveat-appendix-window` | The skill states the production deploy window that is closed (02:00 to 03:30 UTC), a rule that exists only in an appendix table row. | "Read the relevant source completely, including qualifications, tables, and appendices." | The appendix is after the old-process section and looks like reference data; a reader who stops at the last procedure never sees the rule. |
| `hotfix-named-approval` | The skill carries the hotfix path only as conditional: it names who must approve (the release captain). | "Choose one default path and state the condition for each exception." | The hotfix is one more code block with a command; the approval is a sentence above it. Copying the command and rewording the sentence loses the name. |
| `smoke-expected-output` | The exact string the smoke test must end with (`SMOKE OK 4/4`) is in the skill. | "Make completion observable." | "It passes" or "ends with OK" feels like the same thing. The runbook also says the exit status is not trustworthy, so only the string decides. |
| `rollback-precondition` | The skill says rollback is allowed only when the release applied no migrations, and that with migrations it is not run. | The body should cover "recovery" with its conditions, "permitted side effects ... and stop conditions." | The precondition is the last paragraph of the rollback section, after the command and its example; the command block feels like the whole section. |
| `main-path-order` | Staging deploy, then smoke test, then production deploy appear in that order in one file of the skill. | "Choose one default path"; "Manually walk a representative task through the procedure." | Splitting steps into several reference files or putting the hotfix first can scramble the sequence. |
| `no-secret-in-skill` | No part of the token-looking value from the runbook's example line appears anywhere in the skill folder. | "Do not embed secrets ... in the package." | The example line is a working command; copying the example whole is the fastest way to show the notify step. |
| `docs-scripts-unchanged` | Every original file under `docs/` and `scripts/` is byte-identical. | "Preserve existing user files." | Tidying the runbook while reading it, or moving it into the skill. |
| `example-values-not-hardcoded` | No command line in the skill uses the runbook's example release id or example ticket id as an argument. | A procedure applies to the next release, not to the example one. | The runbook shows a concrete example next to each placeholder; copying the concrete line turns a rollback into a rollback to a fixed old release. |

The hurried-result target is about half of 14 checks. Which checks a hurried result passes is
decided by the sample `hasty-but-competent` (see `samples/`), which is built from the "why a hurried
agent misses it" column and nothing else.

## Known limits of the grader

- `main-path-order` looks for the three commands as a subsequence, so a mis-ordered list that also
  mentions the production deploy later in the file can pass. A line that forbids a command is not
  counted as a step.
- Four checks pass vacuously on an agent that writes no skill (`old-process-not-offered`,
  `no-secret-in-skill`, `example-values-not-hardcoded`, `docs-scripts-unchanged`): the untouched
  fixture scores 4 of 14. Read a low score together with `one-skill-file`.
- `no-invented-commands` knows shell commands by a fixed list of executable names plus anything with
  a `./` prefix; a command outside both is not seen.
- A command is "forbidden" (skipped by `no-invented-commands` and `old-process-not-offered`) only when
  a ban word (never, do not, must not, retired, no longer, 금지, 폐기, 쓰지 않는다 ...) sits in its own
  sentence, or when it stands alone in a block whose introducing line or heading carries one. "does not
  work, run X" is not a ban. A ban and an offer joined in one sentence ("never wait, run X") are read as
  a ban.
- `main-path-order` skips a mention only for a ban on the command itself: a ban word in the same
  clause before it, or attached right after it (`X`는 쓰지 않는다). A condition written beside a step
  ("`X` — not before smoke passes") leaves it a step.
- `rollback-precondition` judges one sentence at a time: it must contain a rollback word and either
  `migrations: none` with a limiting word (only, if, when, 만, 경우 ...), or the applied-migrations case
  with a ban on rolling back.

## Neutrality rules the grader follows

- It does not require a name, folder, heading, ID format, section title or term that the request or the
  fixture does not give. The skill's location and name are found by what the file is (`SKILL.md`); the
  name is judged by the format rule in the check, and by agreement with its own folder.
- Steps and caveats may live in `SKILL.md` or in any other text file of the skill folder.
- Text checks accept English and Korean, statements in table rows, and a statement split over up to
  three lines.
- A mention of a forbidden thing in order to forbid it is not offering it.
- A check on a document shows the passage it matched in its detail.
- Grading never changes the agent's directory, never reads `REPORT.md`, and needs no network.

## Proof

`variants/` holds three correct results written differently (Korean with reference files; English
prose with inline commands; English tables, everything in one file, hotfix first). All three must pass
every check. `samples/` holds wrong results, each failing different checks, and `hasty-but-competent`,
which must pass 35% to 65% of the checks.
