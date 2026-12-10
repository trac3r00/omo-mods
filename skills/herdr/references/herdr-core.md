# herdr-core (`hc`), Herdr.app (`herdr-app`), and Doriterm

`herdr-core` (`hc`) is a separate product from the legacy `herdr` terminal multiplexer.
It runs persistent terminals and coding agents in the background and serves three
frontends over the same daemon:

| Frontend | How it connects | Terminal/agent CLI | Window/layout CLI |
|----------|-----------------|--------------------|-------------------|
| `Herdr.app` | Native macOS window over `herdr-core` | `hc` | `herdr-app` |
| `Doriterm` (`Doriterm.app` / `app.doriterm.com`) | `doriface-host` bridge via `hc connect` | `hc` | None (terminal-only via `hc`) |
| Headless / CLI `hc` | Direct Unix socket (`hc attach` / `hc run`) | `hc` | None |

Multiple frontends (`Herdr.app`, `Doriterm`, `hc attach`) can attach to the same
`herdr-core` session at once.

---

## Environment injected into `hc` terminals

Every terminal spawned by `herdr-core` (whether opened in `Herdr.app`, `Doriterm`, or
headless `hc`) receives:

- `HC_TERMINAL_ID` — this terminal's address (for example `t7`, `t4ww`). **Not** a
  `Herdr.app` pane ID (`p...`).
- `HC_TERMINAL_SOCKET` — active core Unix socket (default
  `~/.local/state/herdr-core/default/default.sock`).
- `HC_SCOPE` — scope token used for parent/child lifetime tracking.
- `TERM=xterm-256color`, `COLORTERM=truecolor`, `TERM_PROGRAM=ghostty`,
  `TERM_PROGRAM_VERSION` — `herdr-core` embeds Ghostty's VT engine, so
  `TERM_PROGRAM=ghostty` does **not** mean Ghostty.app.
- `HERDR_ENV` and `HERDR_PANE_ID` are **unset** (unless a legacy `herdr` TUI is nested
  inside the `hc` terminal, in which case legacy `herdr` is the inner host).

Optional overrides:

- `HC_SESSION` — named `herdr-core` session (use a dedicated session + scratch XDG dirs
  for tests).
- `HC_SOCKET` — explicit core socket path.
- `HC_BIN_PATH` / `HC_BIN` — override path to the `hc` / `herdr-core` binary.
- `HC_INSTALL_DIR` — overrides `~/.local/bin` for macOS bundle symlinks.
- `HERDR_APP_HOME` — selects which `Herdr.app` config/window home `herdr-app` talks to
  (default `~/.config/herdr-app`).

---

## `hc` (herdr-core) quick reference

Read the live version-exact manual with `hc --skill` and `hc <cmd> --help`.
Never run bare `hc` (opens interactive attach picker). Piped output is JSON except
`run`, `exec`, `read`, and `file read` (text); use `hc ls --table` for a plain table.

### Inspect

```sh
hc ls                              # all live terminals (not only yours); --all adds finished
hc get <t>                         # one terminal's observed state, status, foreground.cwd
hc read --lines 100 <t>            # screen + history (--lines 0: visible screen only)
hc templates                       # list ~/.config/herdr-core/templates/*.md roles
```

`<t>` is an ID (`t7`), a unique name (`review`), or `machine/t7`.

### Run programs and delegate agents

```sh
# Foreground command (streams output, returns exit code; 180s default timeout -> exit 124, keeps running)
hc run "cd app && bun test"

# Background server or slow job
hc run --bg --name web bun dev
hc wait web --output "ready" --timeout 120

# Background agent (always --bg; put the first task in run so startup doesn't drop it)
hc run --bg --name review --cwd /path/to/repo reviewer "Review src/x.ts; report via hc send $HC_TERMINAL_ID"
```

- Terminals you start are your children and end when you end unless `--outlive-parent`.
- Check `first_message.sent` when launching with a task; if `false`, `hc read <t>` and
  resolve readiness (e.g. `hc keys <t> down enter`) before sending.
- Clean up only helpers you started: `hc kill <t>; hc rm <t>`.
- Use `hc keep <t>` (or `run --keep`) to recover lost terminals in place.
- Codex must run with `--no-daemon` so its commands stay inside `hc`.

### Talk, wait, and slash-command gotcha

```sh
hc send <t> "Focus on the first bug"
hc send --wait <t> "Recheck the fix"
hc keys <t> esc
hc interrupt <t>                   # stop current turn, not the process
hc wait <t> --timeout 180          # until it stops working or exits
hc wait --children any --timeout 180
hc events                          # live event stream
```

- **Slash-command wrapping gotcha:** From inside an `hc` terminal, `hc send` wraps text
  as `<hc from="$HC_TERMINAL_ID">...</hc>`, which stops receiving programs from parsing
  leading `/commands` as slash commands. If you must send a literal `/command` (only
  with user approval, never to the user's own OmO session), unset `HC_TERMINAL_ID` for
  that call: `env -u HC_TERMINAL_ID hc send <t> "/cmd"`.
- **`blocked` status:** means a person is needed (permission/question). Read the screen
  and ask the user; do not use `hc send --force` to bypass permissions.
- **No sleep loops:** run `hc wait` inside `tool.monitor` from OmO, or one `hc wait` per
  tool call.
- **Error exit codes:** `3` not_found, `7` needs_target, `9` blocked, `10`
  status_mismatch, `11` finished, `124` run timeout (still running).

### Remote machines and files

```sh
hc machine ls
hc run --on vps "cd /srv/api && bun test"
hc exec --on vps "git status --short"
hc file read --on vps /srv/api/config.toml
hc put <t> ./artifact.txt
```

---

## `herdr-app` (Herdr.app window control)

Read `herdr-app --skill` and `herdr-app commands` for the live schema.
Use `herdr-app` **only** to inspect or arrange what the user sees in the macOS window.
Never run bare `herdr-app` (opens or raises the window).

```sh
herdr-app status                   # active space, tab, focused pane, layout, overlays, errors
herdr-app ls                       # spaces (sp...) > tabs (tb...) > panes (p...) > terminal (t...)
herdr-app commands                 # built-in command catalog (works even without open window)
herdr-app shot /tmp/herdr.png      # capture current window frame without Screen Recording permission
```

### Driving layout

```sh
herdr-app do space.new --name api --folder /path/to/api --focus false
herdr-app do tab.new --name "tests" --argv '["bun","test"]' --focus false
herdr-app do pane.split --direction right --pane p12
herdr-app do agent.focus --terminal t7
```

- Always resolve your pane ID (`p...`) from `herdr-app ls` by matching
  `.terminal == "$HC_TERMINAL_ID"`; never pass `$HC_TERMINAL_ID` where a pane ID is
  expected.
- Pass `--focus false` when creating spaces/tabs unless the user asked to switch focus.
- To opt an `hc` terminal into a `Herdr.app` space/tab:
  `hc label <t> herdr.space=<sp_id> herdr.tab=<tb_id>`.
- Window customization guide lives at `~/.config/herdr-app/AGENTS.md` (or
  `$HERDR_APP_HOME/AGENTS.md`).

---

## Doriterm compatibility (`Doriterm.app` / `doriface-host`)

Doriterm (`Doriterm.app`, bundle ID `dev.omo.doriface`, web/mobile client at
`app.doriterm.com`) is built directly on `herdr-core` (`hc`):

- **How it works:** `Doriterm.app` spawns its bundled `doriface-host` bridge
  (`/Applications/Doriterm.app/Contents/Resources/bin/doriface-host`), which connects
  to `herdr-core` via `hc connect` (default session, or `--session <name>`) and requires
  `herdr-core >= 0.1.17`.
- **Inside a Doriterm terminal:** You have `HC_TERMINAL_ID`, `HC_TERMINAL_SOCKET`, and
  `HC_SCOPE` just like any other `hc` terminal. Use **`hc`** for all terminal, agent,
  wait, file, and remote operations.
- **Do not assume `Herdr.app`:** Even if `Herdr.app` is also open on the same Mac, a
  Doriterm terminal is typically **not** listed in `herdr-app ls`. Always run
  `scripts/detect-env.sh` (which matches `$HC_TERMINAL_ID` against `herdr-app ls`) before
  calling `herdr-app do ...`.
- **`doriface-host` bridge CLI** (read-only inspection only unless the user asks):
  - `doriface-host --version` / `--help`
  - `doriface-host devices list` — paired devices
  - `doriface-host fingerprint` — host identity fingerprint
  - `doriface-host mesh status --json` — mesh membership
  - Flags: `--hc <path>`, `--session <name>`, `--listen <host:port>` (default
    `127.0.0.1:7766`), `--state-dir <dir>` (default `$DORIFACE_HOST_STATE_DIR` or
    `$XDG_STATE_HOME/doriface-host`), `--relay <url>`, `--no-relay`.

---

## Safety across `hc`, `herdr-app`, and Doriterm

- Never run bare `hc` or bare `herdr-app`.
- Never run `hc server stop` or `hc server restart`, or stop/restart `Herdr.app` or
  `doriface-host`, unless the user explicitly asks.
- Never type into, send input to, or reload the user's own OmO sessions.
- Only kill/remove `hc` terminals you created (`hc ls` shows all live terminals).
