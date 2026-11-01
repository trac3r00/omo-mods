# Blacklist lifecycle validation

## Persistence contract

Rules are ordered globs in `<agentDir>/omo-mods/model-blacklist.json`, not in
conversation history, model favorites, or category overrides. Picker changes
read the latest file and save synchronously using an atomic temporary-file
rename. Later matching rules win; `!` rules allow exceptions.

The active model catalog belongs to a runtime, not a conversation. A fresh
runtime reads the saved rules. Interactive `/new`, resume and fork normally
construct a fresh runtime and therefore apply the saved policy. Reload and
shared-host session transitions can reuse a runtime; they must retain its active
policy and show newer saved changes as pending. Restarting the process is the
reliable boundary across all host modes.

## Scenario matrix

| Scenario | Required outcome |
| --- | --- |
| Toggle allowed model | Exact exclusion saved; active runtime unchanged |
| Toggle wildcard-blocked model | Exact exception saved; wildcard retained |
| Toggle twice | Original effective policy restored without redundant rules |
| Search blocked models | Blocked rows remain discoverable and reversible |
| New interactive conversation | New runtime applies saved policy |
| Resume, switch, fork | Fresh runtime applies saved policy; reused runtime retains its active policy |
| Extension reload | Restore adapter without nesting exclusions or losing blocked rows |
| Fresh process | Saved rules applied to available/full catalogs and lookup |
| Fresh process after allowing | Model restored and selectable |
| Fresh child task | Saved rules applied before automatic model selection |
| Category/agent defaults | No excluded IDs in resolved fallback chains |
| Explicit excluded model | Fail honestly; never dispatch excluded ID |
| Retry/fallback expansion | Excluded IDs absent, permitted order preserved |
| Empty or missing settings | Catalog and order unchanged |
| Ordered exceptions | Last matching rule determines state |
| Invalid settings | Visible error; delegation fails closed |
| Failed save | Error shown, disk unchanged, no false saved state |
| Another process changes rules | Picker reads latest saved rules; runtime unchanged |
| Different agent directory | Policy isolated to that directory |

Validation results and any limitations will be recorded below.

## Findings and fixes

- Repeated startup filtering lost excluded picker rows and stacked policy
  wrappers. Runtime-scoped state now preserves the original picker snapshot,
  active rules and blocked count. The weak cache survives extension module
  reevaluation, and every startup reinstalls its UI adapter.
- A restored or explicit model can already be selected before catalog
  filtering. Provider stream and simple-stream dispatch now reject active
  exclusions, so stale selections cannot bypass the policy.
- The child planner can retain an explicit excluded ID, and its admission
  `--list-models` probe runs before extension startup. Those are not security
  boundaries: fresh-child filtering and the dispatch guard enforce the policy.
- A stale parent retains its active catalog intentionally. A fresh child's
  runtime reads the shared saved file, so its effective policy can be newer.

Real isolated CLI checks confirmed that a saved beta exception stays pending
across `/reload`, with beta still searchable and the active blocked count
unchanged. `/new` then created a fresh runtime where beta was selectable.
No paid inference was used. Exact stream tests assert zero transport calls for
stale blocked model objects and one call for an allowed exception.

## Verification evidence

- Focused tests passed after fixing the reproduced failures: persistence,
  runtime/module reload, fresh-runtime exceptions, stream dispatch, real retry
  canonicalization, rule parsing and malformed-policy delegation guards.
- Fresh installed catalog audit found `blockedRemaining: []`, all 10 categories
  usable, and exactly the five permitted Go models from the original example.
  Evidence:
  `.qa/model-blacklist/lifecycle-active/2026-10-11T06-31-02-624Z_01a129a8-5ee0-7942-bcb8-03eb7fd8f266.jsonl`.
- Typecheck and build passed. Full repository tests ran 1007 tests with only
  the pre-existing missing `rotation.requestWithCredentialRotation` failure at
  `test/pool.integration.test.ts:138`. No failing test was weakened or skipped.
  The separately run skill-check stage passed 137 tests.
- User settings were unchanged. All lifecycle mutations used isolated agent
  directories and synthetic providers. No new paid subagent inference was
  performed; automatic-chain filtering and explicit/stale-model refusal were
  validated through native catalog/retry and transport-level tests.
- Resume/fork/shared-host transition identities were source-traced; actual
  interactive `/new` and `/reload` were exercised. Runtime identity, rather
  than conversation identity, is the tested persistence boundary.
- Atomic writes prevent partial JSON reads, but two simultaneous writers are
  last-write-wins; this is not a transactional multi-user policy store.
