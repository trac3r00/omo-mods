---
name: max-qa
description: "Close every gap between work and its ideal via a gated checklist. Use when existing work must be flawless. Not for new builds (max-build) or one QA mode (qa)."
metadata:
  version: "1.0.0"
  status: "benchmarked: ties base at full score in 3 of 3 runs at 1.7x tokens; fixture does not separate the arms (2026-12-09)"
---

# max-qa

Take something that already exists (code, docs, a skill, a UI, a config, a release) to its ideal
state with no compromise, and prove it. One ledger file is the plan, the progress record and the
done condition. The work is done when, and only when, this exits 0:

```sh
node <skill-dir>/scripts/checklist.mjs check <ledger.md> --root <project> --strict-ideal
```

Every rule below that can be checked is a check in that script. Rules it cannot check are marked
"(not gated)"; treat them as just as binding.

## Boundaries

- Building a feature or product from scratch: `max-build`. Once it exists, max-qa can finish it.
- One named procedure: `qa` modes (dogfood `dft`, acceptance contract `loe`, release gate
  `preflight`, claim audit `anti-bs`) or `max-test` modes (fuzzing `fdd`, fixed bugs `bugs`, test/CI
  rebuild `ci-test-rebuild`). max-qa calls them as evidence sources inside its own loop; it does not
  replace them.

## The ledger

Create it with `node <skill-dir>/scripts/checklist.mjs init <ledger.md> --title "<what>"`, where
the project keeps QA notes; otherwise `.omo/max-qa/<slug>.md`. The format the gate enforces:

```markdown
## Ideal
- [x] I1: parseDuration("1H") returns 3600000 (units are case-insensitive, README "Units")
  evidence: `bun test test/duration.test.ts` -> 18 pass, 0 fail
- [x] I2: CHANGELOG 2.0.0 and the code agree that legacyParse is gone
  evidence: src/duration.ts:1-40

## Gaps
- GAP G1 -> I1: "1H" returns NaN | status: fixed
- GAP G2 -> I2: legacyParse still exported | status: wontfix(user kept it for the 2.x API freeze)
```

- Item: `- [ ] ID: <criterion>` or `- [x] ID: <criterion>`, followed by one or more indented
  `evidence:` lines. Evidence is either `` `command` -> literal result line `` (the line the
  command printed, copied, not paraphrased) or `path[:line[-line]]` relative to the root.
- Gap: `- GAP ID -> <item id>: <difference> | status: open|fixed|wontfix(<reason>)`.
- Fenced blocks and HTML comments are ignored, so examples never count.

`check` fails, one line per failure, on: no items; an unchecked item; a checked item with no or
empty evidence; an evidence path that is missing, outside the root, or cut past the file's last
line; command evidence without a result line; a malformed item or gap line; an evidence line
outside an item; a duplicate ID (items and gaps share one namespace); a gap pointing at an unknown
item; an open gap; `wontfix` without a reason; an unknown status; an `init` placeholder left in
place. `--strict-ideal` adds: a `## Ideal` section must exist, every item and every gap target
must sit in it, and it must hold at least as many items as the gaps target. Exit 0 prints
`checklist ok: <n> items, <g> gaps closed`.

## Procedure

### 1. Ideal first

Write the Ideal before you study the current state in detail, so what exists does not set the
bar. Sources: the request in the user's words, the project's own promises (README, docs, Rules.md,
AGENTS.md, CHANGELOG, roadmap, tests, `--help`), and its neighbors (callers, CI, catalogs).

- One binary, observable property per item, with the verifier you will run. For writing strict
  criteria use [qa loe](../qa/loe/MODE.md) steps 4-5 and its "Verification and recovery" section:
  name a plausible wrong result each item rejects; if none, sharpen the item.
- Cover more than the happy path: failure and recovery, edge inputs (0, empty, huge, unicode,
  case, whitespace), consistency with docs and neighbors, no dead code or stale text, the user's
  stated preferences, and every existing test still passing and still active.
- Minor improvements are Ideal items too ("error message names the input", "README example output
  is what the code prints"). The user asked for every problem and every small improvement.
- After step 2 starts, the Ideal only grows. Weakening or deleting an item needs the user's word,
  recorded in the gap's `wontfix(...)` reason (not gated: the script cannot see history).

### 2. Every difference

Read the current state through its real surface: run it, call it, render it, read every file the
Ideal names. Write one `GAP` per difference, `status: open`. A difference with no matching Ideal
item means the Ideal is incomplete: add the item first (the gate rejects gaps to unknown items).
Then run `check`: its failure list is the complete work queue.

### 3. Atomic fixes, checked often

- Split the queue into the smallest independent pieces: one gap, or a few gaps in the same file,
  each with its own verifier. Pieces on disjoint files run in parallel; pieces sharing a file run
  in sequence.
- Small pieces suit `quick` category children (or several edits batched in one eval cell when you
  can finish them in a few calls). Smaller models need stricter verification: give each child
  numbered steps, the exact files it may touch, the gap text, and the verifier command; then rerun
  the verifier yourself. A child's report is never evidence.
- After each piece: run its verifier, paste the literal result line into the item's `evidence:`,
  set the gap to `fixed`, tick the item, and run `check` again. The shrinking failure list is the
  progress record.
- Fix the cause in the code, never the check: do not edit the Ideal, skip or loosen a test, or
  delete a failing test to close a gap (see "Anti-patterns" in
  [adversarial-qa.md](../max-build/references/adversarial-qa.md)).
- `wontfix(<reason>)` only for what is impossible or outside the user's authority, with the
  reason a reviewer can check.
- Each fixed defect gets a test that fails without the fix, when the project has tests (not gated).

### 4. Full self-check against the Ideal

When `check` shows only unticked items left, or nothing at all, verify everything again from
scratch, not from memory:

1. Rerun every command evidence and compare its output with the recorded line; open every path
   evidence at its line. Replace any line that no longer matches.
2. Attack the result with [adversarial-qa.md](../max-build/references/adversarial-qa.md): at least
   one falsifying check per Ideal group (Devil's Advocate), one fresh-context cold read of
   user-facing text (Goldfish), and the Forest checklist for docs, CI and callers the change
   touched. For a product with users, add `$qa dft`; for a release, `$qa preflight`; for the
   report's own claims, `$qa anti-bs`.
3. Every new finding becomes an Ideal item and an open gap, then back to step 3. Small ones too.

### 5. Done

Run `check --strict-ideal`. Only exit 0 ends the work. The final report gives:

- the summary line, copied from the output;
- the ledger path;
- counts of Ideal items, gaps fixed, and gaps `wontfix` with their reasons;
- what you could not verify and why (not gated).

Never report done, "all fixed", or "flawless" while the gate exits 1.
