# Releasing omo-mods

A release is a version commit and a `vX.Y.Z` tag on GitHub. Users install and update from the git
checkout with `install.sh` (or `/mods update`); nothing is published to npm. The runtime-repair recipes
embed short excerpts of `omo-ai` code and `omo-ai` declares no license (see
`src/modules/repair/recipes/PROVENANCE.md`), so the repository stays private until that is settled.

## Build a local release tree

After [developer setup](../CONTRIBUTING.md#set-up), commit the source you want to test. From that
checkout, with Git and `tar` on PATH, choose a **new** directory under an existing parent:

```sh
npm run release:tree -- ../omo-mods-runtime
node ../omo-mods-runtime/dist/bin/omo-mods.js --version
```

The command prints the source commit and output path. It builds **HEAD**, not the index or working
files: staged edits, local assets and even a committed `dist/` are not inputs. A temporary source
tree runs `npm run build` using the checkout's existing `node_modules` and `.host` links. The builder
checks the extension paths and runs the generated CLI against the package version before moving the
result into place. It refuses existing destinations. Keep output outside the checkout or under an
existing `.qa/` directory.

The result includes `dist/`, the TypeScript `src/` and `bin/` used by OmO and its panes, bundled
skills, Herdr files, `install.sh`, package metadata, lockfile, license, README and changelog. It is
a private runtime tree, not a development checkout: no Git history, build tooling, host links or
installed dependencies. The CLI version check needs only Node; full use still needs OmO and the
production dependencies. Running the builder does not install, register, tag or publish anything.

**Migration boundary:** a source-only commit can build this tree, but is **not** yet a valid
`install.sh --ref` target. Keep rebuilding and committing `dist/` on installable branches and tags.
The installer expects the CLI before it installs production dependencies; it does not compile
TypeScript. `omo-mods update` and `/mods update` still update Git checkouts, not an extracted
directory. Do not point them at this output. Retiring tracked `dist/` requires an installable
generated Git ref or a coordinated installer and updater change, plus a change to the local
`dist/` parity gate and release cut. This command changes none of those paths.

## Versioning

Releases are batched. A new OmO version triggers a conformance check, not automatically an
omo-mods version bump; cut a release only when extension code or a reviewed repair recipe changes.

| Change since the last tag | Version | When |
| --- | --- | --- |
| A reviewed repair recipe needed for a new OmO (`src/modules/repair/recipes/`, `catalog.ts`) | patch | at once when the extension needs a compatibility fix |
| Fixes (`fix`, `perf`, `revert`) | patch | with the next batch, or at once with `--urgent` for a breakage, security or daily-use fix |
| Features (`feat`, breaking changes before 1.0) | minor | once the batch window (7 days since the last release) has passed |
| Docs, tests, CI, tooling, refreshed compat reports | none | ride along with the next release |

`node scripts/release.mjs plan` reads the commits since the last `vX.Y.Z` tag, classifies them by the
files they ship, and prints the decision, the next version and the lane. `cut` carries it out:

- **main lane**: no unreleased features are waiting (or the batch window has passed). The
  `Unreleased` changelog notes become `## [x.y.z]`, `package.json` is bumped, `npm run check` runs,
  and the release commit is tagged on `main`.
- **maintenance lane**: a compat release while `main` carries unreleased features. The compat commits
  alone are cherry-picked (`-x`) onto `release/<major>.<minor>`, branched at the last tag, in a temporary
  worktree; the release notes are the changelog lines those commits wrote. After the gate passes the
  branch is tagged and merged back into `main` with `-s ours`, so `main` keeps its tree, takes the new
  version and changelog section, and the shipped lines leave its `Unreleased` section. A compat commit
  that cannot be picked alone (it depends on unreleased work) stops the cut and keeps the worktree.
  Commits that mix compat files with other changes are listed and left out; split them.

`cut --dry-run` prints every command without changing anything. Pushing (`--push`: `main`, the
maintenance branch and the tag) is a separate opt-in. The `Upstream OmO` workflow (`.github/workflows/upstream.yml`) checks
omo-ai every six hours and creates or updates one rolling `Upstream OmO conformance` issue with
the newest OmO, newest reviewed release, all unreviewed versions, and the latest mechanical port
result. It closes the issue when the newest version is reviewed. Run
`node scripts/upstream-check.mjs` for the same version inventory, `bun scripts/port-check.ts latest`
for an isolated, non-writing port trial, and `bun scripts/compat.ts latest` for the conformance
gate. A clean port is a candidate for review, not an automatically reviewed recipe. `npm run check`
builds against the newest reviewed OmO (`upstream-check.mjs --newest-reviewed`); `latest` means the
highest omo-ai dist-tag, not npm's stale `beta` tag. The catalog retains the newest two reviewed
OmO releases: the current one and the previous port base.

## What guards a release

`cut` runs `npm run check` (typecheck, build `dist/`, Bun tests, the bundled skills' Node tests) before it
commits. The check prepares a temporary, repaired copy of the newest reviewed OmO instead of relying
on the installed engine having been repaired. The local CI (`npm run ci`) also fails when the committed `dist/` differs from a fresh build. Before cutting, run
`bun scripts/compat.ts latest`: it installs the latest OmO into a throwaway folder, applies its reviewed
repair recipe, and runs the seam probes, API diff, typecheck and tests against it. Missing recipes fail
explicitly even though the tests still run. A pass records the engine in `package.json`
(`omoMods.testedWith`) and rewrites `compat/reports/<omo version>.json`; commit those with the release.

## Cutting a release

`node scripts/release.mjs cut --push` does steps 2-6 below (see Versioning). By hand:

1. Start from a clean `main` with every change committed.
2. Move the `Unreleased` entries in `CHANGELOG.md` under `## [x.y.z] - YYYY-MM-DD` and update the
   compare links at the bottom.
3. Bump `version` in `package.json`, then run `npm run check` (this rebuilds `dist/`, which is
   committed so the installed CLI runs on plain Node).
4. Commit: `chore(release): x.y.z`.
5. Tag the release commit: `git tag -a vx.y.z -m "omo-mods x.y.z"`.
6. Push `main` and the tag: `git push origin main vx.y.z`. The tag push runs
   `.github/workflows/release.yml`, which publishes the GitHub Release with the version's
   `CHANGELOG.md` section as its notes. It refuses unless the repository is private
   (`OMO_MODS_PUBLIC=1` overrides), so releases stay private with the repository.
7. Check it: `gh release view vx.y.z`, then on a machine: `sh install.sh && omo-mods status` (or the README
   one-liner `curl -fsSL https://raw.githubusercontent.com/trac3r00/omo-mods/main/install.sh | sh -s -- --ref vx.y.z`). To
   publish or refresh a release by hand (for example after fixing its notes), run
   `node scripts/release-notes.mjs x.y.z --publish`; without `--publish` the script only prints the notes.

## Supporting a new OmO release

Before a release that claims a new OmO version:

- Run `bun scripts/port-check.ts <omo version>` to try the newest reviewed recipe in an isolated
  sandbox. Inspect the clean port or the reported edits requiring a manual rebase.
- Port the runtime-repair recipe with `node scripts/recipe-amend.ts <engine version> <pristine engine> --new --from-recipe <previous>`
  and qualify it as `test/repair-recipes/REPORT.md` describes (fresh apply, revert, native harness).
- Run `npm run compat -- <omo version>` so `testedWith` and `compat/reports/` record it.
- Update the OmO versions in `README.md`, `docs/runtime-repairs.md` and `PROVENANCE.md`.

## Tags

Tags are listed by `git tag` and on the GitHub Releases page.
