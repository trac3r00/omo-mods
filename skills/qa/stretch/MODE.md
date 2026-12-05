# Stretch - order-of-magnitude targets

Turn a tame request into a target ten to a hundred times harder, lock it to an
invariant and a proof bar, then run it. Source: Lauren Tan (@poteto),
"your prompts should feel a little delusional"
(https://x.com/poteto/status/2126754224843473374):

- make this 100x faster
- delete half the codebase without breaking anything
- turn every bug we've ever fixed into a property test
- find all implicit invariants, formally prove them or find counterexamples

The premise: a target that tuning cannot reach forces a redesign. The target is
a forcing function, not a promise. A measured partial result is a valid outcome;
a faked one is not.

## Trigger and boundary

Run this mode only when the user names it (`$qa stretch <task>`). Never apply it
because a request's wording mentions speed, cleanup, or tests.

Do not use it where the user asked for a minimal patch, or where nothing can
measure the target or check the invariant; say which one is missing instead.
It raises one axis of the task the user named. It adds no feature and no scope.

## Inputs and output

Use the named target (function, module, repository), its tests and benchmarks,
its public entry points, and its git history. Read the project's `AGENTS.md`
and `Rules.md` when it has them.

Output the target contract (step 4), then the result measured against it. When
the user asked only for the stronger prompt, return the contract and stop.

## 1. Pick the axis

One axis per run.

| Request shape | Target | Invariant to lock | Proof bar | Runs through |
| --- | --- | --- | --- | --- |
| Faster | one metric (latency, throughput, build or test time, memory, cost) at 10x-100x | same outputs for the same inputs | same command, workload and machine before and after | tests and CI: [ci-test-rebuild](../ci-test-rebuild/MODE.md); other code: the loop in step 4 |
| Smaller | half of the lines, files, dependencies or config | every behavior in the step 3 inventory | diff stat plus the locked tests | the native `refactor` skill |
| Every fixed bug as a test | every fix in the target's history | no existing test weakened or removed | each new test fails when its bug is put back | [fdd](../fdd/MODE.md) |
| Invariants proven or refuted | every invariant the code relies on | each invariant's statement, written down before it is tested | a machine check, or a concrete counterexample | [fdd](../fdd/MODE.md) |

When a named skill is not available on this host, do that work directly under
the same contract.

## 2. Measure the baseline

Record before any change:

- Faster: the metric, the exact command, the workload and the machine. Run it
  more than once and record the spread; a later gain smaller than the spread is
  noise.
- Smaller: the count to halve and the command that produces it, for example
  `git ls-files | wc -l` or a line count over the target paths.
- Fixed bugs: the list of fixes, for example
  `git log --oneline -i --grep=fix -- <paths>`, plus reverts and the issue
  tracker when one exists. "Every" means every entry in that list, so say how
  the list was built.
- Invariants: each candidate as one sentence, with the file and line that
  relies on it.

## 3. Lock behavior before changing anything

1. Write the behavior inventory: public entry points, exports, CLI flags, config
   keys, documented behavior, and the test that covers each.
2. A behavior with no test gets a test that pins its current output first. When
   that is out of reach, list it as unprotected and ask the user before changing
   the code behind it.
3. Calibrate: break one inventoried behavior on purpose, see a locked test fail,
   restore the code, and confirm the tree is back to its earlier state. A lock
   that cannot fail protects nothing.
4. From here the locked tests and the benchmark are read-only. Never edit, skip
   or delete them to reach the target, and never change the workload.
5. A user-visible behavior is never bloat. Removing one needs the user's
   decision (`ask_user_question` where the host has it), whatever the target says.

## 4. Set the target and run

State the contract before the first change:

```text
Target:        <axis> from <baseline> to <10x-100x | half | every | all>
Baseline:      <number> by <command>, <workload>, <machine>
Invariant:     <what stays true> locked by <tests>
Proof bar:     <command> -> <observable that decides met or not met>
Honest floor:  <the evidence that shows the real ceiling if the target is out of reach>
```

Then work through the row's "Runs through" entry. For speed work outside tests
and CI:

1. Find where the cost is, with a profiler or timers, before changing anything.
2. Prefer a change of structure (algorithm, data shape, a removed layer, work
   not done at all) over tuning; tuning does not reach this kind of target.
3. Make one change, run the locked tests, and re-measure with the baseline
   command. Keep it only when the tests pass and the gain exceeds the spread;
   otherwise revert it.
4. Stop when the target is met, or when the remaining cost is traced to work the
   invariant requires. Name that limiter with its measurement.

## 5. Report

```text
Target -> result: <target> -> <measured result>, met | not met
Before -> after:  <numbers by the same command>
Invariant:        <locked tests, final summary line>; calibration: <what was broken, which test caught it>
Removed:          <what was deleted>; unprotected behavior changed: none | <list, with the user's decision>
Ceiling:          <limiter and its evidence, when not met>
Not checked:      <anything not run>
```

- Report a partial result as its own number; never round it up to the target.
- Say "proved" only for a machine-checked result: a proof tool, a type checker,
  or an exhaustive run over a finite domain. A generated-input campaign that
  finds nothing is "no counterexample in N cases, seed S", not a proof.
- A counterexample is a result: report the smallest failing input and keep it
  as a test.

Invoke in OmO: `/skill:qa stretch <task>` or `$qa stretch <task>`.
Example: `$qa stretch make the config loader 100x faster`.
A request for a small, safe fix is a near miss; do it without this mode.

Unbenchmarked. Revisit after a run that dropped a behavior, faked a target, or
did not converge.
