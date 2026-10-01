# Portable repair qualification

## Revision 9 (2026-10-01): OmO 5.1.7 / Senpi 2026.9.30

Qualified the official `omo-ai@5.1.7` package. It retains 5.1.6's exact
engine, AI and TUI packages (`2026.9.30`), so no port or amender run was
needed: the preimages of the other 37 repaired engine, AI and TUI files match
unchanged. Among the repaired files only `plugin/extensions/omo-task.js` changed upstream; both of its bounded
edits still match exactly once, so the new recipe keeps them and records the
new pre/post hashes. The pristine npm tree was installed with lifecycle scripts
disabled; the second lane used `bun add -g omo-ai@5.1.7` under a separate
`BUN_INSTALL`. Both trees were disposable.

| Lane | Qualification |
| --- | --- |
| Pristine npm | 38/38 exact before hashes; 38/113 cases pass, 75 fail |
| Repaired npm | `apply patched 38`; 38/38 exact after hashes and syntax checks; 186/186 cases pass |
| Native npm | `CLI_RESTORE_OK`, `MEMORY_RESTORE_OK`, `WORKER_RESTORE_OK`, `COMPACTION_RESTORE_OK` |
| Revert npm | `revert pristine 38`; 38/38 exact official preimages restored |
| Bun global (scratch `BUN_INSTALL`) | 38/38 before; `apply patched 38`; 38/38 exact after hashes and syntax checks; patched `omo --version` reports 5.1.7 / engine 2026.9.30 and `--help` succeeds; `host status` reports `reachable:false`; `revert pristine 38`; 38/38 before hashes restored |

Apply and revert in each lane used the real `repair()` API with
`consumers: async () => []` and a separate scratch `stateRoot` under
`$TMPDIR`. No installed OmO process or live runtime was modified.

## Revision 8 (2026-09-30): OmO 5.1.6 / Senpi 2026.9.30

Qualified the official `omo-ai@5.1.6` package, with
`@code-yeongyu/senpi`, senpi-ai and senpi-tui all at `2026.9.30`.
The pristine npm tree was installed with lifecycle scripts disabled;
the second lane used `bun add -g omo-ai@5.1.6` under a separate
`BUN_INSTALL`. Both trees were disposable and had hoisted AI and TUI aliases.
The first `--new --from-recipe 2026.9.29-5` stopped at an ambiguous
rotation-stream bundle chunk before writing a recipe. A reviewed port patch
set under the disposable sandbox explicitly relocated four chunks and rebased
the main chunk's rotation/state-store import names, the plugin's `Ib`/`SF`
bindings and the CLI's awaited snapshot call. The second `--new` amender
exited 0 and generated all hashes for 38 files and 297 bounded edits; no
edits were upstream-native or dropped. See `PROVENANCE.md` for the moves.

The first repaired run passed 185/186 cases: a Claude session idle six
minutes stays on its account under senpi-ai 2026.9.30 because its SDK now
declares a one-hour subscription cache rather than five minutes. The test
now derives its warm/cold boundaries from that installed SDK's documented
TTL, retaining the assertion that a warm session stays and a cold session
follows the automatic pin. The focused Claude case passed 23/23 and the
full repaired suite then passed 186/186.

| Lane | Qualification |
| --- | --- |
| Pristine npm | 38/38 exact before hashes; 38/113 cases pass, 75 fail |
| Repaired npm | `apply patched 38`; 38/38 exact after hashes and syntax checks; 186/186 cases pass |
| Native npm | `CLI_RESTORE_OK`, `MEMORY_RESTORE_OK`, `WORKER_RESTORE_OK`, `COMPACTION_RESTORE_OK` |
| Revert npm | `revert pristine 38`; 38/38 exact official preimages restored |
| Real Bun global | 38/38 before; `apply patched 38`; 38/38 exact after hashes and syntax checks; patched `omo --version` reports 5.1.6 / engine 2026.9.30 and `--help` succeeds; `host status` returns its expected offline exit 3 with `reachable:false`; `revert pristine 38`; 38/38 before hashes restored |

Apply and revert in each lane used the real `repair()` API with
`consumers: async () => []` and a separate scratch `stateRoot` under
`$TMPDIR`. No installed OmO process or live runtime was modified.

## Revision 7 (2026-09-30): OmO 5.1.5 / Senpi 2026.9.29-5

Qualified the official `omo-ai@5.1.5` tree installed with lifecycle scripts
disabled. It retains 5.1.4's exact engine, AI and TUI packages. All 38 pristine
file hashes matched; only the plugin entry required new hashes and rebased
`Ib`/`SF` minified bindings. The plugin fixture now escapes `$`-prefixed
identifiers when resolving literal initializers and helper calls; assertions
are unchanged. Before repair, the role-policy and no-turn-retry cases fail.

| Lane | Qualification |
| --- | --- |
| Pristine | 38/38 exact before hashes; 38/113 tests pass, 75 fail |
| Repaired | `apply patched 38`; 38/38 exact after hashes and syntax checks; 186/186 tests pass |
| Native | `CLI_RESTORE_OK`, `MEMORY_RESTORE_OK`, `WORKER_RESTORE_OK`, `COMPACTION_RESTORE_OK` |
| Revert | `revert pristine 38`; all 38 official preimages restored |
| Local checks | 56/56 repair, location, TUI and upgrade regression tests; typecheck and build exit 0 |
| Live install | Built CLI recognizes 5.1.5 and reports `outdated`; apply refuses live consumers without changing runtime files |

Commands: `node scripts/repair-qa-verify.ts "$ENGINE" before|after`,
`SENPI_TEST_PACKAGE_ROOT="$ENGINE" node --test --test-timeout=60000
--test-reporter=spec test/repair-recipes/*.case.mjs`, and
`SENPI_TEST_PACKAGE_ROOT="$ENGINE" OMO_TEST_MEMORY_SUPERVISOR="$SUPERVISOR"
node test/repair-recipes/native.mjs`. Apply/revert use the real repair engine
and catalog with isolated state and an empty consumer list only for the
isolated installation.

## Revision 6 (2026-09-29): OmO 5.1.4 / Senpi 2026.9.29-5

Qualified the official `omo-ai@5.1.4` full package tree (lifecycle scripts
disabled), containing `@code-yeongyu/senpi@2026.9.29-5` and
`@code-yeongyu/senpi-ai@2026.9.29-5`. Senpi 2026.9.29-4 stopped bundling its
dependencies (#2360), so senpi-ai is hoisted beside the engine in npm and bun
global trees alike, under its own manifest name. The repair engine, the
maintainer scripts and this harness resolve `node_modules/@earendil-works/pi-ai/`
paths nested or hoisted. `--from-recipe 2026.9.28-7` stopped at an ambiguous
bundle chunk (the worker bundle carries copies of the same seams) and 15 of the
278 edits no longer matched, so the recipe was generated from a port patch set:

```sh
node .qa/port-514-build.mjs "$PRISTINE_ENGINE"   # writes .qa/port-514.json
node scripts/recipe-amend.ts 2026.9.29-5 "$PRISTINE_ENGINE" --new .qa/port-514.json
```

Rebased: renamed minified bindings (the plugin's `gk`/`aD`, the worker's `pi2`),
upstream's listener snapshot in `_emit` (#2328), the if/else print-mode fallback
notices, the renamed rotation and state-store chunk imports, and the bundle
functions that delegate to core helpers (re-cut from 5.1.4). New: upstream
retired the subscription lane's compact route (#2378), so pooled Codex remote
compaction now sends upstream's responses-v2 request inside
`requestWithCredentialRotation`: the selected account's token and headers drive
it and derive its replay origin, and a 401/402/403/429 stream error rotates. And
2026.9.29-3 (#2358) runs every bundled launch from a snapshot of `dist/bundle`
under `<agentDir>/runtime/<buildId>-<install>`, keyed by build rather than bytes,
so `dist/bundle/cli.js` makes a repaired install run in place. Nothing was
dropped as upstream-native. No superseded postimages.

| Lane | Qualification |
| --- | --- |
| Fresh | 35/35 pristine hashes; pristine suite 38/113 (75 fail); `apply patched 35`; 35/35 exact after hashes; 186/186 cases passed |
| Native | `CLI_RESTORE_OK`, `MEMORY_RESTORE_OK`, `WORKER_RESTORE_OK`, `COMPACTION_RESTORE_OK` |
| Revert | `revert pristine 35`; 35/35 pristine hashes restored |
| Real layout | APFS clone of the live bun global tree (hoisted senpi-ai, prepared engine), `bash .qa/real-5.1.4.sh`: `repair status` pristine; a pristine CLI launch leaves a runtime snapshot; the recipe without the `cli.js` edit fails the routing check from that snapshot and passes it with a fresh agent dir; the full recipe: `apply patched 35`, 35/35 after hashes, routing check passes, `--version` and `host status` answer; `revert pristine 35`, 35/35 pristine hashes, the CLI starts |
| 5.1.0 regression | same suite on 5.1.0 (bundled senpi-ai): pristine 38/113, repaired 186/186, native 4/4, revert |

The pooled remote-compaction cases (`codex-restore-20260922-auxiliary{,-integration}`,
`pro-review-auth`) stub the stream runner next to their `fetch` stub, so each
asserts the same account, header, body and provenance guarantees on whichever
transport the engine uses. On responses v2 a cancelled request settles as an
aborted stream rather than an `AbortError`; the cancellation case accepts either
and still requires one attempt and an aborted request. `billing fallback cannot
return to exhausted primary` keeps its no-return assertions; since senpi
2026.9.29 (omo#8296) an account-wide limit falls back to another provider first,
so it accepts either rung of its chain. That case and `legacy no-runtime
endpoint` pass on pristine 5.1.4 as regression guards, as the billing case did
on 5.1.0.

## Revision 5 (2026-09-28): OmO 5.1.0 / Senpi 2026.9.28-7

Qualified the official `omo-ai@5.1.0` full package tree (lifecycle scripts
disabled), containing `@code-yeongyu/senpi@2026.9.28-7` and
`@code-yeongyu/senpi-ai@2026.9.28-7`. `--from-recipe 2026.9.27` stopped at a
renamed rotation chunk, and 22 of the 5.0.1 edits no longer matched, so the recipe
was generated from a port patch set (the 5.0.1 recipe with chunk relocations and
rebased edits):

```sh
node scripts/recipe-amend.ts 2026.9.28-7 "$PRISTINE_ENGINE" --new port-510.json
```

Rebased: Codex rotation (`model-runtime.js`, shared chunk, worker) now threads
`{ slot, sources }` into upstream's `attemptWithTokenRecovery` so the slot
revision refresh follows every prepare, including the rejected-token retry;
affinity still prefers `affinitySessionId`. The Claude failover's
attempted-account filter releases an account for upstream's single
stored-material retry. The pool-merge login-slot override wraps upstream's
`hasNewerMaterial`; the plugin handoff edit follows the renamed minified
bindings. Dropped as upstream-native: newer-expiry pool merge (module, chunk,
worker) and the aborted-refresh check in `auth-lane.js`. No superseded
postimages.

| Lane | Qualification |
| --- | --- |
| Fresh | 34/34 pristine hashes; pristine suite 38/113 (75 fail); `apply patched 34`; 34/34 exact after hashes; 186/186 cases passed |
| Native | `CLI_RESTORE_OK`, `MEMORY_RESTORE_OK`, `WORKER_RESTORE_OK`, `COMPACTION_RESTORE_OK` |
| Revert | `revert pristine 34`; 34/34 pristine hashes restored |
| Real layout | scripts-enabled bun global `omo-ai@5.1.0` (hoisted, postinstall run): `pristine` -> `apply patched 34`, 34/34 after hashes; patched `omo --version`, `--help`, `host status` exit 0 |
| 5.0.1 regression | same suite on 5.0.1: 186/186, native 4/4, revert |

Three cases were adapted to upstream structure without relaxing what they
guard: the pool-merge harness also extracts the new `hasNewerMaterial` helper;
D3's mock fails only the in-flight old-token attempt (5.1.0 retries the relogged
account once on its new token, which the old mock also failed); D11's plugin
harness stubs `store.mutate` and treats 5.1.0's fenced handoff bookkeeping as
inert. D11 stays red on pristine 5.1.0 (`hopped: true`).

## Revision 4 (2026-09-27): OmO 5.0.1 / Senpi 2026.9.27

Qualified the official `omo-ai@5.0.1` full package tree (lifecycle scripts
disabled), containing `@code-yeongyu/senpi@2026.9.27` and
`@code-yeongyu/senpi-ai@2026.9.27`. The recipe was generated from it with:

```sh
node scripts/recipe-amend.ts 2026.9.27 "$PRISTINE_ENGINE" --new --from-recipe 2026.9.26
```

Every edit applied exactly once; `chunk-QGC46CGK.js` was relocated to
`chunk-3QCAGZFO.js` by 44 matching anchors. No superseded postimages.

| Lane | Qualification |
| --- | --- |
| Fresh | 34/34 pristine hashes; pristine suite 31/113 (82 fail, same red baseline as 5.0.0); `apply patched 34`; 34/34 exact after hashes; 186/186 cases passed |
| Native | `CLI_RESTORE_OK`, `MEMORY_RESTORE_OK`, `WORKER_RESTORE_OK`, `COMPACTION_RESTORE_OK` (5.0.1's supervisor) |
| Revert | `revert pristine 34`; 34/34 pristine hashes restored |
| Real layout | scripts-enabled `bun add -g omo-ai@5.0.1` (hoisted, postinstall stamp `.omo-engine-prepared` present): 34/34 pristine hashes, `pristine` -> `apply patched 34`, 34/34 after hashes |

5.0.1's bundled CLI runs under Bun when Bun 1.4+ is installed, and its Bun
extension importer rejects `import()` of a `URL` object. `native-extension.mjs`
now imports the faux provider through `pathToFileURL(...).href`; before that fix
the extension failed to load and the CLI lane reported
`No credential slots available`. The same harness passes on repaired 5.0.0.

## Revision 3 (2026-09-26): OmO 5.0.0 / Senpi 2026.9.26

Qualified the official `omo-ai@5.0.0` full package tree installed with lifecycle
scripts disabled. It contains `@code-yeongyu/senpi@2026.9.26` and
`@code-yeongyu/senpi-ai@2026.9.26`. The recipe was generated from this pristine
tree with:

```sh
node scripts/recipe-amend.ts 2026.9.26 "$PRISTINE_ENGINE" --new --from-recipe 2026.9.24-3
```

The generator recalculated every preimage and postimage, emitted no
`superseded` entries, and relocated the old `chunk-UM43CBL4.js` edits to
`chunk-QGC46CGK.js` using 44 matching anchors. Its hash receipt was captured
during qualification; the copied receipt is in the local, git-ignored
`.qa/ulw-v5.Oboqow/repair-qualification/pristine/recipe-build.log`.

Every prior case still failed on pristine 5.0.0. The baseline registered 113
tests: 31 passed and 82 failed; missing helper modules prevent some case files
from registering their full test set. The repaired fresh lane passed all 186
registered tests:

| Case | Pristine | Repaired |
| --- | --- | --- |
| `account-notices-20260920` | 0/1; account notices helper absent | 3/3 |
| `anthropic-relogin-refresh-20260923` | 3/4; relogin retained the old blocked slot | 4/4 |
| `claude-audit-internal` | 0/1; internal request helper absent | 4/4 |
| `claude-audit-lane` | 7/23 | 23/23 |
| `claude-restore-beta88-20260923` | 3/6; stale login slot won in module and bundles | 6/6 |
| `codex-blockers-20260920` | 0/1; quota helper absent | 10/10 |
| `codex-restore-20260922-auxiliary-integration` | 0/1; account notices helper absent | 7/7 |
| `codex-restore-20260922-auxiliary` | 0/6 | 6/6 |
| `codex-restore-20260922-config` | 10/16 | 16/16 |
| `codex-restore-20260922` | 2/4 | 4/4 |
| `codex-session-affinity` | 0/9; non-streaming rotation API absent | 9/9 |
| `fallback-audit-engine` | 0/1; internal request helper absent | 26/26 |
| `fallback-audit-role` | 2/7 | 7/7 |
| `pro-review-auth` | 4/23 | 23/23 |
| `pro-review-fallback` | 0/1; internal request helper absent | 7/7 |
| `pro-review-pool` | 0/1; quota helper absent | 23/23 |
| `rotation-lease-extra` | 0/8; non-streaming rotation API absent | 8/8 |

The role audit fixture now resolves the plugin's pure helper functions and
regex constants rather than failing on a new minified binding. Re-running that
case on pristine still fails 5/7 assertions, including the no-turn-retry
handoff; the repaired plugin passes 7/7. No prior case was upstream-fixed, so
no repair was dropped.

The reported Claude re-login failure is isolated by `D1: same-expiry relogin
must replace credentials and lift auth_error` in
`claude-audit-lane.case.mjs`. Against pristine Senpi 2026.9.26 it retains
`a-access` and `blockReason: "auth_error"` instead of the provided
`fresh-access`; in the repaired lane it stores the provided same-expiry
`fresh-access`/`fresh-refresh`, clears the block, and passes. The provider's
`upsertAccount` creates the replacement; the bug was pi-ai `appendLoginSlot`
discarding that replacement when expiry matched. The recipe marks provider
login candidates and updates the outer merge to honor that marker. The live
installed engine remains pristine; this repair is packaged but not applied.

| Lane | Qualification |
| --- | --- |
| Fresh | 34/34 pristine hashes; `apply patched 34`; 34/34 exact after hashes; 186/186 cases passed |
| Revert | 34/34 pristine hashes; `apply patched 34`; 34/34 exact after hashes; `revert pristine 34`; 34/34 pristine hashes restored |

The three full package trees were temporary qualification sandboxes and were
removed after verification. Per-file apply/postimage/revert receipts are kept
locally (not tracked) under `.qa/ulw-v5.Oboqow/repair-qualification/{fresh,revert}`;
the revert lane's final preimage receipt is `revert/final-before-verify.log`.
Package identities and npm integrity values are recorded in
`src/modules/repair/recipes/PROVENANCE.md`.

## Revision 2 (2026-09-25): multi-account, fallback-order and cache audit

An end-to-end audit added failing cases first and then fixed them:
`codex-session-affinity`, `claude-audit-{lane,internal}` and
`fallback-audit-{engine,role}` cover session stickiness across automatic pin
moves, cold-cache rebalancing after the provider cache lifetime, `accountPriority`
failover order, Claude relogin/refresh ownership and resident token refresh,
session-limit reset times with an IANA timezone, server/transport errors pausing instead of hopping
(main and internal requests), account-before-model ordering, and the omo-ai
plugin's role handoff (`plugin/extensions/omo-task.js`). Recipes grew to 33
(beta.88) and 34 (beta.90) files; each changed file keeps its released
postimage under `superseded` so earlier repairs upgrade in place.
The final reset parser also accepts digit-bearing IANA zones such as `Etc/GMT+5`;
the prior reset-recipe postimage was upgraded in place on both engines and its
new postimage hash was verified.

Qualified on full omo-ai trees (`npm install --ignore-scripts omo-ai@<version>`,
hoisted), both lanes per version: a pristine tree, and a tree repaired with the
released (revision 1) recipe, which reports `outdated` before apply.

| omo-ai / engine | Fresh: before hashes, apply, suite | Upgrade from revision 1: apply, suite |
| --- | --- | --- |
| `5.0.0-0.beta.88` / `2026.9.23-5` | 33/33 before; 33 files patched; 185/185 | `outdated` -> 27 files; 185/185 |
| `5.0.0-0.beta.90` / `2026.9.24-3` | 34/34 before; 34 files patched; 186/186 | `outdated` -> 28 files; 186/186 |

After-hash verification (`node scripts/repair-qa-verify.ts ENGINE after`)
passed on all four lanes. Point `SENPI_TEST_PACKAGE_ROOT` at the engine inside
an omo-ai tree: the role cases read the plugin of the omo-ai package owning it.
New fixes are appended with `node scripts/recipe-amend.ts`, which keeps released
edits as a prefix and writes the `superseded` upgrade entries.
The final `bash .qa/fold.sh` run verified both current recipes against HEAD plus
their patch sets without resetting worktree files, then reproduced the four
passing lanes and all 33/34 exact after-hash checks.

## Revision 1

Qualified on 2026-09-25 with Node.js 26.7.0:

| Engine / senpi-ai | Pristine baseline | Repaired regressions | Native surfaces |
| --- | --- | --- | --- |
| `2026.9.23-5` / `2026.9.23-5` (OmO beta.88) | exit 1; 22 pass, 50 fail | 117/117; exit 0 | CLI, memory, worker/title, worker compaction; exit 0 |
| `2026.9.24-3` / `2026.9.24-3` (OmO beta.90) | exit 1; 22 pass, 50 fail | 117/117; exit 0 | CLI, memory, worker/title, worker compaction; exit 0 |

The 117 tests comprise the reviewed 107 Codex and 10 Claude tests. Missing core
helpers prevent several pristine suites from registering their individual tests,
so the red baseline reports 72 test/suite entries rather than 117. Both red gates
failed on actual missing functionality, including paid-before-included selection,
lease ownership, absent internal routing/notices, and stale same-name login slots.
There are no skips, cancellations, or failures in either final green gate.

## Recipe coverage

Each recipe covers 21 unique runtime paths: all 19 Codex files and all three
Claude copies, with the worker overlap combined. Each contains 132 unique bounded
edits; the largest before/after string is 5,836 characters. Complete content is
present only for the three new core helpers. No complete minified bundle or
older existing module is substituted.

All 21 postimage hashes and all 21 `node --check` checks passed for each isolated
engine. The installed reviewed beta.88 files also matched all 21 postimage hashes
read-only. `npm run typecheck` exited 0. The project has no build script.

The beta.90 port retains every byte outside the bounded repair spans. The only
nonmatching beta.88 preimage was the shared bundle's renamed dynamic rotation
import, changed from `rotation-stream-CZT4TRPD.js` to
`rotation-stream-NATO6IMN.js` before applying the same core delegation intent.
Core modules, provider concurrency, stream event helpers, newer bundle imports,
and unrelated functionality were not replaced with older versions.

The qualified dependency layout has senpi-ai at
`node_modules/@earendil-works/pi-ai` relative to the engine. Runtime imports use
the canonical package alias or engine-relative core paths. Differently hoisted
dependency layouts are not qualified by these exact-path manifests.

## Portable reproduction

Install each official engine into a separate disposable directory; never use the
live installation or `.host` as the mutation target:

```sh
npm install --prefix "$SANDBOX/beta88" --ignore-scripts --no-audit --no-fund \
  @code-yeongyu/senpi@2026.9.23-5
npm install --prefix "$SANDBOX/beta90" --ignore-scripts --no-audit --no-fund \
  @code-yeongyu/senpi@2026.9.24-3
```

Set `ENGINE` to one sandbox's `node_modules/@code-yeongyu/senpi` directory.
Before repair, run the read-only manifest/preimage check and the red gate:

```sh
node scripts/repair-qa-verify.ts "$ENGINE" before
SENPI_TEST_PACKAGE_ROOT="$ENGINE" \
  node --test --test-timeout=60000 test/repair-recipes/*.case.mjs
```

Apply the corresponding catalog recipe through the repair transaction engine.
Repeat the regression command, then run:

```sh
node scripts/repair-qa-verify.ts "$ENGINE" after
SENPI_TEST_PACKAGE_ROOT="$ENGINE" \
OMO_TEST_MEMORY_SUPERVISOR="$OFFICIAL_OMO/plugin/extensions/memory-run-supervisor.mjs" \
  node test/repair-recipes/native.mjs
```

The native harness requires the separately supplied official OmO supervisor;
its implementation is not vendored. This qualification used the installed
beta.88 supervisor to launch each isolated engine.

Expected native receipts:

```text
CLI_RESTORE_OK: bundled CLI selected included quota and rendered one safe notice
MEMORY_RESTORE_OK: native supervisor child used restored routing and source-specific notice
WORKER_RESTORE_OK: isolated worker emitted account notice, generated title, and exited cleanly
COMPACTION_RESTORE_OK: bundled worker compacted through selected-account authorization
```

Compaction is exercised through the actual multi-session worker RPC `compact`
command after two turns and title generation. A numbered synthetic response
must correlate with the selected-account authorization check for that request.
The reviewed suites also exercise core manual, automatic, speculative, remote,
configured-model compaction and branch-summary paths.

## Isolation and evidence

Fixtures use temporary homes and agent directories, synthetic credentials,
deterministic providers, and a rejecting fetch guard. The HTTP-body cancellation
test permits only its own loopback HTTP server, subscribes before the action, and
aborts on the body-start signal. Native WHAM requests are stubbed; unexpected
requests fail. No real authentication, configuration, provider generation, paid
credit experiment, or network inference was performed.

Original assertions were retained while replacing absolute imports/directories
and hashed chunk names with explicit engine-root fixtures and discovered chunks.
The initial portable green run exposed the fetch guard intercepting the existing
loopback test; the adapter now preserves native fetch only for `127.0.0.1`.
The native compaction probe initially expected a `purpose` option at the provider
boundary; that internal field is not forwarded there, so the final probe instead
correlates actual generated response IDs and authorization checks.

Raw run receipts are retained in the isolated local evidence directory named
`repair-recipes-otL0lu`: `red-beta88.log`, `red-beta90.log`,
`green-beta88.log`, `green-beta90.log`, `native-beta88.log`, and
`native-beta90.log`. Package identities and source attribution are recorded in
`src/modules/repair/recipes/PROVENANCE.md` and the packaged
`src/modules/repair/THIRD_PARTY_NOTICES.md`.

No live runtime or `.host` modification, commit, or push was made. Source maps,
declarations, and visual TUI rendering were not regenerated or tested. Recipe
qualification does not assert transaction-engine rollback or CLI behavior owned
by the separate implementation lane.
