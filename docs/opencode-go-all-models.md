# OpenCode Go catalog coverage

The October 24, 2026 installed native catalog contains 30 Go models:

| Native API | Models | Local SDK base URL | Upstream prefix |
| --- | ---: | --- | --- |
| `openai-completions` | 19 | `/v1` | `/inference/go/openai/v1` |
| `openai-responses` | 5 | `/openai/v1` | `/inference/go/openai/v1` |
| `anthropic-messages` | 5 | `/anthropic` | `/inference/go/anthropic` |
| `google-generative-ai` | 1 | `/google/v1beta` | `/inference/go/google/v1beta` |

Routing is based on API, not a model allowlist. A new model using one of these
APIs inherits the route automatically. The catalog test fails if an unhandled
API family appears.

Both normal `streamSimple` dispatch and raw `stream` dispatch use the gateway.
Raw calls receive the auxiliary startup budget. Native model definitions,
availability, reasoning, tools, image support, limits, and pricing are not
re-registered or replaced. Caller credentials, conversation headers, queries,
request bytes, and native success frames are forwarded.

Anthropic `message_stop`, Google candidate `finishReason`, and OpenAI completion
events terminate successfully. Responses `response.incomplete` is forwarded as
a native completion, allowing output limits to remain `length` rather than
becoming an outage. Partial streams are never replayed.

The gateway advertises API capabilities in its health response and state file.
An older live gateway without those capabilities keeps handling completions;
other APIs stay direct until the updated gateway starts. Missing or dead
gateways leave native routes available. The gateway and dispatch wrapper now
ship together in this repository.

`OMO_GO_PROXY_UPSTREAM`, when supplied, names the common Go upstream root
(normally `https://opencode.ai/inference/go`), before the protocol prefix.

## Verification

`test/proxy-go-catalog.test.ts` runs every installed model through its real
native adapter and a real local HTTP gateway in normal and raw modes: 60
successful requests, with text and nonzero usage assertions. It also covers
idle, truncated, and explicit-error streams after output for all four APIs,
and a Responses output-limit completion. Requests escaping localhost are
rejected by the fixture, and all servers and temporary directories are removed.

`test/proxy-go-routing.test.ts` verifies
dispatch and unchanged catalog/availability for all models, plus older,
missing, and dead gateways. Wire and CLI tests verify native credential
precedence, permanent throttles, terminal frames, and advertised capabilities.

This evidence establishes native transport compatibility, not provider
availability or entitlement for every account. No external inference request
is required for the catalog test. The installed Google adapter can report a
generic unfinished-stream error rather than retaining a gateway SSE error
code; the failure tests require an error outcome, not a fabricated success.

The updated gateway must be restarted and open sessions must `/reload` to
activate full-catalog routing.

## Completed checks

These are the original source-worktree results, retained as historical evidence.
The integration PR records validation against its own main baseline and head.

- Both checkouts passed TypeScript checking and generated distribution builds.
- Gateway worktree: 1,273 Bun tests passed, 1 skipped, 0 failed.
- Registered main checkout: 1,157 Bun tests passed, 1 skipped, 0 failed.
- The four native compaction/header tests also passed explicitly under Bun.
  An additional Node invocation was rejected because this test imports
  `bun:test`; Bun is its supported runner.
- The compiled gateway was started on an ephemeral local port. All four API
  routes returned HTTP 200 with their native terminal frames byte-for-byte;
  health advertised all four protocols. Both fixture servers were then closed.
- Whitespace validation passed in both checkouts. No live restart or external
  inference request was made for this update.
