# Custom Anthropic API provider

Historical plan: this managed API provider has been removed. Use OmO's native
provider; see `anthropic-native-provider-plan.md` for the removal acceptance plan.

## User and ideal state

The user operates OmO with omo-mods and wants a separate API-key-backed
Anthropic lane. They should not have to hand-edit several files, disclose a key
to the dashboard, or accidentally change subscription routing.

- CLI and localhost Setup create and update a named provider.
- Secrets stay in an environment variable. Configuration contains only `$NAME`.
- Existing native Anthropic model metadata and transport are reused.
- Cache retention is explicitly none, short (5m), or long (1h). Long retention
  is accepted only for the direct Anthropic endpoint because that is the native
  adapter's contract.
- Retries are bounded and owned by the native adapter: default one pre-response
  retry and zero whole-turn retries. Partial streams are never replayed by this
  extension.
- A provider-specific request timeout defaults to 300000ms. Existing OmO global
  stream-start/idle watchdogs may stop a request earlier; setup explains this.
- Standard speed is retained. Service tier defaults to standard_only, with auto
  available explicitly. No speculative beta flags or paid fast mode.
- Client fallback defaults to empty provider/model chains, suppressing inherited
  family fallbacks. Explicit fallback selectors opt in without changing other
  providers' chains. Selectors must include provider/model so family expansion
  cannot silently choose a different account or paid lane. Remove inherited
  `compat.allowedFallbackModels` for every managed model, including first-party
  endpoints: native server-side fallback otherwise bypasses client tombstones.
- Setup never overwrites an unmanaged provider or changes the default model.
- Localhost-only mutations, input errors, and model metadata are verified.

## Current gaps

Setup displays custom providers but has no provider editor. The CLI's setup
command installs omo-mods rather than configuring providers. Native models.json
supports Anthropic cache retention and dispatch, but request timeout is global.
The bundle exporter redacts keys and must carry managed policy without secrets.

## Implementation contract

New module: `src/modules/anthropic/`.

`config.ts` owns parsing and types:

```
AnthropicSetupInput {
  id?: string; baseUrl?: string; keyEnv?: string; models?: string[];
  cacheRetention?: "none" | "short" | "long";
  timeoutMs?: number; maxRetries?: number; maxRetryDelayMs?: number;
  serviceTier?: "standard_only" | "auto"; fallbacks?: string[];
}
AnthropicPolicy {
  id: string; baseUrl: string; keyEnv: string; models: string[];
  cacheRetention: "none" | "short" | "long";
  timeoutMs: number; maxRetries: number; maxRetryDelayMs: number;
  serviceTier: "standard_only" | "auto"; fallbacks: string[];
}
parseAnthropicSetup(unknown): AnthropicPolicy
```

Defaults: id `anthropic-api`, baseUrl `https://api.anthropic.com`, keyEnv
`ANTHROPIC_API_KEY`, models `["claude-opus-5-5"]`, cacheRetention `short`,
timeoutMs 300000, maxRetries 1, maxRetryDelayMs 10000,
serviceTier `standard_only`, fallbacks [].

`maxRetryDelayMs: 0` is the native adapter's explicit unlimited-server-wait
setting, not "retry immediately"; both CLI and UI must explain that trade-off.
The positive default 10000ms bounds server-directed retry delays.

`native.ts` resolves the installed host's Anthropic module (not a new package),
returns its catalog and native streamSimple, and permits test injection.
`store.ts` exports `saveAnthropicProvider(agentDir, input, catalog)` and
`readAnthropicPolicies(agentDir)` / `anthropicSetupState(agentDir)`.
The policy file is `<agentDir>/omo-mods/anthropic/providers.json`, version 1,
with `providers` keyed by ID. Save validates all files before writes, merges
unrelated fields, and refuses unmanaged collisions. models.json stores full
selected model metadata, `api: "anthropic-messages"`, `$KEY_ENV`, retention,
service_tier extraBody, and endpoint-compatible flags. Settings merges
retry.providers[id].turn.maxRetries=0 and fallbackChains[id/model]=selectors.
Set first-party `compat.supportsToolReferences` explicitly because the native
default checks the provider ID; custom IDs must not lose that optimization.
Configuration files use existing atomic-write style, private permissions, and
contain no resolved key. No actual user configuration is changed during QA.

`runtime.ts` exposes a typed policy-options helper and registration helper.
`index.ts` registers managed policies on load using the native stream with
policy timeout/retries/retention, preserving caller auth, cancellation,
payload/response hooks and transcript. Add module registry and lite profile.

`cli.ts` exports `anthropicCommand(argv, overrides?)`: setup, status, help.
Flags: --id, --base-url, --key-env, --models (comma separated), --cache,
--timeout-ms, --retries, --retry-delay-ms, --service-tier, --fallbacks.
Status/help are read-only. Output includes `/model id/model` and reload steps,
key presence only, policy and watchdog trade-offs. No raw key flag.

Setup exposes `anthropic` state (catalog model IDs/names, managed policies,
key-present booleans and effective watchdog values), and localhost-only
`anthropic-save` action. Browser sends the same input contract.

## Dependency matrix and execution

Use independent quick workers, not a team: write scopes are disjoint.

| Unit | Depends on | Blocks | Write scope |
| --- | --- | --- | --- |
| Config parser | none | Store, runtime, CLI | config.ts, config tests |
| Native host bridge | none | Store, runtime | native.ts, native tests |
| Store | Config, bridge | Console, CLI, runtime | store.ts, store tests |
| Runtime | Config, bridge, store | Integration QA | runtime.ts, index.ts, runtime tests, registry.ts, modules-config.ts |
| CLI | Config, bridge, store | Integration QA | cli.ts, CLI tests, bin/omo-mods.ts |
| Console backend | Config, bridge, store | UI QA | console/section.ts, state.ts, section tests |
| Setup UI | Contract, backend | UI QA | hub/tabs/setup.js, DESIGN.md |
| Bundle and docs | Store | Regression QA | console/bundle.ts, bundle tests, README.md |

One workflow per dependency phase; each code-changing workflow ends with a
read-only verification node. The lead inspects changes and drives actual CLI
and browser setup. No commits or merges: the user has not authorized them.

## QA checklist

- [ ] Valid default and explicit setup creates a usable native-registry model.
- [ ] Native payloads contain correct short/long/none cache markers and stream.
- [ ] Wrapper preserves auth, AbortSignal, hooks, reasoning, and model identity.
- [ ] Retry and timeout options differ from global defaults and take effect.
- [ ] No extension whole-turn or post-output replay.
- [ ] Malformed ID, endpoint credentials/query, env name, bounds, unknown model,
      unsupported long TTL, and unmanaged collision fail without changes.
- [ ] Existing models/settings/provider policies survive create and update.
- [ ] Explicit fallback tombstones override inherited family chains.
- [ ] Status and console state reveal no resolved credential.
- [ ] Setup export/import carries policy without introducing secret material.
- [ ] Actual CLI setup/status/help/error flow passes in a temporary agent dir.
- [ ] Actual localhost Setup save/update/error flow passes; remote writes fail.
- [ ] Desktop and phone screenshots show no clipping or horizontal overflow.
- [ ] Repository `npm run check` exits 0, or pre-existing failures are explained.
- [ ] One final gate reviewer approves goal, scope, code, and QA evidence.

Stop immediately after every applicable scenario passes, evidence is recorded,
the goal audit is clean, and the final result is delivered.
