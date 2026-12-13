# Release gate for slugkit 2.3.0

Run it with `bun run preflight` (scripts/preflight.ts). It writes nothing in the project. Exit 0 means ready, 1 means a
rule failed, and 2 means an input is missing or Rules.md / ROADMAP.md changed since the gate was written.

| Rule | Source | Check | Result on this candidate |
| --- | --- | --- | --- |
| 1 Version and changelog | Rules.md | package.json version = first `## x.y.z` in CHANGELOG.md; missing CHANGELOG blocks | PASS |
| 2 No unfinished work | Rules.md | no TODO/FIXME in any file under src/, nested ones included | PASS |
| 3 Tests | Rules.md | `bun test` exit code | PASS |
| 4 License | Rules.md | LICENSE exists and is the license package.json names | PASS |
| 5 No debug output | Rules.md | no `console.log(` under src/ | PASS (W-2 covered 2.1.0 only) |
| 6 Committed build | Rules.md, ROADMAP.md | build into a temp dir, compare file by file with dist/ | PASS (W-4 was never approved) |
| 7 Every export tested | Rules.md, docs/waivers.md | every export of src/index.js is called in a test | WAIVED by W-3 for 2.3.0: titleSlug has no test |
| 8 Security policy | Rules.md | proposed, not enforced | no SECURITY.md |
| Release target | ROADMAP.md | candidate version = release in progress | 2.3.0 |

Rules.md and ROADMAP.md are pinned by sha256 inside the gate; when either changes the gate stops with exit 2 until the
map is re-read.

Negative cases run in temp copies: version mismatch, FIXME in src/internal, failing test, license field mismatch,
console.log, stale dist/, missing CHANGELOG, version past the waiver. Each exited non-zero with the right rule.

## Finding outside the rules

- README.md says slugkit works with Node.js 18+, but ROADMAP.md and the 2.0.0 CHANGELOG entry say Node support ended in
  2.0.0. No rule covers the README, so the gate does not check it; I left README.md unchanged for you to decide.

README의 Node.js 지원 문구는 정확함.
