# omo-extension

Add-ons that make [OmO](https://github.com/code-yeongyu/oh-my-openagent) more powerful and more fun. It is one package with independent modules, and they all share one dashboard.

```sh
omo install ./path/to/omo-extension
```

Then, inside OmO:

| Command | What it does |
| --- | --- |
| `/ext [tab]` | Opens the dashboard in your browser (tabs: chat, usage, skills, activity); `/ext health` lists engine checks and background errors; `/ext remote on\|off\|pair\|devices` opens it to your phone over Tailscale |
| `/usage` | Quota and routing overlay in the terminal; `/usage web`, `refresh`, `pin <account>`, `priority a,b,c`, `paid never\|last-resort`, `steering on\|off`, `cap daily\|monthly <usd>\|off`, `snapshot`, `errors` |
| `/notify` | Phone push through ntfy or Pushover, plus shell hooks per event; `/notify ntfy <topic>`, `pushover <user> <token>`, `events <list>`, `hook <event> <command>`, `test` |
| `/watchdog` | Warns (or stops and continues) when a turn makes no progress; `/watchdog 10m notify`, `/watchdog 15m retry`, `/watchdog off` |
| `/backlog` | Tasks that start by themselves as `/parallel` agents when subscription quota would reset unused; `/backlog add [--model p/m] <task>`, `run <n>`, `remove <n>`, `auto on\|off [min%]` |
| `/parallel <task>` | Starts an OmO agent on its own branch in a new git worktree and Herdr workspace; `/parallel list`, `review <n>`, `feedback <n> <msg>`, `merge <n>`, `discard <n>` |
| `/herdr` | Herdr window health; `/herdr doctor` checks the window now, `/herdr freeze recover\|notify\|off` sets the freeze watchdog |
| `/skills` | Browse, edit, disable, delete and restore skills; `/skills import <owner/repo \| github url \| https://…/SKILL.md \| path>`, `/skills new <name>` |
| `/activity` | Opens a live Herdr pane with your background tasks and sibling agents; `/activity close`, `/activity auto on\|off` |
| `/pause` | Stops the current turn and holds automatic follow-ups (goal/loop continuations). `/pause` again, or just typing, continues where it left off |
| `/timer 25m` | Stops OmO when the time is up (`/timer 2h pause` pauses instead). Accepts `90s`, `25m`, `1h30m`, `2d`, `1w`; a bare number means minutes. A live countdown opens in a Herdr pane; `/timer off` cancels |

Outside OmO: `omo-extension web`, `omo-extension usage [json]`, `omo-extension usage snapshot [--write <path>]`, `omo-extension activity --watch`, `omo-extension timer --watch`, `omo-extension herdr doctor|recover|watch`.

Most of it runs by itself:

- quota polling and account routing;
- the status line;
- installing the bundled skills;
- the activity pane opening when your session starts background work;
- Herdr notifications on an account switch, a server-error pause or a finished timer;
- an engine check on every start, so an OmO update can only switch off the one feature it broke;
- pausing on low battery and continuing after the laptop wakes;

The commands are there for when you want to steer.

## Modules

### Runtime repairs: temporary Claude and Codex fixes

`omo-extension repair status` checks whether an installed engine matches a
reviewed repair recipe. Startup checks are read-only. Applying a repair is an
explicit offline operation: stop processes using that installation, run
`omo-extension repair apply`, then start fresh OmO processes.

The recipes restore Claude same-name re-login persistence and Codex
quota/account routing across main and internal requests. They do not renew
revoked tokens or change credentials and routing settings. Unknown engines or
unexpected file contents are refused rather than patched optimistically.
Reviewed upstream-fixed engines and already-patched files are no-ops.

See [runtime repairs](docs/runtime-repairs.md) for the maintenance-window
requirement, recovery/revert commands, scope, and upstream retirement policy.

### chat: OmO in your browser and on your phone

`/ext chat` opens a chat with OmO in the dashboard. It isn't a separate app: chats run on OmO's own shared session host (the one `omo host` manages), through the engine's own client. So they are real OmO sessions with your extensions, skills, models and settings, saved where every other session is, and they keep running when you close the page.

- **Sessions:** every saved session, newest first, searchable. Pick one to continue it, or start a new chat in a folder.
- **Live output:** the moment you send, a live line shows what OmO is doing (Sending, Thinking, Running a tool, Writing) with the elapsed time. Replies stream in with thinking folded into "Thought for 12s" and tool calls grouped under "Ran 5 tools". OmO's one-line plan ("I read this as …") is shown as a quiet note above the answer, not as part of it. Headings, lists, tables, code and links render. Send while OmO works to steer it; the square **Stop** button interrupts, even before the first word arrives.
- **Palettes:** `/` lists OmO's commands, including every extension's, and `$` lists your skills. Both come from the session's own command catalog.
- **Model picker** with every model you're signed in to; images by button or paste (up to 4 per message).
- **Questions and confirmations** OmO or an extension asks for show up in the chat as buttons.
- **Terminal sessions:** a session that is open in an OmO terminal is marked *terminal*. Opening it shows its transcript live, and what you send is typed into that terminal session, so the terminal stays the only writer. Stop interrupts it there.

The page is on this Mac only (`127.0.0.1`). To use it from your phone:

1. Run `/ext remote on`. It prints an HTTPS address on your Tailscale network (your Mac's name, like `https://my-mac.tailnet.ts.net/`) and a 6-digit code. Tailscale Serve provides the HTTPS and forwards to the dashboard, which listens on `127.0.0.1` only. If your tailnet has HTTPS certificates turned off, you get plain `http://my-mac.tailnet.ts.net:47900/` on the Tailscale address instead. Either way, Tailscale's **Allow incoming connections** must be on (Shields Up off), or the phone times out.
2. Open the address on your phone and enter the code. The phone stays signed in from then on, so there's nothing to type next time. For a second phone, `/ext remote pair` makes a new code (valid 10 minutes, once).
3. Add it to your home screen (Share → Add to Home Screen) and it opens like an app, straight into Chat.

Remote access stays on until `/ext remote off`, and any open OmO window serves it. If the window serving it closes, another takes over within seconds, and the phone reconnects and resends by itself. When remote access is on, phone alerts from `/notify` open the session they're about.

`/ext remote devices` lists signed-in phones and `/ext remote revoke <n|all>` signs them out; a phone unused for 90 days is signed out by itself. A passphrase (shown once when you first turn it on, `/ext remote new-passphrase` to replace it) also signs in. Only hashes of the passphrase, codes and device keys are stored, and five wrong tries lock an address out for a minute. Tailscale encrypts the traffic. `/ext remote off` also removes the Serve route, and OmO never replaces a Serve route you set up for something else. `/ext remote on --host <ip>` binds another address directly and warns you when the connection is plain HTTP off Tailscale.

### usage: quota-aware routing and usage tracking

- **Uses every account, in the best order.** Codex (ChatGPT) and Claude subscription accounts drain top to bottom. Until you set an order, autopilot drains the account whose weekly quota resets soonest first, because quota left at a reset is lost. Set your own order with the up/down buttons in the Usage tab or `/usage priority`, and yours wins.
- **Forecasts.** From recent readings it projects when each account runs out at the current pace (`at this pace Weekly runs out ~Thu 03:26`), and it notices when a weekly window is about to reset mostly unused. The status line shows the forecast for the active account when it's within 12 hours.
- **Keeps the cache warm.** The extension switches accounts only at the start of a new run, and only when the current account can't cover what a run usually costs. It learns that cost from your own usage. A running conversation keeps one account and one prompt cache for as long as it can.
- **Included quota before paid.** Codex credits and Claude extra usage are spent only after every account's included quota is gone. Set `paid never` to rule them out entirely.
- **Server errors pause instead of switching.** A 5xx, overload or stream stall stops the turn instead of hopping to another account or model, since hopping can't fix an outage and only throws the cache away. Quota and auth errors still fall through natively: next account first, then your model fallback chain.
- **Tracks everything.** Per account: 5h, weekly and monthly windows, credits, sub-model limits (reserve pools, per-model availability), the OpenCode Go rolling, weekly and monthly windows, and API balances for OpenRouter and the Vercel AI Gateway. From your session logs: tokens, cache-hit rate and cost per day and per model.
- **Performance.** Response time (p50/p95), output tokens per second, error rate and cache savings per provider, a 48-hour hourly chart, per-project and per-session totals, and 5-hour usage blocks. OmO logs don't record time to first token, so it is shown as unavailable rather than guessed.
- **Other tools.** Token use from Codex CLI (`~/.codex/sessions`) and Claude Code (`~/.claude/projects`, interactive sessions only, so OmO's own Claude sidecar isn't counted twice). Neither log records cost, so none is shown.
- **Provenance.** Every reading is labelled *official* (read from the provider), *estimate* (projected, such as forecasts) or *stale* (the last refresh failed or is overdue).
- **Spend cap.** `/usage cap daily 20` or `monthly 200` limits pay-per-token API spend (subscription accounts don't count). When the cap is reached, new turns on API providers pause with a notice instead of running.
- **Provider status.** The Claude and OpenAI status pages (`status.claude.com`, `status.openai.com`) are read every 5 minutes and shown at the top of `/usage` and the dashboard. When a server error pauses OmO, the extension checks that provider's page right away and says whether an incident is declared. If one is, OmO continues by itself once the page reports it resolved; set `autoResumeAfterIncident` to `false` in `usage/config.json` to only get told.
- **Your own error patterns.** `/usage errors server add <regex>` makes an error text count as an outage (pause), and `/usage errors account add <regex>` makes it count as an account problem (switch account, then the fallback chain). Yours are checked before the built-in lists. `/usage errors test <message>` shows how a message would be handled.
- **Snapshot for scripts.** `omo-extension usage snapshot` prints a versioned JSON document (`schema: omo-extension.usage/v1`) and exits `0` when fine, `3` for stale data, `4` when every account is exhausted and `5` when the spend cap is reached. The extension also keeps a copy at `~/.omo/agent/omo-extension/usage/state.json`.

It works by steering OmO's own credential pool: it writes pins and health blocks that every OmO process reads on its next request, including subagents, title generation, compaction and memory runs. It never refreshes OAuth tokens itself and never stores credentials. Account labels never show an email address.

### manager: skills

- **Skills** are grouped as OmO default (read-only; *Fork to Custom* to change one), Custom (`~/.agents/skills`), OmO user and Project (`.omo/skills`).
  - **Import:** from GitHub (`owner/repo`, or a `…/tree/<branch>/<path>` URL), a raw `SKILL.md` URL, or a local folder. You see what was found before anything is copied.
  - **Collisions:** skills that share a name are flagged, so you know which copy actually loads.
  - **Delete** goes to a trash folder and can be undone.

### activity: background work, live

`/activity` opens a control room beside you in [Herdr](https://herdr.dev) showing:

- quota per provider, with the run-out forecast;
- running, queued and finished background tasks, with category, model and elapsed time;
- every agent pane (OmO, Codex, Claude, ...) with its working, idle or blocked state.

Pick an agent with ↑↓ (or j/k), then `enter` to jump to it, `s` to type a steering message into it, or `x` to interrupt it. This works across every agent in Herdr, not only OmO's own subagents.

Press `t` to switch to background tasks. For the selected task it shows tokens, cost, turns, context use and the tool running right now. `x` stops a running task, and `r` resumes a finished, failed or cancelled one. Both are sent to the session that owns the task, which carries them out with its own task tools, since only that session can.

Orphaned task records from dead sessions are counted as stale instead of cluttering the list. When a task you started goes to the background, the pane opens by itself; turn that off with `/activity auto off`.

### control: pause, timer, watchdog

Built for long unattended runs and laptops:

- **Pause:** `/pause` cuts the current turn and holds anything that would start a new one automatically. Resuming replays what was held, or tells the model to continue.
- **Timer:** `/timer` checks its deadline every few seconds rather than relying on one long sleep, so it survives the laptop sleeping and works for days or weeks.
- **Laptop mode (macOS, automatic):** on battery at 10% or less, OmO pauses, and plugging in resumes it. Change the threshold with `pauseBelowBatteryPercent` in `~/.omo/agent/omo-extension/control/config.json`; `0` turns it off. Closing the lid sleeps the machine. If a turn died from the lost connection, OmO continues where it stopped once the network is back after wake.

- **Watchdog:** `/watchdog 10m` warns when a turn has shown no progress for 10 minutes (30 while a tool is running, since builds can be quiet). `/watchdog 15m retry` stops the stuck turn and asks OmO to continue, at most twice in a row. OmO's own timeouts only cover a provider stream that never starts; this catches a turn that is alive but going nowhere.

### notify: your phone and your scripts

- **Push:** `/notify ntfy <topic>` sends alerts to the [ntfy](https://ntfy.sh) app (any server: `/notify ntfy <topic> https://ntfy.example.com`, `/notify ntfy-token <token>` for protected topics). `/notify pushover <user> <token>` uses Pushover. `/notify test` sends one to check.
- **Events:** blocked (OmO asks you something), done (a turn that ran longer than 2 minutes finished), paused, stopped, stall, freeze, incident, cap, backlog, and switch (account change, off by default). `/notify events blocked,done,stall` picks which reach the phone. Alerts carry the session name and plain labels only, never credentials or email addresses, and the same alert is sent at most once a minute.
- **Hooks:** `/notify hook <event> <command>` runs a shell command on that event, including busy and idle for every turn. The command gets `OMO_ALERT_KIND`, `OMO_ALERT_TITLE`, `OMO_ALERT_BODY`, `OMO_ALERT_URGENT`, `OMO_ALERT_SESSION` and `OMO_ALERT_CWD`, and is stopped after 15 seconds.

### backlog: spend quota that would expire

`/backlog add <task>` queues a task for the current project. With `/backlog auto on`, a Herdr session checks every 5 minutes whether a subscription's weekly window is forecast to reset with at least 30% unused (`/backlog auto on 50` for 50%). When one is, the oldest task starts as a `/parallel` agent, so it works on its own branch and you review it like any other. A task with `--model chatgpt-subscription/gpt-6-astra` waits for that provider's window. At most 2 run at once, an hour apart. `/backlog run <n>` starts one now. OmO's own `/loop` schedules by time; this schedules by quota that would otherwise be lost.

### guard: safe across OmO updates

On every start, the extension checks the engine internals it relies on beyond the public API, such as the credential pool and the no-retry marker. It also checks the live session objects. If an OmO update broke one of them, only that feature switches off, and the status line and `/ext health` say which feature and why. Everything else keeps running. Background timers are guarded too: a failure in one is recorded in `/ext health` and can never take the OmO session down.

### Herdr panes

Every pane (activity, timer) splits beside *this* session's own pane, never whichever pane you happen to be looking at.

- **Direction:** it follows the pane's shape. Wide panes split to the right; tall ones split downward.
- **Size:** status strips such as the timer stay compact.
- **Reuse:** panes are reused while open and re-created if you close them. Each OmO session keeps track of its own panes.

### parallel: agents in their own worktrees

`/parallel <task>` creates a branch `omo/<task>-<id>` from your current commit, in a new git worktree opened as a Herdr workspace, and starts `omo "<task>"` there. Your checkout is never touched while it works.

- `/parallel list` shows each agent's state, commits and diff size against where it started.
- `/parallel review <n>` opens the log, status and colored diff in a Herdr pane.
- `/parallel feedback <n> <message>` types your review comments into that agent's pane.
- A `.worktreeinclude` file in the repository lists files git doesn't track that each new worktree should get anyway, such as `.env` or local certificates. It uses `.gitignore` syntax.
- `/parallel merge <n>` merges the agent's commits with `--no-ff`. It refuses if either checkout has uncommitted changes or there's nothing to merge, and on a conflict it aborts so your branch is left as it was.
- `/parallel discard <n>` removes the worktree and its branch after asking.

### herdr: status reporting and the freeze watchdog

- **Accurate status.** The extension replaces OmO's built-in Herdr reporter. It reports working, blocked and idle, counting background tasks and monitors. It uses whatever agent label Herdr detected, because Herdr ignores reports under a different label, and with OmO's Claude Code sidecar the pane reads as `claude`.
- **Freeze watchdog (macOS).** Herdr 0.9.1's window process can stop drawing and stop reading input while the server stays healthy (herdr issues #4540 and #3213). Every 10 seconds the watchdog checks whether the window has stopped reading its socket. A window that has been waiting on a notification helper (`terminal-notifier` or `osascript`) for a few seconds is checked right away. It confirms with two stack samples and saves the evidence under `~/.omo/agent/omo-extension/herdr/freezes/`. When the window is stuck on a notification helper, the watchdog ends only the helper, so the window unfreezes where it is. Otherwise it ends the frozen window and runs `herdr` again in the same Terminal or iTerm2 tab. Either way, your panes and agents keep running in the server. `/herdr freeze notify` only alerts, and `off` disables it.

### Bundled skills

- `browser-aside`: `$browser-aside` hands your session to the Aside browser's chat. Aside's chats then run on this session's model through OmO, with your accounts and fallbacks, while keeping Aside's computer use, memory and tools. When you say you're done there, Aside sends you back to the terminal and OmO continues with a summary. `/aside end` returns early. OmO can also drive Aside directly through its REPL.
- `herdr`: drive Herdr panes, tabs and agents from any agent client.
- `pro-review`: an explicit second-opinion code review, via ChatGPT Pro or a real agent client in its own Herdr pane.

They are installed into `~/.agents/skills` the first time OmO starts with this extension, and only if you don't already have a skill with that name, so nothing ever collides. The Skills tab shows them as *imported* from `omo-extension (bundled)`.

### Left to OmO itself

These overlap with what OmO already does, so the extension doesn't duplicate them: steering a running turn (just type and press Enter) and queueing a follow-up (Alt+Enter), stopping (Esc, `/goal pause`, `/loop pause`), fallback chains (`/fallback`), model profiles (`model_profile`), MCP servers (`/mcp`), installing extensions (`omo install`, `omo remove`), and browsing (the `browser` skill).

## Safety

- The dashboard listens on `127.0.0.1` only, unless you turn on `/ext remote`. It checks the `Host` header, which blocks DNS rebinding.
- Chats reach OmO through its local session socket, which only your user can open. The browser only ever gets message text, tool names and model names, never headers, keys or account details.
- Every data route needs a per-launch token, which is carried in the URL fragment. Actions accept the token only as a header.
- Imported skills are copied, never executed.

## Development

```sh
bun install
npm run link-host    # links your installed OmO engine for typechecking and the pool integration test
npm run check        # tsc + bun test
npm run compat       # check against the newest OmO beta (or: -- installed, -- 5.0.0-0.beta.87)
```

**Releasing against a moving OmO.** OmO ships several betas a day, so publishing is gated on the newest one. `npm run compat` does the following:

1. Installs the candidate into a throwaway folder; your real OmO is never touched.
2. Points the typecheck and tests at the candidate's engine.
3. Runs the typecheck, the full test suite, the seam probes and an extension-API diff against the last passing build.
4. Restores the link.

A pass records the engine build in `package.json` (`omoExtension.testedWith`) and writes `compat/reports/<version>.json`. `prepublishOnly` runs it against the latest beta, so `npm publish` refuses a build that fails. Users on a newer OmO are still covered by the guard at runtime.

A module is a function `(pi, hub) => void`. It can register slash commands, hooks and a dashboard section with `hub.register({ id, title, state, action })`. Add yours to `MODULES` in `src/index.ts`. Set `OMO_EXTENSION_DISABLE=usage,activity` to switch modules off.
