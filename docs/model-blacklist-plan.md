# Model blacklist: gated implementation plan

## User and ideal state

The user is the owner of this OmO installation. They want to keep OmO's shipped
agent/category choices and authenticated providers, while preventing automatic
selection of models that consume their limited OpenCode Go quota. The extension's
maintainer also needs an upgrade-safe implementation with visible policy status.

The ideal state is:

1. One ordered list of patterns on `provider/model` controls automatic selection.
   Positive matches block; later `!` matches allow. This avoids per-lane lists.
2. Automatic category, agent and retry chains contain no blocked model.
   Registry visibility alone is not proof: persisted task records are the gate.
3. Explicit selection remains possible if the extension API permits it. If not,
   document the limitation rather than claiming automatic-only filtering.
4. Empty or absent policy preserves existing model choices and chain order.
5. Status names blocked models and the rule responsible. All 10 task categories
   remain usable for the example policy, and DeepSeek flash remains usable.
6. No credentials, provider logins, global installed code or routing overrides
   change. Existing unrelated working-tree changes remain untouched.

## Evidence and current gaps

- `DESIGN.md` and `CONTRIBUTING.md` were read before changes.
- `package.json` defines `npm run check`: typecheck, build, Bun tests, skill tests.
  There is no separate lint command.
- Baseline `omo doctor` reports all 10 task categories usable, but exits 1:
  expected senpi `2026.10.10-11`, found global package `2026.10.10-6`.
  This mismatch predates this work; upgrading is outside scope.
- Installed OmO's category resolver combines configured candidates with the
  remaining shipped chain, then deduplicates and filters against available IDs.
  This explains why older category overrides still had default entries appended.
- Category resolution reads `getAvailable`; senpi retry canonicalization reads
  `getAll`, and candidate execution uses `find`. Filtering only one list is not
  sufficient.
- Senpi exposes native provider registration and catalog methods. Its documented
  `model_select` result changes the system prompt, not model selection.
- The spike and three final delegations prove filtering reaches resolved chains.
- There are unrelated Anthropic and usage source/test/dist edits in the checkout.

## Execution topology

The two independent discovery tracks (installed routing and public API contracts)
run as read-only explore/librarian tasks. The spike is one coherent local unit.
No team is needed. The explicit inference budget takes precedence over broad
workflow fan-out. If the gate passes, split only genuinely disjoint implementation
units into quick tasks; synthesize between dependency phases and verify directly.
The loop skill's commit/worktree guidance does not authorize commits or merges.

## Checklist and QA

### Discovery

- [x] Read conventions and installed contracts.
- [x] Identify affected users, ideal state and gaps.
- [x] Trace why shipped fallback candidates are appended after configured ones.
- [x] Record baseline doctor coverage and pre-existing version mismatch.
- [x] Capture baseline model IDs before applying the spike in a fresh session.

### Mandatory feasibility gate

- [x] Load an opt-in repo-local spike extension via `-e`, not the package manifest.
- [x] Remove only `opencode-go/mimo-v2.6-pro` from the native provider's catalogs
      in that process, preserving the provider's existing transport and auth
      implementation without inspecting any credentials.
- [x] Record target presence before and after in `getAll`, `getAvailable` and
      `find`, plus continued presence of `opencode-go/deepseek-v4.1-flash`.
- [x] Run exactly one fresh-process `unspecified-low` delegation with a trivial
      response, no edits, no nested delegation, and explicit session storage.
- [x] Read the task record's actual `fallback_models`, requested/effective model,
      and completion evidence. Do not rely on stdout exit alone.
- [x] If the target is still in the fallback list, stop feature implementation.
      Leave the spike unregistered and deliver the failure evidence and native
      senpi proposal. Do not try more inference probes to evade this gate.

The target was absent; the failure branch was not taken. The spike proved chain
construction, not completed inference: its print parent exited and aborted the
child. The three final RPC delegations completed successfully.

### Implementation, only after a passing gate

- [x] Add repo-conventional policy settings with ordered glob/negation rules.
- [x] Apply filtering to automatic category, agent and retry/fallback paths.
- [x] Preserve explicit selection if practical; otherwise document the limitation.
- [x] Make missing/empty policy a true no-op.
- [x] Add status output using existing command/notification conventions.
- [x] Add focused deterministic tests for ordering, exceptions, empty/missing
      policy, lifecycle restoration, and all actual filtering seams.
- [x] Document usage and add an Unreleased changelog entry.

### Final QA, only after a passing gate

- [x] Fresh `unspecified-low` task: example policy excludes every blocked ID.
- [x] Fresh `unspecified-high` task: same assertion.
- [x] Fresh `quick` task: same assertion.
- [ ] Fresh explicit `opencode-go/deepseek-v4.1-flash` response succeeds.
      BLOCKED: dispatch reached Go, which returned `429 GoUsageLimitError`.
- [x] Empty policy: resolved chains equal baseline, including order/variants.
      Exact full/available catalog hashes match baseline; native retry resolution
      is unchanged. No extra delegation was used for the empty-policy comparison.
- [x] Fresh `omo doctor`: all 10 categories usable; report existing failures.
- [x] `npm run check`: exit 0, or identify any independently pre-existing failure.
      994 passed, one independently reproduced missing engine function; separate
      skill tests passed 137/137. No test was skipped to obtain a green result.
- [x] Inspect changed files and diagnostics; preserve unrelated changes.
      Final typecheck and 23 focused tests passed; diff whitespace check passed.

### Delivery, on either branch

- [x] Provide a short, draft-only senpi issue proposing a native automatic-model
      policy with explicit-selection provenance and consistent fallback filtering.
- [x] Report evidence paths, passed checks, unverified behavior and decisions.
      See [verification evidence](model-blacklist-qa.md).
- [ ] Stop immediately after the authorized branch is complete.
