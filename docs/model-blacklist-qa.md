# Model blacklist verification, 2026-10-11

## Result

The extension is implemented and the supplied three-rule policy is saved at
`~/.omo/agent/omo-mods/model-blacklist.json`. Fresh processes exclude 24 Go models
and retain these five:

- `opencode-go/deepseek-v4-flash`
- `opencode-go/deepseek-v4-flash-vision-exp`
- `opencode-go/deepseek-v4-pro`
- `opencode-go/deepseek-v4.1-flash`
- `opencode-go/glm-5.3-flash`

The broad DeepSeek exception deliberately retains the pro model too. No routing
override or provider login was changed. No installed engine code was patched.

Full acceptance is **not green**: Go quota prevented a successful flash response,
and the installed engine causes an independently reproduced repository test
failure. These were not hidden, skipped or patched around.

## Feasibility gate

The opt-in `scripts/model-blacklist-spike.ts` removed only
`opencode-go/mimo-v2.6-pro` using native provider catalog registration.

- Fresh process: PID `92337`, parent session
  `01a12960-ae0b-7e97-b857-06337bb97c1b`.
- The target was initially in `getAll`, `getAvailable` and `find`, then absent
  from all three, including immediately before the task call.
- `deepseek-v4.1-flash` remained present.
- Real `unspecified-low` task `st_01a12960` excluded the target from
  `fallback_models`. This passed the mandatory chain-construction gate.
- The print-mode parent exited early; the child response was aborted. It was
  not counted as successful inference. Final delegations used retained RPC
  processes instead. The orphaned spike record was then cancelled through its
  owner's native `/task-kill` dialog, without another model call.

Raw snapshot:
`.qa/model-blacklist/spike-session/2026-10-11T05-12-44-299Z_01a12960-ae0b-7e97-b857-06337bb97c1b.jsonl`.
Task record: `.omo/senpi-task/tasks/st_01a12960.json`.
This installation stores task records in the project's `.omo/senpi-task`, rather
than the home-directory path suggested in the request.

## Fresh delegation records

Each row used a separate fresh OmO process, the saved example policy, a trivial
response, and no explicit task model.

| Category | Task record | Outcome | Blocked fallback IDs |
| --- | --- | --- | --- |
| unspecified-low | `.omo/senpi-task/tasks/st_01a1296f.json` | Completed, `BLACKLIST_FINAL_LOW_OK` | 0 |
| unspecified-high | `.omo/senpi-task/tasks/st_01a12970.json` | Completed, `BLACKLIST_FINAL_HIGH_OK` | 0 |
| quick | `.omo/senpi-task/tasks/st_01a12971.json` | Completed, `BLACKLIST_FINAL_QUICK_OK` | 0 |

The only remaining Go fallback in those records is the explicitly allowed
`opencode-go/deepseek-v4-pro` in unspecified-low.

Parent sessions are under `.qa/model-blacklist/{low,high,quick}-session/`.
The initial audit helper observed the registry during startup, before the package
handler finished; those initial snapshots are not post-policy evidence. The
authoritative audit below runs as a command after startup and confirms the final
catalog. The helper was corrected to observe commands/tool calls, not startup.

## Catalog, status and empty policy

The fresh active-policy audit (PID `17781`) reported:

- `blockedRemaining: []`
- All five permitted Go models listed above still available.
- Actual OmO `categoryCoverage`, fed the filtered registry: all 10 usable,
  `unusable: []`.
- `/model-blacklist status`: 24 blocked models, each with its matching rule.
- Empty-policy application preserves full-catalog and available-model order.

Evidence:
`.qa/model-blacklist/active-audit-session/2026-10-11T05-31-57-556Z_01a12972-46f4-70b3-9f5b-ffaecd029e4a.jsonl`.

The setting was temporarily cleared through the command, then a new process
(PID `19327`) audited `rules: []`. The original example was restored afterward.
All original Go models returned. Full and available catalog order matched the
baseline exactly: the comparison restores the spike's one removed ID at its
original position in the recorded pre-task list, then compares SHA-256 hashes.

| Ordered catalog | Baseline and fresh empty-policy SHA-256 |
| --- | --- |
| Full | `9ee2005282ab3424eeed4c49b9a4dbbc0196ecd6406aa01c6609a3d4ec47b190` |
| Available | `a3e12e8933fe8b0aafb2ad17881b1082e7505ae6ddf117b1ca6cc6058c790cad` |

OmO's chain resolvers therefore receive the same ordered model identities and
unchanged configuration. Tests additionally compare actual senpi retry
canonicalization before and after an empty policy, including chain order.
No extra paid delegation was used for this no-op comparison.

Evidence:
`.qa/model-blacklist/empty-audit-session/2026-10-11T05-33-40-329Z_01a12973-d869-766f-a6e4-6adebe039108.jsonl`.

## External verification limits

### DeepSeek flash quota

A fresh explicit `opencode-go/deepseek-v4.1-flash` request reached OpenCode Go,
but returned:

```text
429: {"type":"GoUsageLimitError","message":"Go usage limit exceeded"}
(retry-after-ms: 252404000)
```

It was selectable and dispatched, not blocked by the policy. A successful
response remains unverified until quota returns. No retry or broad probe was
made. CLI exit 0 was not treated as success.

Evidence:
`.qa/model-blacklist/flash-session/2026-10-11T05-28-49-124Z_01a1296f-66e4-738e-968b-787850b57a68.jsonl`.

### Installed engine and repository checks

- Baseline and final `omo doctor`: all 10 task categories usable.
- Both doctor runs exit 1 because OmO 5.1.29 expects senpi `2026.10.10-11`,
  while the installed engine is `2026.10.10-6`. Existing stale-process and
  retained-endpoint warnings also remain.
- `npm run check`: typecheck and build passed; Bun ran 995 tests, with 994
  passing and one pre-existing failure.
- Independently running only that test reproduced:
  `TypeError: rotation.requestWithCredentialRotation is not a function`
  at `test/pool.integration.test.ts:138`.
- The same missing-function failure was previously recorded in project memory;
  `test/repair-recipes/REPORT.md:317` documents the related unrepaired-engine
  qualification. No blacklist module is imported by the isolated failing test.
- The skill-test stage, which `check` could not reach after the Bun failure,
  was run separately: 137 passed, zero failed.
- Final typecheck and focused tests passed: 23 tests, 84 assertions, zero failures.
  This includes the added regression for a blocked model discovered only after
  provider startup. `git diff --check` also passed.
- There is no lint script in `package.json`.

## Decisions and boundaries

- Native catalog removal is the proven extension seam. Blocked models also
  disappear from manual picker/task lookup. An automatic-only policy preserving
  explicit selection needs native senpi support.
- Policy changes require a fresh process; no hot-reload restoration is claimed.
- The exact supplied example was enabled, including its broad DeepSeek exception.
- The spike and audit scripts are opt-in QA helpers, not package entrypoints.
- Existing Anthropic/usage edits were left in place. Source and generated
  blacklist files are local, uncommitted changes.
- No push, publish, issue, PR or message to another person was performed.

The native proposal is [drafted here](senpi-model-blacklist-issue.md).
