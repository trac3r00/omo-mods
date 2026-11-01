# bob-mini stale-launcher diagnosis and fix

Goal: identify the launch path still creating worktrees and disable only that
automatic trigger, preserving explicit parallel work and active sessions.

## Hypotheses

1. Existing shells retained `_omo_mods_agent` functions after zshrc changed.
   Compare fresh login-shell resolution with current pane/process state.
2. The actual CLI or loaded extension points to an older installation.
   Inspect resolved executable paths and live process arguments.
3. Another configured startup/input handler creates worktrees independently.
   Inspect active Herdr configuration and loaded extension code only if the
   first two hypotheses do not explain observed creation.

## Artifacts

- This report is retained as delivery evidence.
- No debugger attached or user processes restarted.
- `/tmp/omo-bob-launch-debug-c83ji-20261022`: local inspection copies of the
  old launcher and wrapper. Removed after verification; no scratch remains.
- Retained fix: change only the old installation's `launchAgent` to direct
  execution, preventing cached wrappers in busy shells from creating worktrees.
  This migration safeguard is outside the active installation; no active
  process is restarted. Clear matching functions in observed idle shells.

## Prior evidence

Previous delivery was at `/Users/bob/.omo/mods/omo-mods` with commits
`7df2397` and `9b2cef2`. A fresh shell then had no wrapper functions. That
did not establish the path used by all existing shells and running sessions.

## Runtime findings

- Fresh login shell: `omo is /Users/bob/.bun/bin/omo`, `LAUNCHER=` and no
  `_omo_mods_agent` function.
- Existing PID 76113: `node /Users/bob/.omo/mods/omo-mods-50550d1/dist/bin/omo-mods.js worktree launch -- /Users/bob/.bun/bin/omo -c`.
- Existing PID 42005 uses the same retired installation and command.
- New worktree session w9J started at 2026-10-22T02:09:31Z, after removal.
  Its zsh and client started together, so inspect the original source shell.

## Confirmed source shell

Herdr pane `w7D:p1` has only foreground zsh PID 1485. Live probe returned:
`omo: function` and
`LAUNCHER=/Users/bob/.omo/mods/omo-mods-50550d1/dist/bin/omo-mods.js`.
The function body invokes `worktree launch` whenever `HERDR_ENV=1`.
Fresh shell returns the native executable. Thus existing shell state bypasses
the updated installation entirely.

## Fix and verification

- Removed the matching cached shell functions in idle panes w5F:p1, w6M:p1,
  w7D:p1 and w9B:p1, after confirming each foreground process was the expected
  zsh PID. Each now reports `omo: command`.
- Patched only the retired installation's
  `/Users/bob/.omo/mods/omo-mods-50550d1/dist/src/modules/worktrees/launch.js`:
  `launchAgent` directly returns `options.run(command)` and no longer creates
  or focuses worktrees. This is a migration safeguard for already-loaded
  wrappers in busy shells, not a reintroduced feature in the maintained repo.
- Before: injected no-side-effect reproduction on the real module returned
  `{"created":1,"ran":0,"exit":0}`.
- After, same input: `{"created":0,"ran":1,"exit":23}`.
- Actual legacy CLI with Herdr environment enabled launched `/bin/pwd` from
  `/Users/bob/src/doldori`, returned that exact cwd, and left Git's worktree
  inventory unchanged.
- Actual CLI argument/exit check returned
  `PASS argument preserved; cwd=/Users/bob/src/doldori` and
  `PASS client exit status preserved: 17`.
- No running agent or user workspace was closed. Existing worktrees remain.
- No full application suite rerun: maintained repository code did not change;
  verification exercised the retired runtime path and live shell state.
- A new interactive LLM session was not started; the real launcher was tested
  with deterministic child commands instead.
