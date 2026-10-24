# AI SLOP REMOVAL REPORT

Historical report for the removed managed Anthropic API mod. Its implementation
paths and verification results describe the earlier feature, not current support.

## Scope and behavior lock

The committed diff against main was empty. This pass covered the recent
working-tree Anthropic/setup work: six Anthropic modules, Setup UI, console
bundle/section/state, registry, and modules-config (12 source files).
Generated dist, vendored dependencies and prose were excluded from cleanup.
Generated assets were rebuilt afterward.

Baseline: 81 relevant tests and TypeScript passed before edits.
New regressions cover explicit empty fallbacks, native stream pass-through,
current/customized login choices, malformed persisted provider metadata,
archive-link rejection, managed import idempotence, and cache markers from
the registered custom provider. Payload capture stops before network dispatch.

## Cleanup plan and results

The deletion ladder found no feature to delete or replacement dependency to
introduce. The bounded changes simplify existing code and separate responsibilities.

- `anthropic/config.ts`: nested fallback ternary → explicit conditional;
  validation and empty-list behavior preserved.
- `anthropic/native.ts`: duplicate stream property assignment → existing spread;
  factory lifetime retained because freshness equivalence was not established.
- `anthropic/login.ts`: choice conditional chain → switch; cancellation,
  prompts, defaults, secret handling and write order retained.
- `anthropic/index.ts`: duplicate persisted-provider guard → one boundary check;
  malformed data still fails.
- `anthropic/runtime.ts`: unchanged; exported option builder and stream wrapper
  are real policy/test seams.
- `anthropic/store.ts`: metadata construction → `model-metadata.ts`, with
  existing exports preserved. Persistence is 204 pure LOC; metadata is 65.
- `console/bundle.ts`: responsibility split into archive, format, redaction,
  export, import, managed-provider import and skill copying. The facade retains
  `exportSetup`/`importSetup`; extracted modules range from 17 to 154 pure LOC.
  Merge precedence, backups, dry runs, secret stripping and archive guards remain.
- `hub/tabs/setup.js`: unread import-preview state and unused parameter → nothing.
- `console/section.ts`: duplicate localhost expression → existing predicate.
- `console/state.ts`, `modules/registry.ts`, `shared/modules-config.ts`: unchanged;
  parsing, ordering and boundary behavior were not safely reducible.

No dependencies changed. No behavioral feature was removed. Eight source
modules were extracted; no source file was deleted. The original module
facades remain. Scope-wide LOC savings are not claimed: modular extraction
adds imports and explicit contracts.

## Quality gates and critical review

- Regression tests: 86 focused tests passed.
- Typecheck/build: passed; changed Anthropic and console directory diagnostics
  reported zero errors. Whitespace check passed.
- Full suite: 932 pass, 1 fail across 933 tests. The sole failure is the
  previously documented installed-engine pool API mismatch:
  `requestWithCredentialRotation is not a function`.
- Skill tests: 137 pass, zero failures.
- Lint/security scanner: N/A; none configured by the project.
- Supplementary TypeScript rule scan: seven retained baseline findings
  (I/O catch handling and two unknown metadata casts). Not reported as green.
  The Python size checker does not apply to this TypeScript scope; size was
  measured directly from inspected source.
- Desktop and 375px phone Setup were rendered and inspected. Save succeeded in
  a disposable agent directory; the phone document width was 375px.
- Safety, behavior and quality review: public signatures, error behavior,
  credentials, side effects and native model compatibility preserved.

## Cache, token, latency and stability opportunities

1. **TTL based on observed turn gaps.** Default short retention is five minutes.
   Long retention can help sessions resuming after five minutes but within one
   hour, but one-hour writes cost twice base input. It is not a universal win.
   No hit-rate or latency measurements justify changing the default.
2. **Registered-provider coverage improved.** Previously payload capture used
   only native-catalog models. The added custom-ID test now proves registration
   retains cache markers before network. No missing-header defect was found.
3. **Pricing freshness.** Persisted model rates can diverge from later catalog
   rates or proxy charges. Runtime intentionally preserves stored rates.
   Refreshing them requires a policy for user overrides, not silent cleanup.
4. **Reasoning effort.** Lower subagent effort could reduce generated tokens
   and latency, but changes quality. Existing configured effort remains.
5. **Keep native transcript optimization.** First-party models retain deferred
   tools and supported mid-conversation updates. Proxies deliberately lose
   these capabilities; enable them only when endpoint support is established.

Native cache controls use endpoint/model capabilities, not just the provider
ID. Native one-hour billing and Aside prefix reuse already exist, so another
caching layer would duplicate working machinery.

## Remaining risks / deferred

No paid API calls were made for this pass; cache-hit rate, latency and cost
improvement remain unmeasured. TTL/effort/pricing policy changes are proposals,
not implemented optimizations. The known pool failure and seven baseline rule
findings remain. No new debt markers were introduced. No credentials, user
configuration, commits or publication were changed.

Final status: ISSUES FIXED; documented baseline findings remain.
