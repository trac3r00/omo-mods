# Herdr integration notes

Checked against the live official Herdr 0.9.1 documentation for the 0.4.1
extension package.

## Pane controls

The subagent view footer offers mouse targets for minimize and maximize.
Minimize requests three terminal rows; Herdr may clamp this to its layout
minimum. Click it again to restore the prior height. Maximize uses
`pane zoom --toggle`, which also restores the tiled view. Neither action
stops the worker. The footer stays on the last row, including empty views.
Q closes the view; Z/F retain the native zoom toggle.
When a subagent is maximized, its minus icon first restores the tiled layout.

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

Herdr has no documented pane-minimize command. Closing a running agent view
is not minimization: the automatic tiler can recreate it. Use resize instead.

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
- New agent views require at least eight outer rows each. Automatic views
  wait for space; explicit opens report insufficient space rather than
  creating an unreadable split.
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
- Minimize requests are serialized; clicks during an active resize are ignored.
  Rendering the icons adds no background CLI calls.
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

## Sources

- https://herdr.dev/docs/cli-reference/
- https://herdr.dev/docs/plugins/
- https://herdr.dev/docs/keyboard/

Fetched through the requested ultimate-browsing Tier 1 engine from the live
origin. Public documentation describes capabilities, not proof that every
integration path is exercised by this extension.
