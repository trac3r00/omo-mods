# Repair recipe provenance

## Scoped account management: OmO 5.1.106 (2026-12-12)

`2026.12.9.ts` targets exactly `omo-ai@5.1.106` and Senpi, pi-ai and
pi-tui `2026.12.9`. The source was a private copy of the installed stock
package, not a separately verified npm tarball. The only port base was
`2026.12.6.ts` (5.1.101, `account-management`): eight files, all 36 bounded
edits, no routing changes.

To reconstruct the generator input, take each base file's `path` and
`edits` in order, with the following substitutions:

- Relocate chunks AG5S6S4X to 2RJYRSMG, VUZFXLUH to WN4FVA3S and
  SKWMZWH6 to AUP7BXVR. Change the account helper import from LKVVZ7RA
  to QYM5IAUL in both sides of the main bundle edit.
- In the worker edits, replace the bindings `current2` with `current3` and
  `dialog` with `dialog2` on both sides.
- In both API-key login edits, include the following stock
  `,this.reportApiKeyVerification(providerId,providerName)` in the anchor.
  Append the same call with a leading semicolon in the replacement. This
  keeps stock verification outside the Anthropic-only display-name branch.

Generate with `node scripts/recipe-amend.ts 2026.12.9 "$ENGINE" --new --scope account-management --omo-version 5.1.106 --stdout payload.json`, where
`payload.json` wraps those files in a `files` array. See
`test/repair-recipes/REPORT.md` for the disposable-copy qualification.

## Scoped subset for the bundle-only engine: OmO 5.1.90 (2026-11-30)

`2026.11.30-3.ts` is scoped to `account-management` for exactly
`omo-ai@5.1.90`, Senpi/AI/TUI `2026.11.30-3`. It is a subset of the 5.1.51
recipe, not a port of its account routing: 8 files and 36 bounded edits
cover Anthropic API-key account management, terminal mouse and cursor
handling, and the in-place launch. Account-routing status stays
`unsupported` on this engine, as it did for the scoped 5.1.45 recipe.

Senpi 2026.11.30-3 ships no `dist/core/**/*.js` or `dist/modes/**/*.js`
(only declarations and the export-html assets). All core code is bundled
into `dist/bundle/chunks/session-worker.js` (stable name, 19 MB) and shared
hashed chunks. The 5.1.51 recipe patched the canonical `dist/core` modules
and made both bundles import them (`../../core/...`); those import targets
and their module graph no longer exist, so that design cannot be rebased.
An exact anchor match is not sufficient on this engine: the old
`manageAnthropicAccounts` edit still matches once in both bundles, but its
`statusOf` now resolves to an unrelated error helper in the worker and to
nothing in the main chunk. Every carried edit was therefore checked for the
identifiers its replacement text uses, in each file it lands in.

Preimages were read from the unpatched installed reference at
`/Users/cminseo/.bun/install/global/node_modules/omo-ai`, read-only. No
install, downgrade or live repair was used. The retained payloads are
`../patches/terminal-capture-2026.11.30-3.json` and
`../patches/account-management-2026.11.30-3.json`.

Generation (all hashes come from the tool; Node, not the Bun `node` shim of
OmO agent shells, which executes a file given to `--check`):

```sh
node scripts/recipe-amend.ts 2026.11.30-3 "$ENGINE" --new \
  --scope account-management --omo-version 5.1.90 \
  src/modules/repair/patches/terminal-capture-2026.11.30-3.json \
  src/modules/repair/patches/account-management-2026.11.30-3.json
```

### Accounting

Of the 343 edits in the 5.1.51 recipe, 26 are unchanged, 9 are
semantically rebased and 308 are dropped; 1 edit is new. The four helper
files with complete source are dropped as well. The 308 dropped edits are:

- 160 in 27 `dist/core` and `dist/modes` files that are not shipped as
  JavaScript: no target file exists.
- 42 bundle edits that only import, or hand a function over to, one of
  those canonical modules (the `../../core/...` imports, the wholesale
  `runOpenAiRemoteCompaction`, `btwExtension`, `runLookAt` and
  `anthropicSubscriptionExtension` delegations, and the
  `unusedOriginal...` renames that made room for them).
- 18 bundle edits dropped as native (cited below).
- 88 bundle, dependency and plugin edits not ported: each needs a dropped
  helper or the dropped rotation, or its seam was rewritten upstream.

| 5.1.51 file group | Edits | Outcome on 5.1.90 |
| --- | --- | --- |
| `dist/bundle/cli.js` | 1 | 1 unchanged |
| pi-tui `terminal.js`, `tui.js` | 4 | 4 unchanged (package now nested in the engine) |
| `chunk-FDL4CF6F.js` (bundled pi-tui) | 7 | 7 unchanged in `chunk-AG5S6S4X.js` |
| `chunk-ZXIAVLJV.js` (main bundle) | 65 | 8 unchanged, 1 rebased, 1 new in `chunk-3UO5QGJQ.js`; 8 native; 9 delegations; 39 not ported |
| `session-worker.js` | 81 | 6 unchanged, 3 rebased; 9 native; 21 delegations; 42 not ported |
| `chunk-5W3DTM2J.js` (bundled pi-ai) | 3 | 2 rebased in `chunk-I4PL6DU2.js`; 1 not ported |
| pi-ai `models.js` | 3 | 3 rebased |
| pi-ai `auth/pool/slots.js` | 2 | not ported (its producer is in the dropped Claude lane) |
| `chunk-RQ5JTXUC.js` (classify, failover) | 6 | 1 native; 5 delegations |
| `rotation-stream-2PCZWNKF.js` | 5 | 5 delegations |
| `chunk-PDG4XWO2.js` (settings) | 3 | 2 delegations; 1 not ported |
| `chunk-DNDZPKIQ.js` (usage limit) | 1 | not ported |
| `plugin/extensions/omo-task.js` | 2 | not ported (handoff rewritten upstream) |
| `dist/core/credential-pool/*` | 30 | file not shipped |
| `dist/core/model-runtime.js`, `agent-session.js` | 46 | file not shipped |
| `dist/core/extensions/builtin/{btw,look-at,compaction,account}/*` | 37 | file not shipped |
| `dist/core/extensions/builtin/anthropic-subscription/*` | 25 | file not shipped |
| `dist/core/{retry-fallback/*,settings-manager,prompt-cache-prefix-request}.js` | 8 | file not shipped |
| `dist/modes/{print-mode,interactive/interactive-mode}.js` | 14 | file not shipped |
| four helper files (`codex-quota`, `account-notices`, `internal-model-request`, `provider-recovery`) | content | dropped |

### Relocations

- `dist/bundle/chunks/chunk-ZXIAVLJV.js` -> `dist/bundle/chunks/chunk-3UO5QGJQ.js`.
- `dist/bundle/chunks/chunk-FDL4CF6F.js` -> `dist/bundle/chunks/chunk-AG5S6S4X.js`.
- `dist/bundle/chunks/chunk-5W3DTM2J.js` -> `dist/bundle/chunks/chunk-I4PL6DU2.js`.
- pi-ai and pi-tui moved from beside the engine to
  `<engine>/node_modules/@earendil-works/{pi-ai,pi-tui}`. Recipe paths are
  unchanged. Both are also inlined in the bundle (the runtime manifest
  lists neither as an external), so the nested copies and the bundle copies
  are patched together.
- `plugin/extensions/omo-task.js` keeps its path under omo-ai.
- Located but not patched: classify and failover in `chunk-MGZPB6AI.js`,
  rotation in `rotation-stream-VKEGO5V4.js`, the model runtime in
  `chunk-O5BRIF6G.js`, settings in `chunk-PCTQZVLE.js`, usage limits in
  `chunk-EXVKWC6J.js`, the Claude lane in `chunk-7RTLAP4Z.js` and account
  helpers in `chunk-GHHJ6TNS.js`.

### Rebased and new edits

Numbers are one-based positions in the 5.1.51 file's `edits` array.

- `chunk-ZXIAVLJV.js` #59 and `session-worker.js` #75 (rebased): the
  account picker formats rows with the native
  `describeCredentialAccount`; the former `statusOf` helper is gone.
- `chunk-3UO5QGJQ.js` (new): import `renameCredentialAccount` from
  `chunk-GHHJ6TNS.js`, which the picker's rename action calls.
- `chunk-5W3DTM2J.js` #2, `session-worker.js` #73 and pi-ai `models.js` #2
  (rebased): the duplicate Anthropic API-key check sits inside the native
  `stampLogin(appendLoginSlot(...))` commit and is skipped for the native
  `reauthorizeSlot` path, which re-enters a key for an existing slot.
- `chunk-5W3DTM2J.js` #3, `session-worker.js` #74 and pi-ai `models.js` #3
  (rebased): a `ModelsError` is passed through beside the native
  `ReauthorizeAccountMismatchError`.
- pi-ai `models.js` #1 (rebased): `listSlots` joins the native import list.

The launch bypass is still required: 5.1.90 `prepareRuntimeSnapshot` hands
a launch to `<agentDir>/runtime/<buildId>-<installId>`, keyed by build and
install path, not by bytes.

### Dropped as native

- Usage-limit prose in the credential classifier (`session-worker.js` #2,
  `chunk-RQ5JTXUC.js` #1): native `classifyCredentialFailure` computes
  `usageLimit` from `isAccountUsageLimitText(text)`.
- Account-switch notices in the session and interactive mode
  (`chunk-ZXIAVLJV.js` #18, #20, #21, #27; `session-worker.js` #12, #14,
  #15, #27): native `emitProviderAccountFailover` is called from
  `streamWithCredentialRotation` and the Claude lane; interactive mode
  shows `formatAccountFailoverNotice(event)` and RPC mode writes an
  `account_failover` event. Native notices carry no session id or source,
  are not passed through our label sanitizer, and print mode shows none.
- Warm compaction job from another model (`chunk-ZXIAVLJV.js` #14,
  `session-worker.js` #24): native `claimWarmSummaryForCoreRoute` returns
  no job unless `isSameModelIdentity(job.snapshot.model, ctx.model)`.
- Provider recovery in the fallback controller (`chunk-ZXIAVLJV.js`
  #55-#57, `session-worker.js` #68-#70): native `releaseOnCredentialChange`
  compares `state.recoveryRevision` with
  `credentialRecoveryRevision(authStorage, provider)`, and a billing pin
  carries `pinnedUntil` from the stated reset.

Two behaviours of dropped canonical edits are also native, in a different
form: request-owned probe leases (`heldLeaseId`, `releaseSlot`,
`releaseProbeLease` in the rotation chunk) and revoked OAuth prose as an
auth fault (`REVOKED_TOKEN_TEXT` in the classifier).

### Not covered

These 5.1.51 behaviours are absent on 5.1.90 with this recipe applied:

- Codex quota admission from WHAM: included quota before paid credits, and
  no credit spending on an unknown quota. Native rotation only prefers
  accounts below 95% of a polled window (`preferHeadroom`); it does not
  read credits.
- Automatic-pin session stickiness (`autoPin`) and `accountPriority`
  ranking in the Codex rotation and the Claude lane. Native rotation
  applies `pinned` to every session at once and reads `order` and
  `accountStrategy` instead.
- Refreshed-material revisions in rotation, selected-account payload
  metadata, and session affinity for internal requests.
- The shared internal model fallback for titles, summaries, compaction,
  btw and look-at, and its `internal_model_fallback` notices.
- The recovery policy (`pauseOnServerError`, `preserveInternalFallback`)
  and the bounded credential-pool recovery budget.
- Remote compaction inside the account rotation, and compaction
  authorization through the runtime.
- The Claude lane edits: CLI and sticky pins, the attempted-account filter,
  session affinity persistence, clock-aware retry hints, config-directory
  credentials, session sync and the login-slot merge.
- `usage_not_included` as a request-scoped block with model scope. Native
  treats the structured code as a spent account limit.
- Session retry-policy binding and its inheritance in the plugin handoff.
- Account notices in print mode.

The recipe changes no model, provider or account selection, so the native
order is kept: the session's own provider first, the fallback chain only
after a failure.

The first two items are since rebuilt outside this recipe, in the usage
module, from the engine's own `order`, resident account and health blocks:
see `docs/runtime-repairs.md`, "Engines that rank accounts natively".

Qualification is recorded in `test/repair-recipes/REPORT.md`.

## Combined account routing and management: OmO 5.1.51 (2026-10-31)

`2026.10.27-1.ts` is one combined `account-routing` recipe for exactly
`omo-ai@5.1.51`, Senpi/AI/TUI `2026.10.27-1`. The engine selects exactly
one matching recipe (it does not compose scopes), so the existing catalog
registers this combined transaction; no selection or scope contract changed.
Both the full 5.1.28 routing behavior and scoped 5.1.45 management behavior
are included.

Preimages were derived from the existing, unpatched installed reference at
`/Users/cminseo/.bun/install/global/node_modules/omo-ai`, read-only. No install,
pack, downgrade, or live repair was used. These are installed-reference bytes,
not a claim of fresh npm tarball provenance. The retained payloads are
`../patches/account-routing-2026.10.27-1.json`,
`../patches/account-management-2026.10.27-1.json`, and
`../patches/account-routing-health-2026.10.27-1.json`.

Generation (stdout applied with apply_patch; all hashes come from the tool):

```sh
node scripts/recipe-amend.ts 2026.10.27-1 "$ENGINE" --new \
  --scope account-routing --omo-version 5.1.51 --stdout \
  src/modules/repair/patches/account-routing-2026.10.27-1.json \
  src/modules/repair/patches/account-management-2026.10.27-1.json \
  src/modules/repair/patches/account-routing-health-2026.10.27-1.json
```

The combined recipe contains 45 files (including four new helper files)
and 343 bounded edits. Of the 311 legacy routing edits, 227 are
unchanged, 77 are semantically rebased, and 7 are dropped because the native
compaction resolver now provides them. The two additional rebases carry the
native session identity into both remote-compaction header paths. One
additional bounded edit keeps the new `accountFallback=false` selector
consistent with CLI/sticky affinity. Seven further bounded edits resolve the
native suppression conflict described below; the internal request helper
also understands thinking rungs. One final health-join edit preserves
model-specific cooldown overlays when full-inventory quota assessments are
merged back into request candidates.
Thirty of the 31 scoped management edits carry over unchanged; its launcher
snapshot bypass is deduplicated with the routing launcher edit. There are no
other superseded entries. The one `rotation-stream.js` superseded postimage
records the first 5.1.51 recipe, before the D13 health-join correction, so a
copy patched with that preview can upgrade in place.

### Relocations

Six routing bundle paths moved (content anchors select a unique chunk):

- `dist/bundle/chunks/chunk-O6YOQUVX.js` -> `dist/bundle/chunks/chunk-ZXIAVLJV.js`.
- `dist/bundle/chunks/chunk-ZCYTYHDN.js` -> `dist/bundle/chunks/chunk-RQ5JTXUC.js`.
- `dist/bundle/chunks/rotation-stream-FQH63DMY.js` -> `dist/bundle/chunks/rotation-stream-2PCZWNKF.js`.
- `dist/bundle/chunks/chunk-L4HVJWIF.js` -> `dist/bundle/chunks/chunk-5W3DTM2J.js`.
- `dist/bundle/chunks/chunk-NTH33AXY.js` -> `dist/bundle/chunks/chunk-PDG4XWO2.js`.
- `dist/bundle/chunks/chunk-KCVSSFOV.js` -> `dist/bundle/chunks/chunk-FDL4CF6F.js`.

The two scoped management chunks move from `chunk-QG4SIVZW.js` to
`chunk-5W3DTM2J.js` and `chunk-RWRICRZB.js` to `chunk-ZXIAVLJV.js`.
No canonical source file disappeared; session event and compaction seams
changed within their original files, rather than moving to another module.

### Rebased and native edits

Numbers below are one-based positions in each original 5.1.28 file's
`edits` array (not positions in the flattened combined payload). Unlisted
legacy edits are unchanged. Bundle paths here use the original names so the
review can be reproduced directly from `2026.10.10-10.ts`.

- `dist/core/credential-pool/rotation-stream.js` #1 (rebased): Retain upstream account order import while adding quota and notice helpers.
- `dist/core/credential-pool/rotation-stream.js` #3 (rebased): Add quota admission and owned leases without removing native account order.
- `dist/core/credential-pool/rotation-stream.js` #5 (rebased): Close owned-lease guard inside upstream best-effort health write.
- `dist/core/credential-pool/rotation-stream.js` #6 (rebased): Keep health-store contention nonfatal during guarded block persistence and lease release.
- `dist/core/credential-pool/classify.js` #3 (rebased): Retain provider-fault exclusion while making entitlement rejection request-scoped.
- `dist/core/credential-pool/classify.js` #6 (rebased): Recognize revoked OAuth prose without classifying outages or 429 as auth failures.
- `dist/core/model-runtime.js` #4 (rebased): Initialize routing state beside operations while preserving native outer-slot retirement.
- `dist/core/agent-session.js` #5 (rebased): Keep lifecycle and capture-aware event delivery, sanitize failover notices before delivery.
- `dist/core/agent-session.js` #14 (rebased): Reset bounded recovery budget at the native user-message boundary, not the other reset site.
- `dist/core/agent-session.js` #17 (rebased): Insert bounded account recovery after upstream retry tiers without breaking the else-if chain.
- `dist/core/agent-session.js` #22 (rebased): Clear routing state while preserving new session shutdown lifecycle.
- `dist/core/agent-session.js` #26 (rebased): Preserve new user-message helpers while wiring provider recovery revision.
- `dist/core/extensions/builtin/btw/index.js` #3 (rebased): Carry cwd into internal side-query routing.
- `dist/core/extensions/builtin/look-at/runner.js` #4 (rebased): Retain cwd while passing selected request auth to look-at.
- `dist/core/extensions/builtin/compaction/openai-remote.js` #3 (rebased): Use upstream session identity for compact request headers.
- `dist/core/extensions/builtin/compaction/speculative.js` #1 (dropped as native): Native getCompactionModel resolves configured summary models for both core and builtin compaction (#830).
- `dist/core/extensions/builtin/compaction/speculative.js` #2 (rebased): Let runtime select compaction auth while retaining native configured-model resolution.
- `dist/core/extensions/builtin/compaction/speculative.js` #3 (rebased): Defer auth validation to internal routing, retaining native ambient checks without runtime.
- `dist/core/extensions/builtin/compaction/index.js` #1 (dropped as native): Native getCompactionModel already resolves the configured model before local summary execution.
- `dist/core/extensions/builtin/compaction/index.js` #2 (dropped as native): Native remote-compaction guard rejects a summary-model override because replay origin belongs to the active model.
- `dist/bundle/chunks/chunk-O6YOQUVX.js` #1 (rebased): Insert canonical helpers before the new RPC imports, retaining the module shim.
- `dist/bundle/chunks/chunk-O6YOQUVX.js` #2 (rebased): Rebase selected-auth metadata on the new emitted declaration boundary.
- `dist/bundle/chunks/chunk-O6YOQUVX.js` #3 (rebased): Keep native outer-slot retirement beside routing selection state.
- `dist/bundle/chunks/chunk-O6YOQUVX.js` #4 (rebased): Repoint the new chunk loader to canonical rotation, state store and quota modules.
- `dist/bundle/chunks/chunk-O6YOQUVX.js` #5 (rebased): Insert refresh and nonstreaming helpers at the new native method seam without removing outer-slot retirement.
- `dist/bundle/chunks/chunk-O6YOQUVX.js` #6 (rebased): Use the new slot2 binding for session-affine streaming.
- `dist/bundle/chunks/chunk-O6YOQUVX.js` #7 (rebased): Pass the actual emitted slot2 into post-refresh revision tracking.
- `dist/bundle/chunks/chunk-O6YOQUVX.js` #8 (rebased): Pass the actual emitted slot2 into post-refresh revision tracking.
- `dist/bundle/chunks/chunk-O6YOQUVX.js` #9 (rebased): Use the new slot2 binding for session-affine streaming.
- `dist/bundle/chunks/chunk-O6YOQUVX.js` #10 (rebased): Refresh selected credential revision while preserving native request limit capture.
- `dist/bundle/chunks/chunk-O6YOQUVX.js` #11 (rebased): Delegate the new remote compaction implementation to the rebased canonical module.
- `dist/bundle/chunks/chunk-O6YOQUVX.js` #13 (dropped as native): Native getCompactionModel selects configured summary models in the execution path (#830).
- `dist/bundle/chunks/chunk-O6YOQUVX.js` #14 (rebased): Keep native selected summary model and defer auth selection to the internal runtime.
- `dist/bundle/chunks/chunk-O6YOQUVX.js` #15 (dropped as native): Native remote route already stands down for a configured summary-model override.
- `dist/bundle/chunks/chunk-O6YOQUVX.js` #17 (rebased): Delegate the cwd-aware side-query implementation to its rebased canonical module.
- `dist/bundle/chunks/chunk-O6YOQUVX.js` #18 (rebased): Delegate the newer look-at implementation to the canonical module while retaining its response handling.
- `dist/bundle/chunks/chunk-O6YOQUVX.js` #22 (rebased): Sanitize account notices at capture-aware session emission without changing lifecycle or structured events.
- `dist/bundle/chunks/chunk-O6YOQUVX.js` #23 (rebased): Unsubscribe routing notices at the new session teardown boundary.
- `dist/bundle/chunks/chunk-O6YOQUVX.js` #29 (rebased): Insert notices at the stable event case after upstream fallback prose changed.
- `dist/bundle/chunks/chunk-O6YOQUVX.js` #35 (rebased): Reset recovery budget only at the user-message boundary, excluding the additional native reset.
- `dist/bundle/chunks/chunk-O6YOQUVX.js` #40 (rebased): Clear session routing bindings while preserving native disposal work.
- `dist/bundle/chunks/chunk-O6YOQUVX.js` #45 (rebased): Rebase bounded account recovery after the new account-usage branch without breaking retry tier control flow.
- `dist/bundle/chunks/chunk-O6YOQUVX.js` #57 (rebased): Use renamed state3 binding in provider-recovery release.
- `dist/bundle/chunks/session-worker.js` #3 (rebased): Rebase selected-auth metadata on the new emitted declaration boundary.
- `dist/bundle/chunks/session-worker.js` #4 (rebased): Keep native outer-slot retirement beside routing selection state.
- `dist/bundle/chunks/session-worker.js` #5 (rebased): Repoint the new chunk loader to canonical rotation, state store and quota modules.
- `dist/bundle/chunks/session-worker.js` #6 (rebased): Insert refresh and nonstreaming helpers at the new native method seam without removing outer-slot retirement.
- `dist/bundle/chunks/session-worker.js` #7 (rebased): Use the new slot2 binding for session-affine streaming.
- `dist/bundle/chunks/session-worker.js` #8 (rebased): Pass the actual emitted slot2 into post-refresh revision tracking.
- `dist/bundle/chunks/session-worker.js` #9 (rebased): Pass the actual emitted slot2 into post-refresh revision tracking.
- `dist/bundle/chunks/session-worker.js` #10 (rebased): Use the new slot2 binding for session-affine streaming.
- `dist/bundle/chunks/session-worker.js` #11 (rebased): Refresh selected credential revision while preserving native request limit capture.
- `dist/bundle/chunks/session-worker.js` #14 (rebased): Sanitize account notices at capture-aware session emission without changing lifecycle or structured events.
- `dist/bundle/chunks/session-worker.js` #15 (rebased): Unsubscribe routing notices at the new session teardown boundary.
- `dist/bundle/chunks/session-worker.js` #21 (rebased): Delegate the new remote compaction implementation to the rebased canonical module.
- `dist/bundle/chunks/session-worker.js` #23 (dropped as native): Native getCompactionModel selects configured summary models in the execution path (#830).
- `dist/bundle/chunks/session-worker.js` #24 (rebased): Keep native selected summary model and defer auth selection to the internal runtime.
- `dist/bundle/chunks/session-worker.js` #25 (dropped as native): Native remote route already stands down for a configured summary-model override.
- `dist/bundle/chunks/session-worker.js` #27 (rebased): Delegate the cwd-aware side-query implementation to its rebased canonical module.
- `dist/bundle/chunks/session-worker.js` #28 (rebased): Delegate the newer look-at implementation to the canonical module while retaining its response handling.
- `dist/bundle/chunks/session-worker.js` #29 (rebased): Insert notices at the stable event case after upstream fallback prose changed.
- `dist/bundle/chunks/session-worker.js` #32 (rebased): Use renamed worker slot2 when adopting newly committed OAuth login material.
- `dist/bundle/chunks/session-worker.js` #50 (rebased): Reset recovery budget only at the user-message boundary, excluding the additional native reset.
- `dist/bundle/chunks/session-worker.js` #55 (rebased): Clear session routing bindings while preserving native disposal work.
- `dist/bundle/chunks/session-worker.js` #60 (rebased): Rebase bounded account recovery after the new account-usage branch without breaking retry tier control flow.
- `dist/bundle/chunks/session-worker.js` #70 (rebased): Use renamed state4 binding in provider-recovery release.
- `dist/bundle/chunks/session-worker.js` #71 (rebased): Use the worker fallback selector to binding when saving original revision.
- `dist/core/extensions/builtin/anthropic-subscription/affinity.js` #1 (rebased): Keep native accountOrder beneath CLI/sticky pins and legacy explicit account priority.
- `dist/core/extensions/builtin/anthropic-subscription/failover.js` #2 (rebased): Preserve native accountFallback attempt limit and long-context retry while excluding tried accounts.
- `dist/core/extensions/builtin/anthropic-subscription/failover.js` #4 (rebased): Persist session affinity only after upstream success-block cleanup.
- `dist/core/extensions/builtin/anthropic-subscription/failover.js` #6 (rebased): Suppress turn replay after native transient and long-context same-account retries finish.
- `dist/core/extensions/builtin/anthropic-subscription/failover.js` #9 (rebased): Feed clock into timezone-aware retry hints in both native model and shared usage-limit branches.
- `dist/core/extensions/builtin/anthropic-subscription/auth-lane.js` #1 (rebased): Retain native pinSource and accountOrder while projecting automatic-pin session metadata.
- `dist/core/extensions/builtin/anthropic-subscription/auth-lane.js` #3 (rebased): Compute sticky account without removing native accountFallback, model and long-context handling.
- `dist/core/extensions/builtin/anthropic-subscription/auth-lane.js` #4 (rebased): Save successful automatic-pin affinity ahead of the new context-aware classifier.
- `plugin/extensions/omo-task.js` #1 (rebased): Rebind emitted retry-settings helpers GL/JL/KL to DW/qW/jW without changing handoff policy.
- `dist/bundle/cli.js` #1 (rebased): Bypass stale build-keyed snapshots using the new dirname binding.
- `node_modules/@earendil-works/pi-tui/dist/tui.js` #2 (rebased): Restore mouse capture after renderer replacement while preserving native Kitty graphics probe.
- `dist/bundle/chunks/chunk-KCVSSFOV.js` #5 (rebased): Restore capture before focus reporting without removing the new Kitty graphics probe.
- `dist/core/credential-pool/rotation-slots.js` #1 (rebased): Reuse request-owned leases through the native best-effort probe wrapper and STORE_BUSY sentinel.
- `dist/core/credential-pool/rotation-slots.js` #2 (rebased): Acquire stored probe through request ownership, keeping model prefilter and store-contention bypass.
- `dist/core/credential-pool/rotation-slots.js` #5 (rebased): Apply the same lease ownership contract to environment slots.

Additional compatibility edit: `anthropic-subscription/affinity.js` uses
CLI/sticky pins in the native no-fallback candidate restriction as well as
its ordinary selector. Native account order, accountFallback, long-context
retry, health-store contention handling, auth re-probes, capture-aware
notifications, and Kitty graphics probing are retained.

Qualification and limits are recorded in `test/repair-recipes/REPORT.md`.

### Native suppression and recovery resolution

The port keeps 5.1.51's `UnusableEntries`, provider-wide account-limit keys,
model circuits, and thinking-rung cooldowns. Restoring the 5.1.28 controller
would discard those protections, so it was rejected.

- `usage_not_included` is an entitlement refusal for the requested model, not
  evidence that the account has spent its quota. `usageLimitScope` returns
  `model`, allowing the next same-provider model after the pool has tried
  the available accounts. The existing request-scoped credential block still
  prevents permanent account damage. The canonical classifier, shared bundle
  `chunk-DNDZPKIQ.js`, and worker classifier agree.
- A confirmed account-wide usage limit parks the base selector even when an
  internal caller labels the failure `hard-error`. The native provider-wide
  suppression still skips sibling models. Credential/quota recovery clears
  the base suppression and provider verdict without erasing independent
  thinking-rung cooldowns. Core, shared session bundle, and worker agree.
- When WHAM proves that every account has exhausted both included quota and
  usable credits, rotation surfaces an account-wide usage-limit message,
  retaining the `No credential slots available` prefix. The previous
  admission-only `account_disabled` text lost that distinction before the
  fallback controller. Unknown quota, existing credential blocks, and another
  request's probe lease do not qualify as proof of exhaustion.
- Internal calls check provider, base-selector, and clamped-rung suppression
  before requesting generation. A same-model fallback at another thinking
  level now sends that level, including explicit `off`, instead of replaying
  the failed options. Observing a cooldown does not extend its deadline.
- Native plain rate-limit and auth handling is retained: a generic `429` is
  not by itself proof of account-wide quota exhaustion. Credential health
  still controls which accounts may be used. The billing fixture now provides
  another provider and verifies that the exhausted provider's sibling model
  is bypassed rather than requiring the obsolete same-provider switch.
- Quota admission is computed on the full account inventory so a concurrent
  probe lease cannot hide usable quota. Joining that assessment back to the
  request candidates now retains each model-aware slot object and overlays
  only quota fields. Without this, the join discarded a pinned account's live
  model-specific cooldown; the D13 regression proves the healthy sibling is
  selected and the blocked account's cooldown survives the successful turn.

The original 14 failures and their dispositions are individually recorded in
the qualification report. Fixture-only changes supply required absolute
`cwd`, assert successful-probe block cleanup and bounded auth re-probing,
recognize the controller's new continuation-boundary parameter, drive native
prewarm through its draft-activity event, and resolve real plugin constants
inside default-chain initializers. No failing case was removed or skipped.

## Scoped native account management (2026-10-24)

`2026.10.23-1.ts` is scoped to `account-management`, owned by OmO 5.1.45.
It is not a port or certification of the full legacy account-routing repair.
Its seven exact preimages were read from the existing installed reference;
they are not asserted to be pristine npm tarball bytes. Unknown variants fail
closed. No package install or live runtime mutation was used to derive it.

The focused payload is retained in
`../patches/anthropic-accounts-2026.10.23-1.json`.
Native changes derive from senpi PR4209 implementation commit
`0690de7aa396f3aa6f474f221aab499436dc0cee`:
duplicate login rejection under the store lock, outward domain-error
preservation, Anthropic account management/completions and post-login naming.
The existing display-name helper already supports these receipts.
Local adaptations cover emitted core, AI, bundle and worker copies.
The bounded bundle-launch snapshot bypass is rebased from the prior routing
recipe so patched code cannot be hidden by an older cached runtime snapshot.

Generation (stdout is applied as a source patch; no hash is hand-edited):

```sh
node scripts/recipe-amend.ts 2026.10.23-1 "$ENGINE" --new \
  --scope account-management --omo-version 5.1.45 --stdout \
  src/modules/repair/patches/anthropic-accounts-2026.10.23-1.json
```

Legacy scope declarations were generated with `--metadata-only --scope
account-routing --stdout`. Their payloads, hashes and upgrade preimages are
unchanged. Full-routing release/port selection excludes scoped-only recipes;
installed maintenance includes them. Qualification is recorded in
`test/repair-recipes/REPORT.md`.

## Full account-routing recipes

These recipes contain bounded replacements derived from MIT-licensed senpi
runtime code. The upstream copyright and license are preserved in
[`../THIRD_PARTY_NOTICES.md`](../THIRD_PARTY_NOTICES.md).

| OmO release | Engine package | AI dependency alias and package |
| --- | --- | --- |
| 5.1.28 | `@code-yeongyu/senpi@2026.10.10-10` | `@earendil-works/pi-ai` → `@code-yeongyu/senpi-ai@2026.10.10-10` (hoisted) |
| 5.1.24 | `@code-yeongyu/senpi@2026.10.10-6` | `@earendil-works/pi-ai` → `@code-yeongyu/senpi-ai@2026.10.10-6` (hoisted) |

Pristine engines were installed from the official npm packages with lifecycle
scripts disabled into separate evidence directories. Each recipe records
SHA-256 preimages and postimages. Paths in `files` are exact paths relative to
the engine root; `node_modules/@earendil-works/pi-ai/` paths follow pi-ai to
where the engine loads it (hoisted beside it in the reviewed release). The AI
alias is deliberately retained, not replaced with an
older sidecar. Only four previously absent core helper files contain complete
source. Existing modules and bundles contain unique, bounded string edits.



The retained recipe also repairs the omo-ai plugin's role/subagent handoff
(`plugin/extensions/omo-task.js`), gated by its exact `omoVersion`.

The omo-ai package declares no license. Its recipe entries hold only the
bounded anchor strings each edit needs, never a whole plugin file; review that
before publishing this package.

## Local modifications

The beta.88 baseline is the reviewed installed restoration documented by
`codex-restore-beta88-20260923/report.md` and
`claude-restore-beta88-20260923.md`. Relative source paths are the `files[].path`
values in each recipe:

- `dist/core/credential-pool/{codex-quota,account-notices,rotation-stream,classify}.js`:
  quota admission across the whole inventory, included-before-paid selection,
  safe notices, numeric credential failures, request-owned probe leases.
- `dist/core/{model-runtime,internal-model-request,agent-session}.js`: native
  account authorization, refreshed-material revisions, shared internal fallback,
  title/summary/compaction routing, session-scoped safe notice delivery.
- `dist/core/extensions/builtin/btw/index.js`, `look-at/runner.js`, and
  `compaction/{speculative-summary,openai-remote,speculative,index}.js`: internal
  fallback and account selection, configured compaction overrides, selected
  authorization and replay provenance.
- `dist/modes/{print-mode,interactive/interactive-mode}.js`: account notices.
- `dist/bundle/chunks/*`: corresponding execution seams delegate to the canonical
  core helpers; bundle-local session/compaction and Claude merge seams are patched
  in place. No whole bundle is vendored.
- `node_modules/@earendil-works/pi-ai/dist/auth/pool/slots.js`: same-name provided
  login slots replace stored slots only for a strictly newer expiry or an absent
  stored expiry. Siblings, equal-expiry echoes, API-key entries, and pins survive.

Beta.90 ports these individual changes onto pristine beta.90, retaining all
unrelated bytes, including new upstream functionality. Its renamed rotation
chunk is handled explicitly. It does not copy older full modules over newer
ones. Worker overlap between the Codex and Claude repairs is represented by one
file and one combined postimage.

The 5.0.0 recipe was derived from the pristine npm tree with Senpi 2026.9.26
and senpi-ai 2026.9.26. The core bundle chunk corresponding to beta.90's
`chunk-UM43CBL4.js` is `chunk-QGC46CGK.js`; the recipe tool located it by 44
matching edit anchors before deriving the new file hashes. This release has no
superseded postimages because no 2026.9.26 recipe was previously released.

The 5.0.1 recipe was ported the same way from the 5.0.0 recipe onto the
pristine npm tree with Senpi 2026.9.27 and senpi-ai 2026.9.27. 29 of the 34
target files are byte-identical to 5.0.0; `agent-session.js`,
`interactive-mode.js`, `session-worker.js` and the plugin's `omo-task.js`
changed upstream but every edit anchor still matched exactly once, and the core
bundle chunk `chunk-QGC46CGK.js` became `chunk-3QCAGZFO.js` (44 matching
anchors). It has no superseded postimages.

The 5.1.0 recipe was ported from the 5.0.1 recipe onto the pristine npm tree
with Senpi 2026.9.28-7 and senpi-ai 2026.9.28-7 through a reviewed port patch
(`recipe-amend.ts --new`), because upstream reworked several edited seams:
request preparation moved into `attemptWithTokenRecovery` (rejected-token
retry), so the rotation slot refresh is passed into it instead of replacing
`prepareRequest`; the Claude failover gained a one-time retry on superseded
stored material, which the attempted-account filter now lets through; and the
upstream #8762 fix made three edits redundant (same-name newer-expiry pool
merge, the aborted-refresh check), so they were dropped. Chunks were renamed:
`chunk-3QCAGZFO.js` to `chunk-56COAYOU.js`, `chunk-HZAKOVHN.js` to
`chunk-SQUUL72H.js`, `rotation-stream-NATO6IMN.js` to
`rotation-stream-Q2EVDMUU.js`, `chunk-WL5EQYNL.js` to `chunk-7X4ZMME4.js` and
`chunk-WM5FVFAP.js` to `chunk-CXVI2YV7.js`. It has no superseded postimages.

The 5.1.4 recipe was ported from the 5.1.0 recipe onto the pristine npm tree
with Senpi 2026.9.29-5 and senpi-ai 2026.9.29-5 through a reviewed port patch
(`recipe-amend.ts --new`). Senpi stopped bundling its dependencies (#2360), so
senpi-ai is hoisted beside the engine under its own manifest name; the recipe
paths are unchanged and the repair engine resolves them there. Chunks were
renamed: `chunk-56COAYOU.js` to `chunk-63QHOG5A.js`, `chunk-SQUUL72H.js` to
`chunk-U7BNOE23.js`, `rotation-stream-Q2EVDMUU.js` to
`rotation-stream-EX7PWQ4S.js`, `chunk-7X4ZMME4.js` to `chunk-Z2N5372Y.js` and
`chunk-CXVI2YV7.js` to `chunk-ZDNR3YVJ.js` (matched by string and property
content, since `session-worker.js` carries its own copies of the same seams).
Fifteen edits were rebased onto upstream's new text: renamed minified bindings,
upstream's snapshot iteration of session listeners (#2328), the if/else print
fallback notices, and the delegated bundle functions re-cut from 5.1.4. Two
changes are new. Upstream retired the subscription lane's compact route
(#2378), so pooled Codex remote compaction now runs upstream's responses-v2
request inside the account rotation, with the selected account's token and
headers driving it and deriving its replay origin. And 2026.9.29-3 (#2358) runs
each bundled launch from a snapshot of `dist/bundle` keyed by build, not bytes,
so `dist/bundle/cli.js` makes a repaired install run in place instead of from a
snapshot of the stock bundle. No edit was dropped; it has no superseded
postimages.

The 5.1.4 mouse revision additionally targets the MIT-licensed
`@earendil-works/pi-tui` alias, resolving to
`@code-yeongyu/senpi-tui@2026.9.29-5`. Its bounded edits accept standard and
private cursor-position replies, request standard cursor positions, and transfer
capture leases across renderer replacement. The CLI's inlined TUI implementation
in `chunk-HEKLJWA4.js` receives the same changes. Modular and bundled
`renderWidgetContainer` detach components during remount rather than disposing
components still held in the widget map; explicit replacement/removal remains
responsible for disposal. The changed interactive-mode and main bundle entries
retain upgrade edits from their earlier reviewed postimages.
OmO 5.1.6 uses the same alias with
`@code-yeongyu/senpi-tui@2026.9.30`.

Dependency implementation excerpts are the senpi-ai pool merge seam and the
senpi-tui cursor/capture seams, also present in their native bundles. No unrelated
third-party library implementation is included. Native supervisor QA consumes a separately supplied
official OmO supervisor path; that implementation is not vendored.

See `test/repair-recipes/REPORT.md` for qualification commands and results.

OmO 5.1.5 retains the 5.1.4 engine, AI and TUI packages. Its recipe reuses
those exact entries, including superseded postimages for in-place upgrades.
Only `plugin/extensions/omo-task.js` changes: its two bounded edits use the
new minified `Ib`/`SF` bindings and independently reviewed pre/post hashes.
Repair journals are matched against a complete reviewed transaction because
multiple OmO releases now share one engine version.

OmO 5.1.6 ports the 5.1.4 edits onto the pristine Senpi 2026.9.30, senpi-ai
2026.9.30 and senpi-tui 2026.9.30 packages. Four bundle files moved:
`chunk-63QHOG5A.js` to `chunk-I77ENHCQ.js`, `chunk-U7BNOE23.js` to
`chunk-VNYUGCC7.js`, `chunk-ZDNR3YVJ.js` to `chunk-RMVQ5YRX.js`, and
`rotation-stream-EX7PWQ4S.js` to `rotation-stream-DIKK7U57.js`. The port
rebases the rotation and state-store import hashes in the main chunk, the
plugin's `Ib`/`SF` minified bindings, and the CLI's awaited runtime snapshot.
The latter still needs its run-in-place repair: an old snapshot would
otherwise hide the patched bundle. All remaining bounded edits match the new
upstream bytes exactly once; no repair was dropped as upstream-native.

OmO 5.1.7 retains the 5.1.6 engine, AI and TUI bytes. The plugin alone differs
from 5.1.6; its two existing bounded edits still match and have independently
verified pre/post hashes. The current 5.1.6 recipe, including its later
remote-compaction revision, supplies the shared engine repairs.

OmO 5.1.8 ports that current 5.1.6 recipe onto pristine Senpi, senpi-ai and
senpi-tui 2026.10.1-2. Six bundle paths moved:
`chunk-I77ENHCQ.js` to `chunk-U67UZN7N.js`,
`chunk-VNYUGCC7.js` to `chunk-LFPTNJFL.js`,
`rotation-stream-DIKK7U57.js` to `rotation-stream-3JC676HE.js`,
`chunk-Z2N5372Y.js` to `chunk-GR32NG6W.js`,
`chunk-RMVQ5YRX.js` to `chunk-KNB5PWS6.js`, and
`chunk-HEKLJWA4.js` to `chunk-GCEEMWGS.js`. The main bundle also
rebases its state-store import to `state-store-276YGQZ6.js`. Ported
edits preserve upstream's normalized transcript, virtual-model thinking level
and abort signal, renamed `TF` plugin binding, and new TUI wheel setting.
Three former post-start auto-compaction abort checks (core, main chunk and
worker) are dropped as upstream-native: the new `isSuperseded()` and
`autoCompactionController.signal.aborted` guards, with `endStarted()`, now
prevent a cancelled or superseded compaction from executing.

OmO 5.1.11 ports the 5.1.8 recipe onto pristine Senpi, senpi-ai and senpi-tui
2026.10.1-3. Five bundle paths moved:
`chunk-U67UZN7N.js` to `chunk-LCZVLJTC.js`,
`chunk-LFPTNJFL.js` to `chunk-DUPXEBMR.js`,
`rotation-stream-3JC676HE.js` to `rotation-stream-G7JHQHKV.js`,
`chunk-KNB5PWS6.js` to `chunk-FQ3MH3JP.js`, and
`chunk-GCEEMWGS.js` to `chunk-LKCRBJ22.js`; the main bundle's pool import
rebases to `state-store-MSPJO74C.js`. Rebased edits keep upstream's new remote
compaction deadline and timeout reporting, ambient request-time auth in
summarization, and the child-settings builder that now layers persisted
global/project settings (the plugin edit keeps that layering and adds parent
retry inheritance and per-candidate chains on top). Four bundled
`runOpenAiRemoteCompaction`/`btwExtension` bodies are replaced wholesale by
delegation to the repaired core modules, as in 5.1.8. Three added edits raise
`MAX_SKILL_EXPANSIONS_PER_PROMPT` from 5 to 10 in the core module and both
bundles.

OmO 5.1.28 ports the 5.1.24 recipe onto pristine Senpi, senpi-ai and senpi-tui
2026.10.10-10 and adds two repairs, giving 41 files and 311 edits. Nine anchors
were rebased onto upstream drift (renamed bindings and a chunk hash, moved
imports, upstream's `preferredAccount` and same-account transient retry in the
Claude lane); details are in `test/repair-recipes/REPORT.md` (Revision 16).
The added repairs are bounded edits to `credential-pool/classify.js` (a
statusless revoked or invalidated OAuth token is an `auth_error` failover) and
to the fallback controller and session wiring in `retry-fallback/controller.js`,
`agent-session.js` and the two bundled copies, which delegate to one new core
helper, `dist/core/retry-fallback/provider-recovery.js` (complete source, written
for this repository). Official artifact identities (npm SHA-512 integrity):

- `omo-ai@5.1.28`:
  `sha512-2Yolc095PeZfIjGOiCnP57zImJE4SeWklcr+zV7o7T0LTCoYWAukyIDn3K2xS0prOZr/ZJPcHGAno54zDPEumg==`
- `@code-yeongyu/senpi@2026.10.10-10`:
  `sha512-N1WvtvVtXM3Qan0DvdEukjzklQ2mPAdKCWtIDex99AeENVD/eokR98q3KY3BvSvEx07JFmOjNtxmRigSs/AljA==`
- `@code-yeongyu/senpi-ai@2026.10.10-10`:
  `sha512-8k/N9jLeHfCOMY1x2+T47Se4tJG9REvP9JkCeUdtyeTOoavOt867WxIEHpRAGzh9eCRWZKJPZnrGYGxkzbNidg==`
- `@code-yeongyu/senpi-tui@2026.10.10-10`:
  `sha512-YZauen1vnfKiDwL4J0W0Htr9NrBc3/8V/n1Xxjrx4rqZIuqK3UrbpzX5RARTzNO/8MrmtbPPMHopF/LdgfLICA==`

OmO 5.1.24 ports the 5.1.21 recipe onto pristine Senpi, senpi-ai and senpi-tui
2026.10.10-6 with all 295 edits; its five chunk relocations and three renamed
anchors are recorded in `test/repair-recipes/REPORT.md` (Revision 15).
Official artifact identities (npm SHA-512 integrity):

- `omo-ai@5.1.24`:
  `sha512-mGi7vviuhdNYeiBwbVVZOPN+T6kHxKJ14JSlVRqroMcYl1LzhONW6mC4/D5LmHsYvb6ykEW3zm7TgQw/KndopA==`
- `@code-yeongyu/senpi@2026.10.10-6`:
  `sha512-wtkaaHWmp4xEGj7yRmoWC0Jr/xsqIO11+VzIU+YmcpLjVPqymy1DN7TKSB+LcqMB7H9w553CHz6R7uw8Zrlvxg==`
- `@code-yeongyu/senpi-ai@2026.10.10-6`:
  `sha512-x0cSOfBva83Hg5oLgQREXgCE0D7uCFFtA0AJLG9nA06NE0GCVqXIcRJ/g6hhmElPSufnZcgKOspYkKnWXWnX1Q==`
- `@code-yeongyu/senpi-tui@2026.10.10-6`:
  `sha512-OmJXDtsUSawdt9u+9KD45+BJaFliMzkQbsETX5po0s3xX8E75XgdJWPUyLEu8fMjehkiXhZzKbzPQAkgz6F2Mw==`

OmO 5.1.21 ports the 5.1.16 recipe onto pristine Senpi, senpi-ai and senpi-tui
2026.10.10-3 with all 295 edits; its five chunk relocations and two renamed
anchors are recorded in `test/repair-recipes/REPORT.md` (Revision 14).
Official artifact identities (npm SHA-512 integrity):

- `omo-ai@5.1.21`:
  `sha512-nzZbwBDgkXHGI4sLiiBOU4CLpziHqYZK2D7LZ4LefOb3YgDEh/imnyPVfGUMOCeBw5/+nxZ7KGFgIwEqOQzTCw==`
- `@code-yeongyu/senpi@2026.10.10-3`:
  `sha512-WGOeRVr1xqVdHG2aixa1/YheaZ3GoudaKzFTFS6oDw/9cdyNwlZ+5S/SUIm5rimVY/p3x+nQH0LlcUwk/R9Z4g==`
- `@code-yeongyu/senpi-ai@2026.10.10-3`:
  `sha512-ngBGTZqbcCHIBU9VgNauBOqpGZ+i6Le4qDv1eRa4KxXZPq0ll4qzt6yxjv950SwhRuHPHitvCkn639T8mjesTw==`
- `@code-yeongyu/senpi-tui@2026.10.10-3`:
  `sha512-vuuTDgr1/UFdGNOTTAvlWz2nMLM/Ymg9lOVxHBBoYLKt2NVquKr6k6EFHHE2xKecT4ybAbIzwreoiZRb2SqKLw==`

OmO 5.1.16 ports the 5.1.12 recipe onto pristine Senpi, senpi-ai and senpi-tui
2026.10.7; its relocations, rebases and the edits dropped because upstream now
provides them are recorded in `test/repair-recipes/REPORT.md` (Revision 13).
Official artifact identities (npm SHA-512 integrity):

- `@code-yeongyu/senpi@2026.10.7`:
  `sha512-5U7iZlIXj6qBG+QsT5k/FIOxUmjeZT56YFjjy76vNAVsy3WsY5kX8nxE4trNMBvvIqTFKgKPor9iwSb3IXwqKg==`
- `@code-yeongyu/senpi-ai@2026.10.7`:
  `sha512-cj0NNAnlZilayWz5dSr6kqfuEqYN87LGgCHHiLZ8elHHnntQeexkLS4EtEBm3p+fXxi3oVlV1Mg/EJpNA/DAZg==`
- `@code-yeongyu/senpi-tui@2026.10.7`:
  `sha512-rVMiBYQzWCcuhQ/Jf5vfSJ1EusZMQmK7rMibbPkW4oajh4jg+oBzEJfGYENgDqqn+4UCBVQR8/2GpapPLhLe8A==`

OmO 5.1.12 ports the 5.1.11 recipe onto pristine Senpi, senpi-ai and senpi-tui
2026.10.2. Six bundle paths moved:
`chunk-LCZVLJTC.js` to `chunk-PA7DXEUM.js`,
`chunk-DUPXEBMR.js` to `chunk-U45BOWV5.js`,
`rotation-stream-G7JHQHKV.js` to `rotation-stream-ZD6AU3R5.js`,
`chunk-GR32NG6W.js` to `chunk-XL5KIYQF.js`,
`chunk-FQ3MH3JP.js` to `chunk-GIK2N57G.js`, and
`chunk-LKCRBJ22.js` to `chunk-5N4ZSDFS.js`. The 300 source edits yielded
209 unchanged exact-anchor edits, 76 unchanged edits in relocated chunks, 14
manual rebases, and one dropped whitespace-only edit; the generated recipe has
40 files and 299 bounded edits. The rebases follow upstream's extraction of slot
listing and half-open leases into the newly touched
`dist/core/credential-pool/rotation-slots.js`, carry model-scoped blocks and
request-owned leases through the new seam, retain model-aware account selection,
and adapt the plugin's changed minified bindings. The dropped
`agent-session.js` source-map newline is upstream-normalized whitespace with no
runtime behavior.

## Revision 14 (2026-10-06): interim recipe comment rebrand (superseded)

The 2026.10.2 and 2026.10.7 recipes append four exact comment/message edits
from pristine `omo-ai@5.1.12` and `omo-ai@5.1.16` trees. The `recipe-amend.ts`
tool generated the postimage hashes and `superseded` entries, retaining each
released postimage as an in-place upgrade source. The two repair case fixtures
also use the current `omo-mods` name. That interim form kept the earlier
postimage text as upgrade anchors and was replaced by the flattened recipes
below.

## Revision 15 (2026-10-06): flattened recipe data

Rebuilt the 2026.10.2 and 2026.10.7 recipes with `recipe-amend.ts --new`
from their pristine 5.1.12 and 5.1.16 package trees. The flattened edit lists
retain every pristine preimage and the same final postimage hashes while
removing all superseded entries and old-name text from the recipe source.
In-place upgrades from postimages produced before the rename are no longer
supported; the recipes recognize only pristine preimages and the current
postimages.
