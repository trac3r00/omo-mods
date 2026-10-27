# Repair recipe provenance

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
