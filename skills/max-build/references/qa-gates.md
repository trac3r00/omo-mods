# QA gates by deliverable

Pick every row that applies to TASK's deliverable. Each listed check becomes a
C# or S# in the ledger with its evidence surface. A row that applies but cannot
run is UNKNOWN, never silently dropped.

| Deliverable | Required checks | Evidence |
| --- | --- | --- |
| Library or module | diagnostics, red-first regression, unit tests on spec values, property campaign on input boundaries | test output, counts, seed |
| Parser, codec, validator, protocol, state machine | everything above plus invalid-family rejection and shrunk regressions ([oracles.md](oracles.md)) | replay command, corpus path |
| CLI or script | run the real binary: help, success path, bad input, exit codes, stdout vs stderr | captured command output |
| HTTP or RPC API | real requests against a local instance: success, auth failure, malformed body, error shape | request/response pairs |
| UI or page | render, screenshot, look at desktop and mobile widths, exercise the changed interaction (`visual-qa`) | screenshots, observed behavior |
| Built product or release | dogfood the shipped entry points as a user would (`dft`) | journey log |
| Performance or token/cost optimization | same workload, same machine, before and after, with the denominator | metric table |
| Config, migration, install | apply on a fixture, re-apply (idempotence), roll back | fixture diff |
| Docs, skills, prompts | contract tests the repo has, links resolve, every claim traced to a source | checker output, file and line |
| Concurrency or async | exact-event synchronization, bounded deadlines, repeated runs pass every time | run count and results |

## QA scenario format

```text
S1 <name>
User: <who> wants <outcome>
Setup: <fixture, state, data>
Action: <exact steps or command>
Expected: <observable result>
Regression watched: <what previously worked and must still work>
Evidence: <file, screenshot or output that will prove it>
```

Write scenarios from the user's side, including the unhappy path and at least
one thing that must not change. A scenario that passes only because the harness
is mocked into agreement does not count.
