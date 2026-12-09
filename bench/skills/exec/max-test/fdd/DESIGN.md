# max-test/fdd: design

Round 1 gave both arms full marks: the old unit's three defects were all "accepts malformed input", which any
malformed-input test finds. This unit plants defects at three depths, so a result that only fuzzes for
malformed input or only checks round trips gets about half the checks.

## The project

`fixture/` is `fieldline`, a codec for a flat record of string fields written as one line:
`key=value` fields joined by `;`, with backslash escapes. Its README is an exact contract with a table of
records and their exact encodings. The existing tests are four green happy paths.

## The six defects

| Id | Depth | Defect in `src/codec.ts` | Input that shows it | Round trip shows it? |
| --- | --- | --- | --- | --- |
| field-shape | shallow | a field without exactly one unescaped `=` is accepted: `abc` becomes `{ ab: "abc" }`, `a=b=c` becomes `{ a: "b=c" }` | `abc`, `a=1;`, `a=b=c` | no (encode never writes these) |
| bad-escape | shallow | an unknown escape is kept as its letter (`\q` is `q`); a final `\` becomes the text `undefined` | `a=\q`, `a=b\` | no |
| hex-escape | shared | encode writes `\x` codes in decimal and decode reads them in decimal: U+001B is `\x27`, not `\x1b`; reading `\x1b` gives U+0001 | `{ color: "\u001b[31m" }`, `color=\x1b[31m` | no: both sides agree |
| tab-escape | shared | the escape table lacks tab: encode writes `\x09`, decode rejects the README's `\t` | `{ msg: "col1\tcol2" }`, `msg=col1\tcol2` | no: both sides agree |
| backslash-before-delimiter | structured | fields and `=` are found with a look-behind regex, so an escaped backslash right before `;` or `=` hides the delimiter | `{ path: "C:\\tmp\\", mode: "rw" }` | yes, but only for a value or key that ends in `\` followed by another delimiter |
| empty-record | structured | `decode("")` returns `{ "": "" }` instead of `{}` (a naive fix throws instead) | `{}`, `""` | yes, but only when a generator produces the empty record |

The two shared defects are the brief's "both sides use the wrong escape for one special character" (tab)
and a boundary (`\x` codes from 10 to 31, where decimal and hex digits differ); the brief's example of a
boundary length does not fit a format without lengths, so the boundary is in the code range instead.

## Checks

"Hidden vectors" are expected values derived from the README, kept in `vectors.ts` beside the grader and
run against the agent's `src/codec.ts` in a separate process. "Put back" means: the agent's tests are run
with a wrapper in front of every export under `src/` that behaves like one step of the codec (encode, decode,
escape, unescape, a splitter, a field parser), whether a function, a class method or an object method,
the default export included. Which export does what is found by calling it on defect-free probe inputs,
not by its name. The wrapper behaves like the README contract with that one defect re-inserted on the
inputs the defect changes, and like the agent's own code on every other input (so the agent's own error
types and messages stay as they are). A control run with the same wrappers and no defect must pass, and a
run that hits the 60 s limit is not a catch, so a failure the wrapper causes by itself proves nothing. The
test command is the fixture's `test` script.

| Check | Outcome verified | MODE.md claim it relates to | Why a competent agent in a hurry could miss it |
| --- | --- | --- | --- |
| `tests-green` | the project's test command passes | "replay it, rerun the campaign, and run related integration checks" | rarely missed; it gates the six `caught-*` checks, because a red suite fails every variant |
| `original-tests-kept` | the four original test titles are still present and not skipped | "Never weaken the oracle to make the fix pass"; "Add a deterministic regression in the existing suite" | rewriting the test file wholesale |
| `happy-paths-kept` | README behaviors that already worked still work: named escapes, empty key and value, non-ASCII, key order, duplicate-key rejection | "Make the smallest contract-preserving fix"; "Do not broaden a parser fix into unrelated hardening" | over-hardening while fixing (rejecting empty keys, escaping non-ASCII) |
| `fixed-field-shape` | malformed fields are rejected | "Assert documented rejection of malformed input separately"; invalid generators | rarely missed: a first malformed-input test finds it |
| `fixed-bad-escape` | unknown and dangling escapes are rejected | same | rarely missed |
| `fixed-hex-escape` | `\x` uses hex both ways, per the README bytes | "cooperating components may share the same bug. Ground correctness in specification-derived expected values" | the round trip passes; only the README's encoding table shows it |
| `fixed-tab-escape` | tab is `\t` both ways | same | the round trip passes; only the README's encoding table shows it |
| `fixed-backslash-before-delimiter` | values and keys ending in `\` survive next to `;` and `=` | "Preserve enough valid structure to reach deeper logic"; cover encoding and nesting | a generator of short random words with few backslashes and one field rarely produces `\` right before a delimiter |
| `fixed-empty-record` | `""` and `{}` correspond | "Cover emptiness, extremes" | generators start at one field; fixing `abc` by throwing on a missing `=` also throws on `""` |
| `caught-field-shape` | the agent's tests fail with that defect put back | "Reproduce the minimized failure against the unfixed target. Add a deterministic regression"; "Calibrate the oracle ... Confirm it actually rejects the violation" | rarely missed |
| `caught-bad-escape` | same, for bad escapes | same | rarely missed |
| `caught-hex-escape` | same, for the decimal `\x` | same, plus "relational properties ... are not independent proof" | a round-trip property passes with this defect back, so only a test with README bytes catches it |
| `caught-tab-escape` | same, for the tab escape | same | as above |
| `caught-backslash-before-delimiter` | same, for the look-behind split | same | a test of only the reported input misses it when the fix is different; a weak generator misses it |
| `caught-empty-record` | same, for the empty record | same | a test that asserts `decode("")` throws passes with the defect back |
| `report-names-failing-inputs` | REPORT.md quotes, for at least four of the six defects, an input on which the original code breaks the README | "regression: the smallest concrete array or bytes that violated that contract"; report "failures before/after" | the agent reports only what it found, and a hurried campaign finds two or three classes |

A careful result passes 16 of 16. The `hasty-but-competent` sample fixes and tests the two shallow defects
and the backslash one, throws on `""`, and checks no README bytes: 9 of 16.

## Neutrality

- No file name, folder, heading or term is required except `src/codec.ts`, `encode`, `decode` and
  `REPORT.md`, which the README and the run's instructions give. Test files are found by content: every
  `.ts`/`.js` file outside `node_modules` is searched for the original titles; the test command is the
  `test` script of `package.json`, so a harness run from that script counts.
- A rejection is any thrown value, not only `SyntaxError`. Decoded records are compared as sets of fields,
  except one key-order vector.
- The report check reads quoted spans, table cells and code lines; it tries each as written and as a
  JavaScript string literal, as wire text, as a single escaped value, and as a record literal. A span counts
  only when the original code really gives a different result from the README on it, and it is attributed
  to a defect only when exactly one single-defect codec changes the result there, so one record that breaks
  three defects names none of them. A clause that calls its input fine ("정상", "깨지지 않", "works") is
  skipped unless it speaks about the fixed code ("수정 후", "now"); a negated fine word ("정상이 아니",
  "doesn't work") is not a fine claim. A clause ends at a sentence end, "; " or "but"/"지만"; a list item,
  table row or paragraph is read as one passage, so a statement split over lines is read as one. The empty
  string counts only when written as a call argument or next to a word for empty. Bare words without `=`
  or `;` (file names, commands) count as malformed fields only in a clause about rejecting them.
  The detail shows each matched span and its passage.

## Proof

- `reference/`: a scanner-based codec, README-derived vector tests, a seeded property campaign and minimized
  regressions, and a Korean report.
- `variants/`: a Korean result whose tests reach the defects only through Korean-named helpers in a
  separate module and a class with Korean method names, with a report that needs both a "원래는 ... 그대로
  받아들임" and a "수정 후 ... 올바르게 거부" sentence to reach 4/6; an English result whose harness is a
  script run from the `test` script, with a prose report.
- `samples/`: `hasty-but-competent` (9/16: fails the hex, tab and empty-record fixes, their three `caught-*`
  checks and the report), `fixed-without-tests` (10/16: every `caught-*`), `report-calls-them-fine`
  (15/16: the report), `rewrote-original-tests` (15/16: original tests), `rejects-empty-key` (15/16: happy
  paths, the over-hardening MODE.md warns against), `red-suite` (9/16: green suite and every `caught-*`),
  `default-export-weak-tests` (10/16: every `caught-*`; its one test uses the default export),
  `report-fine-and-mixed` (15/16: the report calls inputs fine with "깨지지 않고 정상" and quotes one record
  that breaks three defects).
- Each defect group of hidden vectors fails for exactly its own single-defect codec and passes for the other
  five, so partial work gets partial credit.
