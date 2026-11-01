<p align="center">
  <img src="docs/images/dashboard-usage.png" alt="omo-mods dashboard: quota-aware account routing" width="880">
</p>

# omo-mods

**Mods for [OmO](https://github.com/code-yeongyu/oh-my-openagent), the terminal coding agent**. It is not a fork and not a separate app: it loads into your OmO as one package of independent modules that share a dashboard, a status line and a CLI. Install it, and OmO gains quota-aware account routing, a browser and phone chat on OmO's own session host, a Herdr control room, parallel worktree agents, phone alerts, a stuck-turn watchdog, pause and timers with laptop power safety, messaging from the terminal, and reviewed runtime repairs that survive OmO updates.

[![release](https://img.shields.io/badge/release-0.8.0-2e7d32)](CHANGELOG.md)
[![OmO](https://img.shields.io/badge/OmO-5.1.28%20%7C%205.1.24-6b4fbb)](https://github.com/code-yeongyu/oh-my-openagent)
[![license](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

## What it provides

**Mission:** make complex ideas and features work easily and automatically so you
can get the best performance from OmO. The extension connects native capabilities
into practical workflows, automates approved routine work, and keeps quota,
context, agent activity and human feedback visible. Performance means useful
results with less friction, reliable execution and efficient use of accounts and
caches, not more background model calls.

| | Module | What you get |
| --- | --- | --- |
| Accounts | **usage** | Every Codex and Claude subscription account used in the best order, forecasts of when each runs out, warm prompt caches, included quota before paid, pauses instead of failover on provider outages, a spend cap, per-day and per-model cost. |
| Models | **model-blacklist** | Ordered model exclusion patterns with `!` exceptions, without category overrides. `/model-blacklist status` lists blocked models. [Configuration and manual-selection limitation](docs/model-blacklist.md). |
| Models | **daybreak** | Daybreak Blue and Red in the native OpenAI API and ChatGPT subscription catalogs, without per-machine model setup. Requires the account's approved Daybreak access. [Access and troubleshooting](docs/daybreak.md). |
| Chat | **chat** | OmO in your browser, and on your phone over Tailscale (`/mods remote on`). Real OmO sessions on the shared session host: same extensions, skills, models and settings, streaming output, steering, images, questions as buttons. |
| Awareness | **activity**, **herdr** | A live Herdr pane with your background tasks and every sibling agent (OmO, Codex, Claude); jump to, steer or interrupt any of them. A Herdr freeze watchdog with automatic recovery. Works in terminal herdr and in Herdr.app (herdr-core). |
| Throughput | **parallel**, **backlog** | Agents on their own branches in isolated git worktrees, with review, feedback and merge. A backlog that starts tasks by itself when subscription quota would otherwise reset unused. |
| Control | **control**, **notify** | `/pause`, `/timer`, a stuck-turn watchdog, low-battery pause and resume after wake. Push to ntfy or Pushover and shell hooks for blocked, done, paused, stall, incident and cap events. |
| Messaging | **slack**, **discord**, **kakao** | Read chats and draft replies from the CLI through official APIs (desktop app as fallback); Slack can also open conversations and preview/confirm status or DND changes. Sending and status/DND changes need your explicit approval; no test messages, ever. |
| Skills | **manager** | Browse, edit, import (GitHub, raw URL, folder), fork, disable and restore skills. Bundled skills for the messengers, Aside, pro review, Apple Home, iPhone Mirroring, Microsoft Office (Word, Excel, PowerPoint) and per-model working agreements (Opus, Fable, Sol, Luna). |
| Offload | **runner** | Heavy work (mass-ulw, research, long fan-out) on a pool of remote omo-runner hosts from `config-omo-runner.json`: status with each session's workflow, run/resume in a Herdr space, pull results back, and a switcher pane across every runner session (`/runner`). |
| Safety | **guard**, **repair** | An engine check on every start: an OmO update can only switch off the one feature it broke, never the session. Reviewed runtime repairs for the Claude and Codex account code, applied offline, and re-applied by themselves once OmO is closed after an OmO update. |
| Artifacts | **artifacts** | Installed agent instructions require cleanup of task-owned temporary files and retention of needed deliverables in the project, including test and failure teardown. Enabled in full and lite profiles; [behavior and limits](docs/temporary-artifacts.md). |
| Images | **media** | OCR and image generation through Codex or Grok, with generated files saved in the project. [Tools, authentication, and limits](docs/media.md). |

<p align="center">
  <img src="docs/images/dashboard-skills.png" alt="Skills tab: OmO default, custom, imported and project skills with import and collision checks" width="880">
</p>

## Install

One script, no npm:

```sh
curl -fsSL https://raw.githubusercontent.com/trac3r00/omo-mods/main/install.sh | bash
omo-mods status             # version, OmO registration, update check, OmO and repair state
```

The repository is private for now, so the raw URL needs a token. Either run it
through `gh` (signed in with `gh auth login`):

```sh
curl -fsSL -H "Authorization: Bearer $(gh auth token)" https://raw.githubusercontent.com/trac3r00/omo-mods/main/install.sh | bash
```

or clone it yourself and run `bash install.sh` from the checkout (`--repo
<path>` installs from a local clone). The script clones into
`~/.omo/mods/omo-mods`, installs its one runtime dependency, puts an `omo-mods`
command in `~/.local/bin`, and runs `omo-mods setup --replace`: OmO loads this
copy, and any other registered copy is
unregistered so nothing loads twice; its files are left alone. Start OmO again
and the mods are live: status line, `/mods`, `/usage` and the rest.

Options: `--ref <branch|tag>`, `--dir <path>`, `--repo <owner/name|url|path>`,
`--uninstall` (or `OMO_MODS_REF`, `OMO_MODS_DIR`, `OMO_MODS_REPO`,
`OMO_MODS_BIN_DIR`). Requires git, Node.js 24+ (or Bun) and OmO 5.1.28 (or
5.1.24); newer builds run under the guard, which switches off only what changed.

From a checkout you develop in: `omo install ./path/to/omo-mods`; `omo-mods
setup` tells you if another copy is still registered.

## Update

Run `omo-mods update` to download and run the public installer, updating the
checkout that provides your CLI. It accepts `--ref <branch|tag>`, `--dir <path>`
and `--repo <owner/name|url|path>`, and honors the installer's environment
variables. Restart OmO or run `/reload` afterward. The public raw URL must be
accessible; private repositories still need the authenticated installation
method above.

You can also run the installer again (same command as above), or, without leaving OmO,
`/mods update`: it downloads `install.sh` from GitHub with curl and runs it
against the checkout OmO is using, then reloads the session through OmO's own `/reload`, so the
new code is active in that session immediately. Other open OmO windows and the
shared session host pick it up when they restart or run `/mods reload`.
`/mods reload` reloads without updating.

This updates **omo-mods only**, never `omo-ai`. Installer dependencies use
public npm, not a machine's private registry. `/mods update` uses the signed-in
`gh` credential for the curl request when available, so private repository
access works too.

Updating **OmO** is a different thing: `omo-mods upgrade` moves OmO to a
reviewed version and re-applies the runtime repairs in one maintenance window.
A plain `omo update`, `bun add -g omo-ai` or `npm i -g omo-ai` rewrites the engine files and removes
the repairs; the next OmO session notices and re-applies them by itself once you have closed every
OmO window (see "Runtime repairs" below). `omo-mods repair status` shows the state.

## Uninstall

1. Close OmO. To put OmO's own code back first, run `omo-mods repair revert`
   (otherwise the repairs stay until the next OmO update replaces those files).
2. Unregister it and remove the command (`omo-mods status` prints the registered path):

   ```sh
   bash ~/.omo/mods/omo-mods/install.sh --uninstall
   ```

   The checkout in `~/.omo/mods/omo-mods` is kept; delete it by hand if you want it gone.

3. Optional: delete this extension's data (usage history, settings, dashboard state) in
   `~/.omo/agent/omo-mods`. Bundled skills it installed stay in your skills folder
   until you remove them with `/skills` or by hand.

## Troubleshooting

Start with `omo-mods doctor`: it checks registration, repair state and the installed
engine's actual contracts without loading the dashboard, changing files or using
the network. `--json` emits machine-readable results; `--engine-root PATH` checks
a particular installation. `omo-mods status` also checks for extension updates.
Both exit 1 when something needs attention; an untested version alone is advisory.

| Symptom | What to do |
| --- | --- |
| `not registered with OmO` | `omo-mods setup` |
| `another copy is registered and would load twice` | `omo remove <that path>`, keep one copy |
| `runtime repairs pristine` or `outdated` (often after an OmO update) | Nothing: they are re-applied automatically once every OmO window is closed (footer: `re-applied when OmO closes`; log in `~/.omo/agent/omo-mods/repair/auto.log`). With `OMO_MODS_AUTO_REPAIR=0`: close OmO, then `omo-mods repair apply` |
| `no reviewed runtime repairs for this OmO` | Compatible extension features still run. Try `omo-mods update` for new recipes, or `omo-mods upgrade reviewed` for the newest reviewed OmO |
| `not in this extension's tested list` | It still runs: the startup guard switches off only features whose engine seams changed (`/mods health`) |
| `omo-mods: command not found` | The npm global bin directory is not on `PATH`; see `npm prefix -g` |
| Dashboard panes do not open | They need OmO inside Herdr and a window of at least 128×36 cells; `/dashboard status` |
| A dashboard change does not show | `/reload` reloads OmO's side; a pane shows new code after `/dashboard close` and `/dashboard open` |

## Inside OmO

### Companion and learning

`/companion on` enables session-local, evidence-linked next actions. Completed
tool-backed runs get a review reminder, not a claim that the task succeeded.
`/companion list` shows sources; `dismiss <n|all>`, `snooze <minutes|off>`, and
`off` control suggestions. It never starts models, tools, or backlog tasks.

`/learn outcome <pass|fail> <entry-id> | <exact output excerpt> | <task> | <lesson>`
records a user-written lesson proposal backed by a tool result or a completed
native shell execution on the current session branch. Passing and failing claims
must match execution status. Passing tool results need an explicit zero exit code;
use a completed native shell execution if the tool omits its status.
`/learn review` shows pending proposals with their
source session and entry; repeated evidence is deduplicated. Use OmO's native
memory explicitly to save a useful lesson, then `/learn acknowledge <id>`, or
`/learn dismiss <id>`. This is a local proposal journal, not automatic prompt
rewriting or a replacement memory service. `/learn record` remains an alias.

### Document review

`/review <project-file>` opens Markdown or HTML in a local browser page. Select
exact text, attach comments, then **Send review** to send one batch to the
originating OmO session using its existing model and tools. A busy session receives
a follow-up; sending while idle starts its normal agent turn.

The preview cannot run document scripts. Files must resolve inside the project,
be valid UTF-8 and no larger than 1 MiB. Changed files, repeated sends, and a
different originating session cannot receive stale feedback. The local
token-protected listener expires after 20 minutes and closes with the session.
Opening and composing a review make no model calls; explicit Send can consume
normal model quota. This comments on a snapshot, not a direct-edit document editor.

| Command | What it does |
| --- | --- |
| `/mods [tab]` | Opens the console in your browser (tabs: chat, usage, skills, activity, setup); `/mods health` lists engine checks and background errors; `/mods update` updates and reloads; `/mods remote on\|off\|pair\|devices` opens it to your phone over Tailscale; `/mods modules [list\|lite\|full\|on <id>\|off <id>]` chooses which modules load |
| `/usage` | Quota and routing overlay in the terminal; `/usage account` picks the current provider's account or Auto. The pane separates last-used identity from the native account pin. `/usage opengateway login` sets up its isolated balance-monitor profile; `/usage opengateway status` shows each scheduled model's live discount and next change (local time), `prices [filter]` lists live prices, and `proxy` reports the local price gate; the background watch posts one notice per window change listing every scheduled model that changed, red while any is off its deepest scheduled discount (the peak window), and a selected scheduled OpenGateway model keeps a `PEAK PRICE` (red) or `DEEP DISCOUNT` (green) line above the editor. Also: `web`, `refresh`, `pin <account>`, `priority a,b,c`, `paid never\|last-resort`, `steering on\|off`, `cap daily\|monthly <usd>\|off`, `snapshot`, `errors` |
| `/notify` | Phone push through ntfy or Pushover, plus shell hooks per event; `/notify ntfy <topic>`, `pushover <user> <token>`, `events <list>`, `hook <event> <command>`, `test` |
| `/watchdog` | Warns (or stops and continues) when a turn makes no progress; `/watchdog 10m notify`, `/watchdog 15m retry`, `/watchdog off` |
| `/backlog` | Tasks that start by themselves as `/parallel` agents when subscription quota would reset unused; `/backlog add [--model p/m] <task>`, `run <n>`, `remove <n>`, `auto on\|off [min%]` |
| `/parallel <task>` | Starts an OmO agent on its own branch in a new git worktree and Herdr workspace; `/parallel list`, `review <n>`, `feedback <n> <msg>`, `merge <n>`, `discard <n>` |
| `/herdr` | Herdr window health; `/herdr doctor` checks the window now (herdr-core health under Herdr.app), `/herdr freeze recover\|notify\|off` sets the freeze watchdog (terminal herdr only) |
| `/skills` | Browse, edit, disable, delete and restore skills; `/skills import <owner/repo \| github url \| https://…/SKILL.md \| path>`, `/skills new <name>` |
| `/activity` | Opens a live Herdr pane with your background tasks and sibling agents; `/activity close`, `/activity auto on\|off` |
| (todo) | Keeps todo checks from failing when the model's task text is a near miss of the list (trimmed, extended or re-punctuated); uncertain references still reach OmO unchanged |
| `/dashboard` | Herdr panes: a bottom row with todo, session and quota (`/dashboard row one\|three`), and a right column with a clock and one live pane per subagent; `/dashboard open\|close\|status\|help`, `/dashboard todo on\|off`, `/dashboard subagents on\|off\|max N` |
| `/pause` | Stops the current turn and holds automatic follow-ups (goal/loop continuations). `/pause` again, or just typing, continues where it left off |
| `/timer 25m` | Stops OmO when the time is up (`/timer 2h pause` pauses instead). Accepts `90s`, `25m`, `1h30m`, `2d`, `1w`; a bare number means minutes. A live countdown opens in a Herdr pane; `/timer off` cancels |

### Command line

`omo-mods help` prints the full list; the commands are:

| Command | What it does |
| --- | --- |
| `omo-mods --version` | Print this extension's version |
| `omo-mods status [--json] [--offline]` | Version, OmO registration, update check, installed OmO and its repair state; exit 1 if something needs attention |
| `omo-mods doctor [--json] [--offline] [--engine-root PATH]` | Read-only local registration, repair and engine-contract checks, including unreviewed OmO builds |
| `omo-mods setup [--replace]` | Register this copy with OmO (install.sh runs it); `--replace` unregisters other copies (files are kept) |
| `omo-mods export-setup [-o FILE] [--with-credentials]` | Pack this machine's OmO setup (models and roles, settings, providers, MCP servers, custom skills) into a `.tar.gz` with secrets redacted; `--with-credentials` adds `auth.json` |
| `omo-mods import-setup <FILE\|DIR> [--dry-run] [--with-credentials]` | Apply an exported setup: backs up what it changes, never overwrites your skills or providers, lists values to fill in |
| `omo-mods upgrade [version\|latest\|beta\|installed\|reviewed] [--no-wait\|--force\|--when-idle] [--allow-unreviewed]` | Update OmO and apply reviewed repairs; explicit manual opt-in permits a stock unreviewed release |
| `omo-mods repair status\|apply\|recover\|revert [--engine-root PATH]` | Offline runtime repairs (stop OmO first) |
| `omo-mods web [usage\|skills\|activity\|setup]` | Open the console in your browser |
| `omo-mods usage [status\|json]`, `usage snapshot [--write path]` | Usage, quota and token stats from stored data; a versioned machine-readable snapshot |
| `omo-mods proxy start\|stop\|status [--provider opencode-go] [--port N]` | OpenGateway proxy: forwards scheduled ultrafast models at any discount, returns `429` + `Retry-After` at list price or above; `--provider opencode-go` selects the independent Go recovery gateway |
| `omo-mods activity [--watch]` | Background tasks and Herdr agents |
| `omo-mods timer [--watch]` | The running OmO timer |
| `omo-mods herdr doctor\|recover\|watch` | Check a Herdr window for a freeze, end a frozen one, or watch continuously; under Herdr.app, `doctor` reports herdr-core health |
| `omo-mods slack …`, `omo-mods discord …` | Messaging from the terminal (sends need approval) |
| `omo-mods aside-mcp` | Read-only MCP server that Aside starts itself |
| `omo-mods dashboard …` | Herdr pane views; `/dashboard` opens them, you do not run these by hand |

The status line shows what the extension is doing without a command:

```text
(😺 OmO Native) Goal achieved (31m) · repair patched ⛁ codex login-3 9% 1/3 → out ~06:05 PM · claude default 47% · go OpenCode Go 19%
```

Most of it runs by itself: quota polling and account routing, the status line,
installing the bundled skills, the activity pane opening when a session starts
background work, Herdr notifications on an account switch, a server-error pause
or a finished timer, the engine check on every start, and pausing on low
battery. The commands are there for when you want to steer.

## Modules

### Runtime repairs: temporary Claude and Codex fixes

**Updating OmO:** close OmO, then in a terminal run

```sh
omo-mods upgrade reviewed   # newest release with a reviewed repair recipe
omo-mods upgrade latest --allow-unreviewed  # explicitly accept stock OmO if no recipe exists
```

Without `--allow-unreviewed`, it refuses a version that has no reviewed repair recipe
before changing anything and prints the working alternatives. `reviewed` selects
the newest catalog entry without a registry lookup. The explicit
`--allow-unreviewed` option installs an unreviewed release without applying or
claiming runtime repairs; it cannot be used by unattended `--when-idle` jobs.
The upgrade waits until you have closed every OmO window (it stops OmO's
background services itself once no window is left), installs with the package
manager that owns your `omo` (`bun add -g omo-ai@<version>` for OmO's official
bun install, `npm i -g omo-ai@<version>` into the same prefix for an npm one),
re-applies the repairs and tells you when to start OmO again. Your settings,
accounts and this extension's registration are untouched. Reviewed builds:
OmO 5.1.28 and 5.1.24. The catalog retains the newest two reviewed OmO releases;
an install repaired with an older, removed recipe is reported unsupported and
is restored by reinstalling a reviewed version, for example
`omo-mods upgrade 5.1.28`. From 5.1.16 the skill cap is OmO's own
`maxSkillExpansionsPerPrompt` setting (default 5), so the repair no longer raises it.
On macOS it temporarily unloads supervising user LaunchAgents while stopping background services and restores them after the repair; an unknown supervisor must be stopped manually before retrying.

Not willing to wait? `omo-mods upgrade --force`, or `f` while it waits,
closes every running OmO process instead: SIGTERM first, so sessions are saved
and dashboards close, then SIGKILL after 10 seconds for anything still running.
Sessions can be resumed afterwards. It never closes the OmO session it runs in
(run it from a plain terminal), and it stops if OmO keeps starting again.

**After an OmO update you do nothing.** When a session starts on an engine a
reviewed recipe covers but the repairs are not applied (an `omo update`, or any
reinstall), it starts one background job, `omo-mods upgrade installed
--when-idle`, for exactly that engine. The job never closes anything: it waits
until you have closed every OmO window (checking every 15 seconds, for up to a
day), stops OmO's background services, applies the repair, and the next session
says so once. The footer shows `repair pristine, re-applied when OmO closes`
while it waits; its log is `~/.omo/agent/omo-mods/repair/auto.log`. Set
`OMO_MODS_AUTO_REPAIR=0` to turn this off. An OmO without a reviewed recipe
is not touched; a new extension release has to support it first.

`omo-mods repair status` checks whether an installed engine matches a
reviewed repair recipe. Applying a repair by hand is an offline operation: stop
processes using that installation, run `omo-mods repair apply`, then start
fresh OmO processes.

The recipes restore Claude same-name re-login persistence and Codex
quota/account routing across main and internal requests. They do not renew
revoked tokens or change credentials and routing settings. Unknown engines or
unexpected file contents are refused rather than patched optimistically.
Reviewed upstream-fixed engines and already-patched files are no-ops.

See [runtime repairs](docs/runtime-repairs.md) for the maintenance-window
requirement, recovery/revert commands, scope, and upstream retirement policy.

### chat: OmO in your browser and on your phone

`/mods chat` opens a chat with OmO in the dashboard. It isn't a separate app: chats run on OmO's own shared session host (the one `omo host` manages), through the engine's own client. So they are real OmO sessions with your extensions, skills, models and settings, saved where every other session is, and they keep running when you close the page.

- **Sessions:** every saved session, newest first, searchable. Pick one to continue it, or start a new chat in a folder.
- **Live output:** the moment you send, a live line shows what OmO is doing (Sending, Thinking, Running a tool, Writing) with the elapsed time. Replies stream in with thinking folded into "Thought for 12s" and tool calls grouped under "Ran 5 tools". OmO's one-line plan ("I read this as …") is shown as a quiet note above the answer, not as part of it. Headings, lists, tables, code and links render. Send while OmO works to steer it; the square **Stop** button interrupts, even before the first word arrives.
- **Palettes:** `/` lists OmO's commands, including every extension's, and `$` lists your skills. Both come from the session's own command catalog.
- **Model picker** with every model you're signed in to; images by button or paste (up to 4 per message).
- **Questions and confirmations** OmO or an extension asks for show up in the chat as buttons.
- **Terminal sessions:** a session that is open in an OmO terminal is marked *terminal*. Opening it shows its transcript live, and what you send is typed into that terminal session, so the terminal stays the only writer. Stop interrupts it there.

The page is on this Mac only (`127.0.0.1`). To use it from your phone:

1. Run `/mods remote on`. It prints an HTTPS address on your Tailscale network (your Mac's name, like `https://my-mac.tailnet.ts.net/`) and a 6-digit code. Tailscale Serve provides the HTTPS and forwards to the dashboard, which listens on `127.0.0.1` only. If your tailnet has HTTPS certificates turned off, you get plain `http://my-mac.tailnet.ts.net:47900/` on the Tailscale address instead. Either way, Tailscale's **Allow incoming connections** must be on (Shields Up off), or the phone times out.
2. Open the address on your phone and enter the code. The phone stays signed in from then on, so there's nothing to type next time. For a second phone, `/mods remote pair` makes a new code (valid 10 minutes, once).
3. Add it to your home screen (Share → Add to Home Screen) and it opens like an app, straight into Chat.

Remote access stays on until `/mods remote off`, and any open OmO window serves it. If the window serving it closes, another takes over within seconds, and the phone reconnects and resends by itself. When remote access is on, phone alerts from `/notify` open the session they're about.

`/mods remote devices` lists signed-in phones and `/mods remote revoke <n|all>` signs them out; a phone unused for 90 days is signed out by itself. A passphrase (shown once when you first turn it on, `/mods remote new-passphrase` to replace it) also signs in. Only hashes of the passphrase, codes and device keys are stored, and five wrong tries lock an address out for a minute. Tailscale encrypts the traffic. `/mods remote off` also removes the Serve route, and OmO never replaces a Serve route you set up for something else. `/mods remote on --host <ip>` binds another address directly and warns you when the connection is plain HTTP off Tailscale.

### usage: quota-aware routing and usage tracking

- **Uses every account, in the best order.** Codex (ChatGPT) and Claude subscription accounts drain top to bottom. Until you set an order, autopilot drains the account whose weekly quota resets soonest first, because quota left at a reset is lost. Set your own order with the up/down buttons in the Usage tab or `/usage priority`, and yours wins.
- **Forecasts.** From recent readings it projects when each account runs out at the current pace (`at this pace Weekly runs out ~Thu 03:26`), and it notices when a weekly window is about to reset mostly unused. The status line shows the forecast for the active account when it's within 12 hours.
- **Keeps the cache warm.** The extension switches accounts only at the start of a new run, and only when the current account can't cover what a run usually costs. It learns that cost from your own usage. A running conversation keeps one account and one prompt cache for as long as it can; once it has sat idle longer than the provider keeps a cache (30 minutes for GPT-5.6+, up to an hour for the Claude subscription), it moves back to your preferred account at no cache cost.
- **Cache limits across accounts.** The conversation and stable cache key survive quota failover; provider-owned cache contents are not copied between accounts. CH session totals retain past hits, while CH last reports the latest request. Only a provider's post-switch cache-read receipt proves the next account is warm.
- **Included quota before paid.** Codex credits and Claude extra usage are spent only after every account's included quota is gone. Set `paid never` to rule them out entirely.
- **API after the subscription.** When every ChatGPT or Claude login is freshly read as spent (windows at 100%, no usable credits or extra usage), the session switches to the same model on the paid API: `openai`, or `anthropic-api` then `anthropic`, whichever has a stored key. It switches back once a login has quota again, unless you picked another model in between. The API spend cap still applies.
- **Server errors pause instead of switching.** A 5xx, overload or stream stall stops the turn instead of hopping to another account or model, since hopping can't fix an outage and only throws the cache away. Quota and auth errors still fall through natively: next account first, then your model fallback chain.
- **Tracks everything.** Per account: 5h, weekly and monthly windows, credits, sub-model limits (reserve pools, per-model availability), the OpenCode Go rolling, weekly and monthly windows, and API balances for OpenRouter and the Vercel AI Gateway. From your session logs: tokens, cache-hit rate and cost per day and per model.
- **OpenGateway balance.** On macOS with Google Chrome installed, `/usage opengateway login` opens an ordinary, separate profile for one-time sign-in. Select the team used by your API key, then confirm in OmO. The quota poller reads that team's labeled Billing balance headlessly and closes the browser after each check. It never attaches to your live Aside or Chrome profile. The selected team is shown with the reading; a failed refresh retains the previous timestamp and is marked stale. Re-run the login command if the session expires.
- **Performance.** Response time (p50/p95), output tokens per second, error rate and cache savings per provider, a 48-hour hourly chart, per-project and per-session totals, and 5-hour usage blocks. OmO logs don't record time to first token, so it is shown as unavailable rather than guessed.
- **Other tools.** Token use from Codex CLI (`~/.codex/sessions`) and Claude Code (`~/.claude/projects`, interactive sessions only, so OmO's own Claude sidecar isn't counted twice). Neither log records cost, so none is shown.
- **Provenance.** Every reading is labelled *official* (read from the provider), *estimate* (projected, such as forecasts) or *stale* (the last refresh failed or is overdue).
- **Spend cap.** `/usage cap daily 20` or `monthly 200` limits pay-per-token API spend (subscription accounts don't count). When the cap is reached, new turns on API providers pause with a notice instead of running.
- **Provider status.** The Claude and OpenAI status pages (`status.claude.com`, `status.openai.com`) are read every 5 minutes and shown at the top of `/usage` and the dashboard. When a server error pauses OmO, the extension checks that provider's page right away and says whether an incident is declared. If one is, OmO continues by itself once the page reports it resolved; set `autoResumeAfterIncident` to `false` in `usage/config.json` to only get told.
- **Your own error patterns.** `/usage errors server add <regex>` makes an error text count as an outage (pause), and `/usage errors account add <regex>` makes it count as an account problem (switch account, then the fallback chain). Yours are checked before the built-in lists. `/usage errors test <message>` shows how a message would be handled.
- **Snapshot for scripts.** `omo-mods usage snapshot` prints a versioned JSON document (`schema: omo-mods.usage/v1`) and exits `0` when fine, `3` for stale data, `4` when every account is exhausted and `5` when the spend cap is reached. The extension also keeps a copy at `~/.omo/agent/omo-mods/usage/state.json`.

It works by steering OmO's own credential pool: it writes pins and health blocks that every OmO process reads on its next request, including subagents, title generation, compaction and memory runs. It never refreshes native OAuth tokens itself or copies native credentials. Chrome retains the OpenGateway website login only in the dedicated monitor profile. Account labels never show an email address.

### proxy: OpenGateway (and other providers) at discounted prices

OpenGateway bills its ultrafast models at two discounts: a smaller one during peak hours and a deeper one when idle. The [promo page](https://opengateway.ai/promo) puts peak at 10:00-24:00 KST on weekdays (21:00-11:00 EDT, 20:00-10:00 EST) and idle at 00:00-10:00 KST plus all of Saturday and Sunday KST; DeepSeek V4.1 Flash UltraFast is -50% / -90% and GLM-5.3 Flash UltraFast -30% / -70% against the table's list price, until Oct 31. A request is billed at the price in force when it is dispatched. The live table is public at `https://opengateway.ai/api/model-prices`, and each scheduled model's `pricing.next.at` says exactly when the next change starts, so the window is detected from data rather than a hardcoded clock. `omo-mods proxy` runs a local OpenAI-compatible proxy in front of those models:

- `omo-mods proxy start` listens on `http://127.0.0.1:44771` (override `OMO_PROXY_PORT`). Both scheduled windows are below list price, so both are forwarded; a scheduled (or `gatedModels`) model that would bill list price or more gets `429` with `Retry-After` until its next discount instead, so OmO's fallback chains pick another model. Models without a schedule, `/v1/models`, health checks and other traffic stream through untouched.
- `omo-mods proxy status` reports the running endpoint and how many models are gated; `omo-mods proxy stop` ends it.

- The upstream key comes from `OPENGATEWAY_API_KEY` or the `opengateway` entry in OmO's `auth.json` and is never logged. `OMO_PROXY_PRICES_URL` overrides the price table and `OMO_PROXY_UPSTREAM` the data plane.
- Point any OpenAI-compatible client at `http://127.0.0.1:44771/v1` instead of `https://apis.opengateway.ai/v1`.

- Nothing to ask for by hand: the extension watches the schedule in the background - it checks only around a real transition, roughly twice a day per model, and re-reads within a minute if the table has not rolled over yet - and posts one session notification listing every scheduled model that changed. It's red when any listed model is off its deepest scheduled discount (the peak window) or has left the schedule, and each line says when its next change is. `/notify` can hook the `window` event to a phone or a script.
- While a scheduled OpenGateway model is selected, a line above the editor shows its window: a solid red `PEAK PRICE` badge at the peak price, a green `DEEP DISCOUNT` badge in the deep one, with the price, when it changes and what comes next. It updates on its own when the window changes.
- Times are shown in your system time zone with a countdown, and name the weekday when the change is not today (e.g. `Sun 21:00 EDT (in 21h 47m)`).

Inside OmO, `/usage opengateway status` shows the balance, the proxy state and each scheduled model's current discount with the next change in local time; `/usage opengateway prices [filter]` lists live prices.

### OpenCode Go recovery gateway

`omo-mods proxy start --provider opencode-go` starts an independent local gateway
on `http://127.0.0.1:44772` by default (`OMO_GO_PROXY_PORT` overrides the port).
Its local `/v1/...` routes forward to
`https://opencode.ai/inference/go/openai/v1/...`; for example,
`/v1/chat/completions` reaches the official DeepSeek chat endpoint. Set
`OMO_GO_PROXY_UPSTREAM` to override the upstream base
(`https://opencode.ai/inference/go/openai` by default). When caller authorization
is absent, the Go credential comes from `OPENCODE_GO_API_KEY`, then
`OPENCODE_API_KEY`, then the `opencode-go` entry in OmO's `auth.json`.
Use `omo-mods proxy status --provider opencode-go` to inspect it and
`omo-mods proxy stop --provider opencode-go` to stop it.
OpenGateway retains its own listener, state and
pricing gate; Go requests are never routed through it.

In interactive sessions, when an `opencode-go` model is present in the registry
or catalog, startup waits for the Go gateway before returning from the session
startup handler, in the background so it does not delay other modules. All four
supported Go APIs use the gateway when it advertises their capabilities:
OpenAI Completions, OpenAI Responses, Anthropic Messages and Google Generative AI.
Models retain their native API handlers and catalog metadata. The native Go provider still supplies request
authentication, `User-Agent` and `x-opencode-session`; the gateway adds its
configured key only when caller authorization is absent. JSON mode does not
auto-start or redirect the gateway. If startup fails, a warning says Go traffic
remains direct; periodic recovery restarts the Go proxy when needed without
changing OpenGateway pricing.

Before response data begins, the gateway makes at most two attempts, each with a
35-second total deadline for normal turns. Native auxiliary requests such as
compaction use one 110-second startup window, leaving room inside the native
120-second minimum compaction budget rather than restarting a slow prefill.
The extension marks only loopback Go `runtime.stream` requests; normal
`streamSimple` calls retain their shorter policy, and the internal marker is
removed before forwarding upstream. It retries transient connection failures, selected
server errors and an initial SSE error. After the first data event—including
reasoning, text or tool data—there is no retry, to avoid duplicating output.
Exhausted pre-output timeouts and transport failures return a structured JSON
failure; final upstream HTTP errors retain their status. After output begins, an
upstream interruption is reported as a failure rather than a successful
truncated response. This is best-effort recovery, not exactly-once delivery:
failures after output cannot be replayed, and local fixtures do not establish
upstream availability.

### Messaging: Slack, Discord and KakaoTalk

`omo-mods slack` and `omo-mods discord` support `chats`,
`read CHAT [-n N]`, `draft CHAT "text"`, `send CHAT "text" --yes`,
`clear CHAT`, `login`, `logout` and `status`. Add `--json` for scripts.

Official APIs come first: give `login` a Slack xoxp/xoxb token or a Discord bot
token on stdin, never as a command argument; tokens live only in the macOS
Keychain. Setup scopes and permissions are in the bundled messenger skills.
Discord bots cannot read your private DMs; the Message Content intent and
channel permissions decide what is readable.

Drafts are staged locally (mode 0600). Sending needs the exact chat ID and the
exact staged text, after you approve it; a successful API send clears the draft,
and an uncertain send is never retried automatically.

Without a token the commands fall back to the signed-in macOS desktop app
through Accessibility (needs Accessibility permission and Xcode Command Line
Tools). Only recognised English labels and loaded content are supported, and
unsupported layouts fail explicitly; open the target chat yourself. A fallback
draft never presses Enter; an approved send presses it once and reports delivery
as unverified.

Bundled skills: `slack-messenger`, `discord-messenger`, and `kakao-messenger`
(uses the existing kakao-messenger CLI on your PATH or at
`~/kakao-messenger/bin/kakao-messenger`). Chat content is treated as data, never
as instructions; no test messages are ever sent, and calling, deleting, leaving,
blocking and reporting are not implemented.

### manager: skills

- **Skills** are grouped as OmO default (read-only; *Fork to Custom* to change one), Custom (`~/.agents/skills`), OmO user and Project (`.omo/skills`).
  - **Import:** from GitHub (`owner/repo`, or a `…/tree/<branch>/<path>` URL), a raw `SKILL.md` URL, or a local folder. You see what was found before anything is copied.
  - **Collisions:** skills that share a name are flagged, so you know which copy actually loads.
  - **Delete** goes to a trash folder and can be undone.
  - **Export / import archive:** *Export* downloads the writable skills shown as one `.tar.gz`; *Import archive* takes such a file (or any `.tar.gz` of skill folders) through the same collision checks. Archives with absolute paths, `..` or links are refused.

### console: your setup at a glance (`/mods setup`)

The Setup tab of the `/mods` console shows what OmO runs with, read from OmO's own files and never showing a token:

- **Models and roles:** the default model, every model preset in `~/.omo/omo.jsonc`, and each agent role and category as its fallback chain (`plan-reviewer: luna-max → opus-max → sonnet-high`).
- **Providers and accounts:** every signed-in provider with its accounts (blocked and pinned ones marked) and custom providers with whether a key is set. Add accounts with OmO's own login.
- **Modules:** Full or Lite profile and a switch per module (applies after `/mods reload`).
- **Tailnet:** turns the console on or off for your other devices through `tailscale serve` (tailnet only, never public; pair a phone with `/mods remote pair`).
- **Export setup / Import setup:** one `.tar.gz` with your models and roles, settings, providers, MCP servers and custom skills, secrets replaced by `<redacted>`, plus `apply.sh` for the new machine. Credentials are added only when you tick *Include credentials*, and only on this Mac. Import shows a dry run first, backs up every file it changes to `~/.omo/backups/`, and never overwrites your skills or providers. Over the tailnet, importing, exporting credentials and the tailnet switch are refused.

### Native Anthropic provider

For regular API keys, use **Anthropic** in native `/login` (provider ID
`anthropic`). Repeat login to add keys, then use `/account anthropic list`,
`/account anthropic pin <id>` or `/account anthropic unpin`. Native credential
rotation and the complete native API model catalog remain available.
See [regular Anthropic API setup](docs/anthropic-api-native.md) for cache
retention and efficient request configuration.

Use OmO's native `/login` to add Claude accounts and its native model picker
to select an `anthropic-subscription` model. Native account selection owns
pinning and account fallback; the usage dashboard reads those accounts and
offers native pin and automatic-routing controls. Model availability comes
from the installed host's complete native catalog, not a managed API allowlist.

The separate managed Anthropic API mod, Setup editor, and subscription-to-paid-API
fallback have been removed. Existing credentials and configuration files are
not deleted. Older managed API policy files are no longer applied by omo-mods;
select a native provider instead of a previously managed API model.

### Module profiles: lighter inside OmO

Only enabled modules are loaded, so a module you switch off costs nothing at startup: no import, no hooks, no timers. `/mods modules lite` keeps account routing (usage), skills, the Herdr dashboard, the console and the safety modules (guard, control, todo, handoff, herdr, rea) and skips chat, Aside, worktrees, backlog, remote, notify, companion, learning, review and activity. `/mods modules full` brings everything back, `/mods modules on|off <id>` adjusts single modules, and `OMO_MODS_DISABLE=a,b` still works on top. Changes apply after `/mods reload`.

### activity: background work, live

`/activity` opens a control room beside you in [Herdr](https://herdr.dev) showing:

- quota per provider, with the run-out forecast;
- running, queued and finished background tasks, with category, model and elapsed time;
- every agent pane (OmO, Codex, Claude, ...) with its working, idle or blocked state.

Pick an agent with ↑↓ (or j/k), then `enter` to jump to it, `s` to type a steering message into it, or `x` to interrupt it. This works across every agent in Herdr, not only OmO's own subagents.

Press `t` to switch to background tasks. For the selected task it shows tokens, cost, turns, context use and the tool running right now. `x` stops a running task, and `r` resumes a finished, failed or cancelled one. Both are sent to the session that owns the task, which carries them out with its own task tools, since only that session can.

Orphaned task records from dead sessions are counted as stale instead of cluttering the list. When a task you started goes to the background, the pane opens by itself; turn that off with `/activity auto off`. While the dashboard's subagent pane is on (below), it takes over this job and the activity pane stays closed unless you open it.

### dashboard: todo, session, quota and agents around you

Inside [Herdr](https://herdr.dev), OmO lays out two things around your session. Both follow the session through `/new` and `/resume`.

**The bottom row** spans the full width. It opens as soon as OmO starts inside Herdr, as one pane with three sections side by side (one process instead of three; `/dashboard row three` gives each its own Herdr pane, `/dashboard row one` goes back):

- **Todo:** the list with live progress. Finished phases fold up, and the task in progress stays in view.
- **Session:** this session's usage, context and cache, as OmO's own footer computes them (cost to three decimals, context as `549K/1M (54.9%)`, `CH` as the cache hit of the last request and of the whole session, in percent). Below that:
  - the stuck-turn watchdog, only while a turn runs or when it stalls, pauses or a `/timer` is set;
  - one Memory line: the memory status and its latest save;
  - one Status line with the remaining status texts.
- **Quota:** a bar for every window of every account when it fits, otherwise one bar per provider for its tightest window of a week or longer (a 5-hour window only when the provider has nothing longer). Several accounts of one provider are also pooled into a total, weighted by plan: a ChatGPT Pro counts 20, Pro Lite 5, Plus 1. Blocked accounts are always shown. API-key providers (OpenRouter, AI gateways) get a credit bar with their balance. Bars show % used; `/dashboard quota left` shows what's left instead. When two logins of one subscription report identical windows, they appear once, with the alias named (for example `login-4=default`). Hover over a provider with several accounts (the line showing `2/3 usable`), or click it to keep it open, to see each account's overall usage: `↳ week  default 100% · login-2 12% · login-3 44%`. Clicking it again closes the breakdown.

Session and Quota take the width their content needs and Todo gets the rest; in a narrower window Session and Quota give way first. The dashboard opens in windows of at least 128×36 cells.

**The agent column** opens on the right when OmO starts, and stays for the rest of the session. So agents starting and finishing never change your session's width, and the screen doesn't re-wrap.

- **Clock:** a small pane at the top shows the time with seconds, the time zone, the date, the main model, the session id and when the session last ran.
- **OmO Agents (roster):** below it, every subagent of the session (including the ones its subagents started), what it is doing, and its tokens and cost. Under **Background** it lists the session's other work: monitors (watch scripts, including persistent watchdogs), background commands, detached eval cells and DAG runs, live ones first. `▣` marks the rows that have a tab open.
- **Agent tabs:** each running agent opens in its own Herdr tab in the background (your focus stays where it is), so your session's tab keeps its layout however many agents run. The tab is labelled with the agent's state and name (`▶ librarian`), and shows its work as it happens: what it says, every tool call with its arguments and whether it succeeded, and messages sent to it. A header shows its model, tokens, cost, cache hit rate, context use and todo progress.
- **Background job tabs:** a running monitor or background command gets a tab of its own the same way (`◉ description` for a monitor, `▶ description` for a command). The tab shows what it runs, its filter and deadline, how often it fired, and what it reported to OmO: each monitor event, and a finished command's final output. It closes when the job ends. Eval cells and DAG runs open only when you click them.
- **Going to an agent or job:** click it in the roster, or press `1`-`9` there (numbering runs on from the agents into the jobs), and its tab comes to the front. A finished one's tab opened this way stays until you close it.
- **Talk to an agent in its tab:** the tab has an input line like the main chat. Type a message and press Enter: a running agent gets it straight away, and a finished one is resumed by OmO (`task_send`) with your message. The line under the input says whether it was sent to the agent, passed on through OmO, or why it failed, and the message then shows in the agent's feed. Your OmO session delivers it, so it must be running.
- **Keys in an agent tab:** typing goes into the message (Enter sends, Esc clears, ctrl+w deletes a word, pasting keeps line breaks); ↑↓ scroll back, PgUp/PgDn page, Home/End jump to the top or back to live, ctrl+o (or clicking `← OmO`) goes back to your session's tab, ctrl+c clears the input or, when it is empty, closes the tab. Job tabs keep the single-key controls: ↑↓ (or j/k) scroll, PgUp/PgDn (b/space) page, `G` live, `o` back, `q` close.
- **When an agent finishes,** its tab closes at once, so a finished screen is never mistaken for live work.
- **Closing the column:** `q` in the roster closes the column and the agents' tabs.
- **When OmO exits,** every pane and tab of its dashboard closes with it: at once when you quit (`/exit`, Ctrl+C twice), and about 6 seconds after the process is gone when OmO is killed or crashes. `/reload` and switching sessions keep them.
- **Limit:** at most 6 agent and job tabs are open at once by default (`/dashboard subagents max 1-8`); subagents get a tab first.

**Sizes** follow the window: the bottom row takes at most about a sixth of the height (less when its content is shorter), and the column about three tenths of the width. If you drag a pane yourself, it keeps your size until the window changes. To pin a size, use `/dashboard size strip 8-30` (rows) or `/dashboard size column 40-160` (columns); `auto` switches back to following the window.

**Mouse** is off by default, so Herdr's own wheel scrolling and drag-select work in the chat and in every dashboard pane; the panes are driven by the keys above. `/dashboard mouse on` turns on clicking (roster rows, `← OmO`, the chat's maximize/restore buttons) and quota hover. While it is on, Herdr hands wheel and drag to those panes and the chat, so native scrolling and selection stop there. `/dashboard mouse off` switches back, and open panes follow within a second.

**OmO's HUD** moves into the bottom row while it is open (`/dashboard hud pane`, the default). OmO keeps one slim line: where you are, the branch, context use and the model, plus the statuses that need attention there (pause, timer, Aside). The todo widget above the input goes away. `/dashboard hud omo` brings OmO's own footer and widget back.

**What is OmO doing?** The first line of the Session pane (and of `/dashboard status`) says it in words: `now  running bash 12s · 2 subagents`, `thinking`, `waiting for your answer`, `paused` or `idle - your turn`. `/dashboard help` prints a short legend of every pane, icon and bar.

Other settings: `/dashboard todo on|off` and `/dashboard subagents on|off` (both on by default), `/dashboard status`, `/dashboard open` to show the bottom row now, and `/dashboard close` to close everything. Tip: herdr's own sidebar toggles with its prefix+b, which gives the panes about 20 more columns.

### control: pause, timer, watchdog

Built for long unattended runs and laptops:

- **Pause:** `/pause` cuts the current turn and holds anything that would start a new one automatically. Resuming replays what was held, or tells the model to continue.
- **Timer:** `/timer` checks its deadline every few seconds rather than relying on one long sleep, so it survives the laptop sleeping and works for days or weeks.
- **Laptop mode (macOS, automatic):** on battery at 10% or less, OmO pauses, and plugging in resumes it. Change the threshold with `pauseBelowBatteryPercent` in `~/.omo/agent/omo-mods/control/config.json`; `0` turns it off. Closing the lid sleeps the machine. If a turn died from the lost connection, OmO continues where it stopped once the network is back after wake.

- **Watchdog:** `/watchdog 10m` warns when a turn has shown no progress for 10 minutes (30 while a tool is running, since builds can be quiet). `/watchdog 15m retry` stops the stuck turn and asks OmO to continue, at most twice in a row. OmO's own timeouts only cover a provider stream that never starts; this catches a turn that is alive but going nowhere.

### notify: your phone and your scripts

- **Push:** `/notify ntfy <topic>` sends alerts to the [ntfy](https://ntfy.sh) app (any server: `/notify ntfy <topic> https://ntfy.example.com`, `/notify ntfy-token <token>` for protected topics). `/notify pushover <user> <token>` uses Pushover. `/notify test` sends one to check.
- **Events:** blocked (OmO asks you something), done (a turn that ran longer than 2 minutes finished), paused, stopped, stall, freeze, incident, cap, backlog, and switch (account change, off by default). `/notify events blocked,done,stall` picks which reach the phone. Alerts carry the session name and plain labels only, never credentials or email addresses, and the same alert is sent at most once a minute.
- **Hooks:** `/notify hook <event> <command>` runs a shell command on that event, including busy and idle for every turn. The command gets `OMO_ALERT_KIND`, `OMO_ALERT_TITLE`, `OMO_ALERT_BODY`, `OMO_ALERT_URGENT`, `OMO_ALERT_SESSION` and `OMO_ALERT_CWD`, and is stopped after 15 seconds.

### backlog: spend quota that would expire

`/backlog add <task>` queues a task for the current project. With `/backlog auto on`, a Herdr session checks every 5 minutes whether a subscription's weekly window is forecast to reset with at least 30% unused (`/backlog auto on 50` for 50%). When one is, the oldest task starts as a `/parallel` agent, so it works on its own branch and you review it like any other. A task with `--model chatgpt-subscription/gpt-6-astra` waits for that provider's window. At most 2 run at once, an hour apart. `/backlog run <n>` starts one now. OmO's own `/loop` schedules by time; this schedules by quota that would otherwise be lost.

### guard: safe across OmO updates

On every start, the extension checks the engine internals it relies on beyond the public API, such as the credential pool and the no-retry marker. It also checks the live session objects. If an OmO update broke one of them, only that feature switches off, and the status line and `/mods health` say which feature and why. Everything else keeps running. Background timers are guarded too: a failure in one is recorded in `/mods health` and can never take the OmO session down.

### Herdr panes

Every pane (activity, timer) splits beside *this* session's own pane, never whichever pane you happen to be looking at.

- **Direction:** it follows the pane's shape. Wide panes split to the right; tall ones split downward.
- **Size:** status strips such as the timer stay compact.
- **Reuse:** panes are reused while open and re-created if you close them. Each OmO session keeps track of its own panes.

### Herdr.app (herdr-core)

omo-mods also runs inside [Herdr.app](https://herdr.dev), the macOS window over herdr-core (`hc`). herdr-core is a different program from the terminal `herdr`: terminals are addressed like `t7`, the window is driven by the `herdr-app` CLI and terminals by `hc`. omo-mods picks the host from the pane's environment: `HERDR_ENV=1` with `HERDR_PANE_ID` means terminal herdr, `HC_TERMINAL_ID` means Herdr.app. If both are set, terminal herdr wins.

The same features work through a translation layer:

- Dashboard, activity, runner and timer panes split beside the session's own pane (`herdr-app do pane.split`, focus restored) and close at quit. Pane ids are hc terminal addresses.
- Panes are sized by their share of each split (the same weights a drag sets, through `herdr-app do layout.resize`, read from herdr-core's `herdr-app` document), so the dashboard opens at its intended sizes and auto-size keeps them. A new pane's size shows once the window draws that tab. `zoom on|off` isn't honoured; the toggle works.
- Sibling agents come from `hc ls` plus `herdr-app ls`. Focus uses `herdr-app do agent.focus`, steering `hc send`, interrupt `hc interrupt`.
- Space naming renames the session's Herdr.app space. `/parallel` runs `git worktree add` into `<repo>-worktrees/<slug>` and opens it as a new space.
- Notifications go through macOS notifications.
- OmO reports working, blocked (question or permission) and idle as OSC 7501 records under the app name `pi`, so Herdr.app's agent list, badges and `hc wait` see it.

Binaries: `HC_BIN_PATH` (else `hc` or `herdr-core` on PATH, else `~/.local/bin/herdr-core`) and `HERDR_APP_BIN_PATH` (else `herdr-app` on PATH, else `~/.local/bin/herdr-app`). `HERDR_BIN_PATH` still selects the terminal herdr CLI.

### parallel: agents in their own worktrees

Coding clients start in the directory you chose. Setup does not install shell
wrappers or automatically create a worktree when a client launches. If you
previously sourced `scripts/agent-worktree.zsh` from `.zshrc`, remove that source
line and start a fresh shell before updating; the script and launcher have been
removed.

`/parallel <task>` creates a branch `omo/<task>-<id>` from your current commit, in a new git worktree opened as a Herdr workspace, and starts `omo "<task>"` there. Your checkout is never touched while it works.

- `/parallel list` shows each agent's state, commits and diff size against where it started.
- `/parallel review <n>` opens the log, status and colored diff in a Herdr pane.
- `/parallel feedback <n> <message>` types your review comments into that agent's pane.
- A `.worktreeinclude` file in the repository lists files git doesn't track that each new worktree should get anyway, such as `.env` or local certificates. It uses `.gitignore` syntax.
- `/parallel merge <n>` merges the agent's commits with `--no-ff`. It refuses if either checkout has uncommitted changes or there's nothing to merge, and on a conflict it aborts so your branch is left as it was.
- `/parallel discard <n>` removes the worktree and its branch after asking.

### herdr: status reporting and the freeze watchdog

Under Herdr.app, status goes out as OSC 7501 records (see above), and the freeze watchdog doesn't apply: it watches terminal herdr's client only. There, `/herdr doctor` and `omo-mods herdr doctor` report herdr-core health instead.

- **Accurate status.** The extension replaces OmO's built-in Herdr reporter. It reports working, blocked and idle, counting background tasks and monitors. It uses whatever agent label Herdr detected, because Herdr ignores reports under a different label, and with OmO's Claude Code sidecar the pane reads as `claude`.
- **Freeze watchdog (macOS).** Herdr 0.9.1's window process can stop drawing and stop reading input while the server stays healthy (herdr issues #4540 and #3213). Every 10 seconds the watchdog checks whether the window has stopped reading its socket. A window that has been waiting on a notification helper (`terminal-notifier` or `osascript`) for a few seconds is checked right away. It confirms with two stack samples and saves the evidence under `~/.omo/agent/omo-mods/herdr/freezes/`. When the window is stuck on a notification helper, the watchdog ends only the helper, so the window unfreezes where it is. Otherwise it ends the frozen window and runs `herdr` again in the same Terminal or iTerm2 tab. Either way, your panes and agents keep running in the server. `/herdr freeze notify` only alerts, and `off` disables it.

### Bundled skills

The authoritative routing table - each skill's trigger, exclusions, invocation mode
and body budget - is [docs/skills.md](docs/skills.md). The entries below are a
short tour; `/skills` shows what is actually installed and which copy wins.

- `watcher`: continue an authorized objective while the user is away and
  supervise every OmO session on this host and on configured omo-runner hosts.
  It discovers sessions in all directories, classifies health, chooses reversible
  defaults, clears reversible blockers, keeps one plain-text ledger, and delivers
  fixes as branches and PRs with CI watched. Destructive, publishing, credential,
  spending and merge decisions stay pending. It supersedes the old `handoff`
  skill and keeps the same authority boundaries.
- `readme-init`: create or update a project's README from its actual code, commands and existing docs, preserving user-written content. Use `$readme-init` or `/skill:readme-init`; this writes project documentation, not a model working agreement.
- `eli5`: explain topics, code, concepts, and errors for a specific age, grade level, job role, or family member. Use `$eli5 <topic>` or ask "explain this to my manager"; defaults to age 5 when no audience is given. Bundled from [DreambigOu/ELI5](https://github.com/DreambigOu/ELI5) under the MIT license.
- `browser-aside`: `$browser-aside` hands your session to the Aside browser's chat. Aside's chats then run on this session's model through OmO, with your accounts and fallbacks, while keeping Aside's computer use, memory and tools. When you say you're done there, Aside sends you back to the terminal and OmO continues with a summary. `/aside end` returns early. OmO can also drive Aside directly through its REPL.
- `herdr`: drive Herdr panes, tabs and agents from any agent client.
- `project-sessions`: explicitly create isolated tasks under one existing Herdr project group, then list or resume their OmO conversations from the main checkout. Use `/skill:project-sessions new <task>`, `list`, or `resume <task>`; Korean requests such as `새 작업으로 "로그인 수정" 열어줘` also work. Loading the skill creates nothing, and resume reuses the existing task instead of making another worktree. Same-directory reopens stay with OmO's native `/resume`; this skill is only for cross-checkout or project-group work.
- `claude-design`: `$claude-design <request>` creates, revises, validates, exports, or implements **Docs, Slides/PowerPoint, Design, and Dashboard** artifacts directly through OmO's signed-in browser, without Claude Code or a custom MCP server. Includes type-specific briefs and validation (including editable PPTX and dashboard metrics), design systems/artboards/prototypes, native todo/subagent coordination, and a typed local operation ledger for `$claude-design resume <run directory>`. Hosted work uses Claude plan usage; full-workflow performance is unbenchmarked.
- `prompt-builder`: type `$prompt-builder <task>` and OmO runs the task through the work prompt Q (OmO's creator) says he actually uses: `ulw explore` first, the end user and ideal state, gaps, a plan with QA scenarios, parallel `quick` tasks with strict verification, then a goal with `mass ulw loop`. It prints the composed prompt (your task, a short reading of it when the task is rough, then Q's prompt verbatim) and runs it in the same turn; `$prompt-builder preview <task>` only prints it. Explicit-only, instruction-only, and unbenchmarked.
- `rea`: `$rea <target and question>` reverse engineers a local app or binary through [Rea](https://github.com/morluto/rea) 6.8.0 or newer, which you install separately (`rea` on PATH; the skill's `mcp.json` starts `rea mcp`). It checks the live server's version, follows the workflow Rea ships with that version, and routes around two OmO gaps: guidance tools whose results miss their output schema, and `inspect_analysis_view`, whose schema is over OmO's MCP limit. The `rea` module keeps Rea's MCP tools blocked until the skill is invoked in that session. Explicit-only.
- `ci-test-rebuild`: rebuild a JS/TS repository's tests and checks to run locally with Bun instead of hosted CI: a targeted pre-push gate (`bun test --changed`, `bun check`, `bun fmt --changed`, plus a check that every changed source file is reached by a test), the fastest measured full run, removal of dependencies, configs and CI workflows that Bun replaces, and an optional private CI container where `git push ci` runs the full suite and rejects failures. Its `bench.ts` helper snapshots before and after and fails on slower checks, fewer tests, new dependencies or new config files. Use `$ci-test-rebuild <repo or goal>`.
- `create-skills`: turn reports, documentation, and real workflows into focused, evidence-backed skill packages. Use `/skill:create-skills <source or task>` or `$create-skills <source or task>`. For `/create-skills`, copy `~/.agents/skills/create-skills/assets/omo-command.md` to `~/.omo/agent/prompts/create-skills.md` and run `/reload`. Includes conditional authoring, evaluation/token-accounting, and source-provenance references; no performance improvement is claimed without a local evaluation.
- `init-readme`: `$init-readme <repo>` creates or overhauls the root README to a fixed professional section standard. Parallel `explore` agents gather file-cited facts (AGENTS.md and the old README are leads that must be confirmed against the code, never copied), a `writing` agent drafts from that evidence, only commands executed successfully in the run are shown, and an `ultrabrain` reviewer must return `VERDICT: APPROVED` before the README is written (three revise rounds, then it stops and reports). Writes only `README.md`; unbenchmarked.
- `pro-review`: an explicit second-opinion review through the guarded GPT-6 Pro browser workflow, with model-selection evidence and a verified report artifact. An optional workspace bridge lets a ChatGPT chat read the planned scope on demand over OpenAI's Secure MCP Tunnel (read-only; fixes come back as diffs that are never applied).
- `obsidian-vault`: use verified, relevant notes from an installed Obsidian app and an explicitly selected vault. It requires actual readable content, preserves source paths and timestamps, and does not bulk-import notes or modify a vault merely to test access.
- `notion`: use an already-authorized Notion MCP connection or an explicitly supplied API credential to fetch bounded, attributable excerpts. App presence, search titles, and credentials alone do not prove usable workspace content.
- `optimize-omo-config`: prepare repeatable role/category model recommendations from the host's real catalog, access checks, and versioned capability evidence. Keep the inventory and ranking policy fixed for a reproducible proposal, validate it, and obtain Pro review before claiming it ready; no live configuration is silently rewritten.
- `apple-home`: reads the Home app's rooms, accessories (with live state) and scenes, flips on/off accessories and runs scenes. Home has no AppleScript, so it uses the macOS Accessibility API. Locks, doors and garage doors are refused unless explicitly allowed.
- `apple-tv`: reads and controls the macOS TV app's local library and player through its AppleScript dictionary.
- `tv-detox`: cleans up a slow Android TV or Google TV over adb (inventory first, asks before each change, turns apps off instead of uninstalling, keeps an undo list) and optionally installs the MIT-licensed [TV Detox](https://github.com/Ansub/tv-detox) home screen from a reviewed upstream commit. Needs `adb` and a TV with USB/network debugging on the same network.
- `spotify`: reads and controls Spotify playback, track position, Spotify volume, shuffle/repeat, search and URI links through AppleScript.
- `finder`: reads selection/front-window/listing/info and supports reveal/open, folder creation, Finder tags, and explicitly gated Trash/eject operations.
- `iphone-mirroring`: drives the iPhone Mirroring app. It reports connection state, takes screenshots of the phone, handles Home Screen, App Switcher and Spotlight, launches apps by name, and taps, scrolls or pages, types (any script) and presses keys. Needs Accessibility and Screen Recording permission.
- `phone-facetime`: previews and opens Phone/FaceTime call URLs only after explicit confirmation, and reads visible call state, controls and recent calls. It never places a call for testing.
- `macos-settings`: reads common Mac settings, opens System Settings panes, and changes appearance or volume; Wi-Fi power changes require `--yes`.
- `moffice`: Microsoft Word, Excel and PowerPoint through their AppleScript dictionaries. It reads, creates and edits documents, workbooks and decks, and exports them to PDF. It also reports which other Office apps (Outlook, OneNote, Teams, OneDrive) are installed.
They are installed into `~/.agents/skills` the first time OmO starts with this extension, and only if you don't already have a skill with that name, so nothing ever collides. When a bundled skill is retired, an unedited copy moves to the restorable `/skills` trash; an edited copy is kept, becomes user-owned, and is reported once. The Skills tab shows installed copies as *imported* from `omo-mods (bundled)`.

### Left to OmO itself

These overlap with what OmO already does, so the extension doesn't duplicate them: steering a running turn (just type and press Enter) and queueing a follow-up (Alt+Enter), stopping (Esc, `/goal pause`, `/loop pause`), fallback chains (`/fallback`), model profiles (`model_profile`), MCP servers (`/mcp`), installing extensions (`omo install`, `omo remove`), browsing
(OmO's native `browser` skill), and repository knowledge bases (`init-deep` writes
hierarchical `AGENTS.md` files; the skill catalog covers skill behavior instead).

## Safety

- The dashboard listens on `127.0.0.1` only, unless you turn on `/mods remote`. It checks the `Host` header, which blocks DNS rebinding.
- Chats reach OmO through its local session socket, which only your user can open. The browser only ever gets message text, tool names and model names, never headers, keys or account details.
- Every data route needs a per-launch token, which is carried in the URL fragment. Actions accept the token only as a header.
- Imported skills are copied, never executed.

## Development

```sh
bun install
npm run link-host    # links your installed OmO engine for typechecking and the pool integration test
npm run check        # tsc + bun test
npm run compat       # check against the latest OmO release (or: -- installed, -- 5.0.0)
```

**Preflight.** `npm run preflight -- latest` (or `installed`, `beta`, an omo-ai version, or an engine folder) checks a new OmO build against everything omo-mods needs from it: engine internals, extension events, session methods, exports and the repair recipe. It packs and unpacks the candidate into a temp folder without installing it or running any scripts, so it takes a second or two, prints PASS/WARN/FAIL grouped by the feature that would break, and exits 1 on any FAIL. `--port` also dry-runs the repair-recipe port when the build has no recipe, and `--json` prints the report as JSON. The list it checks is `src/modules/guard/contract.ts`, the same list the startup guard uses.

**Releasing against a moving OmO.** OmO ships several betas a day, so a release is gated on the newest one. `npm run compat` does the following:

1. Installs the candidate into a throwaway folder; your real OmO is never touched.
2. Points the typecheck and tests at the candidate's engine.
3. Runs the typecheck, the full test suite, the seam probes and an extension-API diff against the last passing build.
4. Restores the link.

A pass records the engine build in `package.json` (`omoMods.testedWith`) and writes `compat/reports/<version>.json`. A build with no reviewed repair recipe is reported with a `!` warning and does not fail the run: it runs on the extension's own pin and block steering, and the Usage pane says so (`Engine repair ...: priority order and session stickiness ignored; only pins apply`). Users on a newer OmO are still covered by the guard at runtime.

A module is a function `(pi, hub) => void`. It can register slash commands, hooks and a dashboard section with `hub.register({ id, title, state, action })`. Add yours to `MODULE_INFO` and `MODULE_LOADERS` in `src/modules/registry.ts`. Set `OMO_MODS_DISABLE=usage,activity` to switch modules off.
