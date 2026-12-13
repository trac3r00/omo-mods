---
name: herdr
description: "Drive Herdr, hc, Herdr.app, Doriterm panes and agents; list live agent processes. Use when reading or driving them. Not for transcripts (coding-agent-sessions)."
version: 1.3.0
license: MIT
metadata:
  agentskills:
    tags: [herdr, hc, herdr-core, herdr-app, doriterm, terminal, multiplexer, panes, agents, orchestration, socket-api, cli]
---

# Herdr

Covers both Herdr terminal stacks and every frontend built on them:

- **`herdr-core` (`hc`)** — persistent terminal/agent daemon used directly via `hc`,
  under **`Herdr.app`** (window/layout driven by `herdr-app`), and under **`Doriterm`**
  (`Doriterm.app` / `doriface-host` bridge over `hc connect`).
- **Legacy `herdr`** — terminal multiplexer (**workspaces -> tabs -> panes**) with its
  own `herdr` CLI and Unix-socket JSON API.

Read a reference only when the task needs it:

| File | Read when |
|------|-----------|
| [`references/herdr-core.md`](references/herdr-core.md) | Full `hc`, `herdr-app`, and `Doriterm` (`doriface-host`) guide, env vars, gotchas |
| [`references/cli-reference.md`](references/cli-reference.md) | Legacy `herdr` subcommands or flags not shown below |
| [`references/recipes.md`](references/recipes.md) | Legacy `herdr` worktrees, `--machine` remotes, named sessions, diagnosis |
| [`references/api.md`](references/api.md) | Legacy `herdr` socket API directly, event subscriptions, error codes |
| [`references/config.md`](references/config.md) | Editing legacy `herdr` `config.toml`, keybindings, themes |
| [`references/integrations.md`](references/integrations.md) | Legacy `herdr` agent-state integrations |
| [`references/session-finder.md`](references/session-finder.md) | Which coding agents (Claude, Codex, OmO) are running in any terminal, whether an OmO host is alive, or stopping one by PID (`scripts/session_finder.py`) |

## 1. Environment gate (always first)

Run the bundled read-only detector (resolve relative to this skill's directory) before
picking a CLI:

```bash
bash scripts/detect-env.sh
```

It classifies where and how you are running without mutating anything, and prints
`HOST`, `RECOMMENDED_CLI`, `SOCKET`, your own IDs, and which daemons are live:

| `HOST` | How it is detected | What to use |
|--------|--------------------|-------------|
| `herdr-app` | `HC_TERMINAL_ID` on default session and found in `herdr-app ls` | `hc` for terminals/agents; `herdr-app` for window/layout |
| `doriterm` | `HC_TERMINAL_ID` not in `herdr-app ls` and `doriface-host`/`Doriterm` active (heuristic) | `hc` only (do not assume `herdr-app` owns this terminal) |
| `hc` | `HC_TERMINAL_ID` set, headless, custom `HC_SESSION`, or other `hc` client | `hc` only |
| `herdr` | `HERDR_ENV=1` and `HERDR_PANE_ID` set | Legacy `herdr` (`--current` targets your pane) |
| `herdr-nested` | Both legacy `HERDR_ENV=1`+`HERDR_PANE_ID` and `HC_TERMINAL_ID` set | Legacy `herdr` for inner panes; `hc` reaches outer terminal |
| `outside` | Neither `HERDR_ENV` nor `HC_TERMINAL_ID` set | Explicit IDs with whichever live daemon (`hc`, `herdr-app`, `herdr`) |

Key detection traps:
- `herdr-core` injects `HC_TERMINAL_ID`, `HC_TERMINAL_SOCKET`, and `HC_SCOPE` (never
  `HERDR_ENV` or `HERDR_PANE_ID`).
- `TERM_PROGRAM=ghostty` inside `hc` comes from `herdr-core`'s bundled Ghostty VT; it
  does **not** mean Ghostty.app.
- `$HC_TERMINAL_ID` (`t7`, `t4ww`) is a terminal address, **not** a `Herdr.app` pane ID
  (`p...`). Look up `HERDR_APP_PANE` from `detect-env.sh` or `herdr-app ls`.
- Never run bare `herdr`, bare `hc`, or bare `herdr-app` (they attach a TUI, open an
  attach picker, or open/raise the window). Never probe a mutating command by dropping
  arguments; use `<cli> <cmd> --help`, `hc --skill`, or `herdr-app --skill`.

## 2. Mental model

### `herdr-core` stack (`hc` / `Herdr.app` / `Doriterm`)

| Object | Example | CLI | Notes |
|--------|---------|-----|-------|
| Terminal | `t7`, `t4ww`, `review`, `vps/t7` | `hc` | Persistent process/agent; survives window close |
| Space / Tab / Pane | `sp...`, `tb...`, `p...` | `herdr-app` | Visual layout in `Herdr.app` only |
| Doriterm bridge | `doriface-host` | `hc` | Connects Doriterm to `herdr-core` (`hc >= 0.1.17`) |

- Terminals you start with `hc run` are your children and end when you end unless
  `--outlive-parent`.
- `herdr-app` only arranges the macOS window; `hc` runs, reads, messages, and waits on
  terminals and agents.
- Doriterm shares `herdr-core` (default session or `--session <name>`), has no
  `herdr-app`-style window CLI, and works with every `hc` command.

### Legacy `herdr` multiplexer

| Object | Example | Notes |
|--------|---------|-------|
| Workspace | `w1`, `w1J` | Directory-scoped sidebar space |
| Tab | `w1:t1` | Workspace-qualified |
| Pane | `w1:p1` | Hosts a terminal, maybe an agent |

IDs are opaque; closed IDs are never reused. Read IDs from creation responses:
`workspace create` -> `.result.workspace`, `.result.tab`, `.result.root_pane`;
`tab create` -> `.result.tab`, `.result.root_pane`; `pane split` -> `.result.pane.pane_id`.

**States (both stacks):** `idle` and `done` mean ready for input. `blocked` means an
approval or question dialog is open — read the screen and ask the user. `unknown` is not
proof of completion.

## 3. Waiting from OmO: subscribe, don't sleep

Run blocking waits under `tool.monitor` in an `eval` cell and keep working; never write
`sleep` loops or repeated `read` polls:

```js
// herdr-core (hc / Herdr.app / Doriterm)
tool.monitor({
  description: "tests in hc terminal",
  command: `hc wait tests --timeout 600 && echo HC_READY`,
  filter: "^HC_READY$",
});

// legacy herdr
tool.monitor({
  description: "tests in sibling pane",
  command: `herdr pane wait-output ${pane} --match "passed" --timeout 600000 && echo HERDR_READY`,
  filter: "^HERDR_READY$",
});
```

- `hc wait` `--timeout` is in **seconds** (default 180s). Supports `<t>`, `--output X`,
  and `--children all|any`.
- Legacy `herdr` `--timeout` is in **milliseconds** (`pane wait-output`, `agent wait`,
  `agent prompt --wait`). Always pass `--timeout`.

## 4. Recipes

### `hc` (works in `Herdr.app`, `Doriterm`, and headless `hc`)

Starts headless background terminals (never steals window focus):

```bash
hc ls                                           # inspect all live terminals
hc run --bg --name tests --cwd "$PWD" "bun test"
hc wait tests --timeout 180
hc read --lines 100 tests
hc kill tests && hc rm tests                    # clean up only what you started
```

Start an interactive agent with its first task in `run` (check `first_message.sent`):

```bash
hc run --bg --name review --cwd "$PWD" reviewer "Review src/x.ts; report with hc send $HC_TERMINAL_ID"
hc get review
hc read --lines 100 review
```

Note: inside an `hc` terminal, `hc send` wraps text in `<hc from="$HC_TERMINAL_ID">...`
so literal `/slash` commands need `env -u HC_TERMINAL_ID hc send ...` (only when
approved). See [`references/herdr-core.md`](references/herdr-core.md) for `--on`
remotes, `hc exec`, `hc file`, `hc keep`, and exit codes.

### `herdr-app` (only when `HOST=herdr-app` or `HERDR_APP_LIVE=true` and visible layout changes are asked)

```bash
herdr-app status
herdr-app ls                                    # find pane ID (p...) for your terminal
herdr-app do tab.new --name "tests" --argv '["bun","test"]' --focus false
herdr-app do pane.split --direction right --pane "$HERDR_APP_PANE"   # prints {"pane":"...","terminal":"..."}
herdr-app shot /tmp/herdr.png                   # capture window without screen-recording prompt
```

### Legacy `herdr` (only when `HOST=herdr` or `HOST=herdr-nested`, or targeting `HERDR_LIVE=true`)

```bash
herdr pane layout --pane "$HERDR_PANE_ID"       # wide -> right, tall -> down
NEW=$(herdr pane split --current --direction right --cwd "$PWD" --no-focus | jq -r '.result.pane.pane_id')
herdr pane run "$NEW" "pytest -q"               # text plus Enter, atomically
herdr pane wait-output "$NEW" --match "passed" --timeout 120000
herdr pane read "$NEW" --source recent-unwrapped --lines 120
```

Start another agent in a legacy `herdr` pane:

```bash
herdr agent start reviewer --kind codex --pane "$NEW"
herdr agent prompt reviewer "Review the staged diff; report only actionable findings." --wait --timeout 120000
herdr agent read reviewer --source recent-unwrapped --lines 120
```

`--source`: `visible` (viewport), `recent` (default), `recent-unwrapped` (best for
logs), `detection` (bottom-buffer classifier text; `pane read` only).

## 5. Legacy `herdr` socket API in one screen

Every legacy `herdr` CLI verb wraps one socket method (newline-delimited JSON at
`~/.config/herdr/herdr.sock`):

```json
{"id":"cli:pane:get","method":"pane.get","params":{"pane_id":"w1:p1"}}
{"id":"cli:pane:get","result":{"type":"pane_info","pane":{"pane_id":"w1:p1","agent_status":"idle"}}}
```

`herdr api schema --json` is the authority on methods; `herdr api snapshot` returns live
`{agents, panes, tabs, workspaces, layouts, focused_*}`. For `herdr-core`'s JSON-RPC
API, run `hc schema` or `hc connect`.

## 6. Safety

- `--no-focus` (legacy `herdr`) / `--focus false` (`herdr-app`) for background work
  unless the user asked to switch focus.
- Target with explicit IDs (`--current` only inside legacy `herdr`). Outside any host,
  never infer targets from focus or sidebar order.
- Never type into, send input to, or reload the user's own OmO sessions.
- Don't close workspaces, tabs, panes, or terminals you didn't create. Never pass
  `close_group` just to bypass `workspace_group_close_required`.
- Never answer another agent's `blocked` dialog, stop/restart `herdr`, `herdr-core`,
  `Herdr.app`, or `doriface-host` without the user's explicit say.
- Check `herdr status --json`, `hc --version`, and `herdr-app --version` after updates.

## Verified environment

Checked on 2026-12-10 with read-only `--version`, `--help`, `--skill`, `status`, and `ls`
on macOS arm64:
- `hc 0.1.23` (`herdr-core`, socket `~/.local/state/herdr-core/default/default.sock`)
- `herdr-app 0.1.21` (`Herdr.app`, home `~/.config/herdr-app`)
- `doriface-host 0.1.12` (`Doriterm.app` / `dev.omo.doriface`, requires `hc >= 0.1.17`)
- `herdr 0.9.5` (protocol 22, socket `~/.config/herdr/herdr.sock`)
