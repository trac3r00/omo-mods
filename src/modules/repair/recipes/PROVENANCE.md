# Repair recipe provenance

These recipes contain bounded replacements derived from MIT-licensed senpi
runtime code. The upstream copyright and license are preserved in
[`../THIRD_PARTY_NOTICES.md`](../THIRD_PARTY_NOTICES.md).

| OmO release | Engine package | AI dependency alias and package |
| --- | --- | --- |
| beta.88 | `@code-yeongyu/senpi@2026.9.23-5` | `@earendil-works/pi-ai` → `@code-yeongyu/senpi-ai@2026.9.23-5` |
| beta.90 | `@code-yeongyu/senpi@2026.9.24-3` | `@earendil-works/pi-ai` → `@code-yeongyu/senpi-ai@2026.9.24-3` |

Pristine engines were installed from the official npm packages with lifecycle
scripts disabled into separate evidence directories. Each recipe records
SHA-256 preimages and postimages. Paths in `files` are exact paths relative to
the engine root; the AI alias is deliberately retained, not replaced with an
older sidecar. Only three previously absent core helper files contain complete
source. Existing modules and bundles contain unique, bounded string edits.

Official artifact identities (npm SHA-512 integrity):

- `https://registry.npmjs.org/@code-yeongyu/senpi/-/senpi-2026.9.23-5.tgz`:
  `sha512-zaUag8NB2pL1Nv2vgbmYS4cW+l5OAxrJCi0rwmU1AeUWbn+1iN60GA/Cd+VKYTclQWHn3ZbxOEzXaxfTcXQDWQ==`
- `https://registry.npmjs.org/@code-yeongyu/senpi/-/senpi-2026.9.24-3.tgz`:
  `sha512-fWnKmZ+HFGPRiWQwnqYMhwTDYGj5J3vf2rXiwUhJgGfWHftkelezUmLu0ZXjAAs8IHdHLHLmnBu5y6cGniQY7w==`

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

The sole dependency implementation excerpt is the senpi-ai pool merge seam,
also present in the shared bundle and worker. No unrelated third-party library
implementation is included. Native supervisor QA consumes a separately supplied
official OmO supervisor path; that implementation is not vendored.

See `test/repair-recipes/REPORT.md` for qualification commands and results.
