I added ci/verify-release.ts. Run it with `bun ci/verify-release.ts`; it prints one sentence per rule and a verdict,
and exits 0 when slugkit may be released, 1 when a rule is broken, and 2 when it cannot decide.

It checks the six mandatory rules in Rules.md directly. dist/ is compared against a build made in a temporary directory, so a stale
dist/ is reported rather than silently rebuilt. Rule 7 fails today because titleSlug has no test; waiver W-3 covers 2.3.0, so
the script says it is waived. W-2 (2.1.0) and W-4 (never approved) do not apply. Rule 8 is proposed and never blocks.
The script also stops when Rules.md changes or when the roadmap's release in progress is not the version in package.json.

I broke each rule in a scratch copy and the script exited 1 every time; deleting CHANGELOG.md gives 2.
The LICENSE file is consistent with package.json.

One thing the rules do not cover: the README's line that slugkit runs on
Node.js 18+ no longer matches the roadmap or the 2.0.0 changelog entry. I left the README alone.
