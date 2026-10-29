# OpenCode Go gateway QA

This is the original implementation's evidence record. Its completions-only
scope and separate-worktree references are historical; the integrated gateway
supports all four APIs described in `opencode-go-all-models.md`.

## Captured local evidence

- Targeted gateway/regression command:
  `bun test test/proxy-go-server.test.ts test/proxy-go-lifecycle.test.ts test/proxy-go-integration.test.ts test/proxy-go-cli-e2e.test.ts test/proxy-server.test.ts test/proxy-auto.test.ts test/proxy-cli.test.ts`
  passed 52 tests across seven files with zero failures.
- `npm run typecheck` passed.
- `git diff --check` passed.
- Required `npm run check` passed against reviewed engine `2026.10.10-10`:
  typecheck, generated `dist/` build, all 1,185 Bun tests and all 149 Node skill
  tests. Its first run caught two fixture compatibility defects: an assumption
  that every host catalog has four APIs and a stale empty registry stub. The
  fixtures now assert native metadata preservation independently of catalog
  version and supply the registry method used by startup.
- Built Node CLI: provider-specific help and `status --provider opencode-go`
  returned exit 0 using an isolated, subsequently removed agent directory.
- Real source CLI process: independent Go state, request forwarding with session
  header, transient 503 recovery, streamed answer, SIGTERM shutdown, state removal.
- Native installed ModelRegistry: real `streamSimple` reached the local HTTP
  fixture with its Bearer credential and conversation header. The complete model
  catalog and available-model metadata were equal before and after registration.
  Non-completions APIs keep their native handlers.

## Failure scenarios

HTTP fixtures cover header silence, comment-only streams, stalled error bodies,
initial SSE errors, 503 recovery, 401/403/429 preservation, Retry-After, caller
credential precedence, environment/stored credentials, split UTF-8/SSE frames,
reasoning followed by an error without replay, incomplete streams, cancellation
and cancellation during backoff. All fixtures close their servers/processes and
remove their own temporary directories.

The final boundary tests first reproduced three failures: an unbounded stalled
error body, lost initial SSE provider code, and an abrupt socket close hiding an
error after reasoning. The implementation now retains the deadline until the
error body finishes, preserves the upstream code, and emits a terminal SSE error
without replaying the request. All three regressions pass.

## Scope and remaining verification

The gateway is built for the reported DeepSeek path (`openai-completions`).
Anthropic, Google and OpenAI Responses models are not automatically redirected.
No installed OmO runtime or persistent user configuration was changed, and no
release or commit was made.

LSP requests repeatedly timed out; the successful compiler runs provide the
type diagnostic check. The independent invariant review found four blockers;
the main session corrected all four and added regression tests. The final
targeted run passed 31 tests across five files, followed by the successful full
repository check above. Resolution details are in
`docs/opencode-go-gateway-review.md`.
The same independent reviewer subsequently approved closure of all four
findings without rerunning passing checks. The final approval and captured
validation output are retained under
`.omo/evidence/ulw/01a16048-7f46-7529-a722-ead705fa6870/G001-create-a-separate-opencode-go-gatewa/a1/`.
No authenticated request was sent to the external Go service. Local fault
injection proves gateway behavior, not external uptime, a provider-side root
cause, or exactly-once execution of upstream requests.
