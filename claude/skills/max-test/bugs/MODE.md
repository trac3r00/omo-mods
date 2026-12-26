# Bugs - every fixed bug as a property test, every invariant proven or refuted

Two prompts from Lauren Tan (@poteto), "your prompts should feel a little
delusional" (https://x.com/poteto/status/2126754224843473374), run as one
procedure:

- turn every bug we've ever fixed into a property test
- find all implicit invariants, formally prove them or find counterexamples

A fixed bug is a lesson the code already paid for. This mode encodes each one
as an executable check that fails when the bug comes back, and turns each
unstated assumption into a stated, checked one. "Every" and "all" are the
target; a measured partial result is a valid outcome, a faked one is not.

## Inputs and output

Use the named target (function, module, repository; default the repository),
its tests and runner, its git history, recorded bug history (CHANGELOG "Fixed"
sections, BUGS/HISTORY files, postmortems), and closed issues when you can
read the tracker (`gh issue list --state closed` when `gh` is signed in). Read
`CLAUDE.md`, `AGENTS.md` and `Rules.md` when present. Without tracker access, say so in the report; do not guess
issues.

Output: one ledger of bugs and one of invariants (formats in step 6), new tests
in the project's normal test location, a mutations file for the gate, and a
report. Production code changes only when the user authorized fixes; otherwise
a refuted invariant is a finding with its repro.

A bug in a dependency has no fix commit here to replay: follow
[references/upstream.md](references/upstream.md) instead.

## Safety: never touch the user's git state

- Run only read-only git: `git log`, `git show`, `git diff`, `git blame`.
  Never `checkout`, `switch`, `stash`, `reset`, `restore`, `revert`, `commit`,
  `worktree add` or `apply` against the user's repository.
- Old code is read with `git show <fix>^:<path>` and written only into a
  task-owned scratch copy of the project made with a plain file copy, `.git`
  excluded (symlink a large `node_modules` instead of copying it). Remove the
  scratch copy when done.
- Existing tests are read-only: never edit, skip or delete one to make a new
  test pass. New tests are added beside them.

## 1. Build the bug ledger

Collect candidates, then say exactly how the list was built, because "every"
means every entry of that list:

```bash
git log --format='%h %ad %s' --date=short -i -E --grep='fix|bug|regress|crash|hotfix|broke' -- <paths>
git log --format='%h %ad %s' --date=short --grep='^Revert' -- <paths>
```

Add CHANGELOG "Fixed" entries and recorded bug files, and closed issues
labeled as bugs when readable. Merge duplicates (an issue and its fix commit
are one bug). For each entry, read `git show <fix> -- <paths>`, then record:

- id (short hash, issue number, or history entry), date, files and hunk;
- the bug as one falsifiable sentence: "for inputs X, the code did Y; the
  contract says Z";
- class: logic, boundary, encoding, ordering/state, concurrency,
  config/environment, docs-only, refactor.

Exclude only entries with no behavior change (docs, formatting, renames,
dependency bumps with no behavior bug), each with its reason. A real bug that
cannot be tested through any entry point stays in the ledger as `untestable`
with the reason; it is not dropped.

## 2. Write the property test for each bug

1. Generalize the failing input into an input family. The bug sentence names
   the boundary: `X` becomes a generator that covers X's neighborhood (empty,
   one, many, extremes, the special characters, the ordering) and keeps the
   original failing input as a fixed example.
2. State the property against an independent oracle, not the implementation
   itself: the documented contract, a simple model, a round-trip with a public
   consumer, or a metamorphic relation (sorted input gives the same answer,
   doubling a quantity doubles the total). See [fdd](../fdd/MODE.md) for oracle
   choice, generators and shrinking.
3. Use the project's property library when it has one (fast-check, Hypothesis,
   proptest, Go fuzzing and so on). Without one, write a seeded deterministic
   generator in the existing runner, print the seed on failure, and label it
   property testing. Do not install a framework for this.
4. Name each test after the ledger id so a failure points back at the bug.
5. Run the full new suite on the current code: it must pass. A new test that
   fails on current code has found a live bug or a wrong oracle; settle which
   before going on.

## 3. Prove each bug test red on the pre-fix code

A regression test that passes on the buggy code guards nothing. For each bug,
in the scratch copy:

- Single-hunk fix: one gate entry whose `find` is the fixed code and whose
  `replace` is the pre-fix code, with `note` set to the ledger id.
  [mutate.mjs](../scripts/mutate.mjs) reverts exactly that hunk, runs the tests, and restores it.
- Multi-hunk or multi-file fix, or code that moved since: overlay the pre-fix
  files with `git show <fix>^:<path> > <scratch>/<path>`, or hand-revert the
  fix's hunks there, then run the new test file and record that it fails, the
  failing test name, and its counterexample. Then reset the scratch copy from
  the user's tree.

The test must fail for the bug's reason: the assertion named in the ledger
sentence, not a compile error or import failure from the older file. When the
old code no longer fits the current tree, revert only the fix's logic in the
current code. If no revert reproduces the bug, mark the entry `unproven` with
what was tried; it does not count as covered.

## 4. Find implicit invariants

An implicit invariant is something the code relies on that nothing states or
checks. Search the target for:

- non-null assertions, casts and `as`/`!`/`unwrap`/`expect` that assume a
  shape;
- comments with must, never, always, assumes, invariant, guaranteed, cannot;
- indexing without bounds checks, division without zero checks, `[0]` on
  results that may be empty;
- data assumed sorted, unique, non-empty, normalized, or in range before use
  (binary search, map keys, ids, money, percentages, timestamps);
- pairs that must agree: encode/decode, serialize/parse, open/close,
  acquire/release, cache and source, counters and the lists they count;
- ordering and idempotence assumptions in retries, handlers and migrations;
- each bug from step 1, generalized: what assumption did the bug break?

Write each candidate as one sentence with the file and line that relies on it,
then check it with the strongest available tool, recorded as exactly one
verdict:

| Verdict | Evidence required |
| --- | --- |
| proven (types) | the type checker rejects the violating state; show the type and a snippet that fails to compile |
| proven (exhaustive) | every value of a finite domain checked; give the domain size |
| proven (tool) | a proof tool or model checker run, with its command and output |
| holds (tested) | a property test passes; write "no counterexample in N cases, seed S", never "proved" |
| refuted | the smallest failing input after shrinking, the observed and expected result, and a replay command |
| unchecked | why no check was possible |

A refuted invariant is a result, not a failure of the run. Keep the shrunk
input as a test when the user authorized a fix; otherwise report it with its
replay command, and add no red test to their suite. Never weaken the oracle to
make an invariant hold.

## 5. Run the gate

Write the mutations file: one entry per bug (step 3, the fix reverted) and one
per invariant that holds (a change that violates it, for example dropping a
sort, a bounds check or a normalization). Run `mutate.mjs` with the focused
test command in the scratch copy. Each survivor means a test that does not
guard what it claims: strengthen the test and run again, or report why it
stays.

## 6. Report

```text
Bug ledger:     <N> candidates by <commands and sources>; <excluded> excluded, <untestable>, <unproven>
| id | bug sentence | test | red on pre-fix (how) | green now |
Invariants:     <N> found
| invariant | relied on at | verdict | evidence |
Gate:           <mutate.mjs table and summary line>
Fixes:          none | <what changed, authorized by>
Not checked:    <tracker unreadable, paths skipped, budget limits>
```

Invoke: `/mods:max-test bugs <target>`.
Example: `/mods:max-test bugs turn every bug we fixed in the parser into a property test`.
A single crash with no history work is a near miss; debug it directly. Raw
fuzzing of a parser without bug history is `fdd`.

Unbenchmarked beyond calibration. Revisit after a run that counted a test red
for the wrong reason, missed a fix in the history, or called a tested
invariant proven.
