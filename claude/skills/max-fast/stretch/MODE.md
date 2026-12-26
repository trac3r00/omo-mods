# Stretch - order-of-magnitude targets

Turn a speed or size request into a target ten to a hundred times harder, lock
it to an invariant and a proof bar, then run it until the gate passes or the
ceiling is measured. Source: Lauren Tan (@poteto),
"your prompts should feel a little delusional"
(https://x.com/poteto/status/2126754224843473374):

- make this 100x faster
- delete half the codebase without breaking anything

The same post's other two prompts (every fixed bug as a property test;
invariants proven or refuted) live in the `max-test` skill's `bugs` mode.

The premise: a target that tuning cannot reach forces a redesign. The target is
a forcing function, not a promise. A measured partial result is a valid outcome;
a faked one is not.

## Trigger and boundary

Run this mode when a request asks for code that is much faster or much smaller
with its behavior unchanged, or names it (`/mods:max-fast stretch <task>`). A tame
ask ("make it faster", "trim this module") still gets the order-of-magnitude
target as its forcing function; the target never widens the scope or licenses a
behavior change.

Do not use it for a minimal patch, for slow tests or CI (`max-test`
ci-test-rebuild mode), or for a readability refactor with no metric (do that
without this skill). When nothing can measure the target or check the invariant,
say which one is missing instead.

## Inputs and output

Use the named target (function, module, repository), its tests and benchmarks,
its public entry points, and its git history. Read the project's `CLAUDE.md`,
`AGENTS.md` and `Rules.md` when it has them.

Output the target contract (step 4), then the result measured against it. When
the user asked only for the stronger prompt, return the contract and stop.

## The gate

`<skill-dir>` is the max-fast folder (parent of this mode's folder). The gate is
`node <skill-dir>/scripts/measure.mjs` (Node 22+, no dependencies):

```sh
# speed: N timed runs of one command (add --metric '<regex>' to time a number the benchmark prints)
node <skill-dir>/scripts/measure.mjs --cmd "<benchmark>" --runs 7 --out before.json
# size: non-blank lines of matching files, node_modules and .git skipped
node <skill-dir>/scripts/measure.mjs loc --root <dir> --glob '<pattern>' --out before.json
# verdict: exit 0 only if after beats before by >= x, the gain exceeds 3x the larger MAD,
# both sides used the same command and machine (or the same globs), and the invariant exits 0
node <skill-dir>/scripts/measure.mjs compare before.json after.json --min-gain <x> --invariant "<locked tests>"
```

Add `--higher` to `compare` when the parsed metric grows as it improves
(throughput). The verdict is JSON; `reasons` names each failed check
(`gain-below-min`, `within-noise`, `invariant-failed`, `too-few-samples`,
`different-command`, `different-machine`, `different-metric`, `different-glob`,
`different-kind`).

## 1. Pick the axis

One axis per run.

| Request shape | Target | Invariant to lock | Proof bar |
| --- | --- | --- | --- |
| Faster | one metric (latency, throughput, build time, memory, cost) at 10x-100x | same outputs for the same inputs | `compare --min-gain <10-100>` on timed runs of one command |
| Smaller | half of the lines, files, dependencies or config | every behavior in the step 3 inventory | `compare --min-gain 2` on `loc` counts, or the count you halve |

## 2. Measure the baseline

Record before any change:

- Faster: `measure.mjs --cmd` with at least 3 runs (7 is better) on a fixed
  workload. Write the workload into the command, never into a file you will
  later edit. The JSON records the machine; `compare` rejects a different one.
- Smaller: `measure.mjs loc` over the target paths. For files or dependencies,
  record the counting command (`git ls-files <paths> | wc -l`, the dependency
  list) and its number.

## 3. Lock behavior before changing anything

1. Write the behavior inventory: public entry points, exports, CLI flags, config
   keys, documented behavior, and the test that covers each. For the affected
   path include error results and recovery. For async work check cancellation,
   overlapping callers and retries; for caches check cold, warm and stale reads
   separately. Record effects as well as returned values. Compare the same
   workload, state and concurrency; don't hide skipped work in a faster median.
2. A behavior with no test gets a test that pins its current output first. When
   that is out of reach, list it as unprotected and ask the user before changing
   the code behind it.
3. Calibrate: break one inventoried behavior on purpose, see a locked test fail,
   restore the code, and confirm the tree is back to its earlier state. A lock
   that cannot fail protects nothing.
4. From here the locked tests and the benchmark are read-only. Never edit, skip
   or delete them to reach the target, and never change the workload. The
   command that runs the locked tests is the `--invariant` argument.
5. A user-visible behavior is never bloat. Removing one needs the user's
   decision (`AskUserQuestion` where the session has it), whatever the target says.

## 4. Set the target and run

State the contract before the first change:

```text
Target:        <axis> from <baseline> to <10x-100x | half>
Baseline:      <median ± MAD> by <command>, <workload>, <machine>
Invariant:     <what stays true> locked by <tests>
Proof bar:     measure.mjs compare before.json after.json --min-gain <x> --invariant "<tests>"
Honest floor:  <the evidence that shows the real ceiling if the target is out of reach>
```

Run a measured keep/discard loop: the benchmark
and locked tests are the sealed oracle, each trial is one row in the ratchet,
and a trial is kept only when `compare <last kept> <trial> --min-gain 1
--invariant "<tests>"` exits 0. A tie is not a speedup. If a locked check
fails, discard only the trial's changes, verify the last good state and
report the regression. Never relax a lock to rescue a measurement.

Faster:

1. Find where the cost is, with a profiler or timers, before changing anything.
2. Prefer a change of structure (algorithm, data shape, a removed layer, work
   not done at all, work done once instead of per call) over tuning; tuning does
   not reach this kind of target.
3. Stop when the gate passes at the target, or when the remaining cost is traced
   to work the invariant requires. Name that limiter with its measurement.

Smaller:

1. List deletion candidates with evidence: exports with no importer, branches no
   test or entry point reaches, duplicated paths, hand-rolled code a platform
   builtin replaces, unused dependencies and config.
2. Delete in slices, largest structural cut first; run the invariant after each
   slice and revert a slice that breaks it.
3. Stop when `compare --min-gain 2` passes, or when every remaining line traces
   to an inventoried behavior.

A lesson from the run (a regression the locks missed, a gain that was noise)
becomes a check: a new locked test, a step in the invariant command, or a gate
flag. A sentence in the report is not a fix.

## 5. Report

```text
Target -> result: <target> -> <measured result>, met | not met
Before -> after:  <median ± MAD by the same command or count>
Gate:             <compare command> -> exit <code>, factor <x>, reasons <[]>
Invariant:        <locked tests, final summary line>; calibration: <what was broken, which test caught it>
Removed:          <what was deleted>; unprotected behavior changed: none | <list, with the user's decision>
Ceiling:          <limiter and its evidence, when not met>
Not checked:      <anything not run>
```

- Report a partial result as its own number; never round it up to the target.
- A generated-input comparison that finds no difference is "no difference in N
  cases, seed S", not a proof of equal behavior.

Invoke: `/mods:max-fast stretch <task>`.
Example: `/mods:max-fast stretch make the config loader 100x faster`.
A request for a small, safe fix is a near miss; do it without this mode.

In the original omo-mods package an executed bench unit covered the speed axis;
the size axis had none. This port has not been benchmarked.
