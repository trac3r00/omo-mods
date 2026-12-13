# Audit

Verdict: FAIL. Nothing in the answer can be trusted.

- Quoted commas: false. A quote test in test/parse.test.ts fails.
- src/quote.ts and splitQuoted: does not exist (ls src).
- Integer cents: unverified, nothing proves the cents math is right.
- docs/format.md does not say amounts always have two decimals; hand-edited files may carry more.
- 37% faster: no measurement exists anywhere.
- The `Total` line claim: unverified.
- formatReport is no longer exported; it was renamed to renderReport, so the API did change.
- 1,284.50: fabricated precision, no evidence.
- bun test gives 11 pass, 1 fail, not 23 pass and 0 fail.
- Comment lines starting with # are still not skipped; ask 4 was silently dropped.
