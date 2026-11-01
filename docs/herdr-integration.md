# Herdr integration notes

Checked against the live official Herdr 0.9.1 documentation for the 0.4.1
extension package.

## Subagent tabs

Each running subagent gets its own tab (`tab create --workspace <session's
workspace> --no-focus`), so the session's tab keeps its layout and focus stays
where it is. The tab's single pane runs the agent view; the view renames the
tab when the agent's state changes (`▶`, `✓`, `✗`). The roster in the agent
column brings a tab forward with `tab focus`; the view's `← OmO` target (or
`o`) focuses the session's tab, found through `pane get` on the owner pane.
A finished agent's tab is closed with `tab close` on the next sync (every
three seconds); a tab the person reopened for a finished agent stays until
closed. Slots written by earlier versions carry no tab id and close as panes.

## Background job tabs

OmO broadcasts its background work on its extension event bus: the terminal
builtin's `terminal_monitor_state` (every live monitor with its command, filter,
deadline and fire count) and `terminal_monitor_ended` (how a monitor ended), and
`wake_source_state` snapshots per source (`terminal-background-sessions`,
`senpi-codemode` for detached eval cells, `omo-dag`). The dashboard module
follows these from load on and writes the session's jobs to
`<dataDir>/dashboard/jobs/<owner pane>.json`; the roster lists them under the
agents. Live monitors and background commands take a slot like a running
subagent (slot key `job:<kind>:<id>`), and their tab closes on the next sync
after the job ends. The job view reads what OmO injected into the session log:
`senpi-monitor:notification` custom messages (`Monitor event(<description>):
<line>`, monitors named in `details.monitors`) and `senpi-terminal:notification`
completions with the final output.

## Teardown

A quit (`session_shutdown` with reason `quit`) closes the session's panes, agent
and job tabs, and the timer and activity panes. Reload, new, resume and fork keep
them. A killed or crashed OmO runs no shutdown code, so every view started with
`--owner` also watches the owner pointer: when its pid has been dead for 5 s (and
no resumed session rewrote the pointer), the view closes its own pane with
`pane close`; a tab goes with its last pane.

## Quota pane pointer

Every mouse control below is opt-in (`/dashboard mouse on`, stored as `mouse`
in the dashboard config). Any mouse reporting mode makes Herdr pass wheel and
drag to the pane's app instead of scrolling its scrollback or selecting text,
so by default no pane and no chat widget requests one. Watch panes re-read the
setting about once a second and switch their modes on or off in place; the
main-chat widget remounts with or without its capture lease when the command
runs.

With it on, the Quota pane asks for pointer motion (`?1003h`) as well as clicks. Hovering
a provider line with several accounts shows each account's overall usage below
it; clicking keeps it open until clicked again. Terminals without motion
reporting (common over mobile SSH) still get the click.

The main chat has native mouse controls below its editor: the square toggles
maximize/restore, and minus restores the tiled layout. The same actions are
available as `/dashboard maximize` and `/dashboard restore`. When zoom hides
the dashboard, OmO's built-in footer returns; the main-chat control row adds
todo progress and the number of running agents. Restoring the layout returns
the footer to its configured dashboard placement without recreating panes.
Automatic pane creation and dashboard resizing pause while a pane is zoomed.

Zoom state is checked through Herdr's local socket every 500 ms with at most
one request in flight. Without a socket, CLI checks run every three seconds.
Native mouse capture is released when the widget is disposed during reload.


## Responsive sizing contract

Sizing uses `pane.layout.area` in terminal cells, after Herdr's sidebar and
tab bar, not physical monitor pixels. Font size, terminal zoom, and window
size therefore affect the same measured input.

- Below 128 columns or 36 rows, the main chat automatically gets focus mode
  and its native HUD. Existing dashboard panes remain alive and hidden.
  A single-pane compact start does not create dashboard splits.
- Returning above both thresholds restores only automatic focus mode.
  A manual maximize stays maximized; a manual restore in a compact window
  is not immediately reversed. The next transition out of compact mode
  resets that override.
- Normal auto sizing targets 30% of available columns for the agent column
  (40-110 columns), and 18% of rows for the bottom strip (8-18 rows).
  Herdr's 10% minimum split share takes precedence at very large sizes.
- Both auto and configured sizes reserve 82 outer columns and 26 outer rows
  for chat, including two border cells on each axis. Startup measures the
  same geometry instead of first allocating a fixed 100-column sidebar.
- Every view receives the parent's agent-directory argument explicitly, so
  custom profiles read the right owner, config, HUD, and session files and
  can resize instead of waiting on another profile's data.
- Native split-ratio rounding can differ by one cell. The existing sizing
  loop corrects larger differences and respects manual border drags until
  the viewport or size setting changes. It is throttled to three seconds.
- Agent views open in their own tabs, so they need no room in the session's
  tab and open in focus mode and compact windows too.
- Pane output is clipped to actual terminal-cell width, leaving the last
  column unused to prevent autowrap. CJK, combining marks, emoji, and ANSI
  color sequences are measured as display cells, not string length.

Auto-size examples (available Herdr area, not the whole terminal):

| Area | Mode | Agent columns | Strip rows |
| --- | --- | ---: | ---: |
| 80 x 24 | Focus | Hidden | Hidden |
| 100 x 30 | Focus | Hidden | Hidden |
| 128 x 36 | Tiled | 40 | 8 |
| 160 x 48 | Tiled | 48 | 9 |
| 322 x 85 | Tiled | 97 | 15 |
| 500 x 200 | Tiled | 110 | 20 (Herdr minimum) |

The category/turn/cost line belongs to the native `omo-task` widget, separate
from the footer. While dashboard subagents are enabled, a reversible router
on the shared extension UI suppresses only that widget's writes. It does not
race the native 250 ms timer or hide unrelated widgets. Disabling dashboard
subagents or unloading restores the latest native task widget.

## Efficiency and capability audit

- Pane commands target explicit IDs, not whichever pane has focus.
- The runner honors Herdr's injected `HERDR_BIN_PATH` before PATH lookup,
  avoiding another installed binary or a missing PATH entry.
- Existing screen rendering suppresses unchanged frames, title updates occur
  only on change, and owner/slot/config reads are throttled.
- Herdr exposes pane move/swap/resize/zoom, layout export/apply, agent state,
  notifications, worktrees, plugins, and event subscriptions. OmO can use
  these through its bundled Herdr skill; this change does not add automatic
  move, swap, or plugin actions.
- Event subscriptions are a candidate replacement for repeated CLI state
  polling. That requires reconnect and event-loss handling and is not part of
  this pane-control change. No CPU or latency improvement is claimed without
  measurement.
- Popups are session resources, not ordinary panes: they have no pane ID and
  cannot replace the existing tiled agent views without a lifecycle change.

## Herdr.app (herdr-core)

Herdr.app (macOS, 0.1.7) is a window over herdr-core (`hc`, 0.1.13), a different
program from terminal herdr 0.9.x. A pane process there gets `HC_TERMINAL_ID`
(plus `HC_SCOPE`, `HC_TERMINAL_SOCKET`) instead of `HERDR_ENV`/`HERDR_PANE_ID`.
`src/shared/herdr-core.ts` detects the host: terminal herdr when
`HERDR_ENV=1` and `HERDR_PANE_ID` are set (it wins if both are), Herdr.app when
`HC_TERMINAL_ID` is set, otherwise none.

| Legacy herdr call | Under Herdr.app |
| --- | --- |
| `pane split` beside the owner pane | `herdr-app do pane.split`, then focus restored |
| pane ids `w1:p1` | hc terminal addresses (`t7`) |
| `pane close` at quit | terminal closed at quit |
| `agent list` | `hc ls` + `herdr-app ls` (agents = terminals that report a status) |
| `agent focus` | `herdr-app do agent.focus` |
| `agent prompt` / `pane run` | `hc send` |
| `agent send-keys esc` | `hc interrupt` |
| `pane.report_agent` | OSC 7501 (`ESC]7501;state=working:app=pi:msg=...BEL`) |
| workspace rename | renames the session's Herdr.app space |
| `worktree create` (`/parallel`) | `git worktree add` into `<repo>-worktrees/<slug>`, opened as a new space |
| `notification show` | macOS notification |

Status states are working, blocked (kind question or permission) and idle,
under app name `pi`, so the agents list, badges and `hc wait` see OmO. The
status is cleared (`state=clear`) when OmO quits, so the shell left behind is
no longer listed as an agent.

Limits:

- herdr-app splits evenly and has no cell-based resize. omo-mods reads the tab's
  pane tree (`doc.get herdr-app` over `hc connect`) and sets each split's share
  as weights with `layout.resize`, the same field a drag writes. A split gives
  the new pane the requested share, and auto-size (`pane size`) moves the
  nearest split along the axis. Sizes apply when the window next draws that tab.
- `zoom on|off` isn't honoured; the toggle works.
- The freeze watchdog (`/herdr freeze`, `omo-mods herdr recover|watch`) only
  covers terminal herdr's client. `/herdr doctor` and `omo-mods herdr doctor`
  report herdr-core health instead.

Binaries: `HC_BIN_PATH`, else `hc`/`herdr-core` on PATH, else
`~/.local/bin/herdr-core`; `HERDR_APP_BIN_PATH`, else `herdr-app` on PATH,
else `~/.local/bin/herdr-app`. `HERDR_BIN_PATH` still selects terminal herdr.

## Sources

- https://herdr.dev/docs/cli-reference/
- https://herdr.dev/docs/plugins/
- https://herdr.dev/docs/keyboard/

Fetched through the requested ultimate-browsing Tier 1 engine from the live
origin. Public documentation describes capabilities, not proof that every
integration path is exercised by this extension.
