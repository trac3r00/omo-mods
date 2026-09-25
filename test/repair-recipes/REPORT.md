# Portable repair qualification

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
