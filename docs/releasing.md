# Releasing omo-extension

Releases are published to the maintainer's private npm registry. The public npm package stopped at
0.3.0 and is deprecated there: the runtime-repair recipes embed short excerpts of `omo-ai` code, and
`omo-ai` declares no license (see `src/modules/repair/recipes/PROVENANCE.md`). A public release needs
that settled first.

## What guards a publish

`npm publish` runs `prepublishOnly`, which stops at the first failure:

1. `scripts/publish-guard.mjs` refuses when:
   - the target registry is public npm and `OMO_EXTENSION_PUBLIC=1` is not set;
   - the working tree has uncommitted changes (npm packs files on disk, not the commit);
   - `CHANGELOG.md` has no `## [<version>]` section.
2. `npm run check`: typecheck, build (`dist/`), Bun tests, and the bundled skills' Node tests.
3. `bun scripts/compat.ts latest`: installs the latest OmO into a throwaway folder and runs the seam
   probes, API diff, typecheck and tests against it. A pass records the engine in
   `package.json` (`omoExtension.testedWith`) and rewrites `compat/reports/<omo version>.json`.

## Cutting a release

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
