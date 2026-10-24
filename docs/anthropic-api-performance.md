# Anthropic API performance follow-up

Historical managed-provider report. The implementation and tests described below
were removed in favor of native providers; they are not current release evidence.
See [native setup](anthropic-api-native.md).

## Measured evidence

Read-only analysis covered 376 local session files and 10,691 historical
Anthropic assistant responses. Of 10,552 within-session, same-provider/model
inter-response gaps, 10,349 were at most five minutes (98.08%), 164 were between
five minutes and one hour (1.55%), and 39 exceeded one hour.

These are response timestamps, not exact request-start timestamps, and the
population is mostly subscription usage. They do not establish managed-API
cache expiry or latency. Existing usage aggregates show token-weighted cache
reads of 98.53% for subscription Opus 5.5 across 9,862 requests and 97.47% for
Fable 5.1 across 823 requests. This is token reuse, not a request hit rate.

## Implemented

Managed model metadata now records its catalog pricing baseline. Registration
and subsequent setup refresh first-party rates only when the persisted rates
still equal that baseline. Edited rates, proxy rates and legacy models without
provenance remain unchanged. This fixes stale catalog accounting without
silently erasing pricing overrides. Existing configurations gain provenance
only through an authorized setup save; no user configuration was changed.

Tests verify catalog refresh, proxy preservation, edited-rate preservation,
legacy preservation and preservation through metadata reconstruction.
The registered-provider cache-marker regression from the cleanup pass already
captures native payloads before network dispatch.

## Decisions

Keep short retention as the default: only 1.55% of observed inter-response gaps
fall in the window that could benefit from longer retention, and one-hour cache
writes cost more. Users can still choose long retention for intermittent work.
Keep configured effort: no controlled quality evidence supports reducing it.
Keep current retry, timeout and fallback settings; no failure/latency benchmark
justifies broadening retry work or silently switching models.

No new caching layer or automatic warm-up request was added. Native transcript
caching is already active, and warm-up would incur API usage.

## Verification and limits

84 focused tests passed; TypeScript, build and directory LSP diagnostics passed.
Full suite: 933 pass, one documented pre-existing installed-engine pool failure
across 934 tests. Whitespace checks passed.
No billed requests, credential/config writes, commits or publication were made.
No speedup, lower token usage or latency improvement is claimed: the concrete
fix improves accounting freshness. Live managed-API measurements remain absent.
