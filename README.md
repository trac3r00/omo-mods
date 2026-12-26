# agent-mods

Install OmO mods, Claude Code mods, or both from this repository. You need
Bun and the host apps you select. On macOS or Linux:

```sh
git clone https://github.com/trac3r00/agent-mods.git
cd agent-mods
./install.sh
./agent-mods status
./agent-mods doctor
./agent-mods omo --version
./agent-mods claude status
./agent-mods update
```

`status` reports installed adapters (`none`, `omo`, `claude`, or `both`).
`doctor [--json]` checks both CLIs, device sign-in, and installed mods without
sending a prompt. It exits nonzero if no adapter is installed or an installed
adapter fails a check. Device sign-in does not prove model access.
`omo` and `claude` forward arguments to the existing mod commands, not to
the AI chat clients. On Windows use `.\agent-mods.cmd` from this folder
for these checks and commands; installation and updates remain platform-specific.

For unattended installation pass `omo`, `claude`, or `both` to `./install.sh`.
The `agent-mods` launcher in `~/.local/bin` updates the checkout once by
fast-forward and refreshes installed components only. Keep this folder in
place. Existing OmO package paths and the `omo-mods` command remain supported.
See [Claude Code setup](claude/README.md) for session transfer and settings.
The standalone download commands below install OmO only.

<p align="center">
  <img src="docs/images/dashboard-usage.png" alt="omo-mods dashboard: quota-aware account routing" width="880">
</p>

## OmO

**Mods for [OmO](https://github.com/code-yeongyu/oh-my-openagent), the terminal coding agent**. It is not a fork and not a separate app: it loads into your OmO as one package of independent modules that share a dashboard, a status line and a CLI. Install it, and OmO gains quota-aware account routing, a browser and phone chat on OmO's own session host, a Herdr control room, parallel worktree agents, phone alerts, a stuck-turn watchdog, pause and timers with laptop power safety, messaging from the terminal, and reviewed runtime repairs that survive OmO updates.

[![release](https://img.shields.io/badge/release-1.5.0-2e7d32)](CHANGELOG.md)
[![OmO tested](https://img.shields.io/badge/OmO%20tested-5.1.24%20to%205.1.188-6b4fbb)](docs/compatibility.md)
[![license](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

## What it provides

**[Private OmO sync](docs/sync.md)** (opt-in): exchange project conversation excerpts, selected memory notes, model preferences and activity counts through a private PVE container over SSH or a mounted folder. Recall uses local data even when the hub is offline.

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
| Models | **intelligence** | [Interprets follow-ups](docs/intelligence.md#version-15-understand-the-follow-up) with shared guidance and profiles for [Claude Opus and Sonnet 5.6](docs/intelligence.md#claude-56), Opus and Sonnet 5.5, Fable 5.1, Fable/Mythos 5.2, Haiku 5.5, Codex, Sol 6.2, Astra 6.3, Gemini Neon, Muse Ember 1.1 and DeepSeek V4.1 Flash/Fast. [Selects by upstream model and permitted tools](docs/intelligence.md#version-16-upstream-identity-and-permitted-tools). [Rechecks assumptions on repeated errors](docs/intelligence.md#version-14-test-the-premise) and checks [mapped TLA-ts models](docs/intelligence.md#unified-tla-bounded-verification) in trusted projects. [Controls and measurements](docs/intelligence.md). |
| Models | **gemini** | A short system prompt note for Gemini 4 Carbon, Neon and Hydrogen, aimed at each model's reported habits and worded to agree with OmO's own prompt, announced on a model switch like OmO's own presets (`optimized system prompt applied: gemini-4-neon`). Works under any provider's spelling of the model id. [Notes, thinking levels and limits](docs/gemini.md). |
| Chat | **chat** | OmO in your browser. Real OmO sessions on the shared session host: same extensions, skills, models and settings, streaming output, steering, images, questions as buttons. |
| Awareness | **dashboard**, **activity**, **herdr** | Herdr.app's omo-main right panel adds Git (branch vs default branch, branches, worktrees), OmO (session + todos), Quota (every account and limit window), and Agents beside Files and Changes. Subagent tabs and explicit `/activity` work in both Herdr hosts; terminal herdr no longer gets dashboard panes. |
| Throughput | **parallel**, **backlog** | Agents on their own branches in isolated git worktrees, with review, feedback and merge. A backlog that starts tasks by itself when subscription quota would otherwise reset unused. |
| Control | **control**, **notify** | `/pause`, `/timer`, a stuck-turn watchdog, low-battery pause and resume after wake. Push to ntfy or Pushover and shell hooks for blocked, done, paused, stall, incident and cap events. |
| Messaging | **slack**, **discord**, **kakao** | Read chats and draft replies from the CLI through official APIs (desktop app as fallback); Slack can also open conversations and preview/confirm status or DND changes. Sending and status/DND changes need your explicit approval; no test messages, ever. |
| Skills | **manager** | Browse, edit, import (GitHub, raw URL, folder), fork, disable and restore skills. Bundled skills for the messengers, Aside, pro review, Apple Home, iPhone Mirroring, Microsoft Office (Word, Excel, PowerPoint) and per-model working agreements (Opus, Fable, Sol, Luna). |
| Offload | **runner** | Remote jobs on hosts from `config-omo-runner.json`. `run` starts a one-shot worker; `resume` imports a transcript. Each gets a fresh checkout, home and session directory. On exit, the coordinator verifies results under `runner/jobs/<uuid>/result/` in its omo-mods data directory before deleting that job's remote files. For interrupted transfers use `runner pull <repo> --to NAME --job ID`. See [runner orchestration](skills/orchestrations/references/runners.md) and `/runner` for status. |
| Safety | **guard**, **repair** | An engine check on every start: an OmO update can only switch off the one feature it broke, never the session. Reviewed runtime repairs for the Claude and Codex account code, applied offline, and re-applied by themselves once OmO is closed after an OmO update. |
| Artifacts | **artifacts** | Installed agent instructions require cleanup of task-owned temporary files and retention of needed deliverables in the project, including test and failure teardown. Enabled in full and lite profiles; [behavior and limits](docs/temporary-artifacts.md). |
| Images | **media** | OCR and image generation through Codex or Grok, with generated files saved in the project. [Tools, authentication, and limits](docs/media.md). |

<p align="center">
  <img src="docs/images/dashboard-skills.png" alt="Skills tab: OmO default, custom, imported and project skills with import and collision checks" width="880">
</p>

## Install

omo-mods runs on macOS, Linux and Windows. Tested on macOS, Ubuntu 24.04 in WSL and Windows 11.

| | You need first |
| --- | --- |
| Every platform | [OmO](https://github.com/code-yeongyu/oh-my-openagent) and [Bun](https://bun.sh) 1.4+ or Node.js 24+ with its npm. No GitHub account is needed |
| macOS | Git |
| Linux and WSL | Git, `curl` and `unzip` (`sudo apt install git curl unzip` covers Git and what Bun's installer needs on Ubuntu). The dashboard opens with `xdg-open`; WSL without it uses the Windows browser. |
| Windows | Nothing else to install or update omo-mods. Features that run shell scripts or use Git, such as `/parallel` and remote runners, need [Git for Windows](https://git-scm.com/download/win): `winget install --id Git.Git -e`. |

WSL is a separate Linux computer to OmO: an install there and one on Windows share nothing, so install omo-mods on each side
you use.

**macOS, Linux and WSL**, one line (POSIX `sh`, so it works the same under sh, dash, bash and zsh):

```sh
curl -fsSL https://raw.githubusercontent.com/trac3r00/omo-mods/main/install.sh | sh
```

**Windows**, one line in **PowerShell**:

```powershell
irm https://raw.githubusercontent.com/trac3r00/omo-mods/main/install.ps1 | iex
```

It downloads omo-mods as a zip, without Git or Git Bash, and writes `omo-mods.cmd`, so `omo-mods` works in PowerShell, cmd and
Git Bash. Options come from the environment, for example `$env:OMO_MODS_REF = 'v0.10.0'` before that line, or from flags on a
saved `install.ps1`: `-Ref`, `-Dir`, `-Repo`, `-Uninstall`.

On every platform the command goes to `~/.local/bin`. If that folder is not on your `PATH`, the installer's last lines say what to add; do that and
open a new terminal. Then check it:

```sh
omo-mods status             # version, OmO registration, update check, OmO and repair state
```

On macOS and Linux, options pass through the pipe with `sh -s --`, for example
`curl -fsSL https://raw.githubusercontent.com/trac3r00/omo-mods/main/install.sh | sh -s -- --ref v0.10.0`.

You can also clone it yourself and run `sh install.sh` from the checkout (`--repo
<path>` installs from a local clone). The script clones into
`~/.omo/mods/omo-mods`, installs its one runtime dependency, puts an `omo-mods`
command in `~/.local/bin`, and runs `omo-mods setup --replace`: OmO loads this
copy, and any other registered copy is
unregistered so nothing loads twice; its files are left alone. Start OmO again
and the mods are live: status line, `/mods`, `/usage` and the rest.

Options: `--ref <branch|tag>`, `--dir <path>`, `--repo <owner/name|url|path>`,
`--uninstall` (or `OMO_MODS_REF`, `OMO_MODS_DIR`, `OMO_MODS_REPO`,
`OMO_MODS_BIN_DIR`). Requires git, Node.js 24+ (or Bun) and OmO; the builds it is
tested and repaired on are listed in [docs/compatibility.md](docs/compatibility.md), and any other build runs
under the guard, which switches off only what changed.

### What each platform can do

| Feature | macOS | Linux, WSL | Windows |
| --- | --- | --- | --- |
| Usage, account routing, dashboard, chat, skills, `/pause`, `/timer`, TX, direction and slop checks, `status`, `doctor`, `update` | yes | yes | yes |
| Herdr panels and subagent tabs | yes | yes | yes, in Herdr's default PowerShell terminals |
| Notification hooks | `sh` | `sh` | `cmd.exe` |
| Remote runners | yes | yes | needs Git for Windows and OpenSSH, and a key the runner accepts |
| Slack and Discord with a token; logins kept by `vaultwarden` | Keychain | desktop keyring, else a file only you can read | file encrypted for your Windows account |
| Laptop battery pause, desktop notifications | yes | yes; notifications need `notify-send`, or Windows under WSL | yes |
| `omo-open` file links | yes | needs `xdg-utils` | yes |
| Word, Excel and PowerPoint (`moffice`) | Microsoft Office | no: Microsoft Office does not exist for Linux | Microsoft Office |
| Process scans (`watcher`, `herdr` session finder), computer health, screenshots | yes | yes; screenshots need `grim` or ImageMagick | yes |
| Opening Aside | yes | no: Aside does not exist for Linux | yes |
| Slack and Discord without a token, KakaoTalk | through the Mac app | no: they read the Mac app's window | no: same reason |
| Notes, Reminders, Mail, Finder, Home and the other apps in `mac-apps` | yes | no: Apple's apps | no: Apple's apps |
| Freeze watchdog | yes | not needed: the freeze is a macOS notification helper of terminal Herdr | not needed |

A command that cannot work on a platform says why and changes nothing.

From a checkout you develop in: `omo install ./path/to/omo-mods`; `omo-mods
setup` tells you if another copy is still registered.

## Update

Run `omo-mods update` to download and run the installer, updating the
copy that provides your CLI. On Windows this works in PowerShell and cmd without Git: the folder is replaced as a whole and the
version before it stays beside it as `omo-mods.previous`, until the next update. An existing Git checkout is moved forward with Git.
Close OmO first if it says the folder is in use. It accepts `--ref <branch|tag>`, `--dir <path>`
and `--repo <owner/name|url|path>`, and honors the installer's environment
variables. Restart OmO or run `/reload` afterward.

You can also run the installer again (same command as above), or, without leaving OmO,
`/mods update`: it downloads `install.sh` (`install.ps1` on Windows) from GitHub and runs it
against the copy OmO is using, then reloads the session through OmO's own `/reload`, so the
new code is active in that session immediately. Other open OmO windows and the
shared session host pick it up when they restart or run `/mods reload`.
`/mods reload` reloads without updating.

This updates **omo-mods only**, never `omo-ai`. Installer dependencies use
public npm, not a machine's private registry. A signed-in `gh` is used for the download when there is one, and
is not required.

Updating **OmO** is a different thing: `omo-mods upgrade` moves OmO to a
reviewed version and re-applies the runtime repairs in one maintenance window.
A plain `omo update`, `bun add -g omo-ai` or `npm i -g omo-ai` rewrites the engine files and removes
the repairs; the next OmO session notices and re-applies them by itself once you have closed every
OmO window (see "Runtime repairs" below). `omo-mods repair status` shows the state.
A standalone OmO (the `get.omo.dev` installer) takes no repairs: update it with `omo update`. `omo-mods upgrade`
then changes nothing and says so, even when an older npm or Bun install is still present.

## Uninstall

1. Close OmO. To put OmO's own code back first, run `omo-mods repair revert`
   (otherwise the repairs stay until the next OmO update replaces those files).
2. Unregister it and remove the command (`omo-mods status` prints the registered path):

   ```sh
   sh ~/.omo/mods/omo-mods/install.sh --uninstall
   ```

   In PowerShell on Windows:

   ```powershell
   powershell -ExecutionPolicy Bypass -File "$env:USERPROFILE\.omo\mods\omo-mods\install.ps1" -Uninstall
   ```

   The folder in `~/.omo/mods/omo-mods` is kept; delete it by hand if you want it gone.

3. Optional: delete this extension's data (usage history, settings, dashboard state) in
   `~/.omo/agent/omo-mods`. Bundled skills it installed stay in your skills folder
   until you remove them with `/skills` or by hand.

## Troubleshooting

Start with `omo-mods doctor`: it checks registration, repair state and the installed
engine's actual contracts without loading the dashboard, changing files or using
the network. `--json` emits machine-readable results; `--engine-root PATH` checks
a particular installation. `omo-mods status` also checks for extension updates.
Both exit 1 when something needs attention; an untested version alone is advisory.

For bundle patches, `omo-mods hotfix status --json` checks the installed engine
and its runtime snapshots. `--engine-root` points to the **senpi** directory
containing `package.json`, not the parent `omo-ai` package. A manual `revert`
is not a permanent opt-out: startup or an OmO update can reapply matching fixes.

**Standalone OmO** (the `get.omo.dev` installer) is one compiled binary. `status` and `doctor` describe the
one your `omo` command starts, and the guard checks it by the names left in the binary, which shows that an
integration point still exists, not that it behaves the same. Runtime repairs and engine hotfixes cannot change
it, so `repair` and `hotfix` say so; pass `--engine-root` to inspect an npm or Bun install you also have.

`omo-mods doctor --fleet` runs the same read-only checks on this computer and on every machine
`hc machine ls` reaches (through `hc exec`) and lists what differs: the OmO engine version, which `omo` a
non-interactive login shell (scripts, `hc exec`, Herdr launches) runs compared with an interactive one, whether
the `omo-mods` command is on the PATH, the branch, commit and uncommitted changes of the omo-mods checkout OmO
loads, engine hotfix state, and other Herdr status reporters that compete with omo-mods'. Runners
(`omo-runner-*`, `bop-*`, `bob-worker`) carry no omo-mods by design and are not reported. Unreachable machines
are listed with the reason instead of failing the run. It exits 1 when it finds drift.

| Symptom | What to do |
| --- | --- |
| `not registered with OmO` | `omo-mods setup` |
| `another copy is registered and would load twice` | `omo remove <that path>`, keep one copy |
| `runtime repairs pristine` or `outdated` (often after an OmO update) | Nothing: they are re-applied automatically once every OmO window is closed (footer: `re-applied when OmO closes`; log in `~/.omo/agent/omo-mods/repair/auto.log`). With `OMO_MODS_AUTO_REPAIR=0`: close OmO, then `omo-mods repair apply` |
| `no reviewed runtime repairs for this OmO` | Compatible extension features still run. Try `omo-mods update` for new recipes. A recipe that covers only Anthropic account management shows as `runtime repairs pristine` plus a coverage note instead |
| `not in this extension's tested list` | It still runs: the startup guard switches off only features whose engine seams changed (`/mods health`) |
| `omo-mods: command not found` | `~/.local/bin` is not on `PATH`; the installer prints the line to add. On Windows add `%USERPROFILE%\.local\bin` to your user `Path`, then open a new terminal |
| Windows: `trust-load-mismatch`, or `omo install … exited with 78` | OmO 5.1.184 cannot start from a user folder whose name has letters outside the console's code page, such as Korean. Set the user environment variable `OMO_HOME` to a folder with a plain name, for example `C:\omo`, open a new terminal and run the installer again |
| Windows: `Git for Windows is required for this` | `winget install --id Git.Git -e`, then open a new terminal. The `bash` in `System32` is WSL and is not used |
| Windows: `Update failed` with `uv_spawn 'sh'` or `Executable not found in $PATH: "sh"` | This copy is from before the PowerShell installer. Run the PowerShell install line [above](#install) once; `omo-mods update` works from then on |
| Dashboard panels are missing | Run `omo-mods herdr install`, then switch Herdr.app to `omo-main`; terminal herdr has no dashboard panes |
| An agent tab shows old code | `/omo-mods reload` restarts this session's agent-tab views; `/reload` reloads OmO's side |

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
| `/mods [tab]` | Opens the console in your browser (tabs: chat, usage, skills, activity, setup); `/mods health` lists engine checks and background errors; `/mods update` updates and reloads; `/mods modules [list\|lite\|full\|on <id>\|off <id>]` chooses which modules load; `list` shows each module's state in this session (on, off, failed at import/init/startup) and what a reload will change |
| `/usage` | Quota and routing overlay in the terminal; `/usage account` picks the current provider's account or Auto. The pane separates last-used identity from the native account pin. Also: `web`, `refresh`, `pin <account>`, `priority a,b,c`, `paid never\|last-resort`, `steering on\|off`, `cap daily\|monthly <usd>\|off`, `snapshot`, `errors` |
| `/notify` | Phone push through ntfy or Pushover, plus shell hooks per event; `/notify ntfy <topic>`, `pushover <user> <token>`, `events <list>`, `hook <event> <command>`, `test` |
| `/watchdog` | Warns (or stops and continues) when a turn makes no progress; `/watchdog 10m notify`, `/watchdog 15m retry`, `/watchdog off` |
| `/backlog` | Tasks that start by themselves as `/parallel` agents when subscription quota would reset unused; `/backlog add [--model p/m] <task>`, `run <n>`, `remove <n>`, `auto on\|off [min%]` |
| `/parallel <task>` | Starts an OmO agent on its own branch in a new git worktree and Herdr workspace; `/parallel list`, `review <n>`, `feedback <n> <msg>`, `merge <n>`, `discard <n>` |
| `/herdr` | Herdr window health; `/herdr doctor` checks the window now (herdr-core health under Herdr.app), `/herdr freeze recover\|notify\|off` sets the freeze watchdog (terminal herdr only) |
| `/skills` | Browse, edit, disable, delete and restore skills; `/skills import <owner/repo \| github url \| https://…/SKILL.md \| path>`, `/skills new <name>`; `/skills groups [all \| only <group,...> \| on <group> \| off <group>]` chooses which bundled skill groups are installed |
| `/activity` | Explicitly opens a live Herdr pane with your background tasks and sibling agents; `/activity close`, `/activity web` |
| `/workcheck` | Read-only resume brief: session goal, pending questions, open todos, last direct check, token split and live context. Included with `handoff` in full and lite. No model call or automatic retry. |
| (redaction) | Hides API keys, tokens, private keys and passwords in the output of every tool, also `eval`, `read`, MCP tools and background notices, before the model sees it or the session file keeps it. The model gets a marker such as `[REDACTED:github-token]`; scripts still read the real value, and a call that would write a marker over it is refused. Values from the project's `.env*` files are recognized by a secret-looking name when they have 8 or more characters and look like a credential or a passphrase; short or word-like values such as `postgres`, placeholders and settings such as `PORT` stay readable. Text you type and `!` commands are left alone, and older session files are not rewritten. OmO saves background command notices before omo-mods sees them, so a secret printed by a background command can stay in the session file, hidden from the model; OmO's own `tools.bash.redactSecretsInOutput` setting covers that. It recognizes shapes, so an unusual secret can still pass. `/mods modules off redaction` turns it off for every project after `/mods reload`. |
| (eval-errors) | Marks failed eval runs as tool errors in the session record. A cell that handles a failed command and completes still succeeds. |
| (slop) | After each `edit` or `write`, lists the lines the session added that are narrating comments, lint or type suppressions, skipped tests, empty catch handlers, TODO stubs or matches of the project's own `.slop.json` rules, each with its fix. Lines that were already there are left alone. At the end of a run it asks once to fix what is still open. A line that must stay takes `slop-ok: <reason>`. Structural warnings about nested or unbounded retries, silent fallbacks, forwarding layers and duplicate logic never block or trigger a reminder. |
| `/harness` | One pass over the current change: direction, tests, stale parts, first-day questions, then commit or PR advice. `/harness status` reports without a model call and names languages nothing lints (from a tenth of the code files up), `/harness init` drafts `.harness.json`, strict lint and path rules. In a project with that file, `block` rules refuse edits by `edit`, `write` and `apply_patch` and stop `git push` or `gh pr create` run through `bash` when the commits being published break one or the check cannot run; changes made another way are caught at the end of the turn. Softening a rule in the same branch does not lift it. See [Tests that run themselves](#tests-that-run-themselves). |
| `/swarm <task>` | This model plans and judges, small models do the parts in parallel (`$swarm`) |
| `/dashboard` | Subagent tabs: `status`, `subagents on\|off`, `subagents max N`, `mouse on\|off`, `close`; Herdr.app's native OmO, Quota and Agents panels replace dashboard panes |
| `/pause` | Stops the current turn and holds automatic follow-ups (goal/loop continuations). `/pause` again, or just typing, continues where it left off |
| `/timer 25m` | Stops OmO when the time is up (`/timer 2h pause` pauses instead). Accepts `90s`, `25m`, `1h30m`, `2d`, `1w`; a bare number means minutes. A live countdown opens in a Herdr pane; `/timer off` cancels |

`/workcheck` reads the current session branch, including pre-compaction records
when OmO exposes the full path. Older hosts report only visible history. Token
counts cover complete assistant usage records on that path, not account billing;
the context line is OmO's current estimate and can be unknown after compaction.

The last check is a **command receipt**, not proof that the tree passes. It
recognizes direct test, lint, check and typecheck commands (for example `bun test`,
`npm run lint`, `pytest`, `cargo test`, `go test` and `tsc --noEmit`). A later
successful `edit`, `write` or `apply_patch` marks the check for rerun. Shell
chains, nested `eval` runs, external edits and other branches are not tracked.
`entry #…` is the session log ID of the result, not a test count. Command arguments and output stay out
of the brief. Goal and task text are visible, so review before sharing.

### Command line

`omo-mods help` prints the full list; the commands are:

| Command | What it does |
| --- | --- |
| `omo-mods --version` | Print this extension's version |
| `omo-mods status [--json] [--offline]` | Version, OmO registration, update check, installed OmO and its repair state; exit 1 if something needs attention |
| `omo-mods doctor [--json] [--offline] [--engine-root PATH]` | Read-only local registration, repair and engine-contract checks, including unreviewed OmO builds |
| `omo-mods skills health [--json]` | Read-only skill check: which copy of each skill is active and which are shadowed (with versions), and descriptions that route to a skill that is not installed (for example a retired `session-finder`); each finding names the owner (native, bundled, edited bundled, yours) and the fix that owner can make; exit 1 on a problem |
| `omo-mods doctor --fleet [--json]` | Compare OmO, omo-mods, hotfixes, `omo` on the PATH and Herdr reporters across every machine `hc` reaches; exit 1 on drift |
| `omo-mods setup [--replace]` | Register this copy with OmO (install.sh runs it); `--replace` unregisters other copies (files are kept) |
| `omo-mods export-setup [-o FILE] [--with-credentials]` | Pack this machine's OmO setup (models and roles, settings, providers, MCP servers, custom skills) into a `.tar.gz` with secrets redacted; `--with-credentials` adds `auth.json` |
| `omo-mods import-setup <FILE\|DIR> [--dry-run] [--with-credentials]` | Apply an exported setup: backs up what it changes, never overwrites your skills or providers, lists values to fill in |
| `omo-mods upgrade [version\|latest\|beta\|installed\|reviewed] [--no-wait\|--force\|--when-idle] [--allow-unreviewed]` | Update OmO and apply reviewed repairs; explicit manual opt-in permits a stock unreviewed release |
| `omo-mods repair status\|apply\|recover\|revert [--engine-root PATH]` | Offline runtime repairs (stop OmO first). A standalone OmO cannot be repaired. |
| `omo-mods hotfix status [--json] [--engine-root PATH]` | Inspect bundle fixes and runtime copies without writing. JSON lists the engine, targets and each fix's state, detail and matching file paths; for a standalone OmO, its version, `"standalone": true` and empty lists. `not-applicable` means a different target version or no matching code, not proof of an upstream fix. |
| `omo-mods hotfix apply\|revert [--engine-root PATH]` | Apply matching edits or restore known bytes. The tool-refresh fix preserves ongoing summaries on senpi 2026.12.19-12. A standalone OmO cannot be patched. |
| `omo-mods web [usage\|skills\|activity\|setup]` | Open the console in your browser |
| `omo-mods usage [status\|json]`, `usage snapshot [--write path]` | Usage, quota and token stats from stored data; a versioned machine-readable snapshot |
| `omo-mods proxy start\|stop\|status --provider opencode-go [--port N]` | Manage the OpenCode Go recovery gateway |
| `omo-mods activity [--watch]` | Background tasks and Herdr agents |
| `omo-mods timer [--watch]` | The running OmO timer |
| `omo-mods herdr doctor\|recover\|watch` | Check a Herdr window for a freeze, end a frozen one, or watch continuously; under Herdr.app, `doctor` reports herdr-core health |
| `omo-mods slack …`, `omo-mods discord …` | Messaging from the terminal (sends need approval) |
| `omo-mods aside-mcp` | Read-only MCP server that Aside starts itself |
| `omo-mods dashboard agent …` | Internal live view for subagent and background-job tabs |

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

### tx: the TX keyword, a smarter ultrawork

Write `TX` anywhere in a message (`TX 로그인 버그 고쳐줘`, `QA this release TX`) and omo-mods reads the request before
OmO does, then hands the agent a routing brief:

- **Intent.** One sentence on the outcome you want, with the scope and limits you stated ("report problems, do not
  fix them").
- **Dictionary.** For standard and heavy work a second, parallel call restates the request in Korean and English with
  the standard term for each vague, slangy or mistyped word (`딸깍` → one-click run), and names the usual AI answer so
  the agent can do better. It reads your recent turns and the direction and vocabulary in `.harness.json`. Your own
  words stay first. TX drops a restatement that adds a file, number, flag or side effect you did not mention, that
  loses, adds or reverses a "do not", or that changes a number or an upper or lower limit. These are pattern checks, so a subtler change of meaning can pass. A failed call only costs the
  dictionary; a slow one can hold the message for up to 16 seconds.
- **Finish check.** Work to deliver ends with `harness.mjs check`: the tests to run, stale references, direction and
  whether the change is ready for a commit or PR. The agent has to name a file and a check for each wish you made.
- **What is already there.** For work to deliver, TX lists up to five files that share words with the request, so the
  agent extends, replaces or deletes them instead of building a second one. This is a word match without a model call.
- **Reported problems.** A request about something broken points the agent at `max-test dogfood`: replay what the person
  did, then vary what could have mattered.
- **Skills.** Up to three installed skills, each with a mode only when the request asks for exactly that mode. The
  message becomes `$<skill> [mode] … <request>`, so OmO loads every chosen skill natively. A skill you name yourself
  (`TX $max-qa …`) wins. With explicit picks, only their catalog descriptions go to the classifier;
  browser availability and delegation choices still use the full inventory. TX never adds OmO's workflow skills
  (`ultrawork`, `mass-ulw`, `ulw-plan`, `ulw-loop`, `ulw-execute`, `ulw-research`, `hyperplan`); type one yourself to
  use it. Router text or a mode that would read as a workflow command is dropped.
- **Subagents.** For standard and heavy work, up to five parts worth delegating, each with the cheapest OmO category
  that can do it (read from the `task` tool) and whether it can run in parallel.
- **Connectors.** Up to four MCP servers or deferred tool groups the work needs (for example `mcp_context7` for
  current library docs).
- **Browser.** One policy replaces each browser skill's own "prefer me" default. A browser you name (`use ego-browser`,
  `$aside-browser`, `Bun.WebView`) wins; "don't use Aside" or "ego-browser 말고" removes it. Otherwise Aside leads, then
  ego-browser, the omowright `browser` skill and `Bun.WebView`, skipping any that is not installed or not running.
  Signed-in work ("log in", "my account") stays on your own browser and, when none is usable, the brief tells the
  agent to ask instead of using a headless one. Isolated work (scraping, a fresh profile, headless) never touches your
  profile, and QA of a local build uses `Bun.WebView`, falling back to omowright. Prompts that are not browser work get
  no browser line.
- **Depth.** TX's fixed directives are 69 bytes (`quick`), 223 (`standard`) and 145 (`heavy`), excluding
  tags, the variable brief and expanded skills. Heavy work (a new module, a migration, a cross-cutting refactor) gets
  high thinking and that short directive, not OmO's full `ultrawork` instructions. Type `ULW` or `$ultrawork` to load
  those. Ending a request with `- ULW` also makes it heavy, except in a `>` quote or code block. So does starting it
  with `ULW`, unless `쓰지 말고`, `없이`, `말고` or `빼고` comes right after; other refusals may still count as heavy.
  With `$ultrawork`, TX still chooses the depth. TX checks the model's proposed effort against the
  remaining work and uses the same signals offline. A definition like `TX what is a migration?` is quick;
  `TX can you fix this bug?` needs at least standard verification. `TX continue` during a database migration
  stays heavy. A long paste or question mark alone doesn't decide the tier. Thinking goes to low, medium or
  high for the turn and returns to your level afterwards; `"thinking": false` in `tx.json` turns that off.

For Heavy TX, if the outgoing request already contains the same expanded skill
at the same path, later matching invocations can refer to the full copy.
TX never edits the saved transcript. A fresh or compacted context without
that copy sends the full instructions again. See the [replay results](docs/prompt-footprint.md#heavy-tx-replay).

**Session context.** `TX continue`, `TX ㄱㄱ` and references to earlier work can use the current branch before
compaction. The original request still goes to OmO; the history is input to the router, not a second copy in your
message. A bare continuation can reuse the last substantive user request even when the router is offline.
Set `context` in `~/.omo/agent/omo-mods/tx.json`:

| Value | Conversation sent to the router |
| --- | --- |
| `auto` (default) | Recent turns for normal requests; full branch for continuations or references to earlier work |
| `recent` | Up to six recent messages and 3,200 characters |
| `full` | Read the active branch, prioritizing the opening goal, latest task and recent messages (64 messages, 12,000 characters) |
| `off` | Current request only |

**From proposal to action.** If the previous exchange on this branch was TX,
`작업 ㄱㄱ`, `ㄱㄱ`, `진행해줘` or `go ahead` can continue it without another TX
keyword or classifier request. This needs visible history and is disabled by
`context: "off"`. A new subject or a planner request (below) breaks the link. No old
instructions are replayed as permission. An unclear proposal still needs clarification.

**What you want now.** The same router request distinguishes making changes (`deliver`), answering or
advising without changes (`report`), and running a planner (`plan`). The router is told to treat a request
for a written plan as a report, not a planner invocation, but it can misjudge one. TX checks the full
current request, not history, for recognized change bans such as `수정 금지` or `do not edit`. A match
blocks `deliver` even inside quoted text or when it only concerns one file. If the router doesn't answer,
its reply is unreadable, or its flow is missing or invalid, TX uses the previous wording rules.
Continuations like `TX 계속` also use those rules for flow.

For implementation TX asks the agent to keep working after a progress update.
For investigation it asks for a structured choice before starting extra work,
when the question tool is available. Recognized change bans (for example `수정 금지`
or `do not edit`) always block delivery, while some other ways to forbid changes,
such as `고치지 마`, are left to the router. "~만" ("only") wording follows the
router's answer. When the wording rules decide, only `보고만`, `분석만`, `조사만`,
`검토만`, `계획만`, `설명만` and `리서치만` are treated as report-only (except forms
like `계획만 말고`). `고치지 마` has no protection in those rules either, so
`수정 금지` is the sure way.
If a completed model turn ends with a recognized bare continuation
question or implementation promise, TX can request **one** corrective turn.
This can use another model request. Cancellation, queued input, an actual
question-tool result, recognized permission requests, planner requests and
implementation requests with a named review (both below) suppress that retry.
It is not an autonomous loop or a guarantee of completion.

**Planners.** When you type a planner outside code (`TX $ulw-plan fix auth`, `$hyperplan`, `/skill:ulw-plan`), TX
tells the agent to follow it and stop at its own approval step. The message gets no added skill, delegation or
execution advice, though browser and connector lines can remain. A bare `ㄱㄱ` afterwards goes to OmO unchanged, while
`TX ㄱㄱ` is classified again. A planner command wins even when refused (`TX don't use $ulw-plan, fix the bug`).
For plain names, TX accepts `plan` only if OmO's scanner finds `ulw-plan` in the current request. Otherwise it
treats that reply as `report`. A `report` reply to `ulw-plan이 뭐야?` or a `deliver` reply to
`fix the ulw-plan parser` no longer triggers TX's planner instructions. This does not change OmO's own scanner.
Under the fallback rules, a scanned mention still counts unless TX recognizes a nearby refusal such as
`without ulw-plan` or `ulw-plan 없이`. A bare `ㄱㄱ` after a written plan can still resume work.

**Named reviews.** When TX resolves a request as `deliver`
and it contains `ultrabrain` or `architect` outside code and a word such as `review`, `리뷰` or `검토`, TX
advises the agent to get a required review before editing and lists delegated parts in order instead of in
parallel. OmO 5.1.184 has no `ultrabrain`; there the review goes to `deep`, as OmO itself maps the old name. If
neither is available, the brief tells the agent to say so and hold any edits that depend on it. A later `ㄱㄱ` still resumes the work. This is advice, not enforcement, and it only checks that
both words appear: `fix architect.ts after code review` matches too.

**Without the scanner.** If the OmO engine doesn't provide its keyword scanner, TX can't check the router's text.
It drops the router's intent, delegation and skill modes, and recognizes only planners typed as commands, such as
`$ulw-plan` or `/skill:ulw-plan`.

| `tx.json` key | Environment override | Values |
| --- | --- | --- |
| `view` | `OMO_TX_VIEW` | `inside` traces callers and invariants, `outside` checks a cold user journey and failure, `both` combines them. `auto` adds both on heavy work or resumption. |
| `dictionary` | `OMO_TX_DICTIONARY` | `off` skips the restatement and its extra model call. On by default. |
| `tools` | `OMO_TX_TOOLS` | `discover` prompts tool and skill discovery; `minimal` discourages redundant lookups. `auto` asks for discovery on work without a skill or connector. |

These are guidance, not access controls. The decision record includes the
resolved policy. They do not grant permissions or disable required checks.

TX takes up to 1,200 characters of user or assistant text per message. It excludes sibling branches, tool results,
thinking blocks, expanded skill instructions and old TX briefs. Common credential patterns are masked, not a guarantee
that text is anonymous. Use `off` for sensitive conversations. An explicitly configured router on a different
provider gets no history. If history is missing or the branch changes during the read, TX uses the current request.
With history, `last.json` records the turn count and structured choices instead of the classifier's free-form text.
`route.flow` keeps a valid router choice even with history; `policy.flow` shows what TX actually used.

The brief is a draft from a fast model: the agent checks it against the code and the request and drops what does not
fit. The router tries, in order, `model` from `~/.omo/agent/omo-mods/tx.json` (`provider/id`), small models of
the session model's family on the session's provider (Haiku for a Claude session), other small models there, then
the session model itself; a refusal such as a quota error moves to the next. Automatic fallback stays on the session's
provider. If no model answers, keyword rules choose up to one skill and the depth. In an earlier OmO 5.1.130
timing check with a Claude Opus session, Haiku answered in 2.4 to 6.3 seconds.

In one evaluation on 2026-12-21, `claude-haiku-5-5` with TX's checks classified all 60 blind requests
correctly in each of two runs, compared with 31/60 for the wording rules. It scored 72/74 on the combined
development and hostile sets. This measured flow, not skill selection, continuations or other router models.

In the editor, a `TX` that will arm the message is drawn in the same rainbow OmO uses for `ulw`, so you can see it
before sending; a `TX` that will not arm it (in code, a path, a negation) stays plain. `NO_COLOR` turns the rainbow
off, as it does for `ulw`. A notice such as `TX → browser + max-qa · standard · model` shows the choice, and `~/.omo/agent/omo-mods/tx/last.json`
keeps the last decision with its reason and any router failure. If the notice ends with
`not started: ultrawork (type $ultrawork to use it)`, the router suggested that workflow and TX left it out. You won't
see this when your request starts with a skill you typed. In `last.json`, `route.excluded` lists the same workflows,
and `route.dropped` lists the kinds of router output its command check removed (`mode`, `skill`, `intent`,
`delegation`, `connector`), not their text. Planner turns withhold more than it lists, and `last.json` can still hold
router output that wasn't sent. `TX` must be upper case and stand alone: `tx`,
`TX_ID`, `TXT`, code, paths and links never trigger it, and "TX 쓰지 마" or "without TX" turns it off for that message.
Messages from other extensions and agents are never routed.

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
accounts and this extension's registration are untouched. Reviewed builds are
listed in [docs/compatibility.md](docs/compatibility.md); an install repaired
with a recipe that was since removed is reported unsupported and is restored by
reinstalling a reviewed version, for example `omo-mods upgrade 5.1.28`. From 5.1.16 the skill cap is OmO's own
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

The page is on this Mac only (`127.0.0.1`).

### usage: quota-aware routing and usage tracking

- **Uses every account, in the best order.** Codex (ChatGPT) and Claude subscription accounts drain top to bottom. Until you set an order, autopilot drains the account whose weekly quota resets soonest first, because quota left at a reset is lost. Set your own order with the up/down buttons in the Usage tab or `/usage priority`, and yours wins. On OmO 5.1.90 and later omo-mods writes this order into OmO's own account order (the one its account picker reorders), so the pool itself ranks by it. OmO's `accountStrategy` setting still applies on top: `round-robin` rotates the same order per session.
- **Forecasts.** From recent readings it projects when each account runs out at the current pace (`at this pace Weekly runs out ~Thu 03:26`), and it notices when a weekly window is about to reset mostly unused. The status line shows the forecast for the active account when it's within 12 hours.
- **Keeps the cache warm.** A running conversation keeps one account and one prompt cache for as long as it can. On OmO 5.1.90 and later omo-mods sets no account pin of its own, because OmO gives a pin to every session at once. It writes the account order instead and leaves it alone while the account at its head is usable: a session moves only when its account is spent or blocked, and autopilot re-ranks the rest only then. A Claude session also keeps its own account when a higher one returns; a Codex session goes back to a higher account of an order you set yourself as soon as it is usable again. A pin you set yourself still moves every session. On older OmO builds with the runtime repair, the extension switches accounts only at the start of a new run, and only when the current account can't cover what a run usually costs (it learns that cost from your own usage); once a conversation has sat idle longer than the provider keeps a cache (30 minutes for GPT-5.6+, up to an hour for the Claude subscription), it moves back to your preferred account at no cache cost.
- **Cache limits across accounts.** The conversation and stable cache key survive quota failover; provider-owned cache contents are not copied between accounts. CH session totals retain past hits, while CH last reports the latest request. Only a provider's post-switch cache-read receipt proves the next account is warm.
- **Included quota before paid.** Codex credits and Claude extra usage are spent only after every account's included quota is proven gone. An account that would draw credits stays blocked while any account has included quota, and while the quota of any usable account cannot be read; an old reading that showed its window spent counts until that window resets. Set `paid never` to rule credits out entirely. Two limits on OmO 5.1.90: when every account of a provider is blocked, OmO's Codex pool still tries the blocked account due back first, so `paid never` cannot hold once every Codex account is on credits; and an account whose quota cannot be read stays usable when no account has proven included quota.
- **Subscription before pay-per-token.** A session on an `openai` or `anthropic` model moves to the same model on its subscription (`chatgpt-subscription`, `anthropic-subscription`) at the start of a turn while no fresh reading proves every account there is spent, and moves to the API only once one does. A model you pick by hand in a session is never moved this way; set `preferSubscription` to `false` in `usage/config.json` to turn the automatic move off everywhere.
- **API after the subscription.** When every ChatGPT or Claude login is freshly read as spent (windows at 100%, no usable credits or extra usage), the session switches to the same model on the paid API: `openai`, or `anthropic-api` then `anthropic`, whichever has a stored key. It switches back once a login has quota again, unless you picked another model in between. The API spend cap still applies.
- **Server errors pause only during a declared incident.** On a 5xx or overload, omo-mods checks the provider's status page for up to three seconds. If it declares an incident, the turn stops instead of hopping to another account or model, which throws the cache away. Otherwise, or if the page does not answer, OmO retries and then uses your model fallback chain. Timeouts always do that. Quota and auth errors still fall through natively: next account first, then your model fallback chain.
- **Tracks everything.** Per account: 5h, weekly and monthly windows, credits, sub-model limits (reserve pools, per-model availability), the OpenCode Go rolling, weekly and monthly windows, and API balances for OpenRouter and the Vercel AI Gateway. A CLIProxyAPI hub (the `cpa` provider in `models.json`) lists each of its Claude and ChatGPT logins with the same windows once its management key is saved in `~/.cpa/management-key`. When the provider's address is a public front (a reverse proxy that answers 404 for `/v0/management`), save the hub's direct addresses in `~/.cpa/hub-url`, one per line (for example LAN, then tailnet); they are tried in order before the provider's address. From your session logs: tokens, cache-hit rate and cost per day and per model.
- **Performance.** Response time (p50/p95), output tokens per second, error rate and cache savings per provider, a 48-hour hourly chart, per-project and per-session totals, and 5-hour usage blocks. OmO logs don't record time to first token, so it is shown as unavailable rather than guessed.
- **Other tools.** Token use from Codex CLI (`~/.codex/sessions`) and Claude Code (`~/.claude/projects`, interactive sessions only, so OmO's own Claude sidecar isn't counted twice). Neither log records cost, so none is shown.
- **Provenance.** Every reading is labelled *official* (read from the provider), *estimate* (projected, such as forecasts) or *stale* (the last refresh failed or is overdue).
- **Spend cap.** `/usage cap daily 20` or `monthly 200` limits pay-per-token API spend (subscription accounts don't count). When the cap is reached, new turns on API providers pause with a notice instead of running.
- **Provider status.** The Claude and OpenAI status pages (`status.claude.com`, `status.openai.com`) are read every 5 minutes and shown at the top of `/usage` and the dashboard. A session paused by an incident continues by itself once the page reports it resolved; set `autoResumeAfterIncident` to `false` in `usage/config.json` to only get told.
- **Your own error patterns.** `/usage errors server add <regex>` makes an error text count as an outage (pause during a declared incident), and `/usage errors account add <regex>` makes it count as an account problem (switch account, then the fallback chain). Yours are checked before the built-in lists. `/usage errors test <message>` shows how a message would be handled.
- **Snapshot for scripts.** `omo-mods usage snapshot` prints a versioned JSON document (`schema: omo-mods.usage/v1`) and exits `0` when fine, `3` for stale data, `4` when every account is exhausted and `5` when the spend cap is reached. The extension also keeps a copy at `~/.omo/agent/omo-mods/usage/state.json`.

It works by steering OmO's own credential pool: it writes pins and health blocks that every OmO process reads on its next request, including subagents, title generation, compaction and memory runs. It never refreshes native OAuth tokens itself or copies native credentials. Account labels never show an email address.

**Task model selection.** Before a task starts, the usage module checks its local snapshot without making a provider request. Category planning skips models with fresh evidence of exhaustion across applicable accounts. An explicit model pin follows the configured fallback chain, not an arbitrary paid model; a blocked pin with no eligible fallback stops before spawning. Unknown, stale or reset readings are not proof of exhaustion. The spend cap and subscription preference still apply.

### OpenCode Go recovery gateway

`omo-mods proxy start --provider opencode-go` starts a local gateway
on `http://127.0.0.1:44772` by default (`OMO_GO_PROXY_PORT` overrides the port).
Its local `/v1/...` routes forward to
`https://opencode.ai/inference/go/openai/v1/...`; for example,
`/v1/chat/completions` reaches the official DeepSeek chat endpoint. Set
`OMO_GO_PROXY_UPSTREAM` to override the upstream base
(`https://opencode.ai/inference/go` by default). When caller authorization
is absent, the Go credential comes from `OPENCODE_GO_API_KEY`, then
`OPENCODE_API_KEY`, then the `opencode-go` entry in OmO's `auth.json`.
Use `omo-mods proxy status --provider opencode-go` to inspect it and
`omo-mods proxy stop --provider opencode-go` to stop it.

In interactive sessions, when an `opencode-go` model is present in the registry
or catalog, the Go gateway starts in the background without delaying other modules. All four
supported Go APIs use the gateway when it advertises their capabilities:
OpenAI Completions, OpenAI Responses, Anthropic Messages and Google Generative AI.
Models retain their native API handlers and catalog metadata. The native Go provider still supplies request
authentication, `User-Agent` and `x-opencode-session`; the gateway adds its
configured key only when caller authorization is absent. JSON mode does not
auto-start or redirect the gateway. If startup fails, a warning says Go traffic
remains direct; periodic recovery restarts the Go proxy when needed.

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
token on stdin, never as a command argument; tokens are kept in the
macOS Keychain, encrypted for your account on Windows, or in the desktop keyring on Linux (a private file where there
is none). Setup scopes and permissions are in the bundled messenger skills.
Discord bots cannot read your private DMs; the Message Content intent and
channel permissions decide what is readable.

Drafts are staged locally (mode 0600). Sending needs the exact chat ID and the
exact staged text, after you approve it; a successful API send clears the draft,
and an uncertain send is never retried automatically.

`omo-mods slack status-set "Lunch" --emoji :rice: --expires 30m` previews the
change without contacting Slack. Review the text, emoji and expiration before
using the returned `rerun` command. It quotes the text for a POSIX shell.

On macOS, without a token, the commands fall back to the signed-in desktop app
through Accessibility (needs Accessibility permission and Xcode Command Line
Tools). Only recognised English labels and loaded content are supported, and
unsupported layouts fail explicitly; open the target chat yourself. A fallback
draft never presses Enter; an approved send presses it once and reports delivery
as unverified.

Bundled skill: `messenger`, one reference each for Slack, Discord and KakaoTalk
(KakaoTalk uses the existing kakao-messenger CLI on your PATH or at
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
- **Export setup / Import setup:** one `.tar.gz` with your models and roles, settings, providers, MCP servers and custom skills, secrets replaced by `<redacted>`, plus `apply.sh` for the new machine. Credentials are added only when you tick *Include credentials*, and only on this Mac. Import shows a dry run first, backs up every file it changes to `~/.omo/backups/`, and never overwrites your skills or providers.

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

Only enabled modules load. `/mods modules lite` keeps guard, usage, model-blacklist, daybreak, dashboard, herdr, redaction, eval-errors, handoff, artifacts and console. `/mods modules full` restores the default set, including `intelligence`. Both profile commands reset individual overrides. `/mods modules on|off <id>` adjusts single modules, and `OMO_MODS_DISABLE=a,b` takes precedence. Changes apply after `/mods reload`.

The selection lives in `modules.json` in the omo-mods data folder. If that file cannot be read or is not a valid selection, omo-mods warns at session start and loads the last selection that loaded or saved cleanly (`modules.last-good.json`), or the `lite` set when there is none. The broken file is left alone; the next `/mods modules` change moves it to `modules.json.broken-<time>` before saving.

### activity: background work, live

`/activity` opens a control room beside you in [Herdr](https://herdr.dev) showing:

- quota per provider, with the run-out forecast;
- running, queued and finished background tasks, with category, model and elapsed time;
- every agent pane (OmO, Codex, Claude, ...) with its working, idle or blocked state.

Pick an agent with ↑↓ (or j/k), then `enter` to jump to it, `s` to type a steering message into it, or `x` to interrupt it. This works across every agent in Herdr, not only OmO's own subagents.

Press `t` to switch to background tasks. For the selected task it shows tokens, cost, turns, context use and the tool running right now. `x` stops a running task, and `r` resumes a finished, failed or cancelled one. Both are sent to the session that owns the task, which carries them out with its own task tools, since only that session can.

Orphaned task records from dead sessions are counted as stale instead of cluttering the list. The activity pane opens only when you explicitly run `/activity`; background tasks never auto-open it.

### dashboard: native panels and subagent tabs

**Manage Machines** shows a known hostname first, for example `bob-mini (192.168.1.20)`. **Quick reconnect** is an explicit action for the last verified LAN connection. A reused IP, missing or changed host key, or a VPN route is not proof that the same machine is nearby. Use **Custom** to review the target instead.

**Quick Connect** keeps up to 12 successfully connected SSH destinations, not passwords, temporary machines or custom `--via` commands. Opening or refreshing Manage Machines checks key login for configured and remembered destinations without prompting for passwords. **Set up SSH** disappears when key login works. Otherwise, verify the host key first, then select **Set up SSH** and choose **1** for Windows, **2** for Windows administrators, or **3** for Mac/Linux to install `~/.ssh/id_ed25519.pub`. Windows administrators share a key file, so setup asks for separate confirmation. Enter passwords only at the SSH prompt. Setup verifies key login again after installation. **A** saves a direct alias instead of installing a key.

**Settings → Look → Unreachable spaces → Hide** hides offline remote spaces without closing them. When the machine reconnects, its spaces return. Use **Show** to inspect offline machines.

The **omo-main** layout's right panel gains six tabs beside **Files** and **Changes**, opened from the tab bar. Text in them can be selected and copied, and clicking a field in HUD copies its value. **HUD**, **Agents**, **Runners** and **Plugins** follow the AI in the focused pane; what they show for OmO is listed here, and [Claude Code](#claude-code-in-herdrapp) below:

- **Git:** the focused terminal's repository. *Branch* shows what the current branch adds on top of the default branch (commits, files changed, uncommitted work) and its pull request; *Branches* lists every local branch, newest first and searchable, with its pull request, how far it is ahead of or behind the default branch, and the worktree it is checked out in (click one to go to its space); *Worktrees* shows each checkout with its branch, uncommitted count and the Herdr sessions working in it, and opens a space for one that has none.
- **HUD:** the focused session: what it is doing, its branch, folder, session ID, last run, host, the clock and date, its model and OmO version; context as a meter; request count, cache hit (last request and whole session) and tokens; its todo phases with progress, goal and stuck-turn watchdog. Click the model name for a searchable model list and the effort levels; picking one switches this session (it takes effect within a moment, nothing is sent). Status lines that only repeat what is shown elsewhere (OmO Native, blocked models, session lifecycle) are left out.
- **Quota:** two tabs. *Subscriptions* shows every account's limit windows as bars with a pace marker (how much of the window has passed), reset times, forecasts, accounts at their limit or cooling down, which account OmO routes to, and provider incidents. *APIs* shows local spend today and this month per provider, Console budgets, balances and what each key can report. **Customize** reorders providers (↑ ↓), hides providers or single limits, pins up to four limits to the top, folds limits away as "on demand", and switches compact mode, exact reset times and an alert when a limit passes 90%; the layout is saved on this computer.
- **Agents:** what the focused OmO session has running: the session itself, its subagents (nested ones under their parent) with state, activity, todo progress, tokens and cost, omo-runner handoffs, its DAG runs (each node with its state and the subagent doing it), and its background work (monitors, background commands, eval cells). **Bots** lists personal agents outside OmO, each through its own interface: Bop (its CLI, over herdr-core on the machine it runs on), Hermes Agent, OpenClaw, Grok Build, the Grok Bot app (status only: it has no chat API), a Herdr terminal or any OpenAI-compatible endpoint. They are configured in `~/.config/herdr-app/omo-bots.json`; open one to see its status and send it a message.
- **Runners:** hosts are grouped by type: **This computer**, **Proxmox** containers and other **SSH** hosts. A shared container appears once, with **Local** and **via &lt;machine&gt;** tags for its routes. Click a host for its OmO sessions (folder, workflow, title, todo progress, last reply). While the tab is shown it re-reads the status cache and runs `omo-mods runner status` again once the cache is two minutes old; **Refresh** checks at once.
- **Plugins:** browse Skills and MCP by machine, using the inventories published by OmO sessions on this computer and connected Herdr machines. Browsing does not install or sync anything. Focus the owning session to use its controls or prompt templates.
- **Render panes:** a json-render UI (https://json-render.dev) an OmO session shows with its `render` tool opens in a pane to the right of that session (one per session, reused by later views; your keyboard focus stays where it was), drawn natively: `Stack`, `Text`, `Markdown`, `Button`, `Meter`, `Table`, `Listbox` and `Input`, with `$state` bindings. `setState` actions update it in place; any other action (a button such as Approve) ends the view and goes back to the session, which `render wait` returns. omo-mods installs the layout and mods into `~/.config/herdr-app` at OmO startup when Herdr.app is installed; `omo-mods herdr install` installs them on demand.

<a id="claude-code-in-herdrapp"></a>**Claude Code:** start `claude` in a pane and the same tabs show that session. No plugin or hook is needed; the pane's process leads to the session file Claude Code keeps for it, here and on connected Herdr machines (they need Bun or Node.js).

- **HUD:** title, state, permission mode, branch, folder, session ID, version, context as a meter, requests, cache hit, tokens, what the session costs at API prices, its task list, goal and how long it has been quiet. Click the model name to change the model and effort; Claude Code also keeps the choice as its default for new sessions. After Claude ends, **Resume in a new tab** opens that conversation again. Newer Claude models work without a task list.
- **Agents:** describe a task, choose **Agent**, **Team**, **Orchestrate** or **Runner** and click **Spawn**. Running agents have **Monitor**, **Message** and **Stop**; teams and orchestrations show each part with its state. **Handoffs** lists runner jobs with **Pull** and **Retry**. **Timers** stops Claude (and clears its goal only if its prompt is visibly empty) or pauses it after a time you set.
- **Runners:** the same hosts with their Claude Code version and open Claude sessions. **New Claude here** starts one there; **Open a copy** continues a session in a new tab and leaves the running one alone.
- **Plugins:** skills, MCP servers with their state in this session, plugins and agent types, for this session or for every machine. **Use** puts a skill in Claude's prompt without sending it. Servers reconnect, turn on and turn off in the running session; an added server connects when Claude next starts. MCP arguments, headers and variables are never shown.

**Team**, **Orchestrate** and **Runner** need claude-mods installed in Claude Code. **Orchestrate** and **Runner** plan only on Astra, Fable or Mythos, and **Runner** also needs claude-mods' own runner setup.

A click that needs Claude types into its prompt as you would: Claude does the work and uses your plan. It checks for a visibly empty prompt before submitting. If you have a draft, send it yourself or save it before clearing the prompt. If the panel cannot read the prompt, inspect the terminal before retrying. Avoid typing during delivery: screen inspection and submission are separate operations. In a tab with both, the focused pane decides. A Claude Code reached over `ssh` in a pane shows only its status.

In **Agents**, describe a task and click **Spawn** to start a background subagent in the focused session. Click its row to open the live monitor, or expand the chevron to message or stop it. **Handoffs** shows that session’s runner work; choose **All machines → Runners** for the full inventory.

Click **Background** or a running job chip for details. Only work published by the focused OmO session appears, not arbitrary shell processes. An unavailable feed is different from an empty one. Up to 12 ended jobs remain for an hour; changing goals clears ended history. Use `/tasks` in OmO for subagents and `/dashboard subagents on` for automatic monitor tabs.

**After a restart:** a kept Herdr.app terminal can resume automatically through herdr-core. If it returns to a shell, focus that terminal and choose **HUD → Resume in a new tab** in the `omo-main` right panel. This opens `omo --session` with the saved transcript and folder, without typing into the shell. The fallback needs a saved session recorded by this version, the original terminal and matching tab/space (or the same folder when the host supplied neither). A normal OmO quit clears the offer. If the original terminal is gone, run `omo --session <path-to-transcript.jsonl>` yourself. Terminal Herdr uses `[session] resume_agents_on_restore` in `~/.config/herdr/config.toml`.

**Sharing a session:** click **Session Ref** below **Session ID** to copy `omo://<host>/session/<id>` or `omo://<launcher>/<runner>/session/<id>`. **Session ID** still copies just the ID. Isolated jobs have a **Job Ref** ending in `/job/<id>`. Copying a reference does not open a connection or grant access. To message that session, run `omo-mods session send omo://imac/session/<id> "text"` (or `-` to read stdin), or have an agent call the `session_send` tool: it resolves `<host>` to this computer or the Herdr machine of that name or host (`hc machine ls`), runs `omo-mods session deliver` there over `hc exec --on <host>` (then `ssh` to `<runner>`), and the session takes the text as a message, or as a follow-up while it is busy. It needs no OmO account sign-in and reports `delivered`, `unresolved` (host not this computer or a Herdr machine), `unreachable`, `not_found` (no session with that ID on the host), `not_running` or `refused`. The receiving machine needs this omo-mods version; `omo-mods session resolve <ref>` only shows the route. Job Refs have no session to message.

**Runner sessions:** focus the SSH pane and select **HUD**. A direct `--session` launch uses the same panel as a local session, including the model picker, context, usage, collapsible todos and goal. The launcher must know the runner and transcript (use **Runners → Refresh**). The runner needs Bun, the OmO TUI control endpoint and the omo-mods dashboard modules. The panel checks the session ID and transcript path before reading state or switching models. It does not start or resume a session. Extension-only footer entries may be unavailable. **Agents** and **Plugins** still show read-only summaries for direct SSH. Isolated jobs without a TUI show only reported job data and the final exit code; a newer local session takes precedence.

**Windows:** use the same `omo-main` layout. The installer honors `HERDR_APP_HOME`, then `XDG_CONFIG_HOME`, otherwise `%USERPROFILE%\.config\herdr-app`. It looks for `hc.exe` or `herdr-core.exe` and `herdr-app.exe` on `Path` and in the per-user Programs folders. Set `HC_BIN_PATH`, `HERDR_APP_BIN_PATH` or `BUN_INSTALL` for nonstandard installs. Use `omo-mods herdr install` rather than copying individual mods: the installer also puts the shared remote transport in each mod's sandbox. A remote Windows machine needs Bun on `Path` and an OmO session running the dashboard extension to publish details and accept requests. Without the extension, only Herdr's live terminal report is available.

The layout follows Herdr 0.1.19's frame: the work area is one rounded sheet, pane headers take the running program's color and show its folder and branch, unfocused panes are veiled, and the status row is gone (the agent count is in the Agents heading).

In **Settings › Look › omo-main**, adjust **Pane gaps**, choose whether the **Sidebar button** folds to a rail or hides the sidebar, set **Space marks** to colors or letters, and choose whether **Helpers** start shown or folded. You can also show or hide each right-panel tab independently: **Files**, **Changes**, **Git**, **HUD**, **Quota**, **Agents**, **Runners**, and **Plugins**.

Switch layouts with:

```sh
herdr-app do layout.switch '{"name":"omo-main"}'
```

In Herdr.app OmO's footer is hidden, since the HUD tab shows the same; `/dashboard footer native` brings it back and `/dashboard footer hidden` hides it again. Terminal herdr keeps the native footer, and the todo widget always stays. No dashboard panes open in either Herdr.app or terminal herdr: the bottom HUD row, clock, roster, Actions column, navigator splits and chat maximize/restore widget have been removed. Terminal herdr keeps subagent tabs and explicit commands such as `/activity` and `/timer`.

Inside either Herdr host, each running subagent, monitor or background command can still open a background tab without changing the main session's layout or taking focus. Agent tabs show the live feed, tool results, model, tokens, cost, context and todo progress. Type a message and press Enter to send it through the owning OmO session; Esc clears, Ctrl+O goes back to OmO, and Ctrl+C clears the input or closes an empty tab. Arrow keys and PgUp/PgDn scroll. Job tabs keep `j/k`, `G` (live), `o` (back), and `q` (close). Tabs close when their work finishes; pinned tabs remain until closed.

`/dashboard` or `/dashboard status` reports the current activity and tab settings. `/dashboard subagents on|off` controls automatic tabs; `/dashboard subagents max N` sets the limit (1-8, default 6). `/dashboard close` closes subagent tabs; turn automatic tabs off as well to keep running work from reopening them. `/dashboard mouse on|off` controls the agent-tab back button only, with native scrolling and selection preserved by default. `/omo-mods reload` restarts this session's agent-tab views that run older code, without reloading OmO.

OmO publishes owner, HUD and background-job snapshots under `<agentDir>/omo-mods/dashboard/{owners,hud,jobs}/<pane>.json` whenever it runs in Herdr in TUI mode, even with automatic tabs off. HUD snapshots include plain todo phases and keep the launched OmO version. The current extension API makes extension statuses and the git branch available only to a custom footer, so snapshots have empty `statuses` and omit `branch` instead of replacing the native footer; the OmO panel asks git for the branch in the session's folder itself. A session on another Herdr machine is read there, from `~/.omo/agent/omo-mods` in that machine's home.

### control: pause, timer, watchdog

Built for long unattended runs and laptops:

- **Pause:** `/pause` interrupts the current turn and holds automatic follow-ups. Type a message, send RPC input or run `/pause` again to resume. Held text and images replay in order. An external answer to a pending question stays with that question and does not resume a paused session.
- **Timer:** `/timer` checks its deadline every few seconds rather than relying on one long sleep, so it survives the laptop sleeping and works for days or weeks.
- **Laptop mode (automatic):** on battery at 10% or less, OmO pauses, and plugging in resumes it. Change the threshold with `pauseBelowBatteryPercent` in `~/.omo/agent/omo-mods/control/config.json`; `0` turns it off. Closing the lid sleeps the machine. If a turn died from the lost connection, OmO continues where it stopped once the network is back after wake.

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

omo-mods also runs inside [Herdr.app](https://herdr.dev), the desktop window over herdr-core (`hc`). herdr-core is a different program from the terminal `herdr`: terminals are addressed like `t7`, the window is driven by the `herdr-app` CLI and terminals by `hc`. omo-mods picks the host from the pane's environment: `HERDR_ENV=1` with `HERDR_PANE_ID` means terminal herdr, `HC_TERMINAL_ID` means Herdr.app. If both are set, terminal herdr wins.

The same features work through a translation layer:

- Native OmO, Quota and Agents panel tabs replace dashboard panes. Subagent and background-job views open as background tabs. Explicit activity, runner and timer panes still split beside the session's own pane (`herdr-app do pane.split`, focus restored); pane ids are hc terminal addresses.
- Explicit panes are sized by their share of each split (the same weights a drag sets, through `herdr-app do layout.resize`). A new pane's size shows once the window draws that tab. `zoom on|off` isn't honoured; the toggle works.
- Sibling agents come from `hc ls` plus `herdr-app ls`. Focus uses `herdr-app do agent.focus`, steering `hc send`, interrupt `hc interrupt`.
- Space naming renames the session's Herdr.app space. `/parallel` runs `git worktree add` into `<repo>-worktrees/<slug>` and opens it as a new space.
- Notifications are the system's own: macOS notifications, Windows toasts, or `notify-send` on Linux.
- OmO reports working, blocked (permission, question or auth) and idle as OSC 7501 records under the app name `omo`, so Herdr.app's agent list, badges and `hc wait` see it. The same records reach Doriterm and headless `hc`, which share herdr-core; `/herdr` names the window that shows the session.
- Runner work uses herdr-core whenever `hc` is installed: a new space while a Herdr.app window is open, else an `hc` terminal on this computer that Doriterm lists. A running job shows as `omo-runner`, `working`; `hc ls --label runner=NAME` lists one runner's terminals. Without `hc`, it opens in terminal herdr.

Binaries: `HC_BIN_PATH` (else `hc` or `herdr-core` on PATH, else `~/.local/bin/herdr-core`) and `HERDR_APP_BIN_PATH` (else `herdr-app` on PATH, else `~/.local/bin/herdr-app`). `HERDR_BIN_PATH` still selects the terminal herdr CLI.

### Tests that run themselves

The `harness` module does four things without being asked. The first three need a `.harness.json`, and the first also
needs a project you told OmO to trust, because it runs the project's code:

- **Runs the tests a change reaches when the turn ends**, also when only a test file changed. It follows imports from
  the changed files, so a small change runs a few files instead of the suite. A test that already passed on exactly the
  same code is not run again, here or in another worktree. A failure goes back to the agent, at most three times in a
  row; then you are told. It runs in the background for up to two minutes, and you can keep typing. A test it has no
  runner for (it knows bun:test, node:test, Vitest and Jest) is named once instead of being counted as done.
- **Shows what is there before the first edit in a folder.** If nothing in the session looked at that folder, the first
  code edit waits once and the agent gets its files, users and tests.
- **Sends back an export the project already has** under the same name in another file, once.
- **Points the first test edit of a session at `max-test dogfood`** for a reported bug, in every project.

Changes that were there before the session are left alone. Imports do not show every dependency, so run the full suite
once before you merge. By hand: `harness.mjs test`, `harness.mjs map <file>`, `harness.mjs existing "<request>"`.

### Spaces that notice each other

Herdr spaces sit side by side; each task that edits files belongs in its own worktree and branch (`/parallel <task>`).
There is no parent space that every task has to go through. The `worktrees` module watches the seams: when a session
edits a file that another live session edited in the last four hours, the agent is told which space and how long ago.
In the same checkout the first such edit waits once, so the agent rereads the file instead of overwriting it; sent again,
it goes through. On another branch the edit goes through with a note that the branches will meet at merge. A session that
opens in a checkout where another one works says so. A subagent counts as part of the session that started it. It sees
the `edit`, `write` and
`apply_patch` tools on this computer, not files changed by a shell command.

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

- **Accurate status.** The extension replaces OmO's built-in Herdr reporter. It reports working, blocked and idle, counting background tasks and monitors, and claims the pane with the command Herdr resumes it with (`omo --session <file>`). It uses whatever agent label Herdr detected, because Herdr ignores reports under a different label, and with OmO's Claude Code sidecar the pane reads as `claude`.
- **Freeze watchdog (macOS).** Herdr 0.9.1's window process can stop drawing and stop reading input while the server stays healthy (herdr issues #4540 and #3213). Every 10 seconds the watchdog checks whether the window has stopped reading its socket. A window that has been waiting on a notification helper (`terminal-notifier` or `osascript`) for a few seconds is checked right away. It confirms with two stack samples and saves the evidence under `~/.omo/agent/omo-mods/herdr/freezes/`. When the window is stuck on a notification helper, the watchdog ends only the helper, so the window unfreezes where it is. Otherwise it ends the frozen window and runs `herdr` again in the same Terminal or iTerm2 tab. Either way, your panes and agents keep running in the server. `/herdr freeze notify` only alerts, and `off` disables it.

### Bundled skills

The authoritative routing table - each skill's trigger, exclusions, invocation mode
and body budget - is [docs/skills.md](docs/skills.md). The full list with versions,
modes, benches and origin is [docs/custom-skills.md](docs/custom-skills.md). The entries
below are a short tour; `/skills` shows what is actually installed and which copy wins.

- `watcher`: continue an authorized objective while the user is away and
  supervise every OmO session on this host and on configured omo-runner hosts.
  It discovers sessions in all directories, classifies health, chooses reversible
  defaults, clears reversible blockers, keeps one plain-text ledger, and delivers
  fixes as branches and PRs with CI watched. Destructive, publishing, credential,
  spending and merge decisions stay pending. It supersedes the old `handoff`
  skill and keeps the same authority boundaries.
- `eli5`: explain topics, code, concepts, and errors for a specific age, grade level, job role, or family member. Use `$eli5 <topic>` or ask "explain this to my manager"; defaults to age 5 when no audience is given. Bundled from [DreambigOu/ELI5](https://github.com/DreambigOu/ELI5) under the MIT license.
- `herdr`: drive Herdr panes, tabs and agents from any agent client, and list which coding agents (Claude, Codex, OmO) are running in any terminal, with a guarded kill by PID.
- `orchestrations`: type `$orchestrations <task>` in an Astra, Fable or Mythos session and that model only plans and judges: it writes one brief per job, starts a child OmO session for each on an efficient model from your OmO categories (default `unspecified-low`, skipping Astra, Fable and Mythos; or a model you name) in a pane to its right, a new tab, or as a child task under it; when this computer is busy, on the runner with the most room, shown in Herdr as its own space and returned as a patch; waits for their reports, runs each job's checks itself and sends failures back. On any other model the planner refuses and says to switch. Remote runner work on its own (offload a long job, collect results, set up the pool; formerly the `omo-runner` skill) selects it automatically through `references/runners.md`; planning stays explicit.
- `session-continuity`: continue an OmO conversation somewhere else without copying its transcript. `$session-continuity apps <thread-id>` reopens an OmO desktop (omo-apps) thread in a new Herdr tab or Terminal window with its full history and goal; `$session-continuity new <task>`, `list` or `resume <task>` create isolated task checkouts under one existing Herdr project group and list or resume their OmO conversations (Korean requests such as `새 작업으로 "로그인 수정" 열어줘` also work). Same-directory reopens stay with OmO's native `/resume`.
- `claude-design`: `$claude-design <request>` creates, revises, validates, exports, or implements **Docs, Slides/PowerPoint, Design, and Dashboard** artifacts directly through OmO's signed-in browser, without Claude Code or a custom MCP server. Includes type-specific briefs and validation (including editable PPTX and dashboard metrics), design systems/artboards/prototypes, native todo/subagent coordination, and a typed local operation ledger for `$claude-design resume <run directory>`. Hosted work uses Claude plan usage; full-workflow performance is unbenchmarked.
- `max-build prompt <task>` (formerly `prompt-builder`): OmO runs the task through the work prompt Q (OmO's creator) says he actually uses: `ulw explore` first, the end user and ideal state, gaps, a plan with QA scenarios, parallel `quick` tasks with strict verification, then a goal with `mass ulw loop`. It prints the composed prompt (your task, a short reading of it when the task is rough, then Q's prompt verbatim) and runs it in the same turn; `$max-build prompt preview <task>` only prints it.
- `max-build master [focus]` (formerly `master-prompt`): OmO runs gabriel's "the master prompt (fix any vibecoded project)" on the project: it reads every prompt you wrote about it in every agent's sessions on this machine, says what it could not read, writes down what you really want, questions the big decisions, plans a cut with before and after numbers, and proves what it claims. The first reply is a report that ends by asking whether to go ahead; nothing is cut before you say yes. The article's text ships unchanged in `skills/max-build/references/master-prompt-article.md`.
- `max-build`: describe the finished result. OmO can select the build workflow from an ordinary request, then pick relevant skills, tools and checks as the work changes. `$max-build <task>` explicitly adds Q's full work prompt; `$max-build preview <task>` only prints it.
- `max-qa`: ask “QA this release” to try real journeys and report problems, not change the product. Ask to fix the gaps too for a checked repair loop. Acceptance criteria, release gate scripts and claim audits use the same entry point. `$max-qa` replaces `$qa`.
- `max-fast`: optimize speed or size. Measure the same workload before and after and reject gains that break behavior, including cancellation and recovery.
- `max-test`: replay a reported problem and vary its circumstances (`dogfood`), run the requested tests, write regressions, fuzz inputs or rebuild slow test loops. Running tests alone does not authorize edits. New tests must detect the fault they target.
- `max-eval` (explicit only): `$max-eval reduce cost per resolved ticket without losing accuracy` builds or reuses an evaluation, freezes its scoring inputs and tests one change at a time. Use `$max-eval build <task>` for a baseline without edits to the product, or `$max-eval tune <goal>` to require an existing evaluation. These replace `$build-eval` and `$hillclimb`. A new evaluation pauses for input and grader approval. Model runs require an approved budget.
- `swarm` (explicit only): `/swarm <task>` keeps every decision with the current model and gives small models parts of at most three files, each with a check that can fail. `swarm.mjs` reruns those checks, so a false "done" does not count.
- `init`: one skill for five kinds of project-writing work, each its own mode: `rules` (create or update a repo's root Rules.md of DO/MUST rule records grounded in project docs), `readme` (create or refresh a README from the repo's code, manifests and commands), `readme-overhaul` (overhaul the root README from file-cited explore evidence with an independent review gate), `skill` (author or revise Agent Skill packages from reports, docs and workflows) and `verify` (write a short project skill that builds the product, runs it on throwaway data and tries to break it). Use `$init <mode> <task>` or `/skill:init <mode> <task>`; with no mode named it picks the one whose trigger matches and reads only that mode's procedure.
- `notes`: answer from an already-authorized Notion connection (`notion` mode) or an installed Obsidian vault (`obsidian` mode) with bounded, attributable excerpts. App presence, search titles and credentials alone do not prove usable content, and a vault is never modified to test access.
- `vaultwarden`: unlock a Vaultwarden (or Bitwarden) vault through the official `bw` CLI and use its saved usernames, passwords and TOTP codes to sign in to sites and tools. After a one-time `setup` in the user's terminal (API key and master password, proven and then kept in the macOS Keychain, encrypted for your Windows account, or in the Linux keyring), `ensure` logs in and unlocks again by itself whenever the CLI is locked, logged out or expired, and parallel agents share one unlock. Secrets are filled from code, piped, or copied with a clipboard clear, never printed or put on a command line; a login is refused for a site its saved URIs do not cover. Read-only: it never edits vault items.
- `optimize-omo-config`: prepare repeatable role/category model recommendations from the host's real catalog, access checks, and versioned capability evidence. Keep the inventory and ranking policy fixed for a reproducible proposal, validate it, and get an independent review before claiming it ready; no live configuration is silently rewritten.
- `mac-apps`: one entry point for the Mac's own apps, each with a stdlib Python helper and its own reference: Notes, Reminders, Calendar, Mail, Contacts, Photos, Shortcuts and Maps (AppleScript); Finder selection, listings, tags and gated Trash/eject; System Settings panes, appearance, volume and gated Wi-Fi power; Home rooms, accessory state, scenes and toggles (Accessibility API; locks, doors and garage doors refused unless explicitly allowed); the TV app's library and player; Spotify playback, volume, shuffle/repeat and search; Phone/FaceTime call URLs (opened only after explicit confirmation, never placed for testing), call state and recents; and iPhone Mirroring state, screenshots and navigation (needs Accessibility and Screen Recording permission).
- `moffice`: Microsoft Word, Excel and PowerPoint, driven through AppleScript on macOS and COM on Windows. It reads, creates and edits documents, workbooks and decks, and exports them to PDF. It also reports which other Office apps (Outlook, OneNote, Teams, OneDrive) are installed.
They are installed into `~/.agents/skills` the first time OmO starts with this extension, and only if you don't already have a skill with that name, so nothing ever collides. When a bundled skill is retired, an unedited copy moves to the restorable `/skills` trash; an edited copy is kept, becomes user-owned, and is reported once. The Skills tab shows installed copies as *imported* from `omo-mods (bundled)`.

The bundled skills come in four groups: **core** (build, test, QA, speed, PRs, project docs; always on), **operations** (Herdr, runners, supervision, model routing), **productivity** (Mac apps, Office, chat, notes, logins, ELI5) and **specialized** (explicit-only eval, hillclimb and Claude artifact workflows). Every group is installed unless you opt out: `/skills groups off productivity` takes that group's unedited copies out of OmO's skill list (they move to the `/skills` disabled folder, nothing is deleted) and `/skills groups on productivity` puts the same copies back. Edited copies stay active, and skills you disabled yourself stay off. The group of each skill is in [docs/skills.md](docs/skills.md#skill-groups).

### Left to OmO itself

These overlap with what OmO already does, so the extension doesn't duplicate them: steering a running turn (just type and press Enter) and queueing a follow-up (Alt+Enter), stopping (Esc, `/goal pause`, `/loop pause`), fallback chains (`/fallback`), model profiles (`model_profile`), MCP servers (`/mcp`), installing extensions (`omo install`, `omo remove`), browsing
(OmO's native `browser` skill), and repository knowledge bases (`init-deep` writes
hierarchical `AGENTS.md` files; the skill catalog covers skill behavior instead).

## Safety

- The dashboard listens on `127.0.0.1` only. It checks the `Host` header, which blocks DNS rebinding.
- Chats reach OmO through its local session socket, which only your user can open. The browser only ever gets message text, tool names and model names, never headers, keys or account details.
- Every data route needs a per-launch token, which is carried in the URL fragment. Actions accept the token only as a header.
- Imported skills are copied, never executed.

## Development

```sh
bun install
npm run link-host    # links your installed OmO engine for typechecking and the pool integration test
npm run typecheck    # check against the linked engine without emitting files
npm run ci           # local typecheck, build, dist parity, Bun and Node skill tests
npm run check        # check against the newest reviewed full-routing release
npm run compat       # check against the latest OmO release (or: -- installed, -- 5.0.0)
```

`npm run link-host` links the engine of the OmO that `omo` starts. For a standalone OmO it downloads that engine
once from npm into `.host/`. Local CI says so when it ran on a different engine than `omo` does.

`npm run check` installs its candidate in a temporary folder, temporarily
relinks `.host`, runs the contract checks, typecheck, build and both test
suites, then restores the original engine link. Use `npm run check -- installed`
to test the linked engine instead. Both commands rebuild `dist/`.

**Preflight.** `npm run preflight -- latest` (or `installed`, `beta`, an omo-ai version, or an engine folder) checks a new OmO build against everything omo-mods needs from it: engine internals, extension events, session methods, exports and the repair recipe. It packs and unpacks the candidate into a temp folder without installing it or running any scripts, so it takes a second or two, prints PASS/WARN/FAIL grouped by the feature that would break, and exits 1 on any FAIL. `--port` also dry-runs the repair-recipe port when the build has no recipe, and `--json` prints the report as JSON. The list it checks is `src/modules/guard/contract.ts`, the same list the startup guard uses.

**Releasing against a moving OmO.** OmO ships several betas a day, so a release is gated on the newest one. `npm run compat` does the following:

1. Installs the candidate into a throwaway folder; your real OmO is never touched. When your standalone OmO is newer than npm's `omo-ai`, `latest` is that release, tested on the engine it names.
2. Points the typecheck and tests at the candidate's engine.
3. Runs the typecheck, Bun tests, seam probes and an extension-API diff against the last passing build.
4. Restores the link.

A pass records the engine build in `package.json` (`omoMods.testedWith`) and writes `compat/reports/<version>.json`. A build with no reviewed repair recipe is reported with a `!` warning and does not fail the run: on an engine that ranks accounts itself (OmO 5.1.90 and later) it steers through OmO's account order and health blocks; on an older engine it runs on the extension's own pin and block steering, and the Usage pane says so (`Account-routing repairs ...: priority order and session stickiness are not verified; native account behavior applies.`). Users on a newer OmO are still covered by the guard at runtime.

A module is a function `(pi, hub) => void`. It can register slash commands, hooks and a dashboard section with `hub.register({ id, title, state, action })`. Add yours to `MODULE_INFO` and `MODULE_LOADERS` in `src/modules/registry.ts`. Set `OMO_MODS_DISABLE=usage,activity` to switch modules off.
