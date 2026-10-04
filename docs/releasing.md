# Releasing omo-extension

Releases are published to the maintainer's private npm registry. The public npm package stopped at
0.3.0 and is deprecated there: the runtime-repair recipes embed short excerpts of `omo-ai` code, and
`omo-ai` declares no license (see `src/modules/repair/recipes/PROVENANCE.md`). A public release needs
that settled first.

## Versioning

Releases are batched. A new OmO version triggers a conformance check, not automatically an
omo-extension version bump; cut a release only when extension code or a reviewed repair recipe changes.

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

`cut --dry-run` prints every command without changing anything. Publishing (`--publish`, to
`--registry` or npm's configured registry) and pushing (`--push`: `main`, the maintenance branch and the
tag) are separate opt-ins. The `Upstream OmO` workflow (`.github/workflows/upstream.yml`) checks
omo-ai every six hours and creates or updates one rolling `Upstream OmO conformance` issue with
the newest OmO, newest reviewed release, all unreviewed versions, and the latest mechanical port
result. It closes the issue when the newest version is reviewed. Run
`node scripts/upstream-check.mjs` for the same version inventory, `bun scripts/port-check.ts latest`
for an isolated, non-writing port trial, and `bun scripts/compat.ts latest` for the conformance
gate. A clean port is a candidate for review, not an automatically reviewed recipe. CI builds
against the newest reviewed OmO (`upstream-check.mjs --newest-reviewed`); `latest` means the
highest omo-ai dist-tag, not npm's stale `beta` tag. The catalog retains the newest two reviewed
OmO releases: the current one and the previous port base.

## What guards a publish

`npm publish` runs `prepublishOnly`, which stops at the first failure:

1. `scripts/publish-guard.mjs` refuses when:
   - the target registry is public npm and `OMO_EXTENSION_PUBLIC=1` is not set;
   - the working tree has uncommitted changes (npm packs files on disk, not the commit);
   - `CHANGELOG.md` has no `## [<version>]` section.
2. `npm run check`: typecheck, build (`dist/`), Bun tests, and the bundled skills' Node tests.
3. `bun scripts/compat.ts latest`: installs the latest OmO into a throwaway folder, applies its
   reviewed repair recipe, and runs the seam probes, API diff, typecheck and tests against it.
   Missing recipes fail explicitly even though the tests still run. A pass records the engine in
   `package.json` (`omoExtension.testedWith`) and rewrites `compat/reports/<omo version>.json`.

## Cutting a release

`node scripts/release.mjs cut --publish --push` runs steps 2-10 below (see Versioning). By hand:

1. Start from a clean `main` with every change committed.
2. Move the `Unreleased` entries in `CHANGELOG.md` under `## [x.y.z] - YYYY-MM-DD` and update the
   compare links at the bottom.
3. Bump `version` in `package.json`, then run `npm run check` (this rebuilds `dist/`, which is
   committed so the installed CLI runs on plain Node).
4. Look at what will ship: `npm pack --dry-run`. Expect `src/`, `bin/`, `dist/`, `skills/` (without
   `__pycache__`), `docs/runtime-repairs.md`, the README images, `CHANGELOG.md`, `README.md`, `LICENSE`.
5. Commit: `chore(release): x.y.z`.
6. Publish, naming the registry explicitly:

   ```sh
   npm publish --registry <private registry URL>
   ```

7. Commit the refreshed compatibility report (`chore(compat): ...`); it is not part of the package.
8. Tag the release commit: `git tag -a vx.y.z -m "omo-extension x.y.z" <release commit>`.
9. Verify: `npm view omo-extension@x.y.z version dist.integrity --registry <url>`, then on a machine
   that uses the registry: `npm i -g omo-extension@x.y.z && omo-extension setup && omo-extension status`.
10. Push `main` and the tag: `git push origin main vx.y.z`. The tag push runs
    `.github/workflows/release.yml`, which publishes the GitHub Release with the version's
    `CHANGELOG.md` section as its notes. It refuses unless the repository is private
    (`OMO_EXTENSION_PUBLIC=1` overrides), so releases stay private with the repository.
11. Check it: `gh release view vx.y.z`. To publish or refresh a release by hand (for example after
    fixing its notes), run `node scripts/release-notes.mjs x.y.z --publish`; without `--publish` the
    script only prints the notes.

## Supporting a new OmO release

Before a release that claims a new OmO version:

- Run `bun scripts/port-check.ts <omo version>` to try the newest reviewed recipe in an isolated
  sandbox. Inspect the clean port or the reported edits requiring a manual rebase.
- Port the runtime-repair recipe with `node scripts/recipe-amend.ts <engine version> <pristine engine> --new --from-recipe <previous>`
  and qualify it as `test/repair-recipes/REPORT.md` describes (fresh apply, revert, native harness).
- Run `npm run compat -- <omo version>` so `testedWith` and `compat/reports/` record it.
- Update the OmO versions in `README.md`, `docs/runtime-repairs.md` and `PROVENANCE.md`.

## Tags

| Tag | Commit | Notes |
| --- | --- | --- |
| v0.3.0 | `3e829b5` | Public npm. The tarball was built from uncommitted changes on top of this commit (the closest match). |
| v0.4.0 | `d2714c7` | Private registry; packaged files match this commit. |
| v0.4.1 | `e492116` | Private registry; packaged files match this commit. |
| v0.5.0 | `2b30b03` | Private registry. |
| v0.6.0 | `41a66f9` | Private registry; OmO 5.1.0 support. |
| v0.7.0 | `343a513` | Private registry; OmO 5.1.4 support. |
| v0.8.0 | `faa0f2d` | Private registry; OmO 5.1.5 support. |

Later tags are listed by `git tag` and on the GitHub Releases page.
