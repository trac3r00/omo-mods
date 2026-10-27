# OpenCode Go gateway routing

The registered extension now routes all four installed Go API families through
a live gateway that advertises their support:

- OpenAI Completions: local `/v1`.
- OpenAI Responses: local `/openai/v1`.
- Anthropic Messages: local `/anthropic`.
- Google Generative AI: local `/google/v1beta`.

The October 24, 2026 native catalog has 30 models. Routes are selected by API,
not by model identifier. Native catalog definitions and availability remain
unchanged, including reasoning, vision, limits, and pricing. Both normal turns
and raw compaction streams are routed; raw requests use the auxiliary timeout
profile. Other providers are unaffected.

The gateway implementation and native SDK catalog integration tests live in
`/Users/cminseo/.herdr/worktrees/omo-mods/omo-omo-session-xjczl`. Its companion
`docs/opencode-go-all-models.md` describes protocol and fixture coverage.
The main checkout's `test/proxy-go-routing.test.ts` checks every installed Go
model and the older/missing/dead-gateway cases.

An old gateway without capability information continues serving completions.
Other APIs remain native until an updated gateway publishes its capabilities.
Restart the updated gateway and run `/reload` in open sessions to activate
full-catalog protection. No additional model overrides or exclusions are needed.

Local native-SDK tests establish transport compatibility, not external service
availability or account entitlement. Google's installed SDK can reduce a
post-start SSE failure to a generic unfinished-stream error; it must still
report failure rather than a successful partial answer.

Both checkouts passed typecheck and distribution builds. The main Bun suite
passed 1,157 tests with 1 skipped and 0 failures; the gateway suite passed
1,273 tests with 1 skipped and 0 failures. All four native compaction/header
tests passed under Bun, and local HTTP verification of the compiled gateway
passed for all four protocol routes. This update has not restarted the live
gateway.
