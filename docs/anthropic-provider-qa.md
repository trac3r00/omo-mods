# Anthropic provider QA

Historical QA for the removed managed API provider, not current native-provider
verification. See `anthropic-native-provider-plan.md` for current scope.

## Verified behavior

- Actual CLI setup/status in a disposable agent directory: exit 0.
  Explicit 1h retention, two retries, and 120000ms timeout persisted.
  Unknown `--api-key` was rejected with exit 1 without echoing its value.
- Actual localhost Setup created `anthropic-browser`, then updated its retention
  from short to long. A credential-bearing endpoint was rejected with an inline
  alert and its draft retained. No actual user configuration was modified.
- Inspected sandbox models.json, settings.json, and managed policies: only
  `$ANTHROPIC_API_KEY` was stored, existing default model/provider survived,
  whole-turn retries were zero, and fallback chains were empty tombstones.
- The installed OmO ModelRegistry resolved the custom provider to
  `anthropic-messages`, long retention, configured authentication, explicit
  tool-reference support for supported first-party models, and no inherited server-side fallback models.
- Native request capture before network verified none/short/long cache controls
  and streaming. Wrapper tests verified caller auth, cancellation, hooks,
  reasoning and context identity, with scoped retry/timeout/service-tier options.
- Configuration tests cover malformed inputs, unmanaged collisions, unknown
  models, unsupported long TTL, preservation of neighboring fields, rollback
  on write failure, and safe setup-bundle round trips.
- Localhost mutation guard rejected remote and absent-context writes.
- Desktop and phone captures were inspected. At 375px, document width was
  375px and form width was 311px: no horizontal overflow. The dashboard's
  existing dark-only appearance is unchanged.

## Commands

After gate corrections, 80 focused provider/setup tests passed, followed by
TypeScript checks and a rebuild (exit 0). LSP diagnostics timed out; the
TypeScript check supplied compiler verification. Final
`npm run check` completed typecheck and build, then ran 927 Bun tests.
Its only remaining failure was the existing pool integration test:

```
PoolAdapter against the installed engine's credential pool
native request selects a manual pin over an established session account
TypeError: rotation.requestWithCredentialRotation is not a function
```

The failure reproduced independently: 15 pass, 1 fail in
`test/pool.integration.test.ts`. It is documented for the unrepaired live
engine in `test/repair-recipes/REPORT.md:317`; neither that test nor its
implementation was changed. Skill tests were run separately because this
earlier failing Bun command prevents npm's subsequent command from executing.

## Evidence and limits

## Native login follow-up

The separate `omo-mods anthropic` CLI entry was removed in favor of native
`/login` → API key → Anthropic API. Main-session sandbox verification used
the engine directly with inherited API keys removed. Defaults prompted for a
secret and native login persisted a fake key only in sandbox auth.json.
Customize selected Haiku 4.5 and long caching; policy/models persisted those
choices, with `supportsToolReferences: false`. Native `/model
anthropic-api/claude-haiku-4-5` selected the saved model. No prompts were sent
to a model in the corrected direct-engine QA.

Follow-up focused checks passed: 78 provider/setup tests, TypeScript and rebuild.
Skill tests also passed. The new integration test exercises native ModelRuntime
login, credential persistence and stored-key precedence; it imports the runtime
module directly to avoid unrelated global TUI mocks in the full suite.
Final full-suite rerun: 927 pass, 1 fail across 928 tests. Only the pre-existing
installed-engine pool rotation failure remains.

An earlier QA launch through the `omo` wrapper unexpectedly triggered its
onboarding response and displayed $0.059 usage. That process was stopped;
this violated the intended no-billed-request constraint. Subsequent QA bypassed
the wrapper and removed inherited API keys. No user configuration or credential
file was changed.

The final gate found and corrected three regressions: generic setup import now
again applies exported settings (including retry); managed tool-reference support
uses installed native model capabilities and is disabled for third-party
endpoints; documented CLI cache values are `none|5m|1h`. Updating a third-party
provider back to the direct endpoint also restores its native capabilities.

Sandbox QA driver and screenshots are under `.omo/anthropic-setup-*`.
The goal-loop ledger records command sessions and native-registry evidence.
Original provider verification did not send a live Anthropic request; the
native-login follow-up's wrapper incident is recorded above. Real cache-hit
rates and latency were not measured. No commits, publication, user credential
changes, or runtime repairs were performed.
