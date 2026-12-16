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

Match the target to its owner. Never send input to or reload the user's own
OmO sessions. A terminal ID and the pane displaying it are different objects.

| The user says | Actual target | Owner |
|---|---|---|
| "the agent in that terminal", "t7", "review", "the Doriterm terminal" | `herdr-core` terminal (`t...`, a unique name, or `machine/t7`) | `hc` |
| "open a tab", "split", "the Herdr window", "screenshot Herdr" | `Herdr.app` space, tab or pane (`sp...`, `tb...`, `p...`) | `herdr-app` |
| "workspace", "w1:p2", a pane inside the legacy `herdr` TUI | Legacy `herdr` object | `herdr` |
| "which Claude, Codex or OmO is running", "is the OmO host alive", "stop PID 85819" | Process table | `scripts/session_finder.py`, see [`references/session-finder.md`](references/session-finder.md) |
| "yesterday's session", "the transcript where we..." | Saved transcripts | Not this skill: `coding-agent-sessions` |

For “read the second pane” in `Herdr.app`, find the pane in `herdr-app ls`.
If it maps `p12` to `t7`, use `hc read --lines 100 t7`. `herdr pane read`
only reaches legacy panes.

Read a reference only when the task needs it:

| File | Read when |
|------|-----------|
| [`references/herdr-core.md`](references/herdr-core.md) | Full `hc`, `herdr-app` and `Doriterm` (`doriface-host`) guide, env vars, remotes, exit codes |
| [`references/cli-reference.md`](references/cli-reference.md) | Legacy `herdr` subcommands or flags not shown below |
| [`references/recipes.md`](references/recipes.md) | Legacy `herdr` worktrees, `--machine` remotes, named sessions, diagnosis |
| [`references/api.md`](references/api.md) | Legacy `herdr` socket API directly, event subscriptions, error codes |
| [`references/config.md`](references/config.md) | Editing legacy `herdr` `config.toml`, keybindings, themes |
| [`references/integrations.md`](references/integrations.md) | Legacy `herdr` agent-state integrations |
| [`references/session-finder.md`](references/session-finder.md) | Which coding agents (Claude, Codex, OmO) are running in any terminal, whether an OmO host is alive, or stopping one by PID (`scripts/session_finder.py`) |

## 1. Observe the host (always first)

Run the bundled read-only detector, resolved against this skill's directory:

```bash
bash scripts/detect-env.sh
```

It mutates nothing and prints `HOST`, `RECOMMENDED_CLI`, `SOCKET`, your own IDs
(`HC_TERMINAL_ID`, `HERDR_PANE_ID`, `HERDR_APP_PANE`, ...) and which daemons are live
(`HC_LIVE`, `HERDR_APP_LIVE`, `HERDR_LIVE`, `DORITERM_ACTIVE`):

| `HOST` | How it is detected | What to use |
|--------|--------------------|-------------|
| `herdr-app` | `HC_TERMINAL_ID` on the default session and found in `herdr-app ls` | `hc` for terminals and agents; `herdr-app` for window and layout |
| `doriterm` | `HC_TERMINAL_ID` not in `herdr-app ls` and `doriface-host`/`Doriterm` running (heuristic) | `hc` only; don't assume `herdr-app` owns this terminal |
| `hc` | `HC_TERMINAL_ID` set: headless, custom `HC_SESSION`, or another `hc` client | `hc` only |
| `herdr` | `HERDR_ENV=1` and `HERDR_PANE_ID` set | Legacy `herdr` (`--current` targets your pane) |
| `herdr-nested` | Both legacy `HERDR_ENV=1`+`HERDR_PANE_ID` and `HC_TERMINAL_ID` set | Legacy `herdr` for inner panes; `hc` reaches the outer terminal |
| `outside` | Neither `HERDR_ENV` nor `HC_TERMINAL_ID` set | Explicit IDs with whichever daemon is live (`hc`, `herdr-app`, `herdr`) |

Detection traps:

- `herdr-core` injects `HC_TERMINAL_ID`, `HC_TERMINAL_SOCKET` and `HC_SCOPE`, never
  `HERDR_ENV` or `HERDR_PANE_ID`.
- `TERM_PROGRAM=ghostty` inside `hc` comes from `herdr-core`'s bundled Ghostty VT. It
  doesn't mean Ghostty.app.
- `$HC_TERMINAL_ID` (`t7`, `t4ww`) is a terminal address, not a `Herdr.app` pane ID
  (`p...`). Take `HERDR_APP_PANE` from `detect-env.sh` or `herdr-app ls`.
- Never run bare `herdr`, bare `hc` or bare `herdr-app`: they attach a TUI, open an
  attach picker, or open and raise the window. Never probe a mutating command by
  dropping its arguments; use `<cli> <cmd> --help`, `hc --skill` or `herdr-app --skill`.

## 2. Object model

### `herdr-core` stack (`hc` / `Herdr.app` / `Doriterm`)

| Object | Example | CLI | Notes |
|--------|---------|-----|-------|
| Terminal | `t7`, `t4ww`, `review`, `vps/t7` | `hc` | Persistent process or agent; survives window close |
| Space / Tab / Pane | `sp...`, `tb...`, `p...` | `herdr-app` | Visual layout in `Herdr.app` only |
| Doriterm bridge | `doriface-host` | `hc` | Connects Doriterm to `herdr-core` (`hc >= 0.1.17`) |

- Terminals you start with `hc run` are your children and end when you end, unless
  you pass `--outlive-parent`.
- `herdr-app` only arranges the macOS window; `hc` runs, reads, messages and waits on
  terminals and agents.
- Doriterm shares `herdr-core` (default session or `--session <name>`), has no
  window CLI like `herdr-app`, and works with every `hc` command.

### Legacy `herdr` multiplexer

| Object | Example | Notes |
|--------|---------|-------|
| Workspace | `w1`, `w1J` | Directory-scoped sidebar space |
| Tab | `w1:t1` | Workspace-qualified |
| Pane | `w1:p1` | Hosts a terminal, maybe an agent |

IDs are opaque and closed IDs are never reused. Read IDs from creation responses:
`workspace create` -> `.result.workspace`, `.result.tab`, `.result.root_pane`;
`tab create` -> `.result.tab`, `.result.root_pane`; `pane split` -> `.result.pane.pane_id`.

**States (both stacks):** `idle` and `done` mean ready for input. `blocked` means an
approval or question dialog is open: read the screen and ask the user. `unknown`
doesn't prove completion.

## 3. Act

### `hc` (in `Herdr.app`, `Doriterm` and headless `hc`)

Background terminals start headless and never steal window focus:

```bash
hc ls                                           # all live terminals, not only yours
hc run --bg --name tests --cwd "$PWD" "bun test"
hc wait tests --timeout 180
hc read --lines 100 tests
hc kill tests && hc rm tests                    # clean up only what you started
```

Start an interactive agent with its first task inside `run`:

```bash
hc run --bg --name review --cwd "$PWD" reviewer "Review src/x.ts; report with hc send $HC_TERMINAL_ID"
hc get review
hc read --lines 100 review
```

Inside an `hc` terminal, `hc send` wraps text in `<hc from="$HC_TERMINAL_ID">...`, so a
literal `/slash` command needs `env -u HC_TERMINAL_ID hc send ...`, and only with
approval. [`references/herdr-core.md`](references/herdr-core.md) covers `--on` remotes,
`hc exec`, `hc file`, `hc keep` and exit codes.

### `herdr-app` (only when `HOST=herdr-app` or `HERDR_APP_LIVE=true`, and the user asked for a visible layout change)

```bash
herdr-app status
herdr-app ls                                    # find the pane ID (p...) for your terminal
herdr-app do tab.new --name "tests" --argv '["bun","test"]' --focus false
herdr-app do pane.split --direction right --pane "$HERDR_APP_PANE"   # prints {"pane":"...","terminal":"..."}
herdr-app shot /tmp/herdr.png                   # capture the window without a screen-recording prompt
```

### Legacy `herdr` (only when `HOST=herdr` or `HOST=herdr-nested`, or targeting a live `HERDR_LIVE=true` server)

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

`--source` values: `visible` (viewport), `recent` (default), `recent-unwrapped` (best
for logs), and `detection` (the bottom-buffer classifier text, for `pane read` and
`agent read`). `pane wait-output` accepts only the first three.

## 4. Wait: subscribe, don't sleep

From OmO, run blocking waits under `tool.monitor` in an `eval` cell and keep working.
Never write `sleep` loops or repeated `read` polls:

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

| Stack | `--timeout` unit | Notes |
|---|---|---|
| `hc wait` | Seconds (default 180) | Accepts `<t>`, `--output X`, `--children all\|any` |
| Legacy `herdr` | Milliseconds | `pane wait-output`, `agent wait`, `agent prompt --wait`; always pass `--timeout` |

## 5. Read back before reporting

- For a child you started with `hc run`, check `first_message.sent`. If false,
  inspect `hc read <t>` before resending. Stop at any approval dialog.
  Confirm the child state with `hc get <t>`.
- `herdr-app do ...`: confirm the new tab or pane in `herdr-app ls`, or look at
  `herdr-app shot`.
- Legacy `herdr`: confirm with `herdr pane get <pane>`, `herdr agent list`, or a
  `pane read` of the output you expected.
- A wait can match output while the job is still running. Check the final
  status and output before reporting success.

## 6. Legacy `herdr` socket API in one screen

Every legacy `herdr` CLI verb wraps one socket method (newline-delimited JSON at
`~/.config/herdr/herdr.sock`):

```json
{"id":"cli:pane:get","method":"pane.get","params":{"pane_id":"w1:p1"}}
{"id":"cli:pane:get","result":{"type":"pane_info","pane":{"pane_id":"w1:p1","agent_status":"idle"}}}
```

`herdr api schema --json` is the authority on methods; `herdr api snapshot` returns
live `{agents, panes, tabs, workspaces, layouts, focused_*}`. For `herdr-core`'s
JSON-RPC API, run `hc schema` or `hc connect`.

## 7. Boundaries

- Background work uses `--no-focus` (legacy `herdr`) or `--focus false` (`herdr-app`)
  unless the user asked to switch focus.
- Target explicit IDs (`--current` only inside legacy `herdr`). Outside any host,
  never infer targets from focus or sidebar order.
- Don't close workspaces, tabs, panes or terminals you didn't create. Never pass
  `close_group` just to get past `workspace_group_close_required`.
- Without the user's explicit say, never answer another agent's `blocked` dialog, and
  never stop or restart `herdr`, `herdr-core`, `Herdr.app` or `doriface-host`.
- After updates, check `herdr status --json`, `hc --version` and `herdr-app --version`.

## Verified environment

Checked on 2026-12-10 with read-only `--version`, `--help`, `--skill`, `status` and `ls`
on macOS arm64:

- `hc 0.1.23` (`herdr-core`, socket `~/.local/state/herdr-core/default/default.sock`)
- `herdr-app 0.1.21` (`Herdr.app`, home `~/.config/herdr-app`)
- `doriface-host 0.1.12` (`Doriterm.app` / `dev.omo.doriface`, requires `hc >= 0.1.17`)
- `herdr 0.9.5` (protocol 22, socket `~/.config/herdr/herdr.sock`)
