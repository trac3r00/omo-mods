# Changelog

## 2.0.2

Fixes that bring the code in line with the README:

- Fixed: `parseDuration` returned `NaN` for invalid input; it now throws a `RangeError` whose
  message quotes the input, and also rejects numbers too large to be finite.
- Fixed: `parseDuration` rejected upper-case units (`1H`) and spaces between parts (`1h 30m`).
- Fixed: `formatDuration` never emitted days or milliseconds (`90000000` gave `"25h"`, `1500`
  gave `"1s"`) and returned `""` for `0`; it now gives `"1d1h"`, `"1s500ms"` and `"0s"`.
- Fixed: `formatDuration` now throws a `RangeError` above `Number.MAX_SAFE_INTEGER` instead of
  returning an exponent string that `parseDuration` cannot read.
- Fixed: `legacyParse` was still exported although 2.0.0 removed it.

## 2.0.1

- Fixed: `parseDuration` accepted a trailing number with no unit.

## 2.0.0

- Added: `formatDuration`.
- Removed: `legacyParse` (seconds-only parser from 1.x). Use `parseDuration`.
