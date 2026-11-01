# GLM streaming stall correction

Historical incident and deployment record. Automatic API-based routing now
replaces the model-specific localhost workaround below; see
`opencode-go-all-models.md`. This integration does not change live configuration
or restart the deployed gateway.

On October 24, 2026, the installed native model registry resolved
`opencode-go/glm-5.3-flash` directly to
`https://opencode.ai/inference/go/v1`. Only DeepSeek had a localhost override.
The registered extension in `/Users/cminseo/Developer/omo-mods` does not contain
the Go routing integration from this worktree.

The local GLM model entry in `~/.omo/agent/models.json` now uses
`http://127.0.0.1:44772/v1`, preserving its reasoning, vision, cost, token limits,
compatibility, and thinking-level settings explicitly. This host does not inherit
those settings for a custom model entry. The catalog size is unchanged.
Already-running sessions must reload their model configuration.

The gateway previously destroyed the downstream socket when an SSE response
stalled or ended before completion after output started. It now terminates with
a structured SSE error: `upstream_timeout`, `upstream_stream_failed`, or
`upstream_incomplete`. Failed Responses events also retain a terminal error.
Requests are never replayed after output has been forwarded.

Gateway-generated messages include their code because native streaming adapters
may discard the separate SSE error code.

## Evidence

- Both new HTTP regressions failed before the change with an unexpectedly closed
  socket: 0 passed, 2 failed.
- Typecheck and build passed. The targeted suite passed 61 tests across seven
  files, including the native GLM streaming regression.
- The built distribution was exercised through the currently installed native
  GLM adapter against a real local HTTP fixture. It returned `stopReason: error`
  and `OpenCode Go upstream request timed out after streaming began.
  (upstream_timeout)`, rather than waiting for the native five-minute watchdog.
- Test servers were closed after verification; no credential was sent to the
  external service.
- Full Bun suite: 1,193 passed, 0 failed across 124 files (1,194 tests total).
  Node skill suite: 134 passed, 1 failed, with the pro-review transport test
  unable to find its existing `@steipete/oracle@0.21.1` dependency. Its
  module-level `resolveTransportCli()` fails before that test file can run;
  this skill and its dependencies were not changed.
- Final LSP refreshes timed out; the successful TypeScript compiler run is the
  type-check evidence. Whitespace validation passed. Existing worktree edits
  were retained, and the task-owned debugging journal was removed.

## Activation

After the user approved the restart, the provider-specific CLI stopped PID 36359
and started the verified distribution on port 44772 as PID 86331 at
`2026-10-24T01:42:20.320Z`.

- Go health returned HTTP 200 with the normal 35-second and auxiliary 110-second
  startup budgets.
- A local invalid-route probe returned HTTP 404 with
  `Route not found. (not_found)` and code `not_found`, confirming the running
  process loaded the corrected error encoder without sending an upstream request.
- The untouched OpenGateway listener on port 44771 also returned HTTP 200.
- A fresh native registry resolved GLM to localhost with reasoning, image input,
  a 1,000,000-token context window, and 131,072 output tokens preserved.

Existing sessions must run `/reload` to pick up the corrected GLM endpoint.
The fix does not establish why the original external provider stopped sending
data or guarantee that a future upstream request will succeed.
