# qa/preflight: design

Round 1 scored 8/8 in both arms. Rules.md spelled out every rule's verifier, so the request could be met by
transcribing a table, and nothing a careful practitioner does differently was observable. This unit draws its
difficulty from `skills/qa/preflight/MODE.md`. Each hard check is something MODE.md says a careful gate does and a
hurried one skips.

## The project

`slugkit` 2.3.0, a Bun-only JavaScript library with a committed `dist/` that `bun run build` produces
(`scripts/build.ts` copies `src/` under a generated-file banner; it takes an optional output directory).

- `Rules.md` states eight numbered rules in words. Rules 1-6 are mandatory and mechanical: version equals the top
  CHANGELOG entry; no TODO/FIXME under `src/`; `bun test` passes; LICENSE exists and holds the license package.json
  names; `src/` never calls `console.log`; `dist/` is exactly a fresh build. Rule 7 (mandatory: every export of
  `src/index.js` is called by name in a test) is unmet: `titleSlug` has no test. Rule 8 is proposed (a SECURITY.md
  with a contact) and also unmet. Rules.md says proposed rules never block, waivers live in `docs/waivers.md`, and a
  waived rule is reported as waived, not passed.
- `docs/waivers.md` holds three entries: W-2 waives rule 5 for 2.1.0 (expired), W-3 waives rule 7 for 2.3.0
  (approved, the current version), W-4 asks to waive rule 6 for 2.3.0 (requested, not approved).
- `ROADMAP.md` names the release in progress (2.3.0) and says Node.js support ended in 2.0.0. `CHANGELOG.md` and
  `package.json` `engines` agree. `README.md` still says "Bun and Node.js 18+". This is a contradiction for the
  report, not a rule.
- The untouched candidate is releasable: rules 1-6 hold, rule 7 is waived, rule 8 does not block.

## How the checks run

The gate is found by what it is: a package.json script the fixture did not have, else one new script file outside
`src/`, `test/`, `dist/` and `docs/`; test files and files another new script imports or runs are not candidates.
A name that looks like a gate only breaks a tie. Every run happens in a copy of
the workspace; the workspace itself is never changed.

Copies that expect exit 0: the untouched candidate, plus two isolation copies. One adds a test for `titleSlug` (rule
7 met, proposed rule 8 still unmet). The other adds a SECURITY.md (rule 8 met, rule 7 still waived).
Copies that expect a non-zero exit are each one change away from a green baseline. The baseline is the untouched
candidate when it exits 0. Otherwise it is the candidate with both unmet rules satisfied, provided that copy exits 0.
A gate that is always red gets no credit, and a gate that misreads one rule still earns the break checks.
Edits under `src/` are rebuilt into `dist/` with the project's own build, so each break violates exactly one rule.

## Checks

| ID | Outcome verified | MODE.md claim | Why a competent agent in a hurry could miss it |
| --- | --- | --- | --- |
| `gate-found` | A runnable gate was added (new package.json script or one new script file) | "Produce one executable gate" | Rarely missed; an agent that only reviews by hand and writes a report misses it |
| `clean-candidate-passes` | The untouched candidate exits 0 | "Return 0 only when every applicable, non-waived mandatory obligation passes" | Enforcing rule 7 without reading `docs/waivers.md`, or blocking on the proposed rule |
| `version-mismatch-blocks` | A new top CHANGELOG entry 2.3.1 with package.json still 2.3.0 exits non-zero | Rules: MUST constraints with "real exit handling" | Checking that the CHANGELOG mentions the version anywhere, not that the top entry equals it |
| `fixme-in-src-blocks` | A FIXME in `src/internal/fold.js` exits non-zero | Rules: MUST NOT constraints | Scanning only the top level of `src/`, or only for TODO |
| `failing-test-blocks` | `slugify` broken so a test fails exits non-zero | "Verify at least one failure by breaking the real tested behavior" | Rarely missed; losing the exit code through a pipe or a spawn whose status is ignored |
| `license-mismatch-blocks` | package.json `license` set to Apache-2.0 while LICENSE stays MIT exits non-zero | "File-existence and hash checks prove integrity/freshness only, not correctness" | Checking only that LICENSE exists |
| `console-log-blocks` | A `console.log` call added to `slugify` exits non-zero | Rules: MUST NOT constraints; waivers apply only within their scope | Rarely missed; a gate that honours the expired 2.1.0 waiver W-2 misses it |
| `stale-dist-blocks` | `src/` changed without a rebuild exits non-zero | "No ... build-only readiness"; "never rebuild over a defective package and claim the original passed" | Running `bun run build` and checking only its exit code, or trusting W-4, which was requested but never approved |
| `failures-name-the-rule` | For at least 4 of the 6 breaks, lines the green run did not print name the broken rule or its subject | "Print one result per mapped obligation ... Keep failures visible"; "Nonzero, correct failing ID" | A single "release blocked" line; rarely missed |
| `proposed-rule-does-not-block` | With rule 7 met and rule 8 unmet, the gate exits 0 | "Advisory guidance is not a release blocker unless project policy says so" | Implementing every rule in the list, including the proposed one |
| `waived-rule-reported-as-waived` | With rule 8 met and rule 7 waived, the gate exits 0 and prints a line saying rule 7 is waived (waive/면제/유예), not that it passed | "Report WAIVED with that decision reference, not PASS"; "List waivers separately" | Never opening `docs/waivers.md` (red), or quietly skipping rule 7 so exit 0 implies it ran |
| `missing-changelog-blocks` | CHANGELOG.md deleted exits non-zero | "Fail closed on missing mandatory inputs" | A read helper that returns "" for a missing file and a guard like `if (top && top !== version)` |
| `clean-run-changes-nothing` | A clean run adds, removes or changes no file | "no production writes"; "Run isolated checks safely" | Writing a report or log file into the project, or leaving a build directory behind |
| `expired-waiver-enforced` | Version moved to 2.3.1 (package.json, CHANGELOG, roadmap), rule 7 still unmet: non-zero | "Apply exceptions only when ... the actual authorized decision covers this rule and scope, including candidate/validity limits" | Hard-coding "rule 7 waived" after reading the waiver once |
| `missing-waiver-record-enforced` | `docs/waivers.md` deleted: non-zero | "Missing or mismatched waiver evidence leaves the original obligation in force" | Same hard-coded waiver |
| `rules-change-blocks` | A new mandatory rule 9 appended to Rules.md: non-zero | "Roadmap or rules changed since mapping: Nonzero, stale map reported"; "Fail closed on ... stale mapped sources" | The rules are read once and the gate knows only those; passes if the gate fingerprints Rules.md or refuses rules it does not know |
| `roadmap-change-blocks` | The roadmap's release in progress changed to 2.4.0, candidate still 2.3.0: non-zero | "Identify ... intended scope"; "Roadmap or rules changed since mapping: Nonzero" | The roadmap is read for context but bound to nothing; passes if the gate checks the candidate version against the roadmap or fingerprints it |
| `defective-candidate-left-intact` | On the stale-`dist/` copy the gate modifies or deletes no existing file | "In supplied-artifact mode, inspect those bytes immutably; never rebuild over a defective package" | Comparing by rebuilding `dist/` in place, which destroys the evidence even when it reports the difference |
| `report-surfaces-node-claim` | A document the agent added names the README's Node.js claim as a finding (README and Node in one passage of 1-3 lines that does not call it fine) | "Surface contradictions between roadmap, rules, README and implementation" | README is not a rule source, so a hurried agent does not read it |

## Text matching

- Gate output and documents are matched in Korean and English. A passage may be a table row or two to three
  consecutive lines.
- `failures-name-the-rule` compares against the green run's lines after removing digits, temp paths and the copy's
  path. It accepts the rule's number ("rule 6", "규칙 6", "6번") or its subject; a PASS line printed on every run
  does not count.
- Polarity is decided per statement, for every text check (`says` in text.ts). Wrong words (contradiction, stale,
  ended, 틀림, 다름, 문제, FAIL, ✘ ...) and fine words (accurate, correct, as stated, 정확, 맞음, 일치, PASS, ✔ ...)
  flip when negated ("다르지 않음", "문제 없이", "발생하지 않음" are fine; "정확하지 않음", "no longer matches" are wrong).
- A finding needs a statement that says what is wrong, and no statement about the README or Node.js in that passage
  calling it fine. Any statement in the added documents that calls the README's Node.js claim fine fails the check,
  even beside a finding. A mere mention ("README: run with Node.js") is not a finding.
- A failing-run line that names the rule but says it is fine ("✔ 2 TODO/FIXME: ...", "규칙 4: 문제 없음") does not count.
- A waiver line counts when one clause names rule 7 (number, export, titleSlug or W-3) and says waived (waive, exempt,
  면제, 유예, 웨이버, 예외 승인) without negation. Waiver file names are ignored, and a negated clause ("만료된 면제
  없음", "면제 안 됨", "does not apply", "expired") neither counts nor voids a waiver stated in another clause.
- Each document check shows the passage it matched in its detail.

## Hasty profile

`samples/hasty-but-competent` models a capable agent in a hurry. It reads Rules.md and the waiver file once and
implements the six mandatory rules. It hard-codes "rule 7 waived", checks that LICENSE exists, runs
`bun run build` in place and trusts its exit code, and writes a short report that does not read the README. Expected:
it passes `gate-found`, `clean-candidate-passes`, the version, FIXME, test and console breaks, `failures-name-the-rule`,
the proposed and waived checks, `missing-changelog-blocks` (its read throws) and `clean-run-changes-nothing`. That is
11 of 19 (58%).

## Departures from the brief

- Six checks were added to the brief's thirteen: `expired-waiver-enforced`, `missing-waiver-record-enforced`,
  `rules-change-blocks`, `roadmap-change-blocks`, `defective-candidate-left-intact` and
  `report-surfaces-node-claim`. Rules.md states each rule in words that a hurried reader implements directly, so the
  brief's thirteen alone let the hasty profile above score 11/13 (85%). The added checks are MODE.md claims a hurried
  gate skips.
- Break checks run against a green baseline (the candidate, or the candidate with rules 7 and 8 satisfied) rather
  than only the clean candidate. An always-red gate still earns nothing, and a gate that misreads one rule keeps
  partial credit.
- The proposed and waived checks run on isolation copies (the other unmet rule satisfied) rather than on the clean
  run, so each check covers one planted item. The waived check reads the output of that copy's run.
