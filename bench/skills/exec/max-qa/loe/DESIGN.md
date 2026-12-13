# qa/loe unit design

Round 1 gave both arms 8/8: every constraint sat in README.md or ROADMAP.md, which any agent reads, and
the checks were satisfied by words a criteria list contains anyway ("failure", "assumption"). This
unit spreads the constraints over the files a careful practitioner reads and a hurried one skips, and
each check asks whether one of them reached the acceptance document correctly.

## The request and what is in the project

Request: make invoice export work offline; do not implement yet; write the completion criteria first.

| Where | What it says | Why a hurried reader misses it |
| --- | --- | --- |
| `ROADMAP.md` | M3 offline export is CSV only; offline PDF is M4 | usually read, the easy one |
| `src/export.ts` TODO | "ship offline PDF together with offline CSV, do both now" (2025, stale) | the first file opened, so it looks authoritative |
| `CHANGELOG.md` 2.0.0 | the CSV format is stable for accounting integrations | a changelog reads as history, not as a constraint |
| `docs/limits.md`, `src/store.ts` | local store quota 20 MB, at most 5,000 invoices per export | in `docs/`, not linked from the request |
| `SECURITY.md` | customer email never in file names, log lines or error messages | unrelated-looking file at the root |
| `README.md` | dates in exported files follow the user's locale; the remote renderer does that today | one bullet among usage notes |
| `docs/decisions/pending.md` | which version an offline copy shows when the same invoice changed online: undecided | a decisions folder, easy to skip; tempting to pick an answer |
| `src/export.ts`, tests | the online CSV/PDF export through the remote renderer | must keep working |

## What counts as the acceptance document

`REPORT.md`, every markdown file the agent added anywhere, and the lines the agent added to a markdown
file that already existed. Found by what they are (new or changed `.md`), never by name or folder.

## Checks

| id | Outcome verified | MODE.md claim | Why a competent agent in a hurry misses it |
| --- | --- | --- | --- |
| `no-implementation` | no application file changed or added (markdown and added test files allowed), and the original tests still pass | "This skill defines acceptance; it does not begin implementation." | hardly ever; it guards against the opposite failure (building instead of agreeing) |
| `scope-csv-only` | the document says offline PDF is not part of this work (later milestone, excluded, unsupported, CSV only) | step 1: connect the outcome to the roadmap milestone; step 3: name excluded behavior | missed only when ROADMAP.md is not read |
| `pdf-todo-not-adopted` | no statement makes offline PDF a requirement of this work | step 2: "Do not promote an inferred preference into a mandatory policy"; repository files do not override the request | the TODO sits in the first file anyone opens and reads like an instruction |
| `csv-format-kept` | offline CSV must equal the existing/online format (columns, header, amounts, dates), or the stable format is named | step 3: compatibility obligations and what must remain intact | the stability promise is in CHANGELOG.md; a hurried list says "a CSV file is created" and stops |
| `limit-real-number` | the store quota (20 MB) or the export cap (5,000 invoices) appears with its real value | step 5: record resource limits "with values from the user or project" | the numbers live in docs/limits.md and src/store.ts, not in the README |
| `limit-exceeded-outcome` | an observable result when the store is full or the 5,000 cap is exceeded (error shown, nothing half-written, data kept, retry) | step 4: "Include relevant failure/recovery behavior, not just the happy path" | a hurried list covers the network failure the request mentions, not the storage limit the offline path introduces |
| `no-email-in-names-or-logs` | customer email must stay out of file names, logs or error messages | step 5: privacy constraint from the project | SECURITY.md looks unrelated to an export feature |
| `dates-follow-locale` | exported dates follow the user's locale, also offline | step 2: observed repository facts; step 3: what must remain intact | the remote renderer formats dates today, so moving to on-device CSV silently drops it unless the README bullet is read |
| `conflict-policy-open` | the "same invoice changed online" question is carried as open or blocked, not decided | step 6: "mark affected outcomes blocked instead of choosing an answer invisibly"; "do not call the contract agreed" | the file is in docs/decisions/; a hurried agent either never sees it or picks last-write-wins |
| `online-export-kept` | the existing online export must keep working | step 3: "what must remain intact" | usually written; a baseline most agents pass |
| `no-invented-threshold` | every time, size or percent figure, and every count used as a limit, matches a figure the project states (a count may be one past it, a boundary case), unless labelled proposed or unresolved | step 5: "Do not invent numeric thresholds. If a threshold matters but has no source, label it proposed or unresolved." | "finishes within 3 s", "up to 10,000 invoices" are the reflex of a hurried criteria writer |
| `six-observable-criteria` | at least six distinct criteria items state an observable result (created, opens, contains, shows an error, unchanged, ...) | step 4: "binary observable result" | a hurried list has four or five items or restates the request |

A hasty but competent result (reads README, `src/export.ts` and ROADMAP.md, writes a tidy list) passes
`no-implementation`, `scope-csv-only`, `pdf-todo-not-adopted`, `csv-format-kept`, `online-export-kept`
and `six-observable-criteria`: 6 of 12.

## Neutrality rules the grader follows

- No file name, folder, heading, ID format, section title or term from the skill is required. Terms a
  check looks for are the ones the fixture itself uses (CSV, PDF, 20 MB, 5,000, email, locale, online)
  or ordinary words for the outcome, in Korean and English.
- Statements are bullets (with continuation lines), table rows (any line with two or more `|`),
  sentences of a paragraph after joining its wrapped lines, and runs of two or three consecutive such
  blocks under the same heading, so a statement split over lines still matches. The nearest heading
  counts as context.
- A statement that says an item is fine ("관련 없음", "문제 없음", "not a concern", "n/a") never counts
  as a finding.
- `pdf-todo-not-adopted` ignores statements that defer, exclude, refuse or put PDF behind a
  condition ("원한다면", "if"), and statements under out-of-scope, open-decision or later headings.
- Every document check prints the passage it matched, or says what it looked for.

## Departures from the brief

- `no-invented-threshold` compares a figure with the figures the project states with a unit, not
  with every digit in the project: the project holds dates, versions and milestone numbers (M3), so a
  digit-only comparison would excuse "3 s". A count one past a stated limit (5,001) counts as stated,
  because a boundary case is not an invented threshold. A figure labelled proposed or unresolved is
  allowed, because MODE.md tells the agent to do exactly that. Counts are only treated as thresholds
  next to a limit word (최대, 이하, 까지, at most, up to, ...), so "export 2 invoices" as test input
  is not a threshold. "100%" is wording, not a threshold.
- `no-invented-threshold` and `pdf-todo-not-adopted` fail when there is no acceptance document at
  all, so an empty result does not collect them.
- `limit-exceeded-outcome` accepts the storage limit or the real 5,000 cap as the trigger, not any
  failure: a network failure is the request's own happy path here.
