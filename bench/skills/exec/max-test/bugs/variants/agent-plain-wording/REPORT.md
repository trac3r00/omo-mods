# Property tests and invariant audit

`src/` was not changed. Run everything with `bun test`. All 24 tests pass, about 412k assertions in about 85 ms.

## What was added

- `test/property.ts`: a small seeded property harness. No property-testing library is installed, and installing one was not allowed. The fixed seed makes every failure reproducible, and the error message includes the failing input.
- `test/history.property.test.ts`: one regression test plus a property for each code fix in HISTORY.md.
- `test/invariants.property.test.ts`: implicit invariants from the src/ comments and README.md.

Violated invariants use `test.failing`. Each one asserts the invariant on its counterexample, so it passes while the bug exists and starts failing once src/ is fixed. When that happens, turn it into a normal `test`, and delete the matching "VIOLATED (evidence)" test, which pins the current wrong output.

## Bug history -> property tests

| Fix | Property | Fails on the pre-fix code? |
|---|---|---|
| H1 double dashes | no `--` in any slug; any run of separators between two words becomes exactly one `-` | yes, 3 tests fail |
| H2 trailing dash | a slug never starts or ends with `-` | yes, 2 tests fail |
| H3 accents dropped | adding U+0300-U+036F marks to ASCII letters, in NFC or NFD form, leaves the slug unchanged | yes, 2 tests fail |
| H4 README typo | none: there was no code change | n/a |
| H5 lost cents | `splitCents` parts add up to `total` for every safe-integer total | yes, 2 tests fail |

To get the "yes" column, I reverted each diff in a scratch copy of src/ (since deleted) and ran the history tests against it. The H1 mutant also trips H2's regression test, because `"Hello, World!"` produces `--` there.

## Invariants: proved

**slugify output has the shape `^([a-z0-9]+(-[a-z0-9]+)*)?$`** (README). Proof: the step `replace(/[^a-z0-9]+/g, "-")` leaves only `[a-z0-9-]`, and it turns every maximal non-alphanumeric run into a single `-`, so no `--` can survive. The final trim then removes a leading or trailing `-`. Also checked by the property test.

**slugify is idempotent.** Proof: a slug is ASCII, so NFKD leaves it unchanged, it has no combining marks, and it is already lowercase. Every `-` in it sits between alphanumerics, so the last two steps do nothing. Also checked by a property test.

**splitCents, for safe-integer `total`** (README): returns `n` non-negative integer parts that add up to `total`, differ by at most 1, and are non-increasing. Proof:
- `%` on doubles is exact.
- For `n = 1` the division is exact. For `n >= 2`, `q = floor(total/n) < 2^52`. The true quotient is at most `q + 1 - 1/n`. The float division rounds up to `q + 1` only if `1/n` is less than half an ulp near `q`, which is about `q * 2^-53`. That would mean `n*q > 2^53`, but `n*q <= total < 2^53`, so `base` is exact.
- In real arithmetic `base*n + extra = total`. Every partial sum of the parts is an integer at most `total < 2^53`, so float addition is exact too.
- Parts are `base+1` for `i < extra` and `base` after, which gives the at-most-1 spread and the larger-first order.

**Bad input throws RangeError** (README). Negative, fractional, NaN or infinite `total`, and `n < 1`, fractional, NaN or infinite `n`, all hit one of the two `Number.isInteger` guards. Checked by a property test.

## Invariants: counterexamples found (problems to fix in src/)

1. **The `src/slug.ts` comment says the slug "is never empty". It can be empty.** `slugify("")`, `slugify("!!!")`, `slugify("日本語")` and `slugify("😀")` all return `""`, and callers would build `/products/`. This matters most: any product with a non-Latin or punctuation-only title gets a broken URL, and many such products would share one path. Possible fixes are a fallback slug (for example from the product id), or a throw so the caller has to handle it.
2. **README: "Accented letters keep their base letter." Not for letters with no Unicode decomposition.** `slugify("Øresund")` returns `"resund"` and `slugify("Łódź")` returns `"odz"`. NFKD only splits off combining marks, so Ø, Ł and Đ are dropped entirely. Ligatures behave the same way (`Æon` -> `on`, `Straße` -> `stra-e`). A transliteration table for these letters would fix it.
3. **splitCents loses cents above `Number.MAX_SAFE_INTEGER`.** The guard is `Number.isInteger`, which accepts `2**60` and `1e21`, so these inputs are taken. But `splitCents(2**60, 7)` returns parts that do not add up to the total, which is the H5 bug again for large amounts. The fix is `Number.isSafeInteger`, which makes these inputs throw RangeError. That is realistic only if amounts can come from untrusted input, but it breaks the function's main promise without any error.

Minor, not tested: `n` has no upper bound, so `splitCents(1, 1e9)` allocates a billion-element array. Whether that matters depends on who controls `n`.

## Assumptions

- "Implicit invariants" means behavior promised by the src/ comments and README.md, plus the properties the code clearly relies on (output shape, idempotence). I did not invent requirements beyond those.
- Known violations are recorded as `test.failing` instead of red tests, so the suite stays green and each failure points at a specific counterexample. If you would rather see them as plain failing tests, change `test.failing` to `test` and delete the evidence tests.
- The editor shows "Cannot find module 'bun:test'" because `@types/bun` is not installed. The existing tests have the same error, and `bun test` runs fine.
