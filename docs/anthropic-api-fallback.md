# Subscription quota fallback

Historical documentation: this managed API bridge has been removed. The commands
below no longer apply. Use native Claude account fallback instead; see
`anthropic-native-provider-plan.md` for the removal acceptance checks.

Enable explicitly after configuring managed Anthropic API login and a usage cap:

```text
/usage api-fallback on
/usage api-fallback
/usage api-fallback off
```

The option defaults off. Enabling requires a configured daily or rolling
monthly cap. Removing both caps also disables dispatch through this bridge.
This implementation does not enable or edit the user's live configuration.

The selected model remains the subscription model. Its native account pool
tries eligible subscription accounts first. Only a terminal, explicit usage
limit or quota-exhausted error with no committed output can hand the same
transcript to the identical model ID on `anthropic-api`. The next request
tries subscription again; no permanent model switch or generic fallback
chain is written. A visible notification names the paid API handoff.

Generic 429 rate limits, outages, authentication errors, timeouts, context
errors and credit-entitlement failures do not trigger API dispatch. Neither
does the SDK's ambiguous “accounts exhausted” server-limiting response.
Stored account and environment-slot state is checked again before handoff:
any authentication, overload or disabled-account block prevents paid dispatch.
Absent subscription credentials fail closed.
The native `senpi:no-turn-retry:` marker, any content delta or tool result,
and nonempty terminal content prevent replay. Cancellation prevents handoff.

API authentication is resolved independently; subscription API keys,
headers and environment overrides are not forwarded. Caller cancellation,
payload hooks, transcript and reasoning choices remain intact. Native API
cache and shared-budget admission still run. A cap rejection is returned
without another fallback. The SDK may label that fetch-boundary rejection
“Connection error”; `/usage status` metrics expose the blocked outcome.

## Evidence

- Bridge and lifecycle regressions: 14 pass, including the actual shipped
  Claude `runFailover` implementation visiting first account, second account,
  then API. Combined bridge/native request tests: 25 pass.
- Installed `ModelRuntime.streamSimple` sandbox: PASS, same Opus ID,
  one handoff notice and zero HTTP dispatches under a zero-dollar cap.
  Driver: `.omo/evidence/anthropic-api-fallback-sandbox.ts`. Fake credentials
  and disposable agent directory only; no billed request.
- Final typecheck/build and whitespace checks passed. Full suite: 973 pass,
  one pre-existing Codex credential-rotation helper failure. No failing test
  was weakened or skipped.
- Final mixed-account guard and lifecycle regressions: 15 pass, zero failures;
  typecheck, build and whitespace checks pass after that guard.

The missing `requestWithCredentialRotation` helper belongs to an existing
Codex-specific test. Claude owns a separate native SDK failover implementation,
verified above; no live engine repair was necessary or applied.
