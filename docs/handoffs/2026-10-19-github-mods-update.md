# GitHub-only omo-mods updates

- Task: remove the private package registry and update omo-mods through its
  GitHub curl installer, without updating omo-ai.
- Branch: `fix/github-mods-update`.
- Worktree: `/Users/bob/.herdr/worktrees/omo-mods-github-update`.
- Base commit: `9449ea8`. Current commit: the commit containing this note.
- Changes: updater, installer registry flags, regression tests, generated
  updater JavaScript, README and changelog.
- Local-only changes: `~/.bunfig.toml` and `~/.npmrc` now select public npm;
  the private registry credential was removed. These files are not committed.
- Verification: `bash -n install.sh`, `git diff --check`, and
  `npm config get registry` succeeded. The GitHub raw installer returned 404
  anonymously and 200 with the signed-in GitHub credential.
- `npm run check`: typecheck and build succeeded, and all 1,158 Bun tests
  passed. The bundled Node skill tests reported 134 passes and one failing
  test file because the environment lacks `@steipete/oracle@0.21.1`:
  `skills/pro-review/test/transport-shim.test.mjs`. This dependency is
  unrelated to the updater and was not installed or bypassed.
- Editor diagnostics timed out; the repository TypeScript check succeeded.
- Regression coverage executes the real Bash command with fixture curl/gh
  functions: checkout argument quoting, authenticated download, and refusal
  to execute a partial download. It does not run a live installer against
  the active OmO installation.
- Release impact: patch fix; changelog updated, no version bump or tag.
  No data migration. Rollback by reverting the fix commit.
- Next step: merge the pushed fix branch through a PR; restart or reload
  the installed extension after adopting the updated checkout.
