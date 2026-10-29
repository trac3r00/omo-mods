# Go compaction session identity

Historical incident and verification record. The header hook is already part
of main and is retained by this integration. Account and model configuration
changes below describe the original incident, not required setup instructions.

## Cause

The installed native compaction generator (`speculative-summary.js`) calls
`ModelRuntime.stream` with auth, headers and payload options but no `sessionId`.
Normal turns use `streamSimple` with a session ID. The native Go provider adds
`x-opencode-session` only when that option is present. The gateway correctly
preserved the incoming headers, but compaction supplied no session header.

## Fix

The usage module now handles `before_provider_headers`, a shared hook invoked
by both normal requests and compaction's `prepareProviderRequest`. For an active
Go model, it fills a missing `x-opencode-session` from
`ctx.sessionManager.getSessionId()`. Existing headers are preserved regardless
of casing; other providers are untouched. No global or randomly generated
conversation identity is substituted.

The scoped hook and helper were applied to the registered source installation
at `/Users/cminseo/Developer/omo-mods` as well as this worktree. Existing sessions
need `/reload` before retrying `/compact`.

## Evidence

- Four tests passed: missing header, case-insensitive caller preservation,
  other-provider isolation, and the actual native compaction generator against
  a local server that rejects missing conversation headers.
- Worktree typecheck passed; installed usage module LSP reported no errors.
- An authenticated call through the running Go gateway using the actual native
  `generateSummaryMessage` and working `login-2` credential sent the intended
  session header and completed normally in 1,274 ms.
- The live probe used a small coding-task history, not private transcript
  contents. It printed no credentials and its task-owned script was removed.

## Follow-up: credential and model metadata

After the header fix, the user reported a different error: `api_key_expired`.
Native compaction resolves the top-level stored API key, unlike the earlier
probe that explicitly selected `login-2`. The local auth configuration now uses
the already-verified `login-2` key as its default and pins that account. Both
stored accounts were retained, and no key was printed.

The prior minimal model entry also replaced native capability defaults. This
was a configuration regression introduced during endpoint setup. The local
DeepSeek entry now includes its complete native capabilities: reasoning,
low/high/max effort mapping, text/image input, input limits, pricing, DeepSeek
compatibility flags, 1M context and 384K maximum output, changing only the base
URL to the local gateway.

A fresh native `getApiKeyAndHeaders` resolved `login-2` with no explicit key
override. The actual compaction generator, with restored native capabilities,
completed normally through the gateway in 1,074 ms.

The first full check found the new provider-header event missing from the
repository's declared engine contract; the event was added rather than
weakening the contract test. The final `npm run check` passed: typecheck, build,
1,189 Bun tests and 149 Node skill tests, with exit code 0 against reviewed
engine `2026.10.10-10`. Affected-session reload/retry confirmation is pending;
the real native-generator verification above is complete.
