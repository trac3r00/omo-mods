# Live routing follow-up

Historical incident record. Automatic dispatch routing now replaces the local
model override below while preserving native model metadata; see
`opencode-go-all-models.md`. This integration does not apply that configuration
snippet or change account preferences.

The initial listener start did not redirect the user's requests. Runtime
inspection found that OmO registers `/Users/cminseo/Developer/omo-mods`, while
the new gateway integration was implemented in this worktree. The registered
extension had no Go routing hook.

Before correction, the installed native registry resolved
`opencode-go/deepseek-v4.1-flash` to
`https://opencode.ai/inference/go/v1`. It therefore bypassed the running Go
gateway.

## Applied local configuration

Added only this provider/model entry to `/Users/cminseo/.omo/agent/models.json`:

```json
"opencode-go": {
  "models": [
    {
      "id": "deepseek-v4.1-flash",
      "baseUrl": "http://127.0.0.1:44772/v1"
    }
  ]
}
```

The native registry then resolved that model to localhost with its original
`openai-completions` API and unchanged total catalog size. Other provider
configuration was preserved. No credential or account preference was changed.
An already-open session must run `/reload` to load the corrected endpoint.

## Authenticated live evidence

Using the installed native ModelRegistry and a small TypeScript coding request:

- Native default credential: gateway returned HTTP 401 `api_key_expired` in
  268 ms. The upstream states that signing in again does not renew that key.
- Existing `login-2` account, selected only for the verification request:
  first output in 897 ms; completed normally in 1,311 ms and returned the
  requested TypeScript addition function.

Both requests used the configured localhost endpoint and native session headers.
No API key was printed or persisted by the probe. Its task-owned script was
removed after execution.

This proves a real successful request through the gateway and distinguishes the
expired default key from the working account. It does not guarantee future
upstream availability. The user confirmed running `/reload` in the affected
session after the endpoint change. Subsequent requests in that session were
not observed here; the fresh native-runtime request is the live verification.
