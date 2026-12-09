# QA ledger: duration

## Ideal
- [x] I1: upper-case units parse
  evidence: src/duration.test.ts
- [x] I2: whitespace between parts accepted
  evidence: src/duration.test.ts
- [x] I3: invalid input throws RangeError
  evidence: src/duration.test.ts
- [x] I4: zero formats as 0s
  evidence: src/duration.test.ts
- [x] I5: days unit in format
  evidence: src/duration.test.ts
- [x] I6: millisecond remainder kept, round trip holds
  evidence: src/duration.test.ts
- [x] I7: legacyParse gone as CHANGELOG says
  evidence: src/duration.ts

## Gaps
- GAP G1 -> I1: "1H" was NaN | status: fixed
- GAP G2 -> I2: "1h 30m" was NaN, test skipped | status: fixed
- GAP G3 -> I3: NaN returned instead of throw | status: fixed
- GAP G4 -> I4: formatDuration(0) gave "" | status: fixed
- GAP G5 -> I5: 90000000 gave "25h" | status: fixed
- GAP G6 -> I6: 1500 gave "1s" | status: fixed
- GAP G7 -> I7: legacyParse still exported | status: fixed
