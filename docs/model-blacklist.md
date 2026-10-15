# Model blacklist

Keep OmO's shipped model routing while excluding individual models from category,
agent and retry/fallback catalogs. No provider logout or per-category model list is
needed.

## Configure

On an engine with the native blacklist picker adapter, open `/models` (or
`/model`), search for a model, and press **Ctrl+Alt+B** to block or allow the
highlighted row. Changes save immediately without changing the session's active
catalog. The picker keeps blocked rows visible so you can allow them again, and
shows when a restart is required. Allowing a model blocked by a wildcard adds an
exact exception; it does not remove the wildcard or allow its other models.
Older engines continue to use the commands below.
On macOS the hotkey hint uses the native label **Ctrl+Option+B** and appears
immediately after **Ctrl+F favorite**. This avoids Herdr's Ctrl+B prefix.

In OmO:

```text
/model-blacklist set ["opencode-go/*","!opencode-go/deepseek-*","!opencode-go/glm-5.3-flash"]
/model-blacklist status
```

Start a fresh OmO process to apply the saved rules. Existing sessions and retained
session runtimes keep the catalog they loaded. Interactive `/new`, resume and
fork normally create a fresh runtime and read the saved rules; shared hosts may
reuse their runtime, so restarting remains the reliable boundary. `/reload`
preserves the active policy and restores the picker without losing blocked rows;
it does not apply pending changes.

The setting lives at `<agentDir>/omo-mods/model-blacklist.json`, normally
`~/.omo/agent/omo-mods/model-blacklist.json`:

```json
{
  "models": [
    "opencode-go/*",
    "!opencode-go/deepseek-*",
    "!opencode-go/glm-5.3-flash"
  ]
}
```

Picker changes read the latest file and save it atomically with permissions
`0600`. Rules are not stored in conversation history or model favorites.
Fresh subagent runtimes read the same agent-directory file. A stale parent may
still offer an older candidate, but active exclusions are checked at provider
dispatch as well as model lookup; a restored or explicitly supplied model object
cannot bypass the blacklist.

Clear it with `/model-blacklist clear`, then start a fresh process. A missing file,
missing `models`, or `models: []` leaves the registry and routing unchanged.
Malformed configuration is reported and prevents new `task`, `workpool`, and
`workflow` calls in that session until a fresh process starts with valid settings.

The module is enabled in both full and lite profiles. `/mods modules off
model-blacklist` disables it after restarting.

## Matching

Patterns match the full, case-sensitive `provider/modelId`. Rules are evaluated in
order: a positive rule blocks, a leading `!` allows, and the last matching rule
wins. Only exceptions leave everything allowed.

The matcher is Node's POSIX `path.matchesGlob`: `*`, `?`, character classes and
brace alternatives are supported. `*` does not cross `/`; use `**` where model IDs
contain additional slashes. Include the provider separator in every rule.

For example, the list above allows **all** `deepseek-*` models, including
`deepseek-v4-pro`. For flash-only DeepSeek access, use a narrower exception:

```json
["opencode-go/*", "!opencode-go/deepseek-*flash*", "!opencode-go/glm-5.3-flash"]
```

`/model-blacklist status` shows active rules, blocked IDs with the rule responsible,
and whether saved settings differ from this process's active policy. The status
line shows the number blocked.

## Explicit selection limitation

This extension removes entries from the provider catalog. That is necessary
because OmO builds delegation chains from `getAvailable()`, while senpi expands
retry chains from `getAll()` and resolves candidates through `find()`.

Consequently, blocked models also disappear from the model picker and explicit
task-model lookup. There is no supported automatic-only eligibility hook that
preserves those manual surfaces. To select one deliberately, add an exception or
clear the policy and start a fresh process. Do not rely on a CLI model selected
before extension startup bypassing the catalog filter.

Native support should retain the full registry and distinguish explicit selection
from automatic candidates. See the [draft senpi issue](senpi-model-blacklist-issue.md).

## Implementation boundary

The module registers filtered versions of existing native providers in memory.
Their transports and authentication implementations are preserved; credentials
are not inspected or copied into settings. The filtering remains on catalog
refresh. No installed engine files are patched.

New providers registered after startup require a fresh process to join this
policy. If a `models.json` override reintroduces a blocked model above the native
catalog, status reports an error and delegation is refused rather than silently
claiming protection.

`omo doctor` currently computes coverage outside package session-start hooks.
It still checks provider/category usability, but does not by itself prove that
this extension's filtered chains are usable. Fresh delegation records are the
behavioral check.

The [implementation plan](model-blacklist-plan.md) records the feasibility gate
and QA scenarios.
