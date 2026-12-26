# Discovering sessions

Read this when the scan misses a session, reports the wrong state, or a runner
is not listed. From this skill's directory run `python3 scripts/watcher_scan.py --json`.
Optional: `--stalled-minutes 30`, `--no-herdr`, `--no-runners`.

Exit `0` means the scan completed; unhealthy sessions are data, not a scan
failure. `2` means bad usage. Warnings in the JSON name every inventory that
could not be read; a warning is not a clean result.

Test seams (same code path, no mocks):

| Variable | Replaces |
| --- | --- |
| `WATCHER_SESSIONS_ROOT` | `Claude projects directory` |
| `WATCHER_PS_FIXTURE` | `ps` rows (`pid ppid etimes command`) |
| `WATCHER_CIM_FIXTURE` | Windows `Win32_Process` JSON, chosen by program name as on Windows |
| `WATCHER_CWD_FIXTURE` | `{pid: cwd}` from `lsof` or `/proc` |
| `WATCHER_HERDR_JSON` | `herdr agent list` output |
| `WATCHER_RUNNERS_JSON` | saved inventory |
| `WATCHER_NOW_MS` | current clock for deterministic classification |
| `WATCHER_STALLED_MINUTES` | stalled threshold (default 20) |

## Host session store

Use `claude agents --json` for active interactive and background sessions. When
needed check `--all` separately for exited jobs. `id` is the background ID for
`claude logs` and `claude stop` (only with authority); `sessionId` is the full
UUID for `claude --resume`. `working` can include waits. Read `waitingFor` and
`status` before acting. Do not parse private jobs files or auto-answer approvals.

Claude stores `projects/<project>/<sessionId>.jsonl` beneath `CLAUDE_CONFIG_DIR`
(default `~/.claude`). User and assistant records include cwd, sessionId, timestamp
and message.content (string or blocks). The scanner reads the first 64 KiB
for identity and the last 1 MiB for two separate values: `lastAt` (last
assistant text, for display) and `activityAt` (the newest event of any kind,
used for staleness). Reading both matters: a long transcript loses its header if
only the tail is read, and a tool-heavy turn can run for an hour without
assistant prose. A session with no readable event timestamp falls back to the
file modification time; treat that as weak evidence.

Use exact live IDs first. Fallback samples at most 20 newest files per candidate
directory (24-hour window), plus 40 recent transcripts overall, by modification
time. A recent unmatched transcript is not dead. After 20 minutes without an
owner it may be orphaned, after 48 hours archived. Verify before resuming.

## Host processes

Match Claude executables and Node/Bun CLI scripts, not arbitrary arguments.
Working directory resolution:

- macOS: `lsof -a -p <pids> -d cwd -Fn`, reading `p<n>` then `n<path>`.
- Linux: `readlink /proc/<pid>/cwd`.
- Windows: processes come from one `Win32_Process` query and count only when the
  program is `claude.exe`, or `node.exe`/`bun.exe` running a Claude script. The working
  directory is read from the process itself, so it needs 64-bit Python and a
  process of the same user. Run the scanner with `python`.

A live process with no readable transcript becomes `unknown` with a synthetic
`pid-<n>` id. Do not kill it to make the list clean.

## Herdr

`herdr agent list` prints the JSON envelope directly; there is no `--json`
flag. The scanner reads `result.agents[]` with `pane_id`, `agent`,
`agent_status`, `cwd`, `title`. Statuses are `working`, `blocked`, `idle`,
`done`, `unknown`. Use `HERDR_BIN_PATH` when set, then `PATH`.

Read a pane before intervening:

```sh
herdr pane read <pane> --source recent-unwrapped --lines 120
herdr agent get <pane>
```

Herdr reports agents, not Claude session ids. When several panes share one
directory the scanner marks the newest transcripts live but deliberately omits
`paneId`, because the mapping is not provable from directory alone. Correlate
with `herdr agent list` and `herdr pane read` before sending input. `herdr
session list` lists Herdr server sessions, not Claude conversations.

## Runners

No SSH by default. Supply an authorized saved snapshot via `WATCHER_RUNNERS_JSON`:
`[{"name":"worker1","up":true,"sessions":[{"id":"job","cwd":"/work","live":true,"lastAt":1792880000000}]}]`.
Treat snapshots as historical; reconcile current work with the recorded [runner job](../../orchestrations/references/runners.md).
Missing or stale inventory never means healthy. Never replay an uncertain launch.

## Safety

The scanner reads transcripts, which may contain secrets. Quote at most the
first 80 characters of a title or last reply in a report, and never copy a
credential, token, cookie, or key into a ledger, PR, or chat. If a secret
appears unexpectedly, stop reproducing it and report only its scope.
