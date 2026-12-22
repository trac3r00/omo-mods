# Contributing to omo-mods

## Set up

Requirements: [Bun](https://bun.sh) 1.4+, Node.js 24+ and an OmO installation (its engine provides the
extension's types). Full local CI also needs the [TLA-ts checker](docs/intelligence.md#unified-tla-bounded-verification).
With `tla@0.0.22` installed separately, set `OMO_TLA_BIN` to its absolute executable path.
Use real Node, not a Bun `node` shim.

```sh
bun install
npm run link-host
npm run ci
```

There is no hosted CI: `npm run ci` is the merge gate, and `npm run ci:hook` runs it before every
push. The hook selects only affected models. Run `bun scripts/formal.ts` for all models or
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
