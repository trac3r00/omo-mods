# duration

Parse and format human durations. Zero dependencies.

```ts
import { formatDuration, parseDuration } from "duration";

parseDuration("1h 30m"); // 5400000
formatDuration(90061001); // "1d1h1m1s1ms"
```

## parseDuration(text: string): number

Returns milliseconds.

- Units: `d`, `h`, `m`, `s`, `ms`. Unit letters are case-insensitive: `1H` equals `1h`.
- Parts combine: `1h30m`, `2d4h`. Whitespace between parts is allowed: `1h 30m`.
  Whitespace inside a part is not: `1 h` throws.
- A number may have a decimal part: `1.5h` is `5400000`.
- Leading and trailing whitespace is ignored.
- Anything else (empty text, an unknown unit, a negative number, a number with no unit) throws a
  `RangeError` whose message quotes the input, for example `invalid duration: "abc"`.

## formatDuration(ms: number): string

- Largest unit first, zero parts left out, no spaces: `formatDuration(5400000)` is `"1h30m"` and
  `formatDuration(90000000)` is `"1d1h"`.
- `formatDuration(0)` is `"0s"`. Sub-second remainders are kept: `formatDuration(1500)` is `"1s500ms"`.
- For every accepted input `n`, `parseDuration(formatDuration(n)) === n`.
- Input must be a whole number from `0` to `Number.MAX_SAFE_INTEGER`; anything else (negative,
  fractional, non-finite or larger) throws a `RangeError`.
