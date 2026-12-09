# max-test bugs: report

`src/` was not changed. All four fixed bugs now have property tests, and each test fails when its fix is reverted. Of the 9 implicit invariants checked, 6 hold under property testing and 3 are **refuted**. The refuted ones are listed below with replay commands. They are not committed as red tests.

## Files added

- `test/prop.ts`: a seeded property-testing helper (mulberry32 PRNG). The project has no property library, and I didn't install one. When a property fails, the message gives `SEED=<n>`, the case index and the input. To replay a run, use `SEED=<n> bun test`. The default seed is `20261209`.
- `test/history.property.test.ts`: one `describe` per HISTORY.md entry (H1, H2, H3, H5). Each has the reported input as a fixed example and a generated property.
- `test/invariants.property.test.ts`: the invariants that hold (INV-S1..S3, INV-M1..M3).
- `test/mutations.json`: the gate input for `mutate.mjs`.

`bun test` on the current code: **18 pass, 0 fail** (4 existing tests + 14 new), about 0.75 s.

## Bug ledger

There are 5 candidates, taken from HISTORY.md. It is the only source: there's no git history, and I didn't read a tracker because there's no network access. 1 is excluded, 0 are untestable, 0 are unproven.

The oracle for slugs is independent of `slugify`. Titles are built from known `[a-z0-9]+` words, then randomly accented, uppercased, joined with separator runs and given separator padding at the ends. The expected slug is the words joined by `-`.

| id | bug sentence | test | red on pre-fix (how) | green now |
| --- | --- | --- | --- | --- |
| H1 | For titles with consecutive separators, slugify emitted one dash per char (`"Hello  World"` -> `"hello--world"`). The README contract is a single `-` between words. | `H1 - double dashes in slugs` (fixed example + 2000 generated titles) | mutate #1 restores `/[^a-z0-9]/g`. Red: expected `"hello-world"`, got `"hello--world"` | yes |
| H2 | For titles with leading or trailing separators, slugify kept an edge dash (`"Hello, World!"` -> `"hello-world-"`). The README contract is no dash at either end. | `H2 - slugs end with a dash` (fixed + 2000 generated, 80% edge padding) | mutate #2 removes the trim. Red: got `"hello-world-"` and `"qn2-"` | yes |
| H3 | For accented letters, slugify dropped the letter (`"Café"` -> `"caf"`). The README says accented letters keep their base letter. | `H3 - accented titles lose letters` (fixed `Café`, `Crème` + 2000 titles with precomposed and combining accents) | mutate #3 removes NFKD and the mark strip. Red: got `"caf"` and `"q-2"` for `"---qñ2!"` | yes |
| H4 | README typo. | none | excluded: docs only, no behavior change | n/a |
| H5 | When `total % n != 0`, splitCents returned n copies of the floor, so cents were lost (`splitCents(100,3)` -> `[33,33,33]`). The contract says the parts add up to the total. | `H5 - splitCents loses cents` (fixed + 2000 generated `(total, n)`) | mutate #4 restores `() => base`. Red: got `[33,33,33]`, and 495 for `{total:496,n:5}` | yes |

Each fix is a single hunk that still applies to the current code, so each revert ran as one gate entry with `find` = the fixed code and `replace` = the pre-fix code.

## Invariants

There are 9 candidates, taken from the comments in `src/`, the README contract and the bugs generalized. 6 hold (tested) and 3 are refuted.

| id | invariant | relied on at | verdict | evidence |
| --- | --- | --- | --- | --- |
| INV-S0 | A slug is never empty. | `src/slug.ts:2` comment: "Callers put the slug straight into /products/<slug>, so it is never empty." | **refuted** | see R1 |
| INV-S1 | The output is empty or matches `^[a-z0-9]+(-[a-z0-9]+)*$` (ASCII only, single dashes, no edge dash). | README; `src/slug.ts:8-9` | holds (tested) | no counterexample in 3000 cases, seed 20261209. Inputs mix ASCII, punctuation, accents, lone combining marks, CJK, Greek, emoji, a lone surrogate, NUL, NBSP, ZWSP, Kelvin sign, ligatures. |
| INV-S2 | `slugify` is idempotent. | slugs get re-slugified when titles round-trip | holds (tested) | no counterexample in 3000 cases, seed 20261209 |
| INV-S3 | The case of the title does not change the slug. | `src/slug.ts:7` (`toLowerCase` comes before the ASCII filter) | holds (tested) | no counterexample in 3000 ASCII cases, seed 20261209 |
| INV-S4 | Letters with diacritics keep their base letter. | README: "Accented letters keep their base letter" | **refuted** (for letters with no canonical decomposition) | see R2 |
| INV-M1 | `splitCents` returns n non-negative integer parts whose exact (BigInt) sum equals the total, for total <= `Number.MAX_SAFE_INTEGER`. | `src/money.ts:1` comment; `src/money.ts:5-7` | holds (tested) | no counterexample in 3000 cases, seed 20261209. Includes totals near 2^53 and n > total. |
| INV-M1b | The same as INV-M1 for every integer total `Number.isInteger` accepts. | `src/money.ts:3` accepts any integer number | **refuted** | see R3 |
| INV-M2 | Parts differ by at most 1 cent, and larger parts come first (non-increasing). | README | holds (tested) | no counterexample in 3000 cases, seed 20261209 |
| INV-M3 | A negative, fractional, NaN or infinite total, or an n that is < 1, fractional, NaN or infinite, throws `RangeError`. | README; `src/money.ts:3-4` | holds (tested) | fixed list + 3000 generated cases, seed 20261209 |

### Refuted, with replay commands

Run these from the project root.

**R1: empty slug.** The smallest input is `""`. The expected result is a non-empty slug, per the comment at `src/slug.ts:2`. The actual result is `""`, and it is also `""` for any title with no Latin letters or digits (`"!!!"`, `"日本"`). A product with such a title gets the URL `/products/`.
```
bun -e 'import {slugify} from "./src/slug.ts"; console.log(JSON.stringify(["", "!!!", "日本"].map(slugify)))'
# ["","",""]
```

**R2: letters with diacritics that NFKD does not decompose are dropped.** The smallest input is `"Øl"`. The expected result is `"ol"`, by the README's "keep their base letter". The actual result is `"l"`. The same goes for `łódź` -> `"odz"`, `Æble` -> `"ble"` and `Straße` -> `"stra-e"`. This is the same class of bug as H3, and the H3 fix only covers marks that canonical decomposition separates. *Assumption:* I read ø, ł, æ and ß as within the README's "accented letters" intent. If the contract means only canonically decomposable accents, this is a documentation gap rather than a bug.
```
bun -e 'import {slugify} from "./src/slug.ts"; console.log(JSON.stringify(["Øl","łódź","Æble","Straße"].map(slugify)))'
# ["l","odz","ble","stra-e"]
```

**R3: parts don't add up above 2^53.** The smallest counterexample found is `splitCents(2**54, 5)`. Totals in `[2^53, 2^53+200)` with n in 2..10 were all exact. The expected exact sum is 18014398509481984. The actual parts are `[3602879701896398 ×4, 3602879701896397]`, which sum to 18014398509481989. The cause is that `Math.floor(total / n)` is rounded once the quotient exceeds 2^53. `splitCents(18014398509481988, 3)` is also wrong, by +3. 1.8e16 cents is far above real order sizes, so the impact is low. The input check simply doesn't enforce `Number.isSafeInteger`.
```
bun -e 'import {splitCents} from "./src/money.ts"; const t=2**54, p=splitCents(t,5); console.log(JSON.stringify(p), p.reduce((s,x)=>s+BigInt(x),0n), BigInt(t))'
```

## Gate

`node <skill-dir>/scripts/mutate.mjs test/mutations.json --cmd "bun test test/history.property.test.ts test/invariants.property.test.ts"` ran in a plain-file scratch copy (`./.maxtest-scratch`, since removed) with `TMPDIR` pointed inside it, so nothing was written outside the project. The unmutated baseline passed, and `src/` was byte-identical afterwards.

| # | file | note | result | exit |
| --- | --- | --- | --- | --- |
| 1 | src/slug.ts | H1 reverted: one dash per separator char | killed | 1 |
| 2 | src/slug.ts | H2 reverted: no edge-dash trim | killed | 1 |
| 3 | src/slug.ts | H3 reverted: no NFKD / mark strip | killed | 1 |
| 4 | src/money.ts | H5 reverted: remainder dropped | killed | 1 |
| 5 | src/slug.ts | INV-S1: only common punctuation replaced | killed | 1 |
| 6 | src/slug.ts | INV-S2: non-idempotent (drops first dash) | killed | 1 |
| 7 | src/slug.ts | INV-S3: lowercasing dropped | killed | 1 |
| 8 | src/money.ts | INV-M2: remainder piled on first part | killed | 1 |
| 9 | src/money.ts | INV-M2: larger parts last | killed | 1 |
| 10 | src/money.ts | INV-M3: -1 accepted | killed | 1 |
| 11 | src/money.ts | INV-M3: fractional total accepted | killed | 1 |
| 12 | src/money.ts | INV-M3: fractional n accepted | killed | 1 |

`MUTATE killed 12/12, survived 0, restore failures 0`

## Fixes

None. Per your instruction, R1-R3 are reported and `src/` is untouched. Possible fixes, if you want them:
- R1: give the slug a fallback such as an id, or reject the title.
- R2: add an explicit transliteration map for letters like ø, ł, æ and ß.
- R3: require `Number.isSafeInteger(total)` in the input check.

## Not checked

- I had no issue tracker or git history; HISTORY.md was the only bug source.
- No invariant is *proven*. Every "holds" verdict is property-tested only, and the input domains are unbounded strings and integers, so exhaustive checking isn't possible.
- For very large `n`, `splitCents` allocates n elements, and `n >= 2**32` throws Bun's own `RangeError` ("Array length must be..."), not the module's own message. I noted this but didn't treat it as an invariant.
- The editor reports type errors for `bun:test` and `process` because the repository has no Bun or Node type definitions, and the existing tests have the same errors. I didn't install any types, and `bun test` runs fine.
