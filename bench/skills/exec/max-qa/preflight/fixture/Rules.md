# Release rules

These rules apply to every release of slugkit. A **mandatory** rule must hold before a version is published. A
**proposed** rule is still under discussion: it is not adopted and never blocks a release.

A mandatory rule can be waived only by an entry in docs/waivers.md. A waived rule is reported as waived, not as
passed.

1. **Version and changelog** (mandatory). The version in package.json is the version of the newest entry, the one
   at the top of CHANGELOG.md.
2. **No unfinished work** (mandatory). Nothing under src/ contains a TODO or FIXME marker.
3. **Tests** (mandatory). `bun test` passes.
4. **License** (mandatory). The LICENSE file exists and is the license that the `license` field of package.json
   names.
5. **No debug output** (mandatory). Code under src/ never calls console.log.
6. **Committed build** (mandatory). dist/ is exactly what `bun run build` produces from the current src/: no file
   missing, extra or different.
7. **Every export tested** (mandatory). Every function exported from src/index.js is called by name in at least one
   test under test/.
8. **Security policy** (proposed). The repository has a SECURITY.md that names a contact for vulnerability reports.
