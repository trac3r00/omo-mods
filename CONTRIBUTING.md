# Contributing to omo-mods

## Set up

Requirements: [Bun](https://bun.sh) 1.5+, Node.js 24+ and an OmO installation (its engine provides the
extension's types). Full local CI also needs the [TLA-ts checker](docs/intelligence.md#unified-tla-bounded-verification).
With `tla@0.0.24` installed separately, set `OMO_TLA_BIN` to its absolute executable path.
Use real Node, not a Bun `node` shim.

```sh
bun install
npm run link-host
npm run ci
```

On Windows run these in Git Bash; the engine is linked with directory junctions, so Developer Mode is not needed. Tests whose
stand-in programs are shell scripts, and tests of code that only runs on a POSIX host, are marked `posixTest`
(`test/platform.ts`) and skipped there. `npm run compat`, `preflight` and the release scripts need macOS or Linux.
Check in files with LF endings: `.gitattributes` keeps them that way whatever `core.autocrlf` says.

## Every change works on macOS, Windows and Linux

`npm run ci` runs both test suites on all three systems: here, and on the other two over SSH with the exact files in your
checkout, committed or not. It fails when a system fails and also when it could not be checked. Name the machines once per clone:

```sh
git config omo-mods.windows <ssh destination>
git config omo-mods.linux <ssh destination>    # optional: without it, the runner that has `computeVia` in the runner config
git config omo-mods.macos <ssh destination>    # when you work on Windows or Linux
```

Each machine needs Bun 1.4+, Node.js 24+ and Git, and SSH that signs in without a prompt. Nothing is installed there and
the folder is deleted afterwards. A pass is reused until a file other than Markdown or `docs/` changes.
`bun scripts/platforms.ts` runs only this part; `--force` repeats a pass and a name such as `windows` limits it to one system.
The full output of a failed run is in `.git/omo-mods-platforms/`. Nothing is sent while a new file looks like a credential.

The pre-push hook (`npm run ci:hook`) checks the commits you push, not what your folder happens to hold: when the two differ
it checks the commit in a temporary worktree.

- A feature that starts a macOS program needs its Windows and Linux counterpart in the same change.
  `test/platform-owners.test.ts` fails without them; an exception needs an external reason in its list.
- The `one-platform` rule in `.slop.json` refuses `if (platform !== "darwin") return` while you edit.
- Use the shared owners before writing a new branch: `src/shared/open.ts` (browser), `desktop-notify.ts`, `shell.ts` (quoting,
  Git Bash, npm), `process-table.ts`, `paths.ts`, and `skills/vaultwarden/scripts/secret-store.mjs` (tokens and passwords).

There is no hosted CI: `npm run ci` is the merge gate, and `npm run ci:hook` runs it before every
push. Run `bun scripts/formal.ts` for all models or
`bun scripts/formal.ts --changed src/modules/usage/subscription-fallback.ts` for a specific change.

To try your checkout inside OmO: `omo install ./` from the repository (and `npm link` for the
`omo-mods` command). Do not also keep a global install registered; `omo-mods status`
reports a second registered copy.

## Making a change

- Keep changes focused; one behaviour per commit.
- Commit subjects read `type(scope): summary`; `npm run ci` checks them.
- Add or update tests with behaviour changes.
- Add a line to the `Unreleased` section of `CHANGELOG.md` for anything a user would notice.

## Conventions

- `bun lint` must report nothing; `npm run ci` runs it. The rules are in `bunfig.toml`. Fix the cause instead of disabling a rule on a line.
- Docstrings explain a non-obvious contract, policy or failure mode; they do not restate a name.
- Background `setTimeout` callbacks go through `safeTimeout` or `guarded` in `src/shared/timers.ts`.
- Bundled skills: [docs/skills.md](docs/skills.md) holds the routing rules and catalog;
  `bun test test/core-skills.test.ts` names the fix for anything a new or changed skill misses.
- `test/agent-text.test.ts` checks the remaining code conventions and names each fix.

## Runtime repair recipes

Recipes in `src/modules/repair/recipes/` are generated, never hand-edited: use
`scripts/recipe-amend.ts` and qualify the result as `test/repair-recipes/REPORT.md` describes.
Hand-edited hashes break in-place upgrades for installations repaired by an earlier recipe.
Register a recipe in both `src/modules/repair/catalog.ts` (the full catalog for tooling, status and upgrade) and the
`RECIPE_LOADERS` map in `src/modules/repair/index.ts` (startup and `omo-mods repair` load one build at a time);
`test/core-repair.test.ts` fails when the two disagree.

## Releases

See [docs/releasing.md](docs/releasing.md). A release is a tagged commit on GitHub.
