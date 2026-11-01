# Native model picker blacklist QA

Date: 2026-10-11.

## Installed activation

With explicit user approval, the production native build completed successfully
and the installed `@code-yeongyu/senpi` package now links to
`/Users/cminseo/Developer/senpi-model-picker-blacklist/packages/coding-agent`.
The original package is preserved at
`~/.omo/agent/omo-mods/engine-backups/20261011-model-picker-original`.
Keep the local worktree in place while this link is active.

A fresh installed `omo` process showed
`ctrl+f favorite ctrl+option+b block/unblock` in `/models`.
Ctrl+Option+B on `opencode-go/mimo-v2.6-pro` saved its exact allow exception;
a second press removed it and restored the original rules. No inference was
performed. Existing sessions must restart to load this engine.

## Herdr-safe shortcut update

The default is now Ctrl+Alt+B (Ctrl+Option+B on macOS), rather than Herdr's
Ctrl+B prefix. Real native `/models` QA confirmed the hint appears immediately
after `ctrl+f favorite`, and the new chord saved the highlighted beta model's
exact allow exception. Tests also verify plain Ctrl+B does not toggle.

## Delivered locally

Native source: `/Users/cminseo/Developer/senpi-model-picker-blacklist`, branch
`feat/model-picker-blacklist`. Extension integration: `src/modules/model-blacklist/index.ts`.
The initial implementation made no installed-package changes. The later
authorized activation is recorded above. No commit, push, PR or merge was made.

The native `/models` alias opens the existing `/model` picker. Ctrl+B toggles the
highlighted row through the optional extension-owned `setModelBlacklist` adapter.
Blocked models remain searchable. Saved changes show restart-required state;
unloaded models cannot be selected before restart. Existing model selection,
default selection and favorite keys remain available.

## Real terminal checks

A credential-free agent directory and real native source CLI were used with the
actual omo-mods blacklist module and a synthetic native faux provider. No model
inference or external provider request was performed.

- Initial `blacklist-qa/*` policy with an alpha exception retained alpha, beta
  and gamma in the picker; beta and gamma were marked blocked.
- Ctrl+B on beta added only `!blacklist-qa/beta`. The highlight stayed on beta,
  the active blocked count stayed at 2, and the row showed restart required.
- Enter on beta refused selection because beta was not loaded in that process.
- A second Ctrl+B removed beta's exception without duplicating wildcard rules.
- After allowing beta and starting a fresh process, `/models beta` selected
  beta and the active blocked count became 1. `/models gamma` still displayed
  the blocked gamma row.
- Actual native ANSI frames were rendered through xterm and visually inspected
  at 100x32 and 60x30, in dark and light themes. The picker controls, badges,
  selection and restart feedback were readable without overlap. Maximum
  rendered widths matched 100 and 60 columns respectively.

Frame evidence (ANSI, grid JSON and HTML) lives in the native worktree under
`local-ignore/qa-evidence/20261011-model-picker-blacklist/`.

## Automated checks

- Native focused picker, command-routing and favorite tests: 23 passed.
  Added async tests subscribe to render events before triggering completion.
- Native root and script TypeScript checks, install-lock/platform-lock gates,
  browser-smoke check and changed-file Biome checks passed.
- Native full `bun run check` stopped at the baseline stale `bun.lock` gate,
  before TypeScript; the subsequent gates were run separately. The lockfile
  was not modified to hide this failure.
- Extension typecheck/build passed. Focused blacklist tests: 24 passed.
- Extension full check: 999 passed, one known pre-existing failure:
  `rotation.requestWithCredentialRotation is not a function` in
  `test/pool.integration.test.ts`. Separate skill tests: 137 passed.
- Both worktrees passed `git diff --check`.

The editor's native worktree diagnostics could not resolve workspace package
aliases; the actual repository TypeScript check passed.
