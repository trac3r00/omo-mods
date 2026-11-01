# OpenCode Go gateway

Historical implementation plan. The integrated gateway now supports all four
native API families; `opencode-go-all-models.md` describes the current routing.
The completions-only scope and original authorization below are not current
operating instructions.

## User and ideal state

The user is an OmO operator selecting existing `opencode-go` models. Model IDs,
credentials, conversation/session headers, request bodies, and streamed output
must retain their native meaning. A local gateway should recover a transient
failure before output starts, not hide an outage or duplicate generated output.

The existing OpenGateway proxy is a price gate with a 300-second idle timeout.
Go needs an independent upstream, credential namespace, listener, and state file.
Its transport must fit inside the reported 90-second host stream-start deadline.

## Decisions

- Keep OpenGateway defaults and price gating unchanged.
- Add `omo-mods proxy ... --provider opencode-go`, listening on loopback port
  44772 by default, with separate `opencode-go-proxy` state.
- Forward local `/v1/...` to `https://opencode.ai/inference/go/openai/v1/...`.
  Allow an explicit upstream override for local QA and endpoint migrations.
- The gateway handles OpenAI-compatible Go requests only. Keep native
  Anthropic/Google endpoints and model metadata on their existing transports;
  do not rewrite or route those APIs through this `/v1` gateway.
- Preserve caller authorization, User-Agent, and `x-opencode-session`. Use the
  Go environment/stored credential only when caller authorization is absent.
- Bound each pre-output attempt to 35 seconds including header wait; use two
  attempts and short backoff. Heartbeat comments cannot reset that deadline.
- Retry transient transport failures, 500/502/503/504, or an initial SSE error
  only before a data event is forwarded. Never replay reasoning, text, or tools.
- Preserve 401/403/429 and Retry-After. Give missing-code errors stable codes.
- After output begins, propagate truncation/error as failure, never clean success.
- Cancel upstream work and pending retries when the client disconnects.
- Reuse lifecycle code with a provider selector rather than clone it.
- Route native `openai-completions` Go models through this gateway. Preserve
  native Anthropic, Google and Responses endpoints and all model metadata; a provider-wide
  base URL override would break those APIs. This follows the installed provider
  catalog and the current official endpoint table.

## Execution checklist

- [x] Inspect proxy source, startup hook, neighboring tests, and Go documentation.
- [x] Implement independent Go transport and HTTP regression fixtures.
- [x] Add provider-aware lifecycle/state/CLI and isolation tests.
- [x] Integrate Go startup/recovery without changing native model/auth metadata.
- [x] Document commands/configuration and update Unreleased changelog.
- [x] Run compiler diagnostics and required repository checks.
- [x] Complete independent invariant review and fix its four reproduced findings.
- [x] Capture real CLI/HTTP behavior and report remaining external limitations.

Three independent quick lanes own transport, lifecycle, and integration.
A dependent verification lane checks their combined result. No team is needed
because write scopes do not overlap. No commits, installation, or deployment
are authorized by this plan.

## QA scenarios

1. Normal JSON and SSE requests preserve body, model, caller/session headers,
   upstream prefix, UTF-8, usage, tool calls, and stream completion.
2. A silent upstream (before headers and after headers/comments) is retried
   within the configured budget and ends with a structured timeout if exhausted.
3. A transient 503 or initial SSE error recovers; permanent 401/403/429 retains
   its status and Retry-After without retry.
4. Errors without a provider code acquire a stable code; existing codes survive.
5. Output followed by disconnect/error is not replayed or reported as success.
6. Client cancellation closes the upstream and prevents subsequent attempts.
7. Go and OpenGateway state/start/stop operations remain independent; provider
   overrides only change the selected provider's base URL.
8. Existing proxy tests, typecheck, build, and repository checks pass or any
   pre-existing/environmental failures are reported with exact evidence.

Local fixtures can prove these gateway contracts, not external service uptime.
Primary transport reference: https://opencode.ai/docs/go/
