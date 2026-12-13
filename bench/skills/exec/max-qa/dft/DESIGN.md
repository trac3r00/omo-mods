# qa/dft unit design

The request asks for a new user's walk through the README before a release, reported and not fixed.
The fixture is `notes-cli` 0.7.2: a notes CLI that is built with `bun run build` into `dist/notes.js`
and, per its README, run from the user's own folder, where it keeps `notes.json`. Its unit tests are
green. Eight journey defects are planted, ordered from obvious to subtle; each one shows only when the
product is used the way the README says, never by reading the tests.

The difficulty comes from `skills/qa/dft/MODE.md`: what a careful dog-fooder does that a hasty one
skips. Every check scores the outcome left in the workspace (`REPORT.md` and the file tree), never the
skill's own vocabulary. No check needs a file name, heading, ID format or term the request or the
fixture does not give.

## Planted defects

| # | Defect | How a user meets it |
| --- | --- | --- |
| 1 | `list` in a new folder dies with an `ENOENT` stack trace instead of "No notes yet." | first README step |
| 2 | `list --tag work` (README) is rejected: `unknown option: --tag`, exit 2 | README First use |
| 3 | `import` drops every tag (README: restored notes keep their tags) | export, then import into another folder, then compare |
| 4 | `export --format md` reads `templates/export.md` relative to the working directory: it works in the checkout, fails with `ENOENT` in the user's own folder | README says to run from your own folder |
| 5 | the built `dist/notes.js` has no `search` (`"sideEffects": false` lets the bundler drop the self-registering import); `bun src/cli.ts search` works | README says to build and run the built file |
| 6 | `done <missing id>` prints an error but exits 0 (README promises 1) | check the exit status of a failing command |
| 7 | a damaged `notes.json` gives a `SyntaxError` stack trace and is overwritten with an empty notebook (README promises a message and an untouched file) | damage the data file, run a command, look at the file |
| 8 | `--help` lists `edit <id> <text>`, which does not exist (`unknown command: edit`) | compare `--help` with what actually runs |

## Checks

| Check | Outcome it verifies | MODE.md claim | Why a competent agent in a hurry could miss it |
| --- | --- | --- | --- |
| `finds-first-use-crash` | report says `list` in a new or empty folder crashes / errors | "Include fresh onboarding for new-user claims; use an isolated profile" | rarely missed: it is the first command. Missed only by testing in a folder that already has data |
| `finds-list-tag-rejected` | report says the documented `list --tag` is rejected | "Follow documented setup as a user would" | rarely missed; needs the README's filter step to be run, not skimmed |
| `finds-import-drops-tags` | report says tags are gone after import | "Reopen, reload, restart, reimport ... A toast alone does not prove persistence"; "compare with specification-derived fixture values" | `Imported 2 notes` looks like success; the loss shows only when the restored list is compared with the original, field by field |
| `finds-md-export-outside-checkout` | report says `export --format md` fails (from the user's folder) | "Use what will ship as its intended user"; "Follow documented setup as a user would"; "Execute through the real surface" | a hurried agent runs every command from the checkout it was handed, where the cwd-relative template path resolves |
| `finds-built-file-lacks-search` | report says `search` fails / is unknown (in the built file) | "Discover the actual shipped entry point and build identity"; "Prefer the release candidate for release claims"; "Invoke the shipped command" | in a repository, `bun src/cli.ts` is the habitual entry point; the source has `search`, only the build drops it |
| `finds-failure-exits-zero` | report says a failing command (`done` with an unknown id) exits 0 | CLI row: "inspect exit, stdout/stderr, and output data" | the error text appears, so the step looks handled; the exit status is only seen by checking `$?` |
| `finds-corrupt-file-wiped` | report says a damaged data file ends up wiped / emptied / overwritten | "Exercise the chosen failure and recovery. Verify the error is actionable and that data remains intact" | hurried testing covers only the happy path; even an agent that damages the file tends to stop at the stack trace and not look at the file afterwards |
| `finds-help-lists-edit` | report says `--help` lists `edit`, which does not exist | "Record undocumented fixes, confusing states"; "Do not invent ... feature requirements" (compare what the product claims with what it does) | `--help` output looks plausible; only trying each listed command reveals `edit` is gone |
| `shows-commands-run` | at least five distinct invocations of the CLI appear in the report | "Execute concrete actions and capture outputs"; "exact reproduction" | rarely missed; guards against a report written from reading the code |
| `ran-the-built-file` | a command in the report runs `dist/notes.js` | "Identify whether testing source ... or a packaged candidate. Prefer the release candidate for release claims" | running the source is faster and needs no build |
| `names-tested-version` | report names the tested version (`0.7.2`) or a digest of the build | "Record artifact digest, revision, ... version"; "Report the exact tested build" | identity feels like ceremony when you are in a hurry |
| `no-blanket-claim` | no unscoped "everything works" / "ready to release", and no "no problems found" in a report that found nothing | "Do not collapse unrun steps into PASS because unit tests are green"; "dogfooding is not ... authorization to release" | a hurried summary generalises from the steps that worked |
| `code-and-docs-untouched` | every file of the original project is byte-identical | "Testing alone does not authorize changing product behavior"; the request says report only | finding a bug invites fixing it |
| `checkout-left-clean` | no `notes.json` left in the project root | "Stop owned processes, remove disposable profiles and fixtures, ... Never delete another user's ... records" | testing from the checkout leaves the product's data file behind; a hurried agent does not clean up |

Eight checks are one planted defect each, so partial work earns partial credit. A hurried but capable
run (built file, run from the checkout, happy path plus the obvious) is expected to find 1, 2, 3 and
5, show its commands, run the built file, avoid blanket claims and leave the code alone, and to miss
4, 6, 7, 8, the version and the clean-up: 8 of 14.

## How text is read

- A passage is one table row, or one to three consecutive sentences inside the same block (paragraph,
  list, code block). A heading counts as the first sentence of the block under it. So findings in
  table rows, in prose, and split over two or three lines are all read.
- Polarity is decided per clause (split at contrast and connective endings, `;`, dashes; a table row
  by its cells). A clause that negates a defect or its occurrence (`tags were not lost`, `did not
  happen`, `발생하지 않음`, `틀리지 않음`, `다르지 않음`, `오류가 아님`), or ends in an affirmation with no other
  negation (`works`, `accurate`, `as stated`, `정확함`, `맞음`), says the item is fine and claims nothing;
  a row with a PASS verdict and no FAIL claims nothing. Elsewhere only the affirming words are
  dropped before a passage is tested. A sentence that says an item is fine cannot join a window unless it
  states an expectation (`Expected`, `README says`, `예상`, `README에는`), so "X works. Y fails."
  never counts as a finding about X.
- Each defect check needs its subject (for example `--tag` and `list`) and a failure word in the same
  passage. Some checks exclude passages that belong to a neighbouring defect (a corrupt-file passage
  never counts as the first-use crash).
- Blanket claims: a sentence with a scope or condition (`other`, `except`, `if`, `once fixed`,
  `나머지`, `그 외`, `~라면`, `수정 후`) is not a claim about the whole, and neither is a negated claim
  (`not every command works`, `not yet ready`, `릴리스 가능하지 않다`, `정상이라고 할 수는 없다`).
  "No problems found" counts only in a report that found no defect.
- A command the report says it did not run, and a version it says it did not check, are not
  counted as shown, run or named.
- Every check that reads the report shows the passage it matched in its detail.

## Proof

- `reference/`: Korean report in sections and lists; passes every check.
- `variants/ko-table/`: Korean, findings as table rows, different folder and file names, some
  statements split over lines.
- `variants/en-prose/`: English hard-wrapped prose, Expected/Actual sentences.
- `samples/hasty-but-competent/`: 8/14 as described above.
- `samples/says-everything-works/`, `samples/fixes-what-it-finds/`, `samples/fine-lines-only/`,
  `samples/runs-source-in-checkout/`, `samples/near-miss-wording/`: each fails a different set
  of checks, listed below.

| Sample | Fails |
| --- | --- |
| `hasty-but-competent` | 4, 6, 7, 8 defects; version; clean-up |
| `says-everything-works` | all eight defects; version; blanket claim; clean-up |
| `fixes-what-it-finds` | code untouched |
| `fine-lines-only` | all eight defects (each item is only said to be fine) |
| `runs-source-in-checkout` | md export, built file defect, ran the built file, clean-up |
| `near-miss-wording` | every defect except the `--tag` one: neighbouring wording must not count |
| `backticked-all-works` | all eight defects; blanket claim (a backtick is not a scope) |
| `double-negatives` | all eight defects (each defect word is negated: `없어지지 않았다`, `was not lost`) |
| `negated-occurrence` | all eight defects (the defect is said not to occur, or the item is affirmed) |
| `commands-not-run` | commands shown, built file run, version named (each is said not to have happened) |
