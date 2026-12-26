---
name: max-test
description: "Run, write or harden tests. Use for test suites, reported bugs, regressions, invariants, fuzzing or slow CI. Not for user-journey QA (max-qa)."
metadata:
  version: "1.5.0"
  status: "1.0 bugs tied baseline; new selection behavior not yet compared"
---

# max-test

**Run only** (“테스트만 돌려”): use the project's test command as requested.
If no suite is named, run the tests the change reaches first
(`node "${CLAUDE_PLUGIN_ROOT}/skills/max-build/scripts/harness.mjs" test`), then applicable full checks.
Report failures, skips and blockers and stop. No edits, snapshot updates
or mutations. A failing test does not authorize a product fix.

For `/mods:max-test [mode] <task>` or plain requests, choose
by the result requested. Honor a named mode within the user's limits.

| Requested result | Procedure |
| --- | --- |
| Fix or test a problem someone reported | [dogfood](dogfood/MODE.md): replay the report first, then vary what could have mattered. The default when a real report exists. |
| Cover a specific behavior without a report | Follow the caller below. |
| Regressions from bug history or implicit invariants | [bugs](bugs/MODE.md): replay each fix against the old behavior. Prove the invariant or shrink the counterexample. |
| Known or new bugs in an npm dependency | [upstream](bugs/references/upstream.md): look the dependencies up in the TLA-ts bug index, then find, audit or prepare a report. |
| Generated inputs for a parser or state machine | [fdd](fdd/MODE.md): shrink failing inputs into regression cases. |
| Faster JS/TS tests or CI | [ci-test-rebuild](ci-test-rebuild/MODE.md): compare the same checks before and after and run its failure probes. |

Finding the cause of one live crash is ordinary debugging
([playbook](../max-build/references/embedded-playbooks.md), section 2), product
speed belongs to `/mods:max-fast`, real user journeys to `/mods:max-qa`. Read only relevant modes and language or framework
guidance. Resolve mode links from their own folder; in mode files `<skill-dir>` means
`${CLAUDE_SKILL_DIR}`, this skill's folder. Share fixtures, retain each
required check and report once. Parallel suites need isolated state. Run
mutations and timing comparisons serially.

## Follow the caller

Find the input a real caller supplies and the result it consumes. Derive
expected values from the contract. Cover the normal case and the most costly
boundary or failure. A replacement implementation with identical outputs
and effects should still pass.

For “retry must not duplicate an order”, lose the first response **after**
the write. Retry with the same key and read back one order. Use a different
key to show legitimate orders still work. Counting calls to a private save
helper would miss a duplicate created downstream.

Never reach green by skipping or focusing a test, loosening an assertion
or catching the error.
`node "${CLAUDE_PLUGIN_ROOT}/skills/max-build/scripts/slop.mjs" check` fails added skips, focuses, suppressions and
empty catch handlers.

## Check new tests against a plausible fault

In a disposable copy of the tested revision, run:

```sh
node "${CLAUDE_SKILL_DIR}/scripts/mutate.mjs" <mutations.json> --cmd "<focused test command>"
```

Give [mutate.mjs](scripts/mutate.mjs)
a JSON array of `{ "file", "find", "replace", "note" }` entries with one
exact match each. Reverse each fix, violate each retained invariant and
challenge each calibrated oracle separately. Keep the file with the tests or
in the report and include the result table.

The original must pass. Inspect each `killed` result: a nonzero exit or
expiry of `--timeout <seconds>` counts to the script, but only the intended assertion proves the
test caught the fault. Exit 0 requires all kills and byte restoration.
Exit 1 means a survivor or failed restore; 2 means setup or input error.
After interruption, check restoration before continuing. If it failed, stop
and use the reported backup. Report survivors and unverified cases separately.
