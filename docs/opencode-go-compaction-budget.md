# Go compaction startup budget

Historical incident and verification record. Current raw-stream routing applies
the auxiliary budget to all four supported Go API families; see
`opencode-go-all-models.md`. Deployment details below are observations from the
original task, not changes made by this integration.

## Observed failure and reproduction

The reported `proxy_upstream/upstream_timeout` confirms the failing request
reached the local gateway. The old gateway used two 35-second pre-output
attempts for every request; the identified session's log interval was about
70.2 seconds. The error combined transport failure and timeout, so it does not
by itself establish a provider root cause.

The user identified session `01a1601a-4a8f-7524-9745-f611786837b6` in
`~/Developer/project-A`. Native read-only reconstruction found 74,150 context
tokens and approximately 33,983 tokens selected for summarization.

Two authenticated probes were run without modifying the session:

- Synthetic TypeScript context: 171,078 billed input tokens; first output at
  6,323 ms, completed at 6,847 ms.
- The identified session's native compaction preparation: first output at
  7,164 ms, completed at 17,157 ms, producing a 9,979-character summary.
  The summary was neither printed nor applied to the session. The probe did
  not reconstruct the live agent's full system/tool environment.

These successes indicate intermittent upstream latency rather than a request
that fails consistently. They do not prove every upstream stall will recover.

## Correction

Native compaction allows at least 120 seconds per attempt, whereas the gateway
discarded each prefill after 35 seconds. Auxiliary Go requests now have one
110-second startup window, leaving a margin inside that minimum native budget.
Their idle timeout follows the native 300-second idle budget. Native compaction
still owns its overall duration/cancellation budget.

Only loopback Go completions calls through `ModelRuntime.stream` are marked.
Normal agent turns use `streamSimple` and retain two 35-second attempts.
The gateway consumes the internal profile header and never sends it upstream.
Neither path replays after output begins.

The wrapper was applied to the registered source installation as well as this
worktree. The Go gateway must be restarted with the rebuilt CLI and the affected
session must `/reload` to load the auxiliary wrapper. OpenGateway is unchanged.

## Verification

Focused tests passed (29 tests plus typecheck). Native compaction emits the
auxiliary marker; native normal streaming does not. A slow-prefill fixture fails
under the short policy but succeeds under the auxiliary policy, and the upstream
fixture never receives the internal marker.

The full repository check passed: typecheck/build, 1,191 Bun tests and 149 Node
skill tests, exit code 0 against reviewed engine `2026.10.10-10`.
The idle Go gateway was restarted from the verified build (PID 36359).
Its health endpoint reports 35,000 ms normal startup and 110,000 ms auxiliary
startup. Both Go and the untouched OpenGateway listener returned HTTP 200.
The final replay of the identified session's compaction preparation succeeded
through the deployed gateway with the installed auxiliary wrapper: first output
at 18,517 ms, completion at 32,566 ms, an 8,290-character summary, and exit 0.
The result was not printed or applied to the user's transcript.

All task-owned probe scripts and their directory were removed after their
processes exited. The affected open session needs `/reload` to load the raw
stream wrapper, then `/compact`. Future provider availability is not guaranteed;
an upstream that remains silent past 110 seconds still returns a bounded error.
