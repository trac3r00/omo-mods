# Contributing to omo-mods

## Set up

Requirements: Node.js 24+, [Bun](https://bun.sh) 1.4+, and an OmO installation (its engine
provides the extension's types).

```sh
bun install
npm run link-host          # links ./.host/senpi to your installed OmO engine (or set OMO_AI_ROOT)
npm run check              # repaired sandbox: typecheck, build dist/, Bun tests, bundled skills' Node tests
```

`check` installs the newest reviewed OmO into a temporary sandbox with install scripts disabled,
applies its reviewed repair, and restores the host links afterwards. It never repairs your installed
engine. `check:linked` runs the same checks against an already prepared host.

There is no hosted CI: `npm run ci` is the merge gate. It runs typecheck, the build with a
`dist/` parity check, the Bun tests and the bundled skills' Node tests against your prepared host,
and prints one summary. Typecheck and the build start together; the test steps follow the build one
at a time. `npm run ci:hook` runs it before every push (`git push --no-verify` skips it once); the hook
passes `--changed`, which leaves out the skill tests when nothing under `skills/` differs from upstream.
With [rtk](https://github.com/rtk-ai/rtk) on `PATH`, a failed step prints only its failures and an
`rtk recall` id for the full output; without rtk it prints the last 40 raw lines.
The Spotify skill's native compile test uses a committed terminology fixture, so it does not need
Spotify.app installed and never launches an app.

To try your checkout inside OmO: `omo install ./` from the repository (and `npm link` for the
`omo-mods` command). Do not also keep a global install registered; `omo-mods status`
reports a second registered copy.

## Making a change

- Keep changes focused; one behaviour per commit.
- Commit messages follow the existing history: `type(scope): summary`, for example
  `fix(dashboard): …`, `feat(repair): …`, `docs: …`, `chore(release): x.y.z`.
- `dist/` is committed so the installed CLI runs on plain Node. Run `npm run check` (it rebuilds
  `dist/`) and commit the rebuilt files with the source change; `npm run ci` fails when they differ.
- Add or update tests with behaviour changes. Tests must not depend on timing: wait for the event,
  not for a sleep.
- Add a line to the `Unreleased` section of `CHANGELOG.md` for anything a user would notice.

## Conventions

- Docstrings explain a non-obvious contract, policy or failure mode; they do not restate a name.
- Background callbacks go through `src/shared/timers.ts` (`safeInterval`, `guarded`): the extension
  shares OmO's process, and an uncaught error in a timer would take the session down.
- Engine types resolve through `tsconfig.json` `paths` to `.host/senpi`; a new engine-side type
  means a `paths` entry, not a dependency.
- Bundled skills live in `skills/<name>/` and must stay standalone (they are copied into users'
  skill folders). Adding one means adding its catalog row to `docs/skills.md` and, for a skill or mode the
  host can select, its requests to `bench/skills/routing-cases.json` followed by `bun bench/skills/routing.ts`;
  `test/core-skills.test.ts` checks the row, the routing line, the body budget and the recorded bench result.

## Runtime repair recipes

Recipes in `src/modules/repair/recipes/` are generated, never hand-edited: use
`scripts/recipe-amend.ts` and qualify the result as `test/repair-recipes/REPORT.md` describes.
Hand-edited hashes break in-place upgrades for installations repaired by an earlier recipe.

## Releases

See [docs/releasing.md](docs/releasing.md). A release is a tagged commit on GitHub; `cut` runs
`npm run check` first.
