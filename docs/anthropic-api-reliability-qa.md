# Managed API reliability QA

Historical QA for the removed managed API mod; these results do not describe the
current native provider or establish its acceptance checks.

## Verification

Main-session focused Anthropic suite: 81 pass, zero failures, compiler exit 0.
Additional native integration regressions: 7 pass, then cancellation/history
and budget verification: 15 pass and compiler exit 0.

Final repository run: typecheck and build exit 0; 957 Bun tests pass.
The sole failure is the existing installed-engine credential-pool contract:
`rotation.requestWithCredentialRotation is not a function` in
`test/pool.integration.test.ts`. This failure predates these changes.
All 137 skill tests pass. The failing test was not weakened or skipped.

| Scenario | Observable evidence | Result |
| --- | --- | --- |
| Haiku adaptive request | Native payload captured before HTTP; adaptive thinking without manual budget | PASS |
| Haiku tier boundary | Native calculateCost at 100000 and 100001 prompt tokens | PASS |
| Explicit price overrides | Tier changes, tier removal, reordered fields, proxy and legacy costs | PASS |
| Concurrent budget | Independent IPC processes; exactly one admission at shared cap | PASS |
| Uncertain spend | Cancellation after fetch begins retains reservation; old uncertain liability remains | PASS |
| Historical spend | API history prevents dispatch; exact fingerprints avoid duplicate settled accounting | PASS |
| Native stream lifecycle | Result-only, iterator-only and repeated result; one settlement/record | PASS |
| Native retry | Injected 529 then successful SSE; two HTTP attempts, one logical record | PASS |
| Cache accounting | One-hour writes subset; denominator includes all prompt tokens | PASS |
| Metrics concurrency/privacy | Four independent processes, bounded 2000 rows, prompt/key sentinels absent | PASS |
| Corrupt configuration | Invalid cap JSON throws before HTTP | PASS |

Evidence commands were run in monitor sessions bash_92, bash_94 through
bash_100. Tests use injected HTTP responses, never billed Anthropic requests.
Sandbox ModelRuntime login driver is
`.omo/evidence/anthropic-api-sandbox-qa.ts`; final result is recorded below.

Installed native login PASS (bash_100, exit 0): Customize selected
`claude-haiku-5-5` with long caching; registration retained the documented
100000-token cost tier. Native credential lookup returned the sandbox fake
key, and models/settings/policy files did not contain it. Network was disabled.
The sandbox was removed in `finally`. Initial harness failure incorrectly
required an explicit `type: "chat"`; the native model contract permits an
omitted type, and the harness was corrected without changing provider code.

## Limits

Final gate correction (bash_102): 18 native integration/budget tests pass,
typecheck/build and whitespace exit 0. Definitive HTTP 400, 401, 403, 404,
413 and 429 rejections settle to zero rather than permanently consuming the
cap. An earlier ambiguous attempt still keeps its reservation. Successful
zero-token usage also settles. The same independent reviewer approved revision
2 with no blockers, independently running 90 focused tests with zero failures,
typecheck, whitespace and build checks.

Reservations are conservative local estimates, not an Anthropic billing
ceiling or a view of promotional credit balance. Only managed Anthropic
requests share reservations; historical recorded spend from other API
providers counts, but their in-flight calls are not reserved here.
Unknown post-dispatch failures remain reserved rather than silently releasing
potential spend. Caps and TTL/effort choices remain explicitly configured.

Ambiguous holds do not expire, and there is currently no product command to
reconcile them. Their ledger is `omo-mods/anthropic/budget.sqlite` under the
agent directory. Recover only after checking authoritative provider usage:
reconcile the affected request's actual cost rather than deleting the ledger,
which would also erase other requests and weaken the cap. Subscription
models remain available while the managed API cap blocks new requests.

With caps enabled, initial history scanning can block the event loop and
each process retains a separate budget analytics snapshot. The gate measured
about 1.8 seconds initially and 0.35 seconds subsequently on the existing
1.2 GB history. This is a known performance limitation, not a billed API
latency measurement. Estimates price the full requested output limit and
can therefore reject requests before actual spend reaches the cap.

Metrics retain the newest 2000 requests. First-output timing is unavailable
when output is not consumed through the iterator; it must not be presented
as zero. No live cache-hit or latency benchmark was performed.
No live credentials/configuration, subscription routing, commits or pushes
were changed. The prior published commit remains separate from this work.
