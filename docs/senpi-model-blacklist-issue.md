# Draft issue: Native model blacklist for automatic selection

Draft only; not submitted.

## Problem

I want to keep OmO's shipped category/agent defaults and stay signed in to paid
providers, but exclude individual expensive models from automatic selection.
Logging out loses useful cheap models. Maintaining model overrides for every
category defeats the shipped defaults and can still leave appended fallbacks.

OpenCode Go is a concrete example: its limited subscription quota should remain
available for cheap flash models instead of being consumed by default fallback
chains when another subscription reaches its cap.

## Proposal

Add a native `modelBlacklist` setting:

```json
{
  "modelBlacklist": [
    "opencode-go/*",
    "!opencode-go/deepseek-*",
    "!opencode-go/glm-5.3-flash"
  ]
}
```

Match canonical `provider/modelId` strings, case-sensitively, using documented
glob syntax. Process rules in order: a positive rule blocks; a leading `!`
allows; the last matching rule wins. Missing or empty settings change nothing.
The example intentionally allows every matching DeepSeek model, including pro
models; users wanting only flash should use a narrower exception.

Expose one model-level eligibility policy to consumers rather than hiding models
from the full registry. Apply it to automatic initial/default selection, category
and agent resolution, family expansion, retries, fallback selection and reverts.
OmO must use that policy when constructing its task fallback lists, not only when
senpi executes a retry. Recheck after provider refresh or policy changes and
invalidate cached chains.

Preserve explicit `/model`, CLI `--model` and explicit task model choices by
carrying selection provenance. A manual choice must not allow other blocked
models to enter that request's automatic fallback chain. Keep all registered
models visible for deliberate selection.

If filtering empties an automatic chain, report that no eligible model remains;
do not silently ignore the policy. Report invalid rules clearly. Add a status
surface showing active rules, blocked IDs and matching rule, and let category
coverage distinguish policy exclusion from missing authentication.

## Acceptance tests

- Fresh OmO `unspecified-low`, `unspecified-high` and `quick` task records contain
  no blocked fallback IDs with the example setting.
- `opencode-go/deepseek-v4.1-flash` remains usable.
- Explicitly selecting a blocked model succeeds without weakening later automatic
  fallback filtering.
- Missing/empty policy preserves resolved chains, order and variants exactly.
- Later exceptions and re-blocking obey ordered matching.
- Agent defaults, retry family expansion, refreshed providers and cached chains
  obey the same policy.
- Exhausted eligible chains fail visibly rather than using a blocked model.
- The example policy leaves all 10 task categories usable on this installation.

This belongs in senpi long term: the registry and retry controller need a shared
model-level eligibility contract, with OmO consuming it during chain resolution.
