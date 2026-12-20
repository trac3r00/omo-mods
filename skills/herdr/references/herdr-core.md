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
hc read --lines 0 <t>              # visible only; history may scroll the app
hc ls --label herdr.space=sp2      # filter labeled terminals, not a layout inventory
hc templates                       # list ~/.config/herdr-core/templates/*.md roles
```

`<t>` is an ID (`t7`), a unique name (`review`), or `machine/t7`.

### Run programs and delegate agents

```sh
# Foreground command (streams output, returns exit code; 180s default timeout -> exit 124, keeps running)
hc run "cd app && bun test"

# Background server or slow job
hc run --bg --no-notify --name web bun dev
hc wait web --output "ready" --timeout 120

# Background agent (always --bg; put the first task in run so startup doesn't drop it)
hc run --bg --no-notify --name review --cwd /path/to/repo reviewer "Review src/x.ts; leave findings here"
```

- Terminals you start are your children and end when you end unless `--outlive-parent`.
- Check `first_message.sent` when launching with a task; if `false`, `hc read <t>` and
  inspect the reason. Never answer a dialog or retry on uncertain delivery.
- `hc ls --all` includes finished terminals. Remove only your finished helper
  by ID (`hc rm <t>`); killing a running program is a separate destructive action.
- `hc keep <t>` (or `run --keep`) can recover to a shell instead of the agent;
  verify the program before any further interaction.
- Codex must run with `--no-daemon` so its commands stay inside `hc`.

### Talk and wait (only authorized helpers)

```sh
hc send --if idle --wait --timeout 180 <t> "Recheck the fix"
hc keys <t> esc
hc interrupt <t>                   # stop current turn, not the process
hc wait <t> --timeout 180          # until it stops working or exits
hc wait --children any --timeout 180
hc events                          # live event stream
```

- `hc send` pastes and presses Enter. With notes enabled, sends from a core
  terminal may have `<hc from="…">` tags. Don't rely on slash commands or
  change caller identity to defeat wrapping. Draft protection may delay delivery.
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
hc exec --on vps --cwd /srv/api pwd
hc file read --on vps --offset 1 --limit 20 /srv/api/README.md
hc put vps/t7 ./artifact.txt
```

`exec` takes argv, not a shell string. Its timeout ends the process tree
(60 s default, 600 max); `run` can remain alive after timeout. `--on` defaults
to the remote home. Preserve `machine/t…` when following up; don't fall back
to a local ID on failure. Remote calls need authorization and connectivity.

`put` copies a local file beside the terminal on its machine and prints the
destination path. Confirm the recipient and review contents before transferring.
Use the returned path, not the sender's path. A file copy doesn't submit a
message or resume a conversation. `file write` and `file edit` modify files;
neither is a discovery probe.

---

## `herdr-app` (Herdr.app window control)

Read `herdr-app --skill` and `herdr-app commands` for the live schema.
Use `herdr-app` **only** to inspect or arrange what the user sees in the macOS window.
Never run bare `herdr-app` (opens or raises the window).

```sh
herdr-app status                   # active space, tab, focused pane, layout, overlays, errors
herdr-app ls                       # spaces (sp...) > tabs (tb...) > panes (p...) > terminal (t...)
herdr-app commands                 # built-in command catalog (works even without open window)
herdr-app shot "$private_png"      # only if requested; use a fresh private path
```

### Driving layout

```sh
herdr-app do space.new --name api --folder /path/to/api --focus false
herdr-app do tab.new --space sp2 --folder "$PWD" --name tests --argv '["bun","test"]' --focus false
herdr-app do pane.split --direction right --pane p12
herdr-app do agent.focus --terminal t7
```

For a known terminal in the same core session, list **all** matching views:

```sh
herdr-app ls | jq --arg t "${HC_TERMINAL_ID:?}" '
  .spaces[] as $s | $s.tabs[] as $b | $b.terminals[]?
  | select(.terminal == $t) | [$s.id, $b.id, .pane, .terminal]'
```

No match is not a dead process. Check `hc get` in the right session; don't
create another terminal. Multiple matches need a space/tab discriminator.
For the reverse lookup select `.pane == $p` with `--arg p p12` instead.

| Requested effect | Arguments after `herdr-app do` | Constraint |
|---|---|---|
| Split | `pane.split --pane p12 --direction down` | right/down; new terminal or mod, not a second view of t7 |
| Move divider | `pane.resize --pane p12 --direction left --px 40` | px, not legacy `--amount` |
| Trade positions | `pane.swap --pane p12 --target p14` | same tab; use target **or** direction |
| Zoom or focus | `pane.zoom --pane p12` / `pane.focus --pane p12` | zoom toggles; check status before repeating |
| Show existing work | `terminal.peek --terminal t7` / `agent.focus --terminal t7` | overlay vs switching to an agent |
| Hide without stopping | `tab.settle --id tb3` | `tab.unsettle --id tb3` restores listing |

`terminal.park` removes the pane and disables keep while leaving the process
running. `pane.close` and `tab.close` **end** terminals. Never substitute one
for another. Recheck `ls` and `status` after each requested change.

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
  matching ID can belong to a different session. A running bridge is only
  a hint, not evidence of which client is viewing a terminal.
- **`doriface-host` bridge CLI** (read-only inspection only unless the user asks):
  - `doriface-host --version` / `--help`
  - `doriface-host devices list` — paired devices
  - `doriface-host fingerprint` — host identity fingerprint
  - `doriface-host mesh status --json` — mesh membership
  - Flags: `--hc <path>`, `--session <name>`, `--listen <host:port>` (default
    `127.0.0.1:7766`), `--state-dir <dir>` (default `$DORIFACE_HOST_STATE_DIR` or
    `$XDG_STATE_HOME/doriface-host`), `--relay <url>`, `--no-relay`.

Device and mesh queries are live, not offline discovery. Keep identifiers private.
Never print tokens, share pairing links, or expose a plaintext listener.
Pair/join/connect, revoke/leave, installing hc and starting a relay are not probes.

---

## Safety across `hc`, `herdr-app`, and Doriterm

- Never run bare `hc` or bare `herdr-app`.
- Never run `hc server stop` or `hc server restart`, or stop/restart `Herdr.app` or
  `doriface-host`, unless the user explicitly asks.
- Never type into, send input to, or reload the user's own OmO sessions.
- Only kill/remove `hc` terminals you created (`hc ls` shows all live terminals).
