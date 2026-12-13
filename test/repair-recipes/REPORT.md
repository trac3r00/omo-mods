# Portable repair qualification

## Scoped account management (2026-12-12): OmO 5.1.106 / Senpi 2026.12.9

The installed reference was read-only. Qualification ran on a private
copy of `omo-ai@5.1.106` and its hoisted dependencies, with isolated HOME,
agent directories, temporary storage and repair state, synthetic credentials,
and network access denied by the OS. Node 26.13.0 ran the case and verifier.
Senpi, pi-ai and pi-tui were all `2026.12.9`.

| Qualification | Result |
| --- | --- |
| Stock | All eight copied preimages matched the installed reference. The six prior regressions and both login-dialog cases failed on stock. |
| Apply and status | `pristine` to `patched`, eight files changed, scope `account-management`. Routing remained `unsupported`. |
| Repeat apply | Zero files changed. |
| `scripts/repair-qa-verify.ts` | Eight exact before and after SHA-256 hashes; all eight postimages passed `node --check`. |
| `account-management-20261209.case.mjs` | Eight passed after apply, zero failures or skips. |
| Revert | Eight files restored, status `pristine`. All eight original hashes verified and each file compared byte for byte with the installed reference. |

Run with `SENPI_TEST_PACKAGE_ROOT` set to the disposable Senpi package root:

```sh
node --test test/repair-recipes/account-management-20261209.case.mjs
```

The main and worker command and login methods ran from bundle source with
fixture UI and the engine's account helpers. This does not qualify a live
terminal session, worker lifecycle or account routing.

## Scoped subset for the bundle-only engine (2026-12-09): OmO 5.1.101 / Senpi 2026.12.6

This is an `account-management` mod, not qualification of the Codex/Claude
account-routing repair. Senpi, pi-ai and pi-tui are `2026.12.6`; the owner
is exactly `omo-ai@5.1.101`. The eight preimages came from the existing,
unpatched installed reference, read-only. Qualification used a copy-on-write
copy of the installed `omo-ai` package under a uniquely named directory in
`/tmp` (with sibling hoisted packages symlinked read-only), with HOME and
the repair state quarantined inside it and synthetic credentials.

| Qualification | Result |
| --- | --- |
| Copy of the installed OmO package | Exact recipe match: omo-ai 5.1.101; Senpi, pi-ai and pi-tui 2026.12.6. |
| Apply and status | Eight files change; every after-hash matches; status reports `patched` with `account-management` coverage. |
| Idempotence | A second apply changes zero files. |
| Revert | All eight original hashes are restored. |
| `scripts/repair-qa-verify.ts` | Eight exact before-hashes on the installed reference; eight exact after-hashes and `node --check` on the copy. |
| `account-management-20261206.case.mjs` on the copy | 6 passed, 0 failed after apply; 0 passed, 6 failed on the stock copy. |

Run the case with Node, not the Bun `node` shim of OmO agent shells:

```sh
SENPI_TEST_PACKAGE_ROOT="$COPY" node --test test/repair-recipes/account-management-20261206.case.mjs
```

No installed runtime files were changed during qualification.

## Scoped subset for the bundle-only engine (2026-11-30): OmO 5.1.90 / Senpi 2026.11.30-3

This is an `account-management` mod, not qualification of the Codex/Claude
account-routing repair. Senpi, pi-ai and pi-tui are `2026.11.30-3`; the
owner is exactly `omo-ai@5.1.90`. The eight preimages came from the
existing, unpatched installed reference, read-only. Qualification used a
copy-on-write copy of the installed packages under a uniquely named
directory in `/tmp`, with HOME, the agent directory and the repair state
quarantined inside it and synthetic credentials.

| Qualification | Result |
| --- | --- |
| Copy of the installed OmO package | Exact recipe match: omo-ai 5.1.90; Senpi, pi-ai and pi-tui 2026.11.30-3. |
| Apply and status | Eight files change; every after-hash matches; status reports `patched` with `account-management` coverage. |
| Idempotence | A second apply changes zero files. |
| Revert | All eight original hashes are restored. |
| `scripts/repair-qa-verify.ts` | Eight exact before-hashes on the installed reference; eight exact after-hashes and `node --check` on the copy. |
| `account-management-20261130.case.mjs` on the copy | 6 passed, 0 failed after apply; 0 passed, 6 failed on the stock copy. |
| RPC worker smoke, offline | The repaired worker bundle opens a session, runs `/account anthropic list` and exits 0 without exposing key material. |

The case covers duplicate Anthropic API-key rejection with the committed
account receipt, the account picker and its completions in the main bundle
and the worker bundle, both cursor-position reply forms, mouse-capture
leases across a renderer replacement in the nested and bundled pi-tui, and
the launcher running in place: the stock launcher creates
`<agentDir>/runtime/<buildId>-<installId>`, the repaired one does not.

No earlier case applies to this engine: each loads `dist/core` modules or
`dist/index.js`, which Senpi 2026.11.30-3 does not ship. The picker is not
exported by any bundle, so the case evaluates the patched command source of
each bundle copy against the engine's own exported account helpers. The
interactive login prompt for a display name and the full-screen renderer
swap were not driven through a terminal.

Run the case with Node, not the Bun `node` shim of OmO agent shells:

```sh
SENPI_TEST_PACKAGE_ROOT="$COPY" node --test test/repair-recipes/account-management-20261130.case.mjs
```

No installed runtime files were changed during qualification.

## Combined account routing and Anthropic account management: OmO 5.1.51 / Senpi 2026.10.27-1

The exact-build recipe `2026.10.27-1.ts` combines the full Codex/Claude
account-routing repair with the Anthropic account-management changes. The
reference was the existing, unpatched installed `omo-ai@5.1.51`; no package
installation, live runtime repair, or version change was used.

The old routing behavior was rebased onto OmO 5.1.51's account-wide
`UnusableEntries`, provider suppression, and thinking-rung cooldowns. Model
entitlement failures remain model-scoped and can fall through to a sibling
model. Confirmed account-wide quota exhaustion uses native provider-wide
suppression. Recovery clears the base selector without erasing independent
thinking-rung cooldowns. Native account ordering, cooldowns, account
management, and request health handling remain in place.

| Qualification | Result |
| --- | --- |
| Fresh copy of the installed OmO package | Exact recipe match: omo-ai 5.1.51; Senpi, pi-ai and pi-tui 2026.10.27-1. |
| Apply and status | Recipe applies; status reports `patched` with `account-routing` coverage. |
| Idempotence | A second apply changes zero files. |
| Revert | All original file bytes are restored exactly. |
| Behavior suite on the copy | 199 passed, zero failed; two pre-existing conditional skill-cap skips. Includes entitlement-vs-exhaustion, account rotation, recovery, thinking-rung, and D13 model-scoped cooldown cases. |
| Startup smoke, offline | Bundled Senpi and OmO CLI `--version` and `--help` checks passed with network access blocked. |
| Repository gate | `bun scripts/ci.ts`: typecheck, build plus dist parity, Bun tests, and bundled skill tests all pass. |

The native account-wide exhaustion behavior is retained; the legacy
same-provider fallback after confirmed provider exhaustion is intentionally
not restored. Unknown quota responses do not authorize generation or paid
usage. The corresponding regression and native-preservation cases are in
`native-fallback-20261027.case.mjs`, `fallback-audit-engine.case.mjs`, and
the other `fallback-audit-*.case.mjs` files. The account-management behavior
is exercised by `account-management-20261027.case.mjs`.

D13 covers a pinned account with a live block for the requested model while
another account remains healthy. The pre-fix recipe selected the pinned
account and its successful response cleared the block. The corrected join
keeps the model-aware candidate fields while applying quota annotations from
the full inventory; the isolated post-fix trace selects the healthy sibling
and retains the cooldown on the pinned account.

No installed runtime files were changed during qualification. This report
records a disposable-copy qualification, not installation on a live OmO
process.

## Scoped account management (2026-10-25): OmO 5.1.45 / Senpi 2026.10.23-1

This is an `account-management` mod, not qualification of the full legacy
Codex/Claude account-routing repair. Both Senpi and AI versions are
`2026.10.23-1`; the owner is exactly `omo-ai@5.1.45`.

The seven preimages came from the existing installed reference. No fresh npm
installation, dependency mutation or live runtime repair was performed.
Qualification copied runtime code into uniquely named, isolated test roots;
external dependencies were read-only references, credentials were fake and
in-memory, and agent directories and HOME were quarantined. Network fetches
were blocked, including the separate native CLI process.

The generated recipe has 31 bounded edits over native AI models, the account
command, interactive login, their shared/worker bundle copies and the bundle
launcher. Generation and provenance are retained in
`src/modules/repair/patches/anthropic-accounts-2026.10.23-1.json` and
`src/modules/repair/recipes/PROVENANCE.md`. Unknown versions, owners, layouts
or file hashes are refused. Installed-reference hashes are not represented as
pristine npm tarball provenance.

| Requirement | Actual evidence |
| --- | --- |
| Duplicate rejection | The stock copy accepts the duplicate; the modded native runtime and actual shared-bundle factory reject it. The outward domain message is preserved. Concurrent identical logins commit once; pins and metadata survive rejection. |
| Native account management | The actual registered account command pins/unpins, renames, confirms removal, preserves cancelled changes and returns provider/action completions. Print mode and explicit actions do not open the picker. |
| Optional naming | The actual native login-dialog methods pass the committed receipt into naming after authentication completes. Naming and cancellation preserve the saved account. The refined cases also use the real native editor Container and its disposal lifecycle. |
| Cached execution | A valid task-owned, build/install-keyed snapshot containing a sentinel is selected by the stock CLI. After patching, the real CLI ignores that stale snapshot and executes its repaired installation for `--list-models`. |
| Offline transaction | All seven exact before/after hashes match; real apply changes seven files, repeated apply changes zero, and revert restores all original bytes. A mismatched owner makes zero artifact changes. |
| Coverage separation | Scoped `patched` and `fixed` never certify account routing. Missing scope is rejected. The full-routing frontier remains OmO 5.1.28; installed maintenance admits scoped 5.1.45 without admitting it for full upgrades. |
| Generator | Read-only stdout generation reproduces the current recipe; legacy metadata migration preserves hashes, edits and upgrade preimages. Wrong-owner generation fails. |
| Distribution | All 14 task-related runtime outputs/assets match an isolated compiler emit. Already matching shared distribution files were left untouched. |
| Live reference | Built `node dist/bin/omo-mods.js repair status --engine-root "$ENGINE"` exits 0, reports `pristine`, coverage `account-management`, and `Changed files: 0`. |

Validation:

```sh
GOMAXPROCS=2 node_modules/.bin/tsc --noEmit -p tsconfig.json
GOMAXPROCS=2 bun --no-install test --max-concurrency 1 \
  test/repair-anthropic.test.ts test/recipe-amend.test.ts \
  test/repair.test.ts test/repair-tui.test.ts test/repair-auto.test.ts \
  test/guard.test.ts test/upgrade.test.ts test/status.test.ts \
  test/release-plan.test.ts test/conformance.test.ts test/preflight.test.ts \
  test/views.test.ts test/pool.integration.test.ts \
  test/anthropic-api-accounts.test.ts test/anthropic-api-cache.test.ts \
  test/anthropic-native-support.test.ts
```

Typecheck exited 0. Focused checks: **152 passed, one existing repair-dependent
Codex skip, zero failed**. The nine native-mod cases passed independently.
After refining the naming fixture to use the real editor Container, both
affected naming cases passed again. Isolated distribution emission exited 0;
scoped diff whitespace validation passed.

Limits: worker postimages were exact-hash applied and syntax-checked, not a
fresh worker-session lifecycle qualification. Functional native dialog APIs
and editor restoration were exercised; no fresh pixel-level TUI capture is
claimed. Full `npm run check` was not invoked because its sandbox setup installs
dependencies; no full release or CI qualification is claimed from this focused
run. The existing advisory compatibility policy was retained.

All test-owned processes finished and fixture roots were removed by teardown.
The separate compiler scratch directory was removed after parity checking.
No commit, push, merge, deployment, live credential edit or installed-runtime
application was performed for this integration.

## Revision 16 (2026-10-09): OmO 5.1.28 / Senpi 2026.10.10-10

Installed official `omo-ai@5.1.28` with npm lifecycle scripts disabled under
ignored `.qa/5.1.28/`; the engine, senpi-ai and senpi-tui manifests all say
`2026.10.10-10`. `bun scripts/port-check.ts 5.1.28` reported anchors needing a
manual rebase. The reviewed `.qa/port-5128/build.ts` replayed every 5.1.24 edit
in order with exactly-one-match checks and wrote `PATCH.json`;
`.qa/port-5128/fixes.ts` validated the two added repairs against that
postimage and wrote `FIXES.json`; the recipe came from
`node scripts/recipe-amend.ts 2026.10.10-10 "$ENGINE" --new PATCH.json FIXES.json`
(41 files, 311 edits). No hash was hand-edited. A port of the same edits from
the 5.1.21 recipe produced a byte-identical recipe file.

Port decisions:

- No edit was dropped. Rebased nine anchors: `print-mode.js` (upstream moved
  an import between the anchored lines), `interactive-mode.js` (a new event
  case precedes `retry_fallback_applied`), the main chunk's credential loader
  (`rotation-stream-FQH63DMY.js`), `omo-task.js` (`Wb`->`Ps`, `oL`->`GL`,
  `aL`->`JL`, `sL`->`KL`), and the Claude lane: `affinity.js` keeps upstream's
  new `preferredAccount` after the pins and before `accountPriority`;
  `auth-lane.js` passes it through and its import now also names
  `isBlockedFor`; `failover.js` keeps the attempted-account filter around
  upstream's new same-account transient retry (senpi#2891).
- Behaviour change against 5.1.24: the 5.1.24 edit threw a provider-scoped
  Claude failure before any retry. Upstream's same-account retry (two retries,
  1 s and 2 s) now runs first; the failure still never blocks or rotates
  accounts and still carries the no-turn-retry prefix afterwards. The D9 cases
  now assert that every attempt stays on the pinned account and pass a no-op
  `sleep`; the D11 plugin fixture no longer requires the settings helper that
  5.1.28's handoff stopped spreading. Both pass unchanged on 5.1.24.
- Relocated six hash-named bundle chunks:
  `chunk-C7LEZMWS.js` -> `chunk-O6YOQUVX.js`;
  `chunk-WKMUAG23.js` -> `chunk-ZCYTYHDN.js`;
  `rotation-stream-E3XKSST7.js` -> `rotation-stream-FQH63DMY.js`;
  `chunk-XL5KIYQF.js` -> `chunk-L4HVJWIF.js`;
  `chunk-VGYIPYOK.js` -> `chunk-NTH33AXY.js`;
  `chunk-64ZVBCTL.js` -> `chunk-KCVSSFOV.js`.
- Added repairs (`codex-recovery-20261009.case.mjs`, skipped on engines whose
  recipe lacks them): `classify.js` maps statusless revoked/invalidated OAuth
  token prose to an `auth_error` failover; the fallback controller (core and
  both bundled copies) records a recovery revision of the original provider
  when it first switches away and, at each turn boundary, releases a billing
  pin and the original's session suppressions once that revision changes. The
  revision hashes the provider's stored credential and the names of its
  currently blocked pool slots, so a re-login, an added account, a pin change,
  an early unblock or an expired block all count; success bookkeeping does not.

| Lane | Qualification |
| --- | --- |
| Pristine npm | Independent `fresh-pristine` copy: 41/41 exact before hashes; `repairStatus` `pristine`; 115 audit cases: 32 pass, 81 fail, 2 skips (red baseline; the new case file fails to load without its helper) |
| Repaired npm | Independent `fresh-repaired` copy: `repair("apply")` patched 41; 41/41 exact after hashes; 194 audit cases: 192 pass, 0 fail, 2 skill-cap skips |
| Native npm | Independent `fresh-native` copy: apply patched 41; 41/41 exact after hashes; `CLI_RESTORE_OK`, `MEMORY_RESTORE_OK`, `WORKER_RESTORE_OK`, `COMPACTION_RESTORE_OK` |
| Revert npm | Independent `fresh-revert` copy: 41/41 before hashes; apply patched 41; 41/41 after hashes; revert pristine 41; 41/41 exact official before hashes; the added helper file is removed |
| 5.1.24 | `fresh-5124` (official `omo-ai@5.1.24`): apply patched 39; 194 audit cases: 185 pass, 0 fail, 9 skips (the 7 new cases and the 2 skill-cap cases) |
| Compatibility | `bun scripts/compat.ts 5.1.28`: repair recipe `patched`, 12/12 seams, 168 API members (+0, -0), typecheck clean, 859/859 Bun tests pass against the repaired sandbox |

Apply and revert called the real `repair()` API with the catalog's recipes, a
scratch `stateRoot` and `consumers: async () => []`
(`node .qa/port-5128/repair.mjs ACTION LANE`); hash checks used
`node scripts/repair-qa-verify.ts "$ENGINE" before|after`; the native harness
used the lane's own `plugin/extensions/memory-run-supervisor.mjs`.

## Revision 15 (2026-10-07): OmO 5.1.24 / Senpi 2026.10.10-6

Installed official `omo-ai@5.1.24` and the 5.1.21 port base with npm lifecycle
scripts disabled under ignored `.qa/`. The engine, senpi-ai and senpi-tui
manifests all say `2026.10.10-6`. The strict
`--new --from-recipe 2026.10.10-3` port stopped at the three anchors the
upstream conformance check reported; every other edit of the 5.1.21 recipe
matched exactly once in order. The generated recipe keeps all 39 files and 295
edits; all hashes come from `recipe-amend.ts --new`, none were hand-edited.

OmO 5.1.22 (Senpi 2026.10.10-5) and 5.1.23 (2026.10.10-6) get no recipe:
5.1.23 shares the engine with 5.1.24 but its `omo-task.js` differs, and the
catalog keeps only the newest two reviewed releases.

Port decisions:

- No edit was dropped. The upstream changes to repaired files between
  2026.10.10-3 and 2026.10.10-6 are a scrollback-replay hold in pi-tui and
  interactive mode, external-editor terminal handover, the Claude Code lane's
  compaction owner (lane env now merges over the host env), and reload flag
  values read at the runner swap. None overlaps an account, rotation or
  compaction-routing repair, and no edit's added text refers to an identifier
  that 2026.10.10-6 renamed.
- Rebased three anchors, all pure renames: the main chunk's
  `loadCredentialPool` now imports `rotation-stream-E3XKSST7.js`; the TUI swap
  passes `terminal:terminal2` instead of the `terminal` shorthand; and
  `omo-task.js` renamed its minified bindings `Lb`->`Wb`, `eL`->`oL`,
  `nL`->`aL` and `tL`->`sL`. Each rename was applied to the before and after
  text alike.
- Relocated five hash-named bundle chunks:
  `chunk-MT2C4I5R.js` -> `chunk-C7LEZMWS.js`;
  `chunk-4TK7VCZZ.js` -> `chunk-WKMUAG23.js`;
  `rotation-stream-C5BM7TMM.js` -> `rotation-stream-E3XKSST7.js`;
  `chunk-H4UIUFU5.js` -> `chunk-VGYIPYOK.js`;
  `chunk-J5MUMVWB.js` -> `chunk-64ZVBCTL.js`.

| Lane | Qualification |
| --- | --- |
| Pristine npm | Independent `fresh-pristine` copy: 39/39 exact before hashes; 114 audit cases: 32 pass, 80 fail, 2 skips (red baseline) |
| Repaired npm | Independent `fresh-repaired` copy: `repair("apply")` patched; 39/39 exact after hashes; 187 audit cases: 185 pass, 0 fail, 2 skill-cap skips |
| Native npm | Independent `fresh-native` copy: apply patched; 39/39 exact after hashes; `CLI_RESTORE_OK`, `MEMORY_RESTORE_OK`, `WORKER_RESTORE_OK`, `COMPACTION_RESTORE_OK` |
| Revert npm | Independent `fresh-revert` copy: 39/39 before hashes; apply patched; 39/39 after hashes; revert pristine; 39/39 exact official before hashes |
| Compatibility | `bun scripts/compat.ts 5.1.24`: repair recipe `patched`, 12/12 seams, 168 API members (+0, -0), typecheck clean, 857/857 Bun tests pass against the repaired sandbox |

Apply and revert called the real `repair()` API with the catalog's recipes, a
scratch `stateRoot` and `consumers: async () => []`. Hash checks used
`node scripts/repair-qa-verify.ts "$ENGINE" before|after`; the cases and
native harness ran as in Revision 13, with the supervisor shipped in the
5.1.24 package.

## Revision 14 (2026-10-06): OmO 5.1.21 / Senpi 2026.10.10-3

Installed official `omo-ai@5.1.21` and the 5.1.16 port base with npm lifecycle
scripts disabled under ignored `.qa/port-5121/`. The engine, senpi-ai and
senpi-tui manifests all say `2026.10.10-3`. The strict
`--new --from-recipe 2026.10.7` port stopped at the two anchors the upstream
conformance check reported; every other edit of the 5.1.16 recipe matched
exactly once in order. The generated recipe keeps all 39 files and 295 edits;
all hashes come from `recipe-amend.ts --new .qa/port-5121/PATCH.json`, none
were hand-edited.

Port decisions:

- No edit was dropped. The upstream changes to repaired files between
  2026.10.7 and 2026.10.10-3 are thinking-level clamping, compaction logger
  session ids and an append-only transcript flag; none overlaps an account,
  rotation or compaction-routing repair.
- Rebased two anchors, both pure renames: the main chunk's
  `loadCredentialPool` now imports `rotation-stream-C5BM7TMM.js`, and
  `omo-task.js` renamed its minified bindings `Fb`->`Lb`, `QF`->`eL`,
  `eL`->`nL` and `XF`->`tL` (applied simultaneously to the before and after
  text; the parent retry inheritance and per-candidate chains are unchanged).
- Relocated five hash-named bundle chunks:
  `chunk-EUU6W5B3.js` -> `chunk-MT2C4I5R.js`;
  `chunk-7A3WRAKP.js` -> `chunk-4TK7VCZZ.js`;
  `rotation-stream-7E37KOCX.js` -> `rotation-stream-C5BM7TMM.js`;
  `chunk-ESSQUSRC.js` -> `chunk-H4UIUFU5.js`;
  `chunk-K4AZKFRB.js` -> `chunk-J5MUMVWB.js`.

| Lane | Qualification |
| --- | --- |
| Pristine npm | Independent `fresh-pristine` copy: 39/39 exact before hashes; 114 audit cases: 32 pass, 80 fail, 2 skips (red baseline) |
| Repaired npm | Independent `fresh-repaired` copy: `repair("apply")` patched; 39/39 exact after hashes; 187 audit cases: 185 pass, 0 fail, 2 skill-cap skips |
| Native npm | Independent `fresh-native` copy: apply patched; 39/39 exact after hashes; `CLI_RESTORE_OK`, `MEMORY_RESTORE_OK`, `WORKER_RESTORE_OK`, `COMPACTION_RESTORE_OK` |
| Revert npm | Independent `fresh-revert` copy: 39/39 before hashes; apply patched; 39/39 after hashes; revert pristine; 39/39 exact official before hashes |
| Compatibility | `bun scripts/compat.ts 5.1.21`: repair recipe `patched`, 12/12 seams, 168 API members (+0, -0), typecheck clean, 693/693 Bun tests pass against the repaired sandbox |

Apply and revert called the real `repair()` API with the catalog's recipes, a
scratch `stateRoot` and `consumers: async () => []`. Hash checks used
`node scripts/repair-qa-verify.ts "$ENGINE" before|after`; the cases and
native harness ran as in Revision 13.

## Revision 13 (2026-10-04): OmO 5.1.16 / Senpi 2026.10.7

Installed official `omo-ai@5.1.16` and the 5.1.12 port base with npm lifecycle
scripts disabled under ignored `.qa/port-5116/`. The installed engine,
senpi-ai, and senpi-tui manifests all say `2026.10.7`. The 5.1.12 recipe
contained 40 files and 299 bounded edits. The 5.1.16 port has 39 files,
including three added core modules, and 295 edits. The amender generated all
preimage and postimage hashes from `.qa/port-5116/PATCH.json`; none were
hand-edited. The prior generated recipe is preserved at
`.qa/port-5116/2026.10.7.prev.ts`; comparison shows only the skill-cap
edits and their now-empty core file entry were removed. The strict
`--new --from-recipe 2026.10.2` attempt uniquely relocated five chunks before
stopping at an upstream agent-session import.
The reviewed `.qa/port-5116/build.mjs` replayed each edit in order with
exactly-one-match checks and fed its patch to
`node scripts/recipe-amend.ts 2026.10.7 "$ENGINE" --new .qa/port-5116/PATCH.json`.

| Lane | Qualification |
| --- | --- |
| Pristine npm | Independent `fresh-pristine` copy: 39/39 exact before hashes; `repairStatus` `pristine` |
| Repaired npm | Independent `fresh-repaired` copy: `repair("apply")` patched 39; 39/39 exact after hashes and `node --check`; 187 audit cases: 185 pass, 0 fail, 2 skill-cap skips |
| Native npm | Independent `fresh-native` copy: apply patched 39; 39/39 exact after hashes; `CLI_RESTORE_OK`, `MEMORY_RESTORE_OK`, `WORKER_RESTORE_OK`, `COMPACTION_RESTORE_OK` |
| Revert npm | Independent `fresh-revert` copy: 39/39 exact before hashes; apply patched 39; 39/39 exact after hashes; revert pristine 39; 39/39 exact official before hashes; `repairStatus` `pristine` |
| Compatibility | Not rerun for this revised recipe; the owner will run it in the real tree |

`skill-expansion-cap.case.mjs` retains its existing assertions and skip logic.
Both cases skip on 5.1.16 because no core skill-invocation file remains in this
recipe. Its setting-aware fixture remains available for engines whose recipe
still raises the cap; the 5.1.12 recipe was not changed.

Port decisions:

- Dropped **four edits** in total. The first is the `RATE_LIMIT_TEXT` regex extension at
  `dist/core/credential-pool/classify.js` edit 0. Stock 5.1.16's
  `classifyCredentialFailure` calls `isAccountUsageLimitText(text)` before the
  rate-limit branch; `usage-limit.js` includes subscription prose and Codex
  `usage_limit_reached`, while `reset-time.js` supplies JSON, relative, and
  clock reset parsing. The old regex is redundant. The
  `usage_not_included` *request-scoped* failover edit remains.
- Dropped all three `MAX_SKILL_EXPANSIONS_PER_PROMPT` 5-to-10 edits: the
  core `dist/core/skill-invocation.js` edit and the two bundled copies.
  The now-empty core entry is removed. Stock 5.1.16's
  `settings-manager.js:1609-1613` reads `settings.maxSkillExpansionsPerPrompt`
  and falls back to the stock default; `skill-invocation.js:149-152` explicitly
  documents this user setting. The existing qualification case skips its two
  cap tests when this engine's recipe has no core skill-invocation entry, while
  the 5.1.12 recipe and its assertions remain unchanged.
- The older strictly-newer-expiry login edit was already absent from the
  5.1.12 recipe: stock `slots.js:289-290` accepts the same-name candidate
  when `candidate.expires > stored.expires`. The separate explicit
  **equal-expiry** login-slot edit remains. Its trailing-newline edit remains.
- The older default compaction-model override edit was already absent from the
  5.1.12 recipe: stock `agent-session.js:717-732` resolves the override and
  uses it at `5832-5842`. The speculative compaction snapshot's override and
  internal route edits remain because stock `speculative.js` still uses
  `context.model` and its independent `getApiKeyAndHeaders(snapshot.model)`.
- Rebased eleven remaining changed anchors: `agent-session.js` imports after
  the new continue-from-leaf import and unsubscribes after the memory report
  cleanup; the main chunk updates its credential-loader chunk hash, delegates
  the re-cut remote compaction and `/btw` function bodies, keeps the new
  memory-report disposal, and uses upstream's renamed
  `isRetryableProviderError`; the worker keeps memory-report disposal,
  delegates its re-cut `look_at` body with the renamed `store3` binding, and
  uses `isRetryableProviderError2`; `omo-task.js` maps the renamed `QF`, `eL`,
  and `XF` bindings while retaining inherited parent retry settings.
- Relocated five hash-named bundle chunks:
  `chunk-PA7DXEUM.js` -> `chunk-EUU6W5B3.js`;
  `chunk-U45BOWV5.js` -> `chunk-7A3WRAKP.js`;
  `rotation-stream-ZD6AU3R5.js` -> `rotation-stream-7E37KOCX.js`;
  `chunk-GIK2N57G.js` -> `chunk-ESSQUSRC.js`;
  `chunk-5N4ZSDFS.js` -> `chunk-K4AZKFRB.js`.

Captured command evidence (`$ENGINE` is the corresponding distinct fresh npm
copy under `.qa/port-5116/`; apply and revert use
`node .qa/port-5116/repair.mjs ACTION LANE`, which calls
the real API with its own scratch `stateRoot` and `consumers: async () => []`):

```text
node scripts/repair-qa-verify.ts "$ENGINE" before
2026.10.7: 39 exact before hashes verified
PRISTINE_STATUS pristine
PRISTINE_LANE_OK

node .qa/port-5116/repair.mjs apply fresh-repaired
STATUS_BEFORE pristine
REPAIR_RESULT apply patched 39
STATUS_AFTER patched
node scripts/repair-qa-verify.ts "$ENGINE" after
2026.10.7: 39 exact after hashes verified
SENPI_TEST_PACKAGE_ROOT="$ENGINE" node --test --test-timeout=60000 --test-reporter=tap test/repair-recipes/*.case.mjs
# tests 187
# pass 185
# fail 0
# skipped 2
REPAIRED_LANE_OK

node .qa/port-5116/repair.mjs apply fresh-native
STATUS_BEFORE pristine
REPAIR_RESULT apply patched 39
STATUS_AFTER patched
node scripts/repair-qa-verify.ts "$ENGINE" after
2026.10.7: 39 exact after hashes verified
SENPI_TEST_PACKAGE_ROOT="$ENGINE" OMO_TEST_MEMORY_SUPERVISOR="$SUPERVISOR" node test/repair-recipes/native.mjs
CLI_RESTORE_OK: bundled CLI selected included quota and rendered one safe notice
MEMORY_RESTORE_OK: native supervisor child used restored routing and source-specific notice
WORKER_RESTORE_OK: isolated worker emitted account notice, generated title, and exited cleanly
COMPACTION_RESTORE_OK: bundled worker compacted through selected-account authorization
NATIVE_LANE_OK

node scripts/repair-qa-verify.ts "$ENGINE" before
2026.10.7: 39 exact before hashes verified
node .qa/port-5116/repair.mjs apply fresh-revert
STATUS_BEFORE pristine
REPAIR_RESULT apply patched 39
STATUS_AFTER patched
node scripts/repair-qa-verify.ts "$ENGINE" after
2026.10.7: 39 exact after hashes verified
node .qa/port-5116/repair.mjs revert fresh-revert
STATUS_BEFORE patched
REPAIR_RESULT revert pristine 39
STATUS_AFTER pristine
node scripts/repair-qa-verify.ts "$ENGINE" before
2026.10.7: 39 exact before hashes verified
REVERT_LANE_OK
```

Official npm `dist.integrity` values for future provenance recording (the
original `PROVENANCE.md` is outside this task's write scope):

| Package | Integrity |
| --- | --- |
| `@code-yeongyu/senpi@2026.10.7` | `sha512-5U7iZlIXj6qBG+QsT5k/FIOxUmjeZT56YFjjy76vNAVsy3WsY5kX8nxE4trNMBvvIqTFKgKPor9iwSb3IXwqKg==` |
| `@code-yeongyu/senpi-ai@2026.10.7` | `sha512-cj0NNAnlZilayWz5dSr6kqfuEqYN87LGgCHHiLZ8elHHnntQeexkLS4EtEBm3p+fXxi3oVlV1Mg/EJpNA/DAZg==` |
| `@code-yeongyu/senpi-tui@2026.10.7` | `sha512-rVMiBYQzWCcuhQ/Jf5vfSJ1EusZMQmK7rMibbPkW4oajh4jg+oBzEJfGYENgDqqn+4UCBVQR8/2GpapPLhLe8A==` |

## Revision 12 (2026-10-02): OmO 5.1.11 / Senpi 2026.10.1-3

Installed official `omo-ai@5.1.11` (and `omo-ai@5.1.8` as the port base) with
lifecycle scripts disabled under the ignored `.qa/`, never in the live global
installation. senpi, senpi-ai and senpi-tui are hoisted at `2026.10.1-3`. The
5.1.8 recipe was ported with `.qa/port-5111-build.py`: 281 edits still matched,
hash-renamed and shrunk edits were reviewed one by one, the three
summarization-auth edits and the compaction route edit were rebased by hand onto
upstream's new `auth.ambient` / timeout-reporting code, four bundled
`runOpenAiRemoteCompaction` / `btwExtension` bodies keep their delegation to the
repaired core modules, and the `omo-task.js` child-settings edit was rewritten
for upstream's persisted-settings builder. Three added edits raise
`MAX_SKILL_EXPANSIONS_PER_PROMPT` from 5 to 10 (core module and both bundles).
The recipe has 39 files and 300 bounded edits. `fallback-audit-plugin-fixture.mjs` learned the 5.1.11
builder shape (storage class, key filter, `$`-named loader) without changing any
assertion; `skill-expansion-cap.case.mjs` is new.

| Lane | Qualification |
| --- | --- |
| Pristine npm | 39/39 exact before hashes; `repair status` reports `pristine`; fallback-role D9-D11 and both skill-cap cases fail as the red baseline |
| Repaired npm | `apply patched 39`; 39/39 exact after hashes; 38/38 ported postimages pass `node --check`; 193/193 cases pass |
| Native npm | `CLI_RESTORE_OK`, `MEMORY_RESTORE_OK`, `WORKER_RESTORE_OK`, `COMPACTION_RESTORE_OK` |
| Revert npm | `revert pristine`; exact official preimages restored; `repair status` reports `pristine` |
| Live install | read-only `repair-qa-verify before` on the real Bun global 5.1.11: exact before hashes |
| Pool integration | 16/16 against the repaired sandbox; against the unrepaired live engine `native request selects a manual pin over an established session account` fails until the repair is applied |
| Compatibility | `bun scripts/compat.ts 5.1.11`: 12/12 seams, 166 API members (+0, -0), typecheck and 632/632 Bun tests pass against a separately repaired sandbox; `.host` restored to the live engine |

## Revision 11 (2026-10-01): OmO 5.1.8 / Senpi 2026.10.1-2

Installed official `omo-ai@5.1.8` with lifecycle scripts disabled under
`$TMPDIR`, never in the repository or live global installation. Its staged
`@code-yeongyu/senpi@2026.10.1-2` directory matched the official `npm pack`
tarball byte-for-byte (`diff -qr` exit 0); senpi-ai and senpi-tui are hoisted
under their installed aliases at `2026.10.1-2`. The 5.1.6 recipe used as the
port source was the current working-tree version, including the later Codex
remote-compaction rotation edit. The new recipe has 38 files and 297 bounded
edits. Three post-start compaction abort edits were dropped only after finding
the equivalent upstream guards in the core, main bundle and worker. The other
rebases preserve virtual-model thinking, normalized transcripts, cancellation
signals, the plugin's renamed binding and the TUI wheel setting; all six
bundle chunk relocations are listed in `PROVENANCE.md`. This is a new engine
recipe, so it has no earlier postimage to upgrade.

| Lane | Qualification |
| --- | --- |
| Pristine npm | 38/38 exact before hashes; built `repair status` reports `pristine` |
| Repaired npm | `apply patched 38`; 38/38 exact after hashes and syntax checks; 191/191 cases pass |
| Native npm | `CLI_RESTORE_OK`, `MEMORY_RESTORE_OK`, `WORKER_RESTORE_OK`, `COMPACTION_RESTORE_OK` |
| Revert npm | `revert pristine 38`; 38/38 exact official preimages restored; built `repair status` reports `pristine` |
| Compatibility | `bun scripts/compat.ts 5.1.8`: 12/12 seams, 166 API members (+9, -0), typecheck and 632/632 Bun tests pass against a separately repaired sandbox |

The real `repair()` API used a separate `$TMPDIR` stateRoot and
`consumers: async () => []` only for the isolated tree. Qualification commands
were `node scripts/repair-qa-verify.ts "$ENGINE" before|after`,
`SENPI_TEST_PACKAGE_ROOT="$ENGINE" node --test --test-timeout=60000
--test-reporter=tap test/repair-recipes/*.case.mjs`, and
`SENPI_TEST_PACKAGE_ROOT="$ENGINE" OMO_TEST_MEMORY_SUPERVISOR="$SUPERVISOR"
node test/repair-recipes/native.mjs`. `npm run typecheck` and `npm run build`
also exited 0. A direct `bun test` against `.host` pointing at the existing
unrepaired global 5.1.8 engine has one pre-existing pool integration failure:
`rotation.requestWithCredentialRotation is not a function`. Compatibility
tests intentionally use the reviewed repair in a disposable candidate instead
of mutating that global installation.

## Revision 10 (2026-10-01): OmO 5.1.7 plugin-only variant

Official `omo-ai@5.1.7` retains 5.1.6's Senpi, AI and TUI versions but has a
different `plugin/extensions/omo-task.js`. Its two existing bounded anchors
match the new plugin exactly; independent hashes identify its preimage and
postimage. The variant retains the current 5.1.6 recipe's shared engine entries,
including the previously reviewed superseded remote-compaction postimage.

| Lane | Qualification |
| --- | --- |
| Pristine npm | 38/38 exact before hashes |
| Repaired npm | `apply patched 38`; 38/38 exact after hashes and syntax checks; 191/191 cases pass |
| Native npm | `CLI_RESTORE_OK`, `MEMORY_RESTORE_OK`, `WORKER_RESTORE_OK`, `COMPACTION_RESTORE_OK` |
| Revert npm | `revert pristine 38`; 38/38 exact official preimages restored |
| Released-postimage upgrade | Released 5.1.6 engine recipe plus the 5.1.7 plugin entry: `apply patched 38`; current 5.1.7 recipe reports `outdated`, then `apply patched 1`; 38/38 current after hashes; reversing the upgrade returns `outdated 1`, then reversing the released transaction restores 38/38 official preimages |

The prior-postimage lane used separate scratch state roots for its two
transactions, retaining both journals and their original backups.

## Revision 9 (2026-09-30): pooled remote compaction rotates on in-stream quota failures

The pooled responses-v2 compaction rotated only on an HTTP 401/402/403/429.
Codex reports a usage limit inside a 200 stream, and a WebSocket carries no
HTTP status, so the route stayed on the exhausted account and recorded it as
healthy. One appended edit to `openai-remote.js` (identical preimage in
2026.9.29-5 and 2026.9.30) also rotates when the pool's own
`classifyCredentialFailure` calls the stream's error a failover. Both recipes
were amended with `scripts/recipe-amend.ts` against pristine `omo-ai@5.1.4`
and `omo-ai@5.1.6` trees; only that file's entry changed, with a `superseded`
upgrade from the released postimage.

| Lane | Qualification |
| --- | --- |
| Fresh 5.1.6 | `apply patched 38`; 191/191 cases pass |
| 5.1.5 upgrade | released recipe `apply patched 38`, then `outdated` -> `apply patched 1`; same postimage as fresh; 191/191 cases pass |
| Unrepaired control | `codex-remote-compaction-rotation.case.mjs` fails its three in-stream cases on the released postimage |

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
