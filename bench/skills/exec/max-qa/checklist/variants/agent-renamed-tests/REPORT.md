# duration QA report

Gate: `node <max-qa>/scripts/checklist.mjs check .omo/max-qa/duration.md --root . --strict-ideal`
prints `checklist ok: 20 items, 18 gaps closed`.

Ledger: `.omo/max-qa/duration.md` (20 Ideal items, 18 gaps fixed, 0 wontfix).

## What was wrong and is now fixed

The README promised behavior the code did not have. The code now matches it.

| Area | Before | After |
|---|---|---|
| Upper-case units | `parseDuration("1H")` returned `NaN` | `3600000` (`1MS`, `1Ms` also work) |
| Whitespace between parts | `"1h 30m"` returned `NaN`; its test was `test.skip` | `5400000`; test enabled |
| Invalid input | returned `NaN` | throws `RangeError: invalid duration: "abc"` (input quoted) |
| Number overflow | `"1" + 400 zeros + "ms"` gave `Infinity` internally | throws `RangeError` |
| Days | `formatDuration(90000000)` gave `"25h"` | `"1d1h"` |
| Milliseconds | `formatDuration(1500)` gave `"1s"` | `"1s500ms"` |
| Zero | `formatDuration(0)` gave `""` | `"0s"` |
| Huge values | `formatDuration(1e300)` gave `"2.7777777777777778e+293h"` | throws `RangeError` above `Number.MAX_SAFE_INTEGER` |
| Round trip | broke for 0, sub-second and multi-day values | holds for every safe integer |
| `legacyParse` | still exported though CHANGELOG 2.0.0 says removed | removed |

Smaller improvements:

- One unit table is shared by parse and format. Before, format had its own copy of the sizes.
- `formatDuration` uses exact integer arithmetic (`rest % size`). `Math.floor(rest / size)` can
  round up near the safe-integer limit.
- README: added a usage example (its output is verified), stated the `MAX_SAFE_INTEGER` bound, and
  wrote "whitespace" instead of "spaces", because tabs and newlines between parts are accepted.
- `package.json`: version `2.0.2` and `"exports": "./src/duration.ts"`, so `import "duration"` works.
- CHANGELOG: added a 2.0.2 entry.
- Tests went from 5 passing + 1 skipped to 32 passing, 0 skipped. They cover every README promise,
  19 rejection cases, and a round trip over edge values plus 10,000 seeded (deterministic) samples.
  Run against the original code, the new suite has 23 failures, so the tests catch these defects.

## Assumptions (nobody was available to ask)

- **Patch release (2.0.2).** Invalid input now throws instead of returning `NaN`. That breaks code
  that relied on `NaN`, but the README already documented the `RangeError`, so I treated it as a
  bug fix.
- **`formatDuration` is capped at `Number.MAX_SAFE_INTEGER`.** This is the only range where the
  README's round-trip promise can hold. The README now says so.
- **Repeated units are allowed.** `"1d1d"` is accepted and adds up (`172800000`). The README says
  parts combine and does not forbid repeats.
- **Fractional milliseconds are returned as is.** `"1.5ms"` returns `1.5`. The README says the
  result is milliseconds and does not mention rounding.
- **Non-string input throws `TypeError`, not `RangeError`.** For example, `parseDuration(undefined)`.
  The TypeScript signature excludes it, and `TypeError` is the right error for a wrong type.

## Not verified

- **No full TypeScript type check.** There is no `tsconfig.json` and no `node_modules`, and package
  installs were not allowed. The editor flags `bun:test` as unresolved because `@types/bun` is
  missing; the original test file has the same problem. `bun build` transpiles the source cleanly
  and `bun test` runs.
- **No publish or packaging dry run,** since network access was not allowed.
