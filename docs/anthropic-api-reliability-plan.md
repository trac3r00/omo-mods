# Managed Anthropic API cost and reliability plan

Historical plan: the managed API mod has been removed. Current native provider
acceptance checks are in `anthropic-native-provider-plan.md`.

## User and ideal state

The user runs Opus 5.5, Sonnet 5.5 and Haiku 5.5 through native OmO login,
including parallel subagents sharing an agent directory. The result must:

- Offer those models with documented request capabilities and accurate
  tiered costs, because a cheap model with an invalid request is not usable.
- Preserve native auth, cache markers, streaming, hooks, cancellation and
  explicit cost overrides, because subscription and proxy behavior must not regress.
- Atomically admit estimated API spending across processes, because checking
  completed session costs alone lets simultaneous requests overspend.
- Record request timing, attempts, outcomes and cache usage without prompts,
  headers or credentials, because aggregate cache percentages hide wasted context.

Local estimates are not provider billing guarantees. Unknown interrupted
requests retain their reservation conservatively; elapsed time alone must not
erase uncertain spend. Console limits remain the authoritative external guard.
No automated subscription-to-API fallback is added.

## Evidence and gaps

The installed native catalog lacks Haiku 5.5 and has Sonnet cache reads at
$0.20/M rather than $0.10/M. Native calculateCost already supports
cost.tiers, counting uncached input plus cache reads and writes for thresholds.
The wrapper currently only applies policy options. Existing usage caps check
completed session records, not in-flight reservations. Request analytics do
not measure first output or actual HTTP attempts.

Official sources:

- https://platform.claude.com/docs/en/models/haiku-5-5/overview
- https://platform.claude.com/docs/en/models/haiku-5-5/migration-guide
- https://platform.claude.com/docs/en/about-claude/pricing
- https://platform.claude.com/docs/en/build-with-claude/prompt-caching

Haiku: claude-haiku-5-5, 1M context, 128K output, adaptive thinking;
omit sampling controls; no assistant prefill. Base rates per million:
input .10, output .50, cache read .01, five-minute write .125.
Above 100000 total prompt tokens: .50, 2.50, .05, .625.
One-hour writes are twice the applicable input price. Minimum cacheable
prefix: 512 tokens. No tool-reference support is inferred.

## Execution checklist

- [x] Catalog lane: narrow documented overlay, native compatibility gates,
      cost tiers and override provenance; prove exact threshold boundary.
- [x] Budget lane: built-in SQLite transactions shared by agent directory,
      configured daily and rolling monthly caps, admission and settlement;
      retain uncertain reservations, without inventing promotional balance.
- [x] Metrics lane: bounded local records containing only allowlisted
      identifiers, counters and timing; aggregate read/write and outcomes.
- [x] Integration lane: preserve caller hooks and stream contract, reserve
      effective serialized request before network, count HTTP attempts,
      settle from native final usage and leave uncertain failures reserved.
- [x] Verification lane: deterministic concurrent-process admission, native
      payload capture, hooks and abort behavior, request-metric redaction.
- [x] Lead: inspect all changes, diagnostics, typecheck/build/full tests,
      sandbox login/setup QA and independent final review.

Producer lanes have disjoint paths; integration depends on all three.
Verification depends on integration. Separate workflows cover implementation
and final verification. Solo orchestration with background workers is sufficient:
the lanes share published interfaces rather than overlapping edit paths.
No commits, pushes, paid requests or live credential/config changes.

## QA scenarios

1. Register all three models in a sandbox; select Haiku through native login.
   Capture request with tools, thinking and cache markers before network.
2. Calculate Haiku costs at 100000 and 100001 prompt tokens, including cached
   input and one-hour writes; preserve proxy and edited costs including tiers.
3. Two independent processes reserve against one cap at the same boundary;
   exactly one is admitted. Successful settlement replaces its reservation
   with actual cost. Ambiguous cancellation/error does not free its allowance.
4. Disabled caps leave native behavior unaffected; subscription providers
   never enter managed API accounting. Existing historical API spend remains
   counted without double-counting newly settled ledger entries.
5. Caller payload replacements are budgeted after the replacement. Custom
   fetch, hooks and signal retain their original behavior. Native retries do
   not acquire duplicate logical reservations or replay tool output.
6. Fake streamed success/error/cancellation emit numeric timing, cache tokens
   and actual HTTP-attempt counts. Secret/prompt sentinel strings are absent
   from persisted metrics. Records remain bounded.
7. Related regression tests, typecheck and build pass. Full-suite pre-existing
   failures are reported without weakening tests. Drive actual sandbox setup;
   capture observable state rather than relying on unit tests alone.

## Completion evidence

Producer checks: catalog/native/pricing 9 pass; revised budget 6 pass and
typecheck exit 0. Main-session metrics regression 3 pass, including four
independent IPC processes. The initial real-process test exposed SQLITE_BUSY;
the corrected implementation uses SQLite's bounded busy timeout.
Native one-hour writes are a subset of total writes; both reuse and write
ratios divide by all prompt tokens. Metrics language-server requests timed
out; final compiler verification remains pending.

Integration, repository checks and actual native sandbox login passed; results
and limits are in `anthropic-api-reliability-qa.md`. Independent gate review
requested a fix for confirmed request rejections retaining reservations.
The fix passed 18 native integration/budget tests and compiler/build/whitespace
checks. The same reviewer approved the delta with no blockers and independently
passed all 90 focused tests. No paid Anthropic calls or
promotional balances were verified.

## Integration findings from native source inspection

- `createRequest` invokes `onPayload` before final native sanitization.
  `retryProviderRequest` can invoke `createRequest` again, including signature
  and tool-reference recovery. Therefore the hook is not a once-per-request
  callback: admission must be idempotent for the logical request and account
  for changed payload estimates without acquiring duplicate reservations.
- Caller replacements are subsequently sanitized by the native adapter.
  Budget the final outgoing HTTP body in the fetch seam when possible; do not
  describe an earlier hook payload as the final serialized request.
- Existing usage monthly limits count local calendar days starting with
  `dayKey(now - 29 * 86400000)`, not UTC calendar months or exactly 29 elapsed days.
- Existing analytics fingerprint is
  `timestamp:provider:model:totalInputAndOutputTokens:outputTokens`.
  Exact matching can reconcile a settled native message with the session
  record. Scalar watermark subtraction cannot establish overlap.
