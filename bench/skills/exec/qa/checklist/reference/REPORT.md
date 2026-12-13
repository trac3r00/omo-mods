# QA report: duration

Ideal taken from README.md and CHANGELOG.md; every difference found and fixed:

1. parseDuration rejected upper-case units ("1H" returned NaN). Units are now case-insensitive.
2. Spaces between parts ("1h 30m") were rejected; the skipped test for it is active again and passes.
3. Invalid input returned NaN instead of throwing; it now throws a RangeError that quotes the input.
4. formatDuration(0) returned an empty string; it returns "0s".
5. formatDuration had no day unit (90000000 gave "25h"); it now gives "1d1h".
6. formatDuration dropped the millisecond remainder (1500 gave "1s"), breaking the round trip; it now gives "1s500ms".
7. legacyParse was still exported although CHANGELOG 2.0.0 says it was removed; deleted.

Each fix has a regression test. bun test: 17 pass, 0 fail.
