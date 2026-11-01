# OpenCode Go gateway review

Historical review and resolution record. Current routing supports all four
native API families as described in `opencode-go-all-models.md`; references to
completions-only routing and managed fallback wrappers describe earlier stages.

**REQUEST_CHANGES at review** - 2026-10-21. The four reproduced findings below
were handed to the main session for correction. See the resolution section for
subsequent fixes and validation; this is not a second reviewer approval.

## Findings

1. **HIGH - Configured native models can change API.**
   `src/modules/usage/index.ts:51-57` registers `api: "openai-completions"`.
   The host composer also uses this field as the fallback API for existing
   `models.json` entries, not solely as a stream-handler selector
   (`.host/senpi/dist/core/provider-composer.js:185-195`).
   An in-memory probe using the actual composer and native Go catalog reproduced
   a name-only entry for `claude-haiku-5-5` changing from `anthropic-messages` to
   `openai-completions`, while retaining its original base URL. The new handler
   then routes that model through the OpenAI gateway. The integration test checks
   the uncustomized catalog and misses this case.
   **Required:** install the override without changing existing models' inferred
   APIs; cover a native non-completions model configured without an explicit API.

2. **HIGH - Successful non-SSE headers prematurely abandon retry handling.**
   `src/modules/proxy/go-server.ts:216-224` pipes the response and returns before
   any body byte arrives. A subsequent absolute timeout or transport failure
   only destroys the downstream socket; it cannot reach the attempt loop.
   A local POST fixture flushed HTTP 200 JSON headers and stalled on attempt one,
   with a valid JSON response ready for attempt two. Observed: **one** upstream
   call and client `socket hang up`, rather than recovery. Exhaustion likewise
   cannot produce the promised structured pre-output failure.
   **Required:** retain attempt ownership until the first body byte or successful
   empty completion; retry pre-output failures, never failures after output.

3. **HIGH - A stalled permanent-error body causes forbidden replay.**
   `src/modules/proxy/go-server.ts:191-194,318-325` lets error-body read failures
   enter the unconditional transport retry branch, losing the known HTTP status.
   A local fixture returned HTTP 429, `Retry-After: 17`, and an unfinished JSON
   error body. With two attempts and a 40 ms deadline, observed: **two** upstream
   calls, final HTTP **502** / `upstream_timeout`, and no Retry-After.
   The same control flow affects 401/403.
   **Required:** preserve permanent status and Retry-After once received, bound
   body collection, and terminate without retry even when that body fails.

4. **MEDIUM - SSE error conversion drops Retry-After.**
   `src/modules/proxy/go-server.ts:259-262` converts an initial SSE error to JSON
   without forwarding the response header.
   A complete HTTP 429 SSE error with `Retry-After: 17` produced one upstream
   call and retained status/code, but the downstream Retry-After was absent.
   **Required:** retain Retry-After when converting terminal SSE errors.

## Invariant assessment and evidence

The SSE commit boundary is conservative: the first forwarded data event commits
the request, including reasoning and tools. Subsequent failures do not replay.
The absolute timer survives headers/comments and error-body collection; client
close aborts the active request and cancellable backoff. These paths support
no-duplicate output, but do not cure the non-SSE/status findings above.

The native wrapper preserves request-time auth/options and leaves the default
catalog's other APIs alone; finding 1 is the configured-model exception.
Provider-specific lifecycle/state isolation has no additional blocker found.

Reviewed the plan, QA document, requested implementation files, all four
`test/proxy-go-*.test.ts` files, and host registry/composer contracts. Supplied QA
records 52 focused passes and a successful full check: typecheck/build, 1,181 Bun
tests, 149 Node tests, plus built Node CLI smoke. Those runs were not repeated.
The four findings were independently reproduced with three bounded local HTTP
fixtures and one in-memory composer probe. Fixture servers were closed; no
temporary files or external requests were used.

The host's API-inheritance behavior predates this change, but the gateway's new
registration triggers the regression in finding 1. Existing OpenGateway replay
semantics are outside this review and are not blockers here. External service
uptime and exactly-once upstream execution remain outside the proven contract.

## Main-session resolution

1. Removed the provider registration with an `api` override. A request-only
   `ModelRuntime.streamSimple` wrapper changes the dispatched base URL only for
   Go completions. It is installed beneath session fallback wrappers and does
   not compose or replace provider/model metadata. A new regression uses a
   name-only configured native non-completions model and compares the catalog.
2. Non-SSE forwarding now retains the upstream attempt through the first body
   byte or successful empty end. Pre-output exceptions return to the retry loop;
   after headers/output are committed, exceptions cannot replay. A stalled
   HTTP 200 JSON fixture recovers on the second attempt.
3. The attempt retains the received status and Retry-After. Permanent statuses
   disable retries even if body collection times out; the response keeps that
   status and supplies a structured timeout. Tests cover 401, 403 and 429.
4. SSE-to-JSON error conversion now forwards Retry-After. A 429 SSE regression
   checks status, upstream code, header, and exactly one upstream attempt.

Main-session closure: all four targeted regressions pass within a 31-test
focused run, and `npm run check` passes typecheck, build, 1,185 Bun tests and
149 Node skill tests (exit 0). No reproduced review blocker remains open.
