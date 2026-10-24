# Regular Anthropic API setup

Use the regular **Anthropic** API-key login, provider ID `anthropic`.
This is different from Claude subscription login (`anthropic-subscription`).
No separate `anthropic-api` provider or managed policy is needed.

## Multiple keys

Run `/login`, select API-key sign-in and Anthropic, and enter a key.
Repeat for each additional key. Native login appends credential slots rather
than replacing sibling API keys. List the actual IDs before pinning:

```text
/account anthropic list
/account anthropic pin login-2
/account anthropic unpin
```

The first slot is normally `default`, followed by `login-2`, and so on.
Native credential rotation handles eligible account failures before output
starts. A request-level API-key override bypasses the pool, as does explicitly
disabling credential rotation. Keep one conversation on its native affinity
slot instead of round-robin switching keys on every request.

## Cache and request efficiency

The native Anthropic transport already places cache breakpoints on reusable
tools, system instructions and conversation prefixes. Short retention is the
default; `cacheRetention: "none"` disables cache markers and `"long"` requests
one-hour retention on supported direct Anthropic models.

Use native `models.json` model overrides to opt into long retention without
replacing the catalog or adding credentials to model configuration:

```json
{
  "providers": {
    "anthropic": {
      "modelOverrides": {
        "claude-opus-5-5": {
          "cacheRetention": "long"
        }
      }
    }
  }
}
```

Long retention is not universally cheaper: one-hour cache writes cost more.
Choose it for reused prefixes and longer gaps, not as a blanket paid upgrade.
Keep tools and the reusable system prefix stable. Native cache-read and
cache-write usage counters show whether caching actually occurred; a cache
marker alone does not guarantee a hit.

Keep native thinking/effort and output limits explicit for the workload.
Supported request body fields can use native `extraBody`; do not override
messages, tools, authentication or streaming protocol fields. Do not enable
paid fast mode, hidden model fallback, or background cache-warming requests
just to claim efficiency.

## Acceptance checks

- Repeated actual `ModelRuntime.login("anthropic", "api_key", ...)` calls retain
  both fake keys in in-memory storage and leave all native models available.
- Native account pinning selects the requested key; eligible pre-output failure
  rotates to another key through the existing credential pool.
- Native request-builder tests check short/long/disabled cache markers, reusable
  prefix placement and supported request options without network calls.
- Compiler, build and repository checks pass. No live credentials or settings
  are changed by these checks; no billed request is made.

## Ownership and companion upstream work

This removal changes omo-mods only. The contract tests exercise the already
installed host with fake credentials and injected request attempts; they do not
install or patch native provider behavior. Host-version compatibility must be
checked against the QA receipt for this worktree.

Login menu, duplicate-key detection and account-naming improvements are pending
in a separate companion upstream senpi PR. They are not shipped by omo-mods and
are not claimed to be installed. The coordinator will add the companion PR link
when it is published. Existing native login/pool behavior described above does
not establish acceptance of those new enhancements.

The cache test exercises the native warm-cache request builder. That builder
does not independently mark tools or forward effort; reusable system/message
prefixes include earlier tool definitions. Normal generation options remain
owned by the native generation transport. No replacement provider, duplicate
secret store, login hook or cache wrapper is added.

See [removal scope](anthropic-native-provider-plan.md) and the local QA receipt
for verification of this target tree. No live credentials or billed requests
are used by these checks.

Reference: Anthropic prompt-caching documentation at
`https://platform.claude.com/docs/en/build-with-claude/prompt-caching`.
