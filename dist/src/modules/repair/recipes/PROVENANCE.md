# Repair recipe provenance

These recipes contain bounded replacements derived from MIT-licensed senpi
runtime code. The upstream copyright and license are preserved in
[`../THIRD_PARTY_NOTICES.md`](../THIRD_PARTY_NOTICES.md).

| OmO release | Engine package | AI dependency alias and package |
| --- | --- | --- |
| beta.88 | `@code-yeongyu/senpi@2026.9.23-5` | `@earendil-works/pi-ai` → `@code-yeongyu/senpi-ai@2026.9.23-5` |
| beta.90 | `@code-yeongyu/senpi@2026.9.24-3` | `@earendil-works/pi-ai` → `@code-yeongyu/senpi-ai@2026.9.24-3` |
| 5.0.0 | `@code-yeongyu/senpi@2026.9.26` | `@earendil-works/pi-ai` → `@code-yeongyu/senpi-ai@2026.9.26` |
| 5.0.1 | `@code-yeongyu/senpi@2026.9.27` | `@earendil-works/pi-ai` → `@code-yeongyu/senpi-ai@2026.9.27` |
| 5.1.0 | `@code-yeongyu/senpi@2026.9.28-7` | `@earendil-works/pi-ai` → `@code-yeongyu/senpi-ai@2026.9.28-7` |
| 5.1.4 | `@code-yeongyu/senpi@2026.9.29-5` | `@earendil-works/pi-ai` → `@code-yeongyu/senpi-ai@2026.9.29-5` (hoisted) |
| 5.1.5 | `@code-yeongyu/senpi@2026.9.29-5` | `@earendil-works/pi-ai` → `@code-yeongyu/senpi-ai@2026.9.29-5` (hoisted) |
| 5.1.6 | `@code-yeongyu/senpi@2026.9.30` | `@earendil-works/pi-ai` → `@code-yeongyu/senpi-ai@2026.9.30` (hoisted) |
| 5.1.7 | `@code-yeongyu/senpi@2026.9.30` | `@earendil-works/pi-ai` → `@code-yeongyu/senpi-ai@2026.9.30` (hoisted) |

Pristine engines were installed from the official npm packages with lifecycle
scripts disabled into separate evidence directories. Each recipe records
SHA-256 preimages and postimages. Paths in `files` are exact paths relative to
the engine root; `node_modules/@earendil-works/pi-ai/` paths follow pi-ai to
where the engine loads it (bundled inside the engine through 5.1.0, hoisted
beside it from 5.1.4). The AI alias is deliberately retained, not replaced with an
older sidecar. Only three previously absent core helper files contain complete
source. Existing modules and bundles contain unique, bounded string edits.

Official artifact identities (npm SHA-512 integrity):

- `https://registry.npmjs.org/@code-yeongyu/senpi/-/senpi-2026.9.23-5.tgz`:
  `sha512-zaUag8NB2pL1Nv2vgbmYS4cW+l5OAxrJCi0rwmU1AeUWbn+1iN60GA/Cd+VKYTclQWHn3ZbxOEzXaxfTcXQDWQ==`
- `https://registry.npmjs.org/@code-yeongyu/senpi/-/senpi-2026.9.24-3.tgz`:
  `sha512-fWnKmZ+HFGPRiWQwnqYMhwTDYGj5J3vf2rXiwUhJgGfWHftkelezUmLu0ZXjAAs8IHdHLHLmnBu5y6cGniQY7w==`
- `https://registry.npmjs.org/@code-yeongyu/senpi/-/senpi-2026.9.26.tgz`:
  `sha512-y+EQ6QZLTUFiugsr9XHe+SehH9jpVmIZeeagSlDT4GMjU/HWuy1KpnQE2TOWjQQw4TrwZowR/Pz8BogA8dA+Ug==`
- `https://registry.npmjs.org/@code-yeongyu/senpi/-/senpi-2026.9.27.tgz`:
  `sha512-9iSQI1Wx7LuiuJjtapqVXHapEu/bqdmn5+qs4Uh7yQvNHkVT2pVFTCsf/KG4pb81pqxoJXcMh2l3G9qcj90U5A==`
- `https://registry.npmjs.org/@code-yeongyu/senpi/-/senpi-2026.9.28-7.tgz`:
  `sha512-0uIiN75QeZR+8V+i2EdBeZuU0vrASg4VEr6+grk810ggNxkfQk/Y8uGmTmCUIzR4T9VxeIAtxangUT+QyjnzrA==`
- `https://registry.npmjs.org/@code-yeongyu/senpi/-/senpi-2026.9.29-5.tgz`:
  `sha512-eY8ysH9ITX355ZqydgocNsGYWfmcCTHWM0e1K6rTose6YeE9hKTLEqrfcpKabzcFLfSD3Rc3Lo3q/o1OOTb6qA==`
- `https://registry.npmjs.org/@code-yeongyu/senpi/-/senpi-2026.9.30.tgz`:
  `sha512-kZytzsSaS9rxHJdtAnUNR7muAJTqRw7kGKLW/nAvJ0fds+hPSR+SNmFSZAy4vnCqV0JYropl/srdHBuSJtYI5g==`
- `https://registry.npmjs.org/@code-yeongyu/senpi-ai/-/senpi-ai-2026.9.29-5.tgz`:
  `sha512-b/+Ujba4khIDxnVMx7v93nYPSkWxtTeQwyR9j+Q2s1lvmHqvwybA0o7/qv2n7HVmJIkG1ZbNa7gxqGsy+KW42Q==`
- `https://registry.npmjs.org/@code-yeongyu/senpi-ai/-/senpi-ai-2026.9.30.tgz`:
  `sha512-C/SoHMrM7UDADFWzlGpwBaMfq9ZTQkollISV5TEO+FioGZ4XU+1QQUC7kOV8oq2eN803jYQn15Z+rsMb2LKnwg==`
- `https://registry.npmjs.org/@code-yeongyu/senpi-tui/-/senpi-tui-2026.9.30.tgz`:
  `sha512-g4gSM36uXK8UzFQAb1qrxn35pbD1GqYc+EaWYZ320KXfctDU9zB9vQv+BEsQsyl42eGO/lxqrZIcOtehBtCJDw==`

The recipes also repair the omo-ai plugin's role/subagent handoff
(`plugin/extensions/omo-task.js`), gated by the recipe's exact `omoVersion`:

- `https://registry.npmjs.org/omo-ai/-/omo-ai-5.0.0-0.beta.88.tgz`:
  `sha512-9DTZ5YRE+K5mEj6Kr0eOTVPXPqkD3EqLLu7XK0wc1cD8lQDwPj7LzhUkZQU2/kAnC1UBcVF7GcdAhUoiO3ZdAQ==`
- `https://registry.npmjs.org/omo-ai/-/omo-ai-5.0.0-0.beta.90.tgz`:
  `sha512-IgGa2nR4/+B+NjP240NTggp1c3TxID2SwcBBKJQ9AyB/19bnuEL4ew2OsQqRLpa6HEyDbxTqDJcUpbqGEYgHjQ==`
- `https://registry.npmjs.org/omo-ai/-/omo-ai-5.0.0.tgz`:
  `sha512-gzastje9pxo7pBJZW02Ij3Qy3gDBYgavOwt+83nYPn7Hh6VgqHdHi4/1+0WV9b1bu+V6E8sh9ODzCQNyLkRoXg==`
- `https://registry.npmjs.org/omo-ai/-/omo-ai-5.0.1.tgz`:
  `sha512-MYeTztxehoVD06c3kEjAwSy9VhYzXV6APW7Qb82KS22efu1dEJ5yW4JYFfwLyUeAC8XBA98UYThK9mo961HoLA==`
- `https://registry.npmjs.org/omo-ai/-/omo-ai-5.1.0.tgz`:
  `sha512-Kt/i+zVQLpxVuezuLeqjFEtYrvljGDsCgOice5CxjWViA/ERDYZayKlyKJVb5GSsiuqcs3VEFhGls6gzKq+Vrg==`
- `https://registry.npmjs.org/omo-ai/-/omo-ai-5.1.4.tgz`:
  `sha512-susphHTkhLcFe4bYDOhcKoKhLW789mIn/9YOGuc047mnqL69JtqaSMBm4tMkYJxsVx4lAkiJdMBs2gjZEanMMQ==`
- `https://registry.npmjs.org/omo-ai/-/omo-ai-5.1.5.tgz`:
  `sha512-0WbG4logYQzcDeW5up8ofzULQnEvaTqEy8tqeWKWhFZFs9iOJWiISZ3Hn6GMJkC/HpRAKkuimRSyTETFcfBi/Q==`
- `https://registry.npmjs.org/omo-ai/-/omo-ai-5.1.6.tgz`:
  `sha512-NhP5D2K9zvB3QG8jNSAA4y79mIq1+4HbBrRAXYON2CL3UA/GhLCHGqMbWyVoV/tHLFd9mopIm4rGLogGPSbl2Q==`
- `https://registry.npmjs.org/omo-ai/-/omo-ai-5.1.7.tgz`:
  `sha512-s1H/gKxXWBUWcA6mz9G5Ek4iBi4U6k2586TqF4uOOkTkk4v1tj1tv/GBUTgx5LO2uqONdSxncqf/LRcy1k7O1A==`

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

OmO 5.1.7 retains the 5.1.6 engine, AI and TUI packages (all `2026.9.30`).
Its recipe reuses those exact entries. Only `plugin/extensions/omo-task.js`
among the repaired files changes upstream; both of its bounded edits still
match exactly once without rebasing, so the entry keeps the 5.1.6 edits with
new reviewed pre/post hashes.
