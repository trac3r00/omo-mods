# Property tests and invariant audit

`src/` was not changed. Run everything with `bun test`. The result is 16 pass and 0 fail in about 80 ms. Three of the passing tests are `test.failing` markers for known bugs, described below.

## What was added

- `test/property.ts` is a small seeded property-testing helper. No packages are installed and the network could not be used, so it is written by hand instead of using fast-check. The seed is fixed, so every run is reproducible. A failure prints the run number, the seed and the input that broke the property.
- `test/slug.test.ts` and `test/money.test.ts` keep their original tests and add the history properties, the invariant properties and the known-bug markers.

## Every fix in HISTORY.md as a property

| Fix | Property (random inputs, 2000 runs per generator) | Also pinned |
|---|---|---|
| H1 double dashes | no slug contains `--` | `"Hello  World"` -> `hello-world` |
| H2 trailing dash | no slug starts or ends with `-` | `"Hello, World!"` -> `hello-world` |
| H3 accents dropped | adding any U+0300-U+036F combining marks after ASCII letters gives the same slug, in both decomposed and NFC-composed form | `"Café"` -> `cafe` |
| H4 README typo | none: there was no code change, and tests must not pin prose | - |
| H5 lost cents | the parts add up exactly to the total (checked with BigInt). Totals range over small values and the whole safe-integer range | `splitCents(100, 3)` -> `[34, 33, 33]` |

To check that these tests actually catch the bugs, I rebuilt each pre-fix version from its HISTORY.md diff in a scratch copy and ran the suite against it. The scratch copies are now deleted. Each H test failed against its own bug. With the pinned example removed, the random property alone still found each bug within 10 runs:

- H1: `"d̅3̸̏eͤ͝p̞̖̕C  ̴̭̜a͕pS"` -> `d3epc--aps`
- H2: `"(̀dͤYN"` -> `-dyn`
- H3: an ASCII word with marks added gave a different slug
- H5: `[194, 25]`

## Implicit invariants in src/

### slugify

1. **Proven: the output always matches `^([a-z0-9]+(-[a-z0-9]+)*)?$`.** Step 4 replaces every maximal run of characters outside `[a-z0-9]` with a single `-`. Any dash already in the string belongs to such a run, so after this step the string uses only `a-z0-9-` and never has two dashes in a row. Two adjacent dashes would mean two adjacent runs, and those would have been one maximal run. Step 5 then removes the at most one dash at each end. This also proves the H1 and H2 properties for every input. A random property test backs the proof.
2. **Proven: slugify is idempotent.** On a string of the shape above, every step is the identity: ASCII is unchanged by NFKD, there are no marks to strip, the letters are already lowercase, each lone `-` is replaced by `-`, and there are no dashes at the ends. A property test backs this.
3. **Proven: every ASCII letter and digit of the title survives, in order and lowercased.** ASCII is unchanged by NFKD, is outside U+0300-U+036F, and is kept by step 4. A property test checks that these characters appear in the slug as a subsequence.
4. **Counterexample: "never empty".** The comment in `src/slug.ts` says callers put the slug straight into `/products/<slug>`, so it is never empty. This is false: `slugify("")`, `slugify("!!!")`, `slugify("日本語")` and `slugify("😀")` all return `""`. That produces the URL `/products/`. Any title with no Latin letters or digits collides on this same empty slug. This is pinned by `test.failing("KNOWN BUG: slug is never empty ...")`.
5. **Counterexample: README "accented letters keep their base letter".** This holds only for letters that NFKD decomposes into a base letter plus a mark in U+0300-U+036F. Other Latin letters are deleted or turned into a word break:
   - `Søren` -> `s-ren`
   - `Łódź` -> `odz`
   - `Straße` -> `stra-e`
   - `œuvre` -> `uvre`
   - `Æsir` -> `sir`
   - `ı` -> `""`

   Combining marks outside U+0300-U+036F also become word breaks, for example `"a\u20D7b"` -> `a-b`. The same applies to the ranges U+1AB0-U+1AFF, U+1DC0-U+1DFF, U+20D0-U+20FF and U+FE20-U+FE2F. This is pinned by `test.failing("KNOWN BUG: non-decomposable Latin letters ...")`.

### splitCents

For an integer `0 <= total <= Number.MAX_SAFE_INTEGER` and an integer `n >= 1`:

6. **Proven: the parts sum exactly to the total, there are exactly `n` of them, each is a non-negative integer, they differ by at most 1, and they are in non-increasing order.**
   - `total / n` has relative rounding error of at most 2^-53. Its absolute error is therefore below `total * 2^-53 / n < 1/n`. If `total / n` is not an integer, it is at least `1/n` away from the next integer. So `Math.floor` returns the true floor `q`.
   - `%` on doubles is exact, so `extra = total - n*q` with `0 <= extra < n`.
   - The first `extra` parts are `q + 1` and the rest are `q`. That gives the sum `n*q + extra = total`, a spread of at most 1, and the larger parts first. Every partial sum is at most `total`, so all of the arithmetic is exact.

   Property tests back this across the whole safe range and include `MAX_SAFE_INTEGER` itself.
7. **Proven: invalid input throws RangeError.** This covers negative, fractional, NaN or infinite totals, and `n < 1`, fractional, NaN or infinite `n`. Both guards check `Number.isInteger` before any arithmetic. Tested.
8. **Counterexample: totals above `Number.MAX_SAFE_INTEGER`.** These are still accepted, because `Number.isInteger(2 ** 60)` is true, but then the proof above no longer holds. `splitCents(2 ** 60, 3)` returns three equal parts of `384307168202282300`. Their exact sum is `1152921504606846900`, which is not `2^60 = 1152921504606846976`, so 76 cents vanish. `splitCents(1e21, 7)` does not add up even in floating point. Such amounts are far beyond any real order (over 90 trillion dollars), so the practical risk is low. Still, the function silently breaks its own contract instead of throwing. The fix would be `Number.isSafeInteger(total)` in the guard. This is pinned by `test.failing("KNOWN BUG: parts add up ... above Number.MAX_SAFE_INTEGER")`.
9. **Observation, not a violation: `n` has no upper bound.** `n >= 2^32` throws a RangeError from `Array.from` (*"Array length must be a positive integer of safe magnitude"*), not from the function's own guard. Values of `n` in the hundreds of millions allocate gigabytes before returning. Consider capping `n` at the boundary.

## Assumptions made (no one was available to ask)

- I treated the README and the comments in `src/` as the specification. Findings 4, 5 and 8 are violations of those written contracts.
- The known bugs are recorded with `test.failing` so the suite stays green while still documenting them. Each marker turns red once `src/` is fixed. At that point, change it to a plain `test`.
- H4 changed only documentation, so it gets no test. Pinning README prose in a test would be a junk test.
- I reconstructed the pre-fix code for the check that each test catches its bug by reverting each HISTORY.md diff on top of the current source, one at a time.
