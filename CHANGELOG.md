# Changelog

All notable changes to omo-mods. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/) (pre-1.0: minor versions may change behaviour).

From 0.9 omo-mods installs from GitHub with `install.sh`; it is no longer
published to npm (`"private": true`). Earlier releases went to the maintainer's
private npm registry; the public npm package stopped at 0.3.0.

## [Unreleased]

### Added

- **Herdr.app: the Claude Code panels do what the OmO ones do.** Change model and effort; spawn, message, stop and watch agents;
  start claude-mods teams, orchestrations and runner jobs; schedule a stop or pause; use skills, manage MCP servers and plugins; open
  Claude on a runner; resume a session that ended. The effort shown is the one in use, also before the first reply.
- **Herdr.app: the OmO tab is now HUD, and the right panel follows Claude Code too.** Focus a pane running `claude` and **HUD**,
  **Agents**, **Runners** and **Plugins** show that session: model, context, tokens, price and tasks; subagents and background
  commands; each runner's Claude version and open sessions; skills, MCP servers, plugins and agent types. OmO panes look and work as
  before, and your tab choices are kept.
- **Secrets stay out of the conversation.** The new `redaction` module hides API keys, tokens, private keys and passwords in tool
  output from the model and the session file (background command notices only from the model). It is on by default and
  covers every tool; OmO's own setting covers `bash` only and starts off. Scripts keep the real value, and a marker cannot be
  written over it. `/mods modules off redaction` turns it off.
- `mac-apps` machine health lists the processes that hold the most memory, compressed and swapped memory included, and the ones
  left behind by a program that is gone.
- `finish-pr` knows the everyday phrases from [tstack](https://github.com/t3dotgg/tstack): `full send` (to a merged PR),
  `full stop` (to a PR you merge), `babysit`, `modernize` and `take over`. Only your own words in the request count.
  `reorient` answers "catch me up" with whether the old work is still needed. TX routes these phrases without a model too.
- `max-test` looks your npm dependencies up in the [TLA-ts bug index](https://www.tla-ts.com/bugs.md) with
  `known-bugs.mjs`, and describes how to find, audit and prepare a report. It never submits one by itself.
- `$init verify` writes a short `verify` skill for a project: build it, run it on throwaway data, try to break it, say what it
  showed. omo-mods has its own in `.agents/skills/verify`. The idea is from
  [Boris Cherny's Claude Code tips](https://x.com/bcherny/status/2135821789733499201).
- `$max-qa council` and `sol loop` have models from other providers review a change in rounds, an idea from
  [tstack](https://github.com/t3dotgg/tstack). A bug is fixed everywhere the change has it, from round 3 reviewers see only
  what changed since the last round, closed findings stay closed, and bugs that were there before the change do not block it.
- Windows and Linux: `omo-mods slack|discord login` and `vaultwarden` keep logins (encrypted for your account on Windows, in
  the keyring or a private file on Linux); `omo-open` file links, desktop notifications, the battery pause, session reopening
  in a new terminal, watcher and session scans, computer health, screenshots and Herdr's PDF and image previews work there
  too. `moffice` drives Microsoft Office on Windows. The README table names what stays macOS-only and why.
- `npm run ci` runs both suites on Windows and Linux as well and fails when one of them fails or was not checked.
- `npm run ci` runs `bun lint` with type-aware rules and no warnings allowed. Contributing now needs Bun 1.5+.
- Runner jobs start from Windows. Their paths on the runner were built with backslashes, so no job could launch or be collected.
- An OmO installed with `sudo` on Linux gets its engine hotfixes in the copy you run, instead of a background error in every session.
- `max-test` and `swarm` find Git's `sh` on Windows without it being on `Path`.
- The pre-push hook checks the commits you push instead of whatever the folder holds, so an uncommitted fix no longer hides a
  broken commit. A failed rerun also withdraws the earlier pass.
- `omo-mods upgrade` stops a program only when it is OmO: a file named `omo.js` in another project is left alone.
- Herdr's Quota panel finds Bun outside `~/.bun`, instead of saying "Cannot read subscription pins". `/bot status` asks a remote
  Linux or Windows machine for its app the way that system names it.
- `vaultwarden` replaces a session file that others could read instead of writing the new key into it.
- `$max-test dogfood`: replay a problem someone reported, change one circumstance at a time, then cover every allowed pair
  of values. `scenarios.mjs` works out the cases. TX points requests about something broken at it.
- `harness.mjs test` runs only the tests a change reaches and skips one that already passed on exactly the same code, also
  in another worktree. In a trusted project with `.harness.json` it runs by itself when a turn ends, and a failure goes
  back to the agent up to three times.
- Sessions in different Herdr spaces are told when they edit the same file. In one checkout the first such edit waits once
  so it cannot overwrite the other's work; on two branches it goes through with a note.
- `harness.mjs existing` and `harness.mjs map` show what already does a job and who depends on it. TX adds the first to its
  brief. The first code edit in a folder nobody looked at waits once and shows the second. An export that repeats another
  file's is sent back once.
- `$max-build prompt ask <idea>` turns a rough idea into a request that carries what only you and the project know.
- TX restates standard and heavy requests in precise Korean and English, explains slang and typos, and names the usual AI
  answer to beat. Your own words stay first and win; a restatement that adds a file, number or action, or loses a limit,
  or adds a ban you did not ask for, is dropped. Turn it off with `"dictionary": "off"` in `tx.json`.
- `.harness.json` states a project's direction, vocabulary and PR size. The new `harness` module refuses edits and pushes
  that break a `block` rule, also when the same change softens that rule, flags exports removed while editing, and tells you when to commit, split or open a PR. It
  never commits. `/harness` runs the whole pass, `/harness status` only reports and `/harness init` drafts the file.
- `/harness` and `/harness status` name each language that nothing lints (JavaScript and TypeScript, Python, Go, Rust, Swift) and that
  makes up at least a tenth of the code files, in any project. `/harness init` drafts a strict lint setup and, where the code calls for it, rules for `main`/`renderer` style
  boundaries and `.hot.` files.
- `omo -p "/harness init"` and `omo -p "/swarm <task>"` wait for the answer and print it, and `omo -p "/harness status"` prints its
  report. They exit with 1 when there is something to fix or the model never started.
- `/swarm <task>`: the session's model plans and judges while small models do the parts. A script rejects vague or
  overlapping parts and reruns every check itself.
- `max-build` gains release gates for services with accounts, other people's data or payments, and first-day questions
  that challenge a change without seeing the author's reasons.
- Herdr's Manage Machines lists recent SSH destinations under **Quick Connect**, and **Set up SSH** installs a key or
  saves an alias from a local terminal. No passwords are stored.
- `bun run unified-TLA` checks TLA-ts, React `.tla` and Python `.tla.py` models through one plan and report, shared by
  the CLI, local CI and the trusted edit hook. [Setup and limits](docs/intelligence.md#unified-tla-bounded-verification).
- Remote jobs now use a dedicated `runner` policy: Luna Fast Medium, Sonnet Medium and DeepSeek Flash High. `omo-mods runner policy` shows the chain. Each job needs the three CPA models and a broker key reference on its worker.
- A report that admits something was not checked goes back to the agent once before the turn ends. It checks what your request
  or its own change depends on, or says what prevents it, and tests or removes reassurances it has no result for.
  [Details and limits](docs/intelligence.md#check-the-report-before-it-is-final).
- Intelligence v12 runs [bounded TLA-ts checks](docs/intelligence.md#unified-tla-bounded-verification)
  after mapped edits in trusted projects. Local CI checks the subscription fallback
  model alongside tests comparing its decisions to both providers' actual routing.

### Changed

- `harness.mjs test` stops its tests when it is killed or its terminal closes. Hanging tests used to keep running for days.
- The TLA-ts checker is `tla@0.0.24`; run `bun run unified-TLA --update tla-ts`. That version runs an `async` export as one
  step and passes models with a race across `await`, so unified-TLA calls a clean search of such a model `inconclusive`.
- Tested with OmO 5.1.188 (senpi 2026.12.23-4).
- omo-mods supports Windows and Linux as well as macOS. The README lists
  [what to install first and what each platform can do](README.md#install).
- **Intelligence v17** restores what replacing OmO 5.1.182's Opus 5.6 prompt had lost: the form of the handoff block the
  `todo` tool asks for, taken from the engine for each model, and rules against ending a turn with work left or
  staying silent about unrelated defects. [Live comparison](docs/intelligence.md#version-17-the-omo-51182-prompts).
- A server error pauses OmO only while the provider's status page declares an incident. A single 503 used to stop the turn;
  now OmO retries and then uses your model fallback chain. `pauseOnServerError` still turns the pause off entirely.
- TX sends no dictionary request before a typed planner, and looks for installed browsers only for browser work.
- Bundled skills use the tool, skill and command names of OmO 5.1.184.
- An ordinary turn starts one Git process in the background instead of ten that blocked OmO (232 ms to 6 ms in a test
  repository). An idle session writes one state file every five seconds instead of four, and the Herdr arranger runs `hc`
  less often.
- Synced peer history sends only excerpts that match your message when any do.
- `max-build`, `orchestrations` and `claude-design` send library and documentation research to `explore`, since OmO
  retired `librarian`. `max-build` also suggests `/goal-wake lanes` when a goal only waits on child tasks.
- For work to deliver that fits no specialist skill, TX is now told to pick the general build skill instead of none.
- The slop checker reads file names with Korean letters or spaces as written, follows custom Git diff prefixes and no
  longer stops on an untracked link.
- `max-build` runs every check it can before reporting; `UNKNOWN` now needs a named blocker.
- The `todo` module is gone. OmO's own todo tool now accepts close wording and refuses the rest with suggestions, while
  the module could tick a different task: `Deploy the production build` finished `Deploy the staging build`.
- `npm run link-host` and `npm run compat -- latest` use the engine of a standalone OmO when `omo` starts one. They used an
  older npm or Bun install. Local CI says so when it ran on a different engine than `omo` does.
- Status messages now reach herdr-core in the encoding it reads. A one-word message used to hide an OmO session's busy or
  blocked state in `hc`, Herdr.app and Doriterm, and other messages never appeared.
- `omo-mods runner run` and `resume` use herdr-core whenever `hc` is installed, so jobs also start with no Herdr.app window
  open and show in Doriterm as busy. `hc ls --label runner=NAME` lists one runner's terminals. Finish runner work still
  open in terminal herdr before updating: with `hc` installed, omo-mods no longer looks for it there.
- Usage scans no longer slow down on long session logs that mention `usage` outside assistant replies, and the
  dashboard clips plain ASCII lines faster under Node. Output and saved usage state are unchanged.
- TX now asks its existing router whether to make changes, report findings or run a planner. Mentioning
  a planner need not start a planning turn. Typed planner commands still win, and recognized change bans
  block delivery even in quotes. Some other bans, such as `고치지 마`, and "~만" wording, such as `계획만 작성해줘`,
  follow the router's answer. Continuations and replies without a usable flow keep the wording rules.
- **Heavy TX work no longer loads OmO's `ultrawork` instructions by itself.** It keeps high thinking and gets a
  short directive; type `ULW` or `$ultrawork` for the full instructions. TX no longer adds any OmO workflow skill
  you didn't type. The notice and `last.json` name the ones it left out, unless the request starts with a typed
  skill. After a planner such as `$ulw-plan`, TX adds no execution advice or corrective turn, and a bare `ㄱㄱ` goes
  to OmO unchanged. Requests TX recognizes as implementation get review-first advice, not enforcement, if they name
  an `ultrabrain` or `architect` review. A closing `never implement` blocks delivery,
  `계획만 말고 구현해줘` means implement under the fallback rules, a closing `- ULW` outside quotes and code selects
  heavy, and a leading `ULW 쓰지 말고` or `ulw-execute` no longer does by itself.
  [Details and limits](README.md#tx-the-tx-keyword-a-smarter-ultrawork).

### Removed

- Two engine hotfixes no current OmO needs: `mcp-schema-cache`, which OmO has had since senpi 2026.12.12, and
  `replay-history`, which only matched senpi 2026.12.14-5. On an older OmO, update it instead.
- OpenGateway support: the peak and discount notices (shown as `Error: OpenGateway peak pricing`), the price line above
  the editor, `/usage opengateway`, the balance reader with its Chrome profile, and the `window` alert only they sent.
  Models you configured on OpenGateway keep working, and their local spend still counts.

### Fixed

- Two quick `/mods` calls open one dashboard instead of starting two servers, and a session that ends while the dashboard is
  still starting no longer leaves its server running.
- In a project with `.harness.json`, every `git push` and `gh pr create` in a command is checked, not only the first, and `--tags` and
  `--mirror` check the commits they send. A push command that is only quoted text or a comment no longer starts a check, and a
  refused edit names the right line.
- `omo-mods upgrade` reports why an installation failed even when a paused background service cannot be restored either.
  Before, only the restore problem was shown. Ctrl-C while those services are being restored no longer leaves some of them paused.
- The repository is public: installing and updating need no GitHub sign-in, and an expired one no longer stops them. The
  licenses of the OmO and Senpi excerpts in the repair recipes are in `THIRD-PARTY-NOTICES.md`.
- **Windows:** `install.ps1` installs and updates omo-mods from PowerShell without Git or Git Bash, and `omo-mods update` and
  `/mods update` use it. They used to stop at `uv_spawn 'sh'`. A copied folder without Git history can be updated too, and
  `omo-mods status` checks GitHub for its newest version.
- `omo-mods repair` leaves an older npm or Bun install alone when `omo` starts a standalone binary, and says that the binary
  takes no repairs. It used to describe the old install, and `apply` acted on it.
- `/reload` on OmO 5.1.188 no longer reports that omo-mods left a timer open. That OmO loads the extensions again before it
  closes the previous session, and the dashboard started its timer in between.
- `omo-mods doctor --fleet` reads the engine of the OmO your own shell starts. With an older Bun install left beside a standalone
  OmO it could report the old one as outdated. For a standalone OmO that is behind it now advises `omo update`.
- **Windows:** `omo-mods doctor --fleet` reads Windows machines, and a message to a Session Ref reaches a session on one. Both ran
  `sh` there and reported a connected machine as offline.
- **Windows:** `install.sh` runs in Git Bash and also writes `omo-mods.cmd` for PowerShell and cmd. `omo-mods update` and
  `/mods update` find Git Bash themselves and never use the WSL `bash` in `System32`.
- **Windows:** `.harness.json` rules, the slop gate and model checks match `src/**` paths. Backslashes kept every rule from
  matching, so a `block` rule let the edit through. Pushes from the `powershell` tool are checked too.
- **Windows:** a standalone OmO is recognised, subagent tabs start in Herdr's PowerShell terminals, and
  `/omo-mods reload` finds them again.
- **Windows:** saving an SSH alias, sending an approved messenger draft, importing a skill from `C:\...`, engine repairs,
  notification hooks, `doctor --fleet`, the Herdr skill's detector and `compute.mjs` with files in subfolders work. Each
  relied on a POSIX permission, path or program.
- **Windows:** `runner push` and a pushed or launched project work from folders with spaces, `&` or a Git Bash `/c/...` path.
  A launch stops when its folder does not exist, and `omo-mods upgrade` sees only OmO's own processes.
- `omo-mods runner push` delivers unpushed commits, and repositories whose name has a space. The runner reported
  `unable to read tree` because the commits were never fetched there.
- **Linux:** opening the dashboard no longer ends OmO when `xdg-open` is missing. WSL uses the Windows browser.
- **Linux:** runtime repairs apply to OmO installed with Bun, which hard-links every file to its cache. They were refused with
  `Unsupported runtime layout`. The cache copy is not changed.
- **Linux:** usage totals credit a forked session's messages to the same file on every computer. The order depended on the
  file system.
- OmO no longer ends with an uncaught error when a command such as `/timer` needs `hc` and it is not installed.
- Daybreak models are available on a computer that has only the standalone OmO. The module stopped with
  `could not find the OmO engine for Daybreak`.
- `/omo-mods reload` restarts agent tabs of a standalone OmO as tabs, not as new OmO sessions.
- A checkout keeps LF line endings whatever Git's `core.autocrlf` says, so scripts run and bundled skills do not look edited.
- A runner job no longer hangs at a `>` prompt when its Herdr terminal opens slowly. The terminal cut the long start command
  at 1024 bytes; omo-mods now keeps the command in the job's folder and types a short one.
- Runner jobs start on a standalone OmO again. It refused the plugin switches omo-mods passes (`session initialization
  failed`); they now go only to an npm or Bun OmO, which needs them.
- A ChatGPT login that OpenAI still allows is no longer read as used up because a window shows 100%, which could move a
  session to the paid API early.
- When a pinned subagent model is out of quota, OmO's own fallback chains, such as Opus 5.6 to Kimi K3.1 Pro, now find
  whichever provider serves the next model, a subscription first.
- A Claude limit named by its display name (`Claude Opus 5.6`) blocks that model for subagents.
- Spend tracking and caps continue past a session record larger than 8 MB. They used to stop at it for good.
- A manual quota refresh no longer returns early because a smaller refresh was running.
- TX keeps the spaces and code indentation of your message. It used to collapse them.
- A chat page no longer sends a prompt or Stop to whatever session its terminal has since switched to, and a retry after a
  lost reply no longer sends the prompt twice or to another chat.
- Send and Insert in Herdr's Bots panel find their session.
- `/timer` in one session no longer cancels or overwrites a timer another running session set.
- Reloading OmO stops its wake recovery, and closes the port Aside used, so Aside can reconnect right away.
- The direction check sees where a patch moves a file, and checks the pushed branch when one command commits and pushes.
  The slop gate checks `apply_patch` edits.
- `/learning` accepts evidence from before a compaction.
- The Intelligence benchmarks run on a standalone OmO, which refused two of their options.
- Aside 2.26 no longer raises a false "no longer has capability-list" warning at start. That version marks tool
  results as untrusted for every model, so it has no list of trusted models.
- On a standalone OmO, agent tabs, `/activity`, `/timer` and the runner switcher open their view again. They
  started a second OmO in the pane, as did collecting a finished runner job and Aside's OmO server.
- `/mods health`, `omo-mods status` and `omo-mods doctor` check the standalone OmO that is running. They skipped
  the engine checks or described an older Bun or npm install. [What is checked](README.md#troubleshooting).
- The runner list counts sessions that run on a standalone OmO, and shows the version of the `omo` each runner launches.
- Daybreak uses the providers of a running standalone OmO. It took them from an older npm or Bun install, or failed
  without one.
- Herdr's OmO panel, `/usage`, `omo-mods usage` and the dashboard show the version of a standalone OmO. With an older Bun or npm
  install still present they showed that one, such as 5.1.164 while 5.1.184 was running.
- Runner jobs now wait for commands longer than 60 seconds. OmO moved such a command to the background, so a one-shot job
  ended early with exit code 0 and its remaining steps undone. Check older jobs that ran long tests or builds.
- A push that breaks a `block` rule in `.harness.json` is stopped on a computer without `node`, which a standalone OmO does
  not need. If the check cannot run in a project with that file, or cannot read one of the pushed branches, the push
  waits and the reason is shown. The project's own `bunfig.toml` and `.env` no longer affect the check.
- `omo-mods upgrade` changes nothing when `omo` is a standalone OmO and points to `omo update`. It worked on an older
  npm or Bun install instead.
- The new-version notice asks a standalone OmO's own updater. It read npm, which can trail it by many releases.
- TX sends a requested `ultrabrain` review to `deep` when OmO has no `ultrabrain`, instead of holding the edits.

## [1.5.0] - 2026-12-20

### Changed

- **Runtime performance optimizations for Bun 1.5 and Node 26.** Accelerated ANSI clipping and dashboard
  line fitting (`src/shared/ansi.ts`, `src/modules/dashboard/render.ts`), cached activity clock
  formatting with single-pass task/agent counts (`src/modules/activity/render.ts`), replaced
  character-by-character JSONC scanning with comment-token jumping (`src/shared/data.ts`), and moved
  `Ledger.scan` line pre-filtering onto raw UTF-8 buffers with in-place aggregation and a DST-validated
  `localDay` cache (`src/modules/usage/ledger.ts`, `src/modules/usage/util.ts`). Confirmed on a sealed
  evaluation (−45.125 ms per fixed batch, 95% CI [23.688, 68.125] ms, zero guardrail failures) while
  preserving Node 26 output parity.
- **Intelligence v11.** Batches independent reads and checks per eval step and adds offline batching
  measurement (`bench/intelligence-batch.ts`).
- Intelligence v10 shortens shared and per-model instructions, Gemini notes,
  artifact cleanup and Aside handoff guidance. TX sends only named skills'
  descriptions for explicit picks and avoids adding a second `$ultrawork`.
  [Offline footprint and session analysis](docs/prompt-footprint.md).
- Intelligence v7 revises Claude, Codex/Astra and Gemini Neon guidance for follow-ups,
  tool results and verification. Explicit Codex model IDs now support `codex.md`.
- TX can use recent turns or the active session branch across compaction. Set `context`
  to `auto`, `recent`, `full` or `off` in `tx.json`.
- TX checks effort against the work requested, including unfinished follow-ups, rather
  than using message length or a question mark as a shortcut.
- New `slop` module: after each `edit` or `write`, the tool result lists the lines this session added that
  are narrating comments, suppressions, skipped tests, empty catch handlers, TODO stubs or matches of the
  project's `.slop.json` rules, with the fix for each. At the end of a run it asks once to fix what is
  still open. It works without any skill loaded. `.slop.json` at a project root adds rules (`id`,
  `pattern`, `paths`, `fix`), ignores paths and turns kinds off; `slop-ok: <reason>` keeps one line.
  Local CI fails new slop lines since the upstream branch.
- `max-build` 2.10.0 adds `scripts/slop.mjs`. `check` fails lines a change adds: narrating or workaround
  comments outside a short keep list, lint and type suppressions, skipped or focused tests, empty catch
  handlers and TODO stubs. Each error names the fix. `prose` flags dashes, AI vocabulary, chatbot lines and
  filler in reports, PR bodies and commit bodies. A correction made twice now becomes a check (architecture,
  type, lint, test) before any rule text. `max-qa`, `max-test`, `max-fast`, `max-eval`, `finish-pr` and
  `init rules` follow the same order. Sources: Lauren Tan's "All Code Is Slop (Except Mine)" and pstack.

### Fixed

- kill_bash no longer fails with EPERM when a monitor's own exit removes its state dir at the same
  time (hotfix `monitor-state-dir-race`). The monitor schema now says that kill_bash stops a watch
  (hotfix `monitor-stop-hint`).
- **Over-budget context after compaction.** When an older completed answer alone exceeds the
  retention budget, summarize it instead of retaining it alongside its summary. The next user turn
  stays intact. Pinned briefs and in-progress tool exchanges keep their existing boundaries.
- **Long monitors.** On matching engine builds, explicit `timeout_ms` values up to 86,400,000
  (24 hours) now reach both validation and scheduling. The default remains five minutes. A timed
  monitor still stops its command at the deadline; it does not become a persistent watch.
- **Hotfix rollback.** Reverting one repair in a shared engine file preserves the other repairs.
  Files with unrelated edits are still left alone.
- **Eval error reporting.** Uncaught cell errors now mark the tool result as failed, including invalid
  monitor calls. Checking a failed command inside a successful cell does not turn the cell into a failure.
- **Compaction interrupted by MCP discovery.** Late tool registration no longer cancels an in-flight
  summary or leaves the paused turn waiting for a manual `/compact`. Explicit stops, model switches
  and transcript changes still invalidate the summary.

## [0.11.0] - 2026-12-16

### Added

- `/skills groups` lets you opt out of operations, productivity or specialized skills. All groups start
  enabled. Core stays on, edited copies stay yours, and switching a group back on restores its parked copies.
- TX chooses one browser for the task. An explicit choice takes priority. Signed-in work never silently
  falls back to a headless browser, and isolated work stays off your profile.
- `npm run release:tree -- <new-directory>` builds a clean runtime from committed source and checks the CLI version.
- `omo-mods skills health [--json]` is a read-only check of your installed skills. It lists the active copy of a
  skill and every shadowed one with their versions, and flags descriptions that route to a skill that is not
  installed (an old `herdr` pointing at the retired `session-finder`). Findings name the owner (native, bundled,
  edited bundled, yours) and the fix that owner can make; it exits 1 on a problem and never changes a file.
- **TX in rainbow.** A `TX` that will arm the message is drawn in the editor with the same rainbow OmO uses for
  `ulw`; one that will not (code, paths, negations) stays plain, and `NO_COLOR` turns it off. An editor another
  extension set is kept and gets the same highlight.
- `$max-eval` combines evaluation design and hillclimbing. `build` replaces
  `$build-eval`, `tune` replaces `$hillclimb`, and an improvement goal runs
  both as needed. An offline evaluator checks frozen scoring inputs, split
  leakage, trial budgets and paired confidence intervals before accepting a change.
- **TX keyword (`tx` module), a smarter ultrawork.** Write `TX` anywhere in a message and omo-mods reads it first
  and gives the agent a routing brief: the intent, up to three installed skills (loaded natively as `$skill` tokens),
  a delegation draft with OmO categories for standard and heavy work, and the MCP servers or tool groups to use. Guidance
  is sized to the task: fixed directives are 69 bytes for `quick`, 200 for `standard`, and 62 for `heavy`.
  `heavy` also loads OmO's own `ultrawork` skill. Thinking is set for the turn and restored afterwards. The router
  is a small model on the session's own provider with refusal fallback down to the session model, then keyword rules;
  `tx/last.json` records each decision. `TX` must be upper case and stand alone; code, paths, links, `tx`, `TX_ID`
  and negations ("TX 쓰지 마", "without TX") never arm it.
- **Herdr.app:** `omo-main` now includes Sidebar button, Space marks, and Helpers in Settings › Look, plus a switch for each of the eight right-panel tabs. Hiding the active tab selects the first visible tab or closes the panel if none remain.
- **Herdr.app:** the sidebar's **Manage machine** button opens a dialog that finds machines from your SSH config and
  known hosts, groups them by network (local, Tailscale/VPN), and connects one directly or after you edit its
  settings. The button shows how many remote machines are connected.
- **Herdr.app:** Ctrl-click (Cmd-click on macOS) on a terminal link opens it for the clicked terminal's machine:
  paths in the Files panel (or an editor or a read-only copy when Files is off), web links in the system browser,
  and a remote `localhost` URL through a temporary SSH forward. See `docs/herdr-links.md`.

### Changed

- Review, Aside and media load command-only code on first use. Generated `dist/` omits six development-only
  repair payloads. The compatibility table now distinguishes tested engines from builds with reviewed repairs.
- **Bundled skills:** the Max workflows now trace a request to the operation that controls the result
  and check what a caller can observe. The other project-owned skills distinguish similar requests
  that need different actions, such as inspecting a release and writing a release check.
- **20 bundled skills.** Seven older skills were folded into their hosts, and `max-eval` was added.
  `prompt-builder` and `master-prompt` became `max-build` modes (`prompt`,
  `master`); `notion` and `obsidian-vault` became `notes`; `appshot` and `sys-health` moved into `mac-apps`;
  `omo-runner` moved into `orchestrations` (runner work now selects it automatically; planning stays
  `$orchestrations`); `cleanup-worktrees` became `finish-pr` cleanup mode. Q's prompt and gabriel's article text are
  byte-identical. Unedited installed copies of the old skills go to the restorable skill trash on the next session;
  edited ones are kept and reported. Data: `docs/skill-merge-2026-12.md`.
- **Install with `sh`.** `install.sh` is now POSIX `sh` and prefers Bun for the CLI, with Node.js 24+ as a fallback.
  Run `sh install.sh` from an authenticated checkout; options pass through with `sh -s --`.
  `omo-mods update`, the setup bundle's `apply.sh` hint, the README and
  `docs/releasing.md` use the `sh` form. `| bash` keeps working.
- **Leaner repair loading.** Session startup and `omo-mods repair` import only the reviewed recipe for the installed
  OmO build, plus the build an unfinished repair transaction names, instead of every recipe (about 790 KB less code
  on a reviewed install; `omo-mods repair` on an unreviewed build loads none). Status, apply, recover and revert
  results are unchanged.

### Fixed

- Automatic subscription/API switches now affect only the current session, not the global default model.
- `/mods modules on|off` applies every listed ID or rejects the whole change. `/mods modules list` shows
  actual runtime failures and pending reloads. A failure in one module no longer stops the others starting.
- Linux runner probes use cgroup v2 CPU time where available instead of reporting other guests' load.
  macOS and hosts without those counters keep their OS load average.
- On Senpi `2026.12.14-5` only, the replay repair handles incomplete text and thinking blocks so follow-up
  prompts can proceed without changing saved history.
- Seven Herdr panels now refresh on Windows whole-folder notifications, including extended-length paths.
- **A broken `modules.json` no longer loads every module or gets overwritten.** A truncated, invalid or unreadable
  file used to load the full set silently, and the next `/mods modules` change replaced it. omo-mods now warns at
  session start, loads the last working selection (or `lite` when there is none), and moves the broken file to
  `modules.json.broken-<time>` before the next save. A missing file still means the full default.
- **`omo-mods update` on the private repository.** It downloaded `install.sh` anonymously and failed with
  `curl: (56) … 404`. It now fetches it through a signed-in `gh`, else with `GITHUB_TOKEN`, else anonymously, runs it
  only once the whole file has arrived, and says to run `gh auth login` when none works.
- **Updating a development checkout.** `install.sh` now names the work tree on checkouts that keep `core.bare=true`
  (it failed with "must be run in a work tree"), and stops with the reason instead of switching branches when the
  checkout has uncommitted changes.
- **Usage:** a CLIProxyAPI login whose usage endpoint answers HTTP 429 is not asked again for 30 minutes (longer when
  `Retry-After` says so), and while a login cannot be read it keeps its last good reading, marked with the error.
- **Herdr.app:** Right panels now follow the remote terminal shown over a local tab. OmO shows live status while its dashboard loads. If the remote session publishes no dashboard, OmO, Agents, Plugins and Quota explain what is missing and where to enable omo-mods.

## [0.10.1] - 2026-12-14

### Added

- Intelligence now covers Claude Fable 5.2 (also used for Mythos 5.2), Sonnet 5.5 and Haiku 5.5 next to Opus 5.5,
  GPT-6.3 Astra and Gemini 4 Neon. The prompts are rebuilt from each model's prompting guide and system card and
  written for OmO: the shared core now carries OmO's own working rules (batched reads in one `eval` cell, one
  `todo` item in progress, `task` children only for sizeable tracks, `tool.monitor` waits that end the turn,
  `ask_user_question` with a fallback for children, memory, tests without timing luck) and sends machine-readable
  replies with no code fence. On an eleven-task live comparison with five Claude models the new prompts made no worse
  decision than OmO's own, kept the requested format, and used about 12% fewer tokens in less time
  (`docs/intelligence.md`).
- `omo-mods doctor --fleet [--json]` compares every machine `hc` reaches: OmO engine version, the `omo` that
  non-interactive and interactive login shells run, the `omo-mods` command on the PATH, the omo-mods checkout's
  branch, commit and uncommitted changes, engine hotfixes and competing Herdr reporters. `doctor --host-facts
  --json` prints one machine's facts.
- `omo-mods session send <omo://ref> <text|->` and the `session_send` tool deliver a message to the OmO session
  a Session Ref names over the SSH/Herdr route the panel used (`hc exec --on <host>`, then `ssh` to a runner),
  with no OmO account relay sign-in. Results say `delivered`, `unresolved`, `unreachable`, `not_found`,
  `not_running` or `refused`; `omo-mods session resolve <ref>` shows the route (#68).
- `master-prompt` skill (explicit, `$master-prompt [focus]`): runs gabriel's "the master prompt (fix any vibecoded
  project)" on an existing project. It reads every prompt you wrote about the project in every agent's sessions on
  this machine (Codex, Claude, OmO, Gemini, OpenClaw, Hermes and more; bots such as Bop through their own tools) and
  says what it could not read. It then states your real intent, questions the big decisions, plans a cut with before
  and after numbers and proves its claims; the first reply is a report, and nothing is cut before you say go. The
  article's text ships unchanged in `references/master-prompt.md`; `SKILL.md` adds only the OmO adapter.
  Unbenchmarked.

### Fixed

- A local proxy left running by an older omo-mods (or started from another OmO runtime) is replaced when a session
  finds that its build differs: proxy state now records the built proxy code (`build`). Proxies used to keep
  serving the code they started with until the machine restarted.
- `omo`, `omo -r`, `omo -c` and `omo --session` open a session that OmO's multi-session host holds (one another
  session started by messaging it while its terminal was closed) as a normal OmO in that terminal again, with its
  extensions, Herdr status and omo-mods panels, instead of the bare attach view. The new `host-session-reclaim`
  engine hotfix waits for the session's current turn to end, has the host unload it and opens it here; when the host
  refuses (another terminal is attached) it attaches as before. `OMO_MODS_HOST_ATTACH=1` keeps the attach.

## [0.10.0] - 2026-12-13

### Removed

- Skills `side-hustle`, `cyber-bypass`, `pro-review`, `game-film`, `tv-detox`, `karpathy-prompt` and
  `browser-aside`. Independent review in `optimize-omo-config` now uses OmO's native `review-work` or a
  reviewer child instead of `pro-review`; Aside handoff stays in the `aside` module (`aside_handoff` tool,
  `/aside`). Unedited installed copies move to the restorable `/skills` trash on the next start.

### Changed

- Skills merged to cut the catalog from 44 to 25 entries (see [docs/skills.md](docs/skills.md)):
  `mac-apps` replaces `apple-suite`, `apple-tv`, `apple-home`, `finder`, `macos-settings`,
  `phone-facetime`, `spotify` and `iphone-mirroring`; `messenger` replaces `slack-messenger`,
  `discord-messenger` and `kakao-messenger`; `max-qa` replaces `qa` and includes all five modes;
  `session-continuity` replaces `apps-handoff` (`$session-continuity apps <id>`) and `project-sessions`;
  `herdr` absorbs `session-finder`. Helpers and their tests moved unchanged.
- Ordinary requests can select `max-build`, `max-test`, `max-fast` and `max-qa`
  without a mode name. Only explicit build calls compose Q's prompt. QA and
  test runs inspect by default; performance work locks behavior before tuning.

### Added

- `orchestrations` skill (explicit, `$orchestrations <task>`): an Astra, Fable or Mythos session plans the
  task, writes one brief per job and hands each job to a cheaper child OmO session in a Herdr pane to its right, a
  new tab, or as a child task under it; it waits for the children's reports, runs their acceptance checks itself and
  re-briefs failures. Children run on efficient models chosen through your OmO categories (default
  `unspecified-low`; Astra, Fable and Mythos in a chain are skipped), or a model you name. When this computer is
  busy (load above its cores, under 20% memory free, or too many OmO sessions working), a job goes to the runner
  with the most room instead: the runner is added to Herdr as a machine so the child shows in its own space, runs
  in a disposable sandbox with no skills, MCPs or memory, and comes back as a patch that is checked, applied and
  then deleted from the runner. `scripts/orch.mjs` refuses other orchestrator models, lists each category's child
  model, places jobs, launches children without typing into any session, and collects reports for `tool.monitor`. It has an executed-bench unit.
- `gemini` module: a short system prompt note for Gemini 4 Carbon, Neon and Hydrogen, aimed at each model's
  reported habits and worded to agree with OmO's own prompt. A switch to one of them is announced the way OmO
  announces its own presets (`optimized system prompt applied: gemini-4-neon`). It matches any provider's spelling
  of the model id and leaves thinking levels to OmO's native per-model settings ([docs/gemini.md](docs/gemini.md)).
- Three skills that each finish only when their own check script passes: `max-qa` (define the ideal state as a
  strict checklist, list every gap, fix them all; `scripts/checklist.mjs` fails on an unchecked item, missing
  evidence or an open gap), `max-fast` (an order-of-magnitude speed or deletion target; `scripts/measure.mjs`
  fails unless the gain beats the noise and the invariant command passes) and `max-test` (fixed bugs as property
  tests, implicit invariants proven or refuted, fuzzing, test/CI rebuilds; `scripts/mutate.mjs` fails on a
  surviving mutant). Each has an executed-bench unit.
- `max-build` 2.6.0 locks its scope with `scripts/scope.mjs`: `init` records your orders and the paths it may
  edit before the first edit, and `check --report` fails on an edit outside them or an order missing, repeated or
  reordered in the report. Improvements outside the scope go to the report, never into edits.
- `bench/skills/ablation`: a blinded text ablation that runs one real repository task with full, domain-only and
  minimal agent-facing text and records which files each run opened.
- Herdr.app: OmO sessions get a `render` tool (show, wait, clear): a json-render spec opens in a native pane to the
  right of that session (`herdr-app/mods/omo-render`), one per session, and returns what the person chose.
- Herdr.app: the **Web** tab, its engine and the `web` agent tool are removed; the installed mod is deleted on update.
- Herdr.app: a **Runners** tab in the omo-main right panel (`herdr-app/mods/omo-runners`) shows every omo-runner host
  configured on this computer or a connected machine, with reachability, load, memory, OmO version and live sessions,
  without focusing a session; it re-checks hosts every two minutes while shown and on **Refresh**.

### Memory

- In Herdr.app a subagent's tab is the native agent view instead of a terminal running one more Bun process
  (about 36-60 MB each); background-job tabs keep their terminal view.

### Changed

- `qa` keeps `dft`, `loe`, `preflight` and `anti-bs`: `$qa fdd` and `$qa ci-test-rebuild` are now
  `$max-test fdd` and `$max-test ci-test-rebuild`, and `$qa stretch` is `$max-fast stretch`, which now runs
  without being named.
- Herdr.app 0.1.20: omo-main moves to the 0.1.19 frame (a rounded sheet, `sheet-pane` headers in the program's
  color, an unfocused-pane veil, the Pane gaps option, no status row).

- `max-build` 2.5.0: a deploy, commit or install that the task itself orders with its target runs without a
  second ask; a named ulw-plan, mass ulw, ulw loop or goal is followed; wording-only fixes take 3 turns;
  user-facing work gets three persona walkthroughs; child briefs carry a GUARDRAILS block; reports avoid
  Korean translationese. Sources and a planning dry run (36/45 to 43/45) are in `references/sources.md`.

### Fixed

- Herdr.app: read Windows dashboards without `cat.exe` and deliver requests without `sh`. Recognize direct SSH runner sessions by host and exact session reference, even when the terminal reports itself as OmO and has no recorded workspace handoff.
- Herdr.app: install panels on Windows, find native executables and accept Windows folder events. Keep host-generated editor files intact. Coalesce duplicate panel updates and build model rows only while the picker is open.
- Kept terminals: supply the resume command when the host leaves it to the extension. If the restored terminal is a shell, the OmO panel offers to open its saved conversation in a new tab. A deliberate quit clears the pointer.
- The OmO panel reads disposable runner jobs from the launcher's status and collection records instead of waiting for a dashboard extension that these workers never load.
- Terminal herdr: an OmO pane can be resumed again after Herdr restarts. omo-mods' reporter (which makes
  OmO's built-in one stand down) now claims the pane with `resume_argv` (`omo --session <file>`) and reports the
  `app` token, and a quit clears that token before giving the pane back, as the built-in reporter does.
- Herdr.app, Doriterm and headless `hc`: a blocked record names the kind its event gave (`permission`,
  `question`, `auth`) instead of guessing from the label, so a permission prompt worded as a question shows as a
  permission. Status messages drop invisible and bidi formatting characters and are shortened by whole
  characters, so an emoji at the cut no longer leaves a broken character.
- `/herdr` and `/herdr doctor` name the window that shows the session: Herdr.app, Doriterm or `hc` without a
  window, instead of always Herdr.app.
- The Herdr status reporter re-reads only the child-task records that changed since its last 4 s tick: 86.7 ms
  to 8.6 ms per tick on a 2,000-record task store, same counts.
- Herdr.app: the OmO panel no longer shows "No OmO session in this tab" or the tab's previous session while
  OmO runs there. Every omo panel (OmO, Agents, Plugins, Bots, Quota, the agent view and the agents sidebar) now
  keeps its folder watch alive: a watch Herdr refuses (at most 64 folders wait at once) is retried after 5 s, a
  batch naming the watched folder itself re-reads everything, and a watch that hears nothing for 15 s is armed
  again and its files re-read. A `paths.json` read Herdr never answers no longer holds the watch back, the sidebar
  retries a read that never answered, and in the OmO, Agents, Plugins and Bots panels and the sidebar a re-read
  that finds nothing new no longer redraws the window. The
  panel's "copied" mark now belongs to the value copied, so a new session's Session ID shows its label.
- OmO 5.1.90: account priority, per-session accounts and included-before-paid work again, with no engine
  repair (the 5.1.51 repairs cannot be ported to the bundle-only engine). The engine ranks accounts by the
  credential's own `order`, so omo-mods writes your priority (or autopilot's) there for both ChatGPT and
  Claude and sets no pin of its own: on this engine a pin moves every session at once. An automatic pin left
  by an older OmO is released; a pin you set stays, and setting a priority ends it. Without an order of your
  own, the account being drained stays first until it is spent, so a new reading no longer moves live
  sessions. Older engines keep the pin path; the choice follows what the runtime exposes, not its version.
  The Usage pane no longer warns about unverified priority and stickiness on such an engine. Limits are in
  `docs/runtime-repairs.md`.
- Paid credits: an account that would draw credits stays blocked while the quota of any usable account
  cannot be read, not only while another account has included quota. An old reading that showed its window
  spent counts until that window resets, and an unread account with usable credits waits behind accounts
  with proven included quota. Block deadlines are whole milliseconds, which OmO's pool state requires.
- OmO 5.1.90 (senpi 2026.11.30-3): omo-mods loads again. The engine's public entry moved to
  `dist/bundle/index.js`; the entry is now read from the engine's `package.json` export map, so Daybreak,
  chat, aside and Claude token refresh find it. One module that fails to register no longer takes the
  others down (recorded under `/mods health`).
- Session branch reads are async on this engine: the todo near-miss fixer, bot handoffs, `/learn` evidence
  and Aside handoffs await them again.
- Engine contracts: all 58 match the bundled engine (`session-worker.js`), so server pause, steering,
  Aside fallback chains and the Herdr attention events stay on.
- No more "left handles open after session_shutdown" warning: a proxy start still waiting when the session
  ends stops at once and clears its poll timer.
- CLIProxyAPI quota: addresses in `~/.cpa/hub-url` are tried before the `cpa` provider's address, which may
  be a public front that hides `/v0/management` (HTTP 404); the error says where to save the direct address.
  The Herdr Quota panel marks a reading kept after a failed refresh as stale, with its age and the reason.

- Aside 1.26.1126+: the Aside handoff stays on. Its rewritten title prompt is recognised, and the lower-capability
  warning follows Aside's new trusted-model version rule (family plus minimum version, never mini/nano/haiku)
  instead of the removed model-id list. A compatibility report cached by an older scanner is redone.
- Claude env-token accounts (`CLAUDE_CODE_OAUTH_TOKEN[_N]`) are blocked and read through the credential's
  `slotState`, where OmO 2026.11.30+ keeps their health; before, a block on one was silently dropped.

### Changed

- Ten bundled skills are folded into two router skills, `qa` and `init`, taking the bundled count from 48 to 40.
  Each old skill is now a mode with its procedure unchanged: `fdd` -> `$qa fdd`, `dft` -> `$qa dft`,
  `loe` -> `$qa loe`, `preflight` -> `$qa preflight`, `anti-bs` -> `$qa anti-bs`, `ci-test-rebuild` ->
  `$qa ci-test-rebuild`, `init-rules` -> `$init rules`, `readme-init` -> `$init readme`, `init-readme` ->
  `$init readme-overhaul` and `create-skills` -> `$init skill`. The existing bundled-skill sync moves an
  unedited installed copy of each of the ten to the restorable `/skills` trash (retired handling in
  `src/modules/manager/skill-import.ts`); an edited copy is kept as user-owned.
- `qa` has a seventh mode, `stretch`, that runs only when you name it (`$qa stretch <task>`): it raises one
  target by an order of magnitude (100x faster, half the code, every fixed bug as a test, invariants proven or
  refuted), locks the behavior that must survive, and reports the measured ceiling when the target is out of
  reach.
- `paid never` on OmO 2026.11.30+: a Codex login left with only paid credits counts as spent, so the session
  moves to the OpenAI API (subscription first still holds) instead of the pool probing that login and drawing
  credits.
- `omo-mods status`/`doctor` no longer suggest `omo-mods upgrade reviewed` (a downgrade on newer OmO), and on
  bundled engines report that account routing runs through OmO's own account order. The startup notice
  "Full account-routing repairs are not covered" no longer appears there; only a broken repair is reported.
- Herdr.app panels pause their polling while macOS hides the window and catch up on the next tick after it
  shows again. The Agents sidebar puts the number of agents that need you on the Dock icon.

### Added

- `max-build` skill (v2.4.0, explicit, `$max-build TASK`): one self-contained powerhouse for any
  domain that covers every spot without switching skills. Uses OmO's full tool stack start to
  finish, enforces a Finished-Product Bar (real wiring and edge handling — zero sample/toy slop),
  acts as an alive one-team partner (proactive `ask_user_question` when vague/unsure and
  evidence-backed debate/pushback when the user's premise is wrong), continuously hunts for
  codebase/CI/test/UX optimizations, and embeds Q's work prompt verbatim plus the playbooks of
  `ulw-research`, `ultimate-browsing`, `browser`, `programming`, `debugging`, `refactor`,
  `frontend`, `visual-qa`, `visualize`, `data-scientist`, `remove-ai-slops`, `review-work`,
  `eval-integrity`, `ulw-loop`, `mass-ulw`, `hyperplan`, `ast-grep`, `git-master`,
  `coding-agent-sessions`, `fdd`, `anti-bs`, Agent-Era QA/CI, Karpathy's coding and
  autoresearch methods, pre-flight memory/git/session guardrails, and Code Mode batching.
  2.1.0 adds an Adversarial QA Panel (`references/adversarial-qa.md`): instead of tossing one reviewer,
  QA runs blind, receipt-backed lenses (structured devil's advocate with pre-mortem, context-free Goldfish
  user test, forest/system view, outside-the-box moves, hostile user, future maintainer) and a rebuttal round.
  2.2.0 replaces "read 6-8 references in Phase 0" with a trigger-based read map (a size S run opens
  code-mode, audit and qa-gates by default), merges duplicated slop, bottleneck and intent guidance, runs the
  Goldfish cold read as one `completion` call so it also works inside a child session, makes a minimum
  adversarial panel mandatory at every size with a `Panel:` report line (the bench showed size S runs skipped it),
  and adds an unchecked-enumeration audit pattern and a keep-the-evidence rule. A capability retention check
  guards every feature the user asked for. Bench round 2026-11-23 (1.7.1 vs 2.1.0 vs 2.2.0, five fixtures,
  graders, mutation scores and a blind judge) is in `skills/max-build/references/bench.md`.
  2.3.0 restores intent rules that the 2.0.0 rewrite dropped and that the 1.6.0/1.7.0 evals had validated
  ("이거 왜 이럼?" diagnoses before editing, complaints remove the cause, numbered lists keep order, delegated
  choices like "정해줘" are not asked back, strongest reasonable reading, facts found not asked); adds a Forest
  interop round trip over the producer's full domain; aligns UI screenshot rules with Code Mode; and writes the
  `Panel:` line in the user's words; report numbers must point to a kept test or file. The capability retention check grew from 23 to 32 anchors.
  2.4.0 (designed by a tier-5 lane from measured transcripts) puts the size S procedure in SKILL.md: a turn
  budget, a build turn that chains write/edit calls and one check cell, a panel turn (cold read plus a hostile
  review that asks for failing inputs, with an in-cell model fallback) and an apply turn; no mandatory reference
  reads or ledger file at size S; a user-first report of at most 25 lines; a real-surface run in the build turn;
  and a new `references/ui-probe.md` with a verified layout test and known headless-browser quirks. Bench
  (two samples per fixture, same window as 2.3.0): tokens -24%, turns -18%, blind-judge mean 4.24 -> 4.43,
  grader checks equal, wall time unchanged.
  Historical 1.1.0–1.7.0 bench records are in `skills/max-build/references/bench.md`.
- Quota for a CLIProxyAPI hub: with the `cpa` provider in `models.json` and the hub's management key in
  `~/.cpa/management-key`, each Claude and ChatGPT login on the hub shows its 5h and weekly windows in `/usage`
  and the Herdr.app Quota panel. The hub reads each provider's usage with its own token; a rejected key is sent
  once and not again until the key file changes, so polling cannot trip the hub's ban.

### Changed

- Local CI (`npm run ci`) starts typecheck and the build together. The pre-push hook passes `--changed`, which
  leaves out the skill tests when nothing under `skills/` differs from upstream. With
  [rtk](https://github.com/rtk-ai/rtk) installed, a failed step prints only its failures.
- A session under Herdr.app writes its panel files (roster, jobs, owner, automations, hud) when their content
  changes and otherwise once every 30 s, instead of every 1.5 to 5 s; one idle session goes from 112 to 8
  writes a minute. The OmO, Agents, Plugins and sidebar panels redraw only when a file they show changed.
- The 30 s bot status probe runs only in a session with a Herdr pane; `/bot status` still refreshes on demand.

### Removed

- `herdr-app/mods/omo-agents/bots.js`, an unused copy of the bots panel code; an existing
  Herdr.app install has it removed on the next start.

- Eight exported helpers nothing called (`isMainTurn`, `SeamLocation`, `proxyUrlFromState`,
  `remoteSessionsDir`, `consoleBudgetShort`, `CONSOLE_CACHE_FILE`, `availableOmoUpdate`,
  `omoVersionLabel`) and `scripts/build-init-skills.d.mts`, whose script was already gone.
- Five finished plan and handoff notes under `docs/` that described shipped work as still to do.

### Fixed

- Herdr.app no longer marks an OmO pane done while work it started is still running. OmO's built-in
  herdr extension also wrote its own OSC 7501 status (`ui.setProgramStatus`), reporting idle once a turn
  ended even with background sessions, open-ended monitors or a goal wait live; it landed after our
  "working" report. The omo-mods reporter now mutes that second writer while it owns the pane.
- `appshot` 1.0.5: `APPSHOT_SCREENCAPTURE` / `APPSHOT_OSASCRIPT` override the macOS binaries (stand-in
  testing off macOS), and a missing `osascript` exits 2 with "macOS required" instead of a traceback.
- `sys-health` 1.0.3 runs on Python 3.10 (the 3.11-only `NotRequired` import is type-checking only).
- `session-finder` 1.2.1 also ignores processes inside a `core-skills` checkout.
- Ten macOS skills' `metadata.version` now matches their top-level `version`.
- Herdr.app: on a subagent's monitor tab the OmO, Agents, Plugins and Bots panels show the session that
  opened it instead of "No OmO session in this tab".
- Skills that sent desktop input to the `apple-cua` skill now name its successor, the `opencua`
  skill (OpenCUA, formerly apple-cua); the old skill link no longer exists.
- `CONTRIBUTING.md` no longer points at the removed `*-init` generator or a missing test file,
  and the `docs/skills.md` cost table matches the current 48 skills.

### Changed

- Sessions on an engine build without a reviewed recipe no longer load the repair
  recipes at startup. The startup source closure drops from 1.94 MB to 1.23 MB
  (185 to 180 files) and the catalog's 2.4 MB of resident memory is not paid; the
  reported repair status is identical, and a build with a recipe or an existing
  transaction journal still loads the full catalog.
- The Herdr.app mods no longer carry the type files Herdr generates beside each
  mod (`gpui-kit.d.ts`, `jsconfig.json`): 4.9 MB out of the package, and the mod
  sync no longer reads them or overwrites Herdr's own copies.
- The build removes `dist/` outputs whose source is gone (nine were still shipped
  from deleted dashboard, remote and usage files).
- All 46 bundled skills were checked against their own scripts and references.
  Text is corrected or tightened in 38 of them (wrong flags and fields in `apple-suite`,
  `apple-tv`, `slack-messenger`, `pro-review`, `project-sessions`; a ledger
  template that disagreed with its reference in `anti-bs`; an outdated model gate
  in `init-rules`; removed API methods in `herdr`), and every auto skill's
  `Not for` now names the skill to use instead.
- **pro-review drives the default browser, not a forced Chrome.** The transport
  launches the user's default browser when it is Chromium-based (Chrome, Brave,
  Edge, ...; `PRO_REVIEW_BROWSER` overrides) and refuses a non-Chromium default
  with nothing sent. Background runs start with `--no-startup-window` and drop the
  automation profile's saved session first, so a browser that restores tabs (Brave)
  no longer stays alive after a run. The DevTools Runtime domain is no longer
  enabled (a known bot signal), a Cloudflare check gets 45 s to pass by itself, and
  a model-picker click lost to page hydration is retried instead of failing `check`.
- Herdr dashboard panes are replaced by the omo-main layout's right-panel
  tabs: Git (branch vs default branch, searchable branches with pull requests,
  worktrees with their sessions), OmO (session, todos, goal, watchdog,
  memory, and a searchable model and effort picker), Quota (Subscriptions
  and APIs tabs with pace markers and forecasts; reorder, hide, pin, on-demand
  limits, compact mode and 90% alerts, saved), Agents (the session's
  subagents, DAG runs with their nodes, runners and background jobs, plus
  Bots: Bop, Hermes Agent, OpenClaw, Grok Build, Grok Bot and custom bots
  from `omo-bots.json`), and Plugins (skills with SKILL.md preview and
  add-to-prompt, MCP servers, prompts), beside Files and Changes and opened
  from the tab bar. omo-mods installs them into `~/.config/herdr-app` at OmO
  startup when Herdr.app is installed; `omo-mods herdr install` installs them
  on demand. Switch with
  `herdr-app do layout.switch '{"name":"omo-main"}'`.
  Terminal herdr no longer gets dashboard panes. Subagent tabs remain in
  both hosts. In Herdr.app OmO's footer is hidden (`/dashboard footer
  native|hidden`); panels switch model, effort or paste into the prompt
  through `dashboard/requests/<pane>/`. The Browser button and its pane mod
  are removed.
  Owner, HUD (including todo phases), and job snapshots keep publishing
  independently of tabs. `/activity` remains explicit and no longer
  auto-opens a pane.

### Added

- Bundled skill `vaultwarden`: unlock a Vaultwarden or Bitwarden vault with the
  `bw` CLI and sign in with its saved logins. A one-time `setup` stores the API
  key and master password in the macOS Keychain after proving them; from then on
  `ensure` (and every lookup) logs in and unlocks again by itself, with one
  cross-process lock so parallel agents do not cancel each other's session.
  Secrets stay out of output and command lines, and a login is refused for a
  site its saved URIs do not cover.
- Subscription before pay-per-token. At a turn boundary a session on an
  `openai` or `anthropic` model moves to the same model on
  `chatgpt-subscription` / `anthropic-subscription` while no fresh reading
  proves every account in that lane spent, and moves to the API only once one
  does; a model picked by hand is never moved. `preferSubscription: false` in
  `usage/config.json` turns the automatic move off. The existing
  subscription-spent-to-API switch stays, so a lane now works in both
  directions.

- Claude subscription to Anthropic API fallback, matching the ChatGPT to
  OpenAI one: once every Claude login is spent, the session switches to the
  same model on `anthropic-api` (or `anthropic`) with a stored key, and back
  when Claude quota returns.

- Independent OpenCode Go recovery gateway on port 44772 by default, routing
  all four supported Go API families while preserving native model metadata.
- Herdr.app (herdr-core) support. omo-mods detects terminal herdr
  (`HERDR_ENV` + `HERDR_PANE_ID`) or Herdr.app (`HC_TERMINAL_ID`), and runs the
  subagent tabs, explicit activity, runner and timer panes, sibling agents, space naming,
  `/parallel` and notifications through `herdr-app` and `hc`. Status reaches
  Herdr.app as OSC 7501 records (app `pi`). Explicit panes are sized by split
  weights (`layout.resize`); zoom on/off isn't available there, and `/herdr doctor` reports
  herdr-core health. New overrides:
  `HC_BIN_PATH`, `HERDR_APP_BIN_PATH`.
- `ci-test-rebuild` skill: rebuilds a JS/TS repository's tests and checks to
  run locally with Bun (targeted pre-push gate, faster full runs, bloat
  removal, optional private CI container on your own server) and reports a
  measured before/after table that fails on lost tests or added bloat.
- `apps-handoff` skill: `$apps-handoff <thread-id>` continues an OmO desktop
  (omo-apps) thread in a new CLI terminal (a Herdr tab, or Terminal.app) on the
  same session file, so its whole history, cwd and goal come along. A thread
  the desktop still holds is released through native `omo daemon adopt`; one
  already open in a terminal is reported instead of opened twice.
- `omo-mods hotfix status|apply|revert`: content-anchored engine hotfixes that
  are re-applied by the next session after every OmO update.

### Added

- Clickable file paths in Herdr.app: file paths in OmO's output (absolute,
  `~/` or relative to the session folder, with `:line:col`) become Cmd-click
  links that open the file in the Files panel. `omo-mods herdr link-handler
  install|uninstall|status` manages the small `omo-open://` handler app;
  `/dashboard links on|off` turns the links off.
- Herdr.app panels: a monitor tab per subagent (live thinking, tool calls,
  todos, message and stop), progress bars for background work, runner failure
  detection with log tail and retry, Herdr notifications
  (`/dashboard notify on|off`), a summarized goal, quota resets and extra
  usage, and Skills and Prompts in one list.
- Personal bots from OmO: `bot_send` lets OmO hand a task (with this
  session's goal, todos, folder, branch and recent work) to a bot configured
  in `~/.config/herdr-app/omo-bots.json` (Bop, Hermes Agent, OpenClaw, an
  OpenAI-compatible endpoint or a Herdr terminal); `/bot list|status|<bot>
  <message>` does the same by hand. Replies are noted in the session without
  starting a turn. The Herdr.app Bots sidebar sends, hands off the session and
  inserts replies into OmO's input.
- Herdr.app Agents tab: an omo-runner view (hosts, sessions, open, message,
  pull, resume); the OmO tab shows the full goal and a scrollable model
  picker grouped by provider.

### Fixed

- Module handlers keep their registration options, and the handoff and
  gpt-context prompt hooks are now declared preview-safe, so OmO no longer
  refuses `omo --print-prompt-sizes` or skips its session-start prompt-cache
  prewarm when omo-mods is loaded.
- Runner status scans now time out on the runner and share an in-flight lease and
  30-second result cache across dashboard processes. Dashboard views also exit
  after their own Herdr pane disappears, even while the owner session stays alive.
- omo-mods failed to load in OmO sessions started from the compiled `omo` binary
  (`ENOENT ... lstat '/$bunfs/root/omo'`): paths inside Bun's virtual
  filesystem are skipped when locating omo-ai and the engine.
- The Changes panel kept the previous repository's worktrees and pull request
  after focus moved, and picking one of those ran `git` locally in a folder
  that only exists on another machine ("cannot run git: No such file or
  directory"). It now resets per repository, keeps a picked worktree's
  machine, reports a missing folder plainly, and works in checkouts whose
  config says `core.bare=true`.
- Port the combined Codex/Claude account-routing and Anthropic account-management
  repair to OmO 5.1.51 (Senpi 2026.10.27-1), preserving native account exhaustion
  suppression, account-specific model cooldowns and thinking-rung cooldowns
  while allowing model-entitlement fallback.
- The 10-20 s freeze at every OmO start (prompt unresponsive, dashboard panes
  late) after updating to engine 2026.10.27-1. The engine compiled every cached
  MCP tool schema at startup, twice; a large catalog (the `rea` sidecar caches
  207 tools / 3.4 MB of schemas) froze the event loop. The `mcp-schema-cache`
  hotfix drops that redundant compile (tools are still checked when offered and
  validated when called) in the installed engine and the runtime snapshot OmO
  actually runs. The first launch after an update still pays once, because
  OmO takes a fresh engine snapshot before extensions load.
- omo-mods' own startup no longer adds up to one long block: each module's
  `session_start` handler yields to the event loop first, the Herdr workspace
  rename and the usage identity refresh run in the background, the informational
  model-catalog snapshot waits 2 s, bundled-skill sync reuses remembered tree
  hashes, and the dashboard starts its panes first, ahead of the other modules
  (`early()` session_start handlers) and before its first layout read.
- Opening the dashboard panes talks to Herdr over its API socket instead of
  spawning a `herdr` process for each of its ~15 calls (layout, get,
  process-info, split, rename, run). A failed read falls back to the CLI; a
  failed change is never repeated, so a pane is never opened twice.
  Measured on 5 cold Herdr launches on a quiet machine: `session_start`
  8.5-12 s -> 1.4-1.6 s, longest stall 7-12 s -> 0.31-0.40 s, all dashboard
  panes running ~15 s -> 2.25-2.53 s. The dashboard waits for its pane splits
  (at most 1.5 s) before the other modules start, not for the panes' shells.

### Removed

- The five model working-agreement skills (`opus-init`, `fable-init`,
  `sol-init`, `luna-init`, `astra-init`) and their generator. They wrote an
  agreement OmO never auto-loaded; `init-deep` and memory already cover project
  knowledge and preferences.
- `software-developer` and `project-management` advisory skills. Neither had a
  tool, artifact, or native dependency; engineering mechanics stay with native
  `programming`, `debugging`, `review-work`, and `ulw-plan`.
- The bundled `browser` override. OmO's native `browser` skill is authoritative
  again; the override was the only collision with a native skill name.
- The separate `handoff` skill, merged into `watcher` with its authority
  boundaries, plain-text reporting, and ledger reuse intact.

- Managed Anthropic API providers, their Setup editor and bundle handling, and
  automatic subscription-to-paid-API fallback. Native Claude account routing,
  pins, account fallback and model listing remain owned by OmO. Existing user
  credentials and configuration files are preserved.

### Added

- Managed native Anthropic account mods for OmO 5.1.45 / senpi 2026.10.23-1:
  duplicate-key rejection, account picker, Tab completion and optional post-login
  naming. Offline apply/revert and automatic reapplication use an exact scoped
  recipe; this does not claim full Codex/Claude routing repairs.

- OpenGateway window notices are red at the shallower peak-window discount and
  show the next change in local time on each line, naming the weekday when it is
  not today. A selected scheduled model keeps a `PEAK PRICE` (solid red) or
  `DEEP DISCOUNT` (green) line above the editor that follows the window.
- `watcher` bundled skill: continues an explicitly delegated objective while
  the user is away and supervises OmO sessions on this host (Herdr and plain
  processes, every directory) and on configured omo-runner hosts through one
  read-only scanner. It classifies health, clears reversible blockers, merges
  the former `handoff` procedure, keeps one plain-text ledger, and delivers
  fixes as branches and PRs with CI watched to a verdict. Critical approvals
  stay pending. The scanner is fixture-tested.
- Skill routing contract: every bundled description now states an observable
  trigger and an explicit `Not for` boundary naming the adjacent skill, the
  bundle enforces a 280-character description and 9,000-character total budget,
  bodies are capped at 20 KiB, and `docs/skills.md` is the catalog the hygiene
  test keeps in sync. Progressive disclosure moved Aside direct-control detail and Herdr's
  duplicated feature/socket/config sections into their existing references,
  cutting the largest body from 18.2 KB to 15.9 KB and `browser-aside` from
  10.1 KB to 4.1 KB. The hygiene test checks links, explicit-only markers, the
  catalog, and the description budget.

- Regular Anthropic API login, key-pool pin/fallback and cache-option contract
  checks, plus native multi-key and prompt-cache setup guidance without a
  separate managed provider.

- `project-sessions` bundled skill for explicitly creating isolated tasks under
  one existing Herdr project group, then finding and resuming their OmO
  conversations from the main checkout. Loading the skill creates nothing;
  continuing work reuses its checkout without manual directory or session-ID lookup.
- Supplied-candidate merge preflight with bound source/scope fingerprints,
  immutable distribution checks, bounded regressions and exact-head CI evidence.

- Regular Anthropic API login, key-pool pin/fallback and cache-option contract
  checks, plus native multi-key and prompt-cache setup guidance without a
  separate managed provider. Login menu, duplicate-key and account-naming
  enhancements are pending in a companion upstream senpi change, not shipped
  by omo-mods.

- `tv-detox` skill: guided Android TV / Google TV cleanup over adb
  and optional install of the upstream TV Detox home screen
  (github.com/Ansub/tv-detox, MIT) pinned to a reviewed commit.
- `omo-mods doctor` provides read-only registration, runtime-repair and actual
  engine-contract diagnostics, including unreviewed OmO builds.
- `omo-mods upgrade reviewed` selects the newest reviewed build offline;
  `--allow-unreviewed` explicitly permits a manual stock-OmO upgrade without
  applying unsupported repairs.
- `init-readme` skill: `$init-readme <repo>` writes a professional root
  README from parallel `explore` agents' file-cited evidence (AGENTS.md is a
  lead to confirm, not a source), a `writing` agent draft against a fixed
  section standard, executed commands, and an `ultrabrain` gate that must
  answer `VERDICT: APPROVED` before `README.md` is written.
- Herdr workspace labels follow session task titles without duplicate renames.
- `claude-design` skill for direct OmO browser workflows across Docs,
  Slides/PowerPoint, Design and Dashboard: type-specific briefs, prompting,
  document/deck/data validation, design-system/canvas/prototype features,
  native todos and subagents, exports, and typed operation/evidence checkpoints
  for resuming without blindly submitting a duplicate turn.
- **runner module** (`/runner`, `omo-mods runner`): heavy work on a pool of remote omo-runner
  hosts described by `config-omo-runner.json`. `status` shows each runner's load, memory, omo
  version and live sessions with their workflow and last reply; `run`/`resume` sync a repo
  (unpushed commits, diff, untracked files, `.omo/`) and open a Herdr space running omo there;
  `pull` brings `.omo/` back and stages changes for review; `switch` is a Herdr pane over every
  runner session that jumps to its space or re-opens it. Bundled `omo-runner` skill walks the agent
  through asking whether Proxmox VE or separate SSH servers are available and setting them up.
- Cursor subscription/API quota, Anthropic API Console budgets grouped under one provider, real
  OpenCode Go plan labels, OpenGateway balance readings, and the OmO update version shown in every
  usage dashboard and clock.
- `anti-bs`, `game-film`, and `side-hustle` skills for order audits, competitor game films, and
  lawful no-capital income plans, with explicit evidence and approval boundaries.

### Removed

- Automatic Herdr worktree launches, the `worktree launch` CLI, and the zsh
  wrapper setup. Coding clients stay in their chosen directory; explicit
  `/parallel` worktree operations remain available. Remove any old
  `scripts/agent-worktree.zsh` source line from `.zshrc` before updating.

### Fixed

- OpenGateway window notifications now use one notice listing every scheduled
  model that changed, so one model's notice cannot swallow its siblings' lines.
- The OpenGateway window watch re-reads the price table within a minute when it
  has not rolled past a change yet, instead of idling for four hours, and says
  so when a model leaves the schedule. The README no longer claims the proxy
  refuses the peak window; it forwards both discounted windows.
- Cursor Auto no longer appears as a quota, OpenGateway login no longer reports a false `$0`, and
  a 100% subscription names its reset, extra-usage state, and applicable reset-credit fraction.
- `/mods update` downloads the omo-mods installer from GitHub with curl and
  updates only omo-mods. Installer dependencies use public npm rather than a
  machine's private registry.

- Go compaction through the local gateway gets a bounded 110-second startup
  window without changing the shorter normal-turn retry policy.
- Go compaction requests receive the current conversation's session header
  through the shared provider-header hook without replacing caller headers.
- Setup replacement detects older npm registrations instead of loading two
  copies. Status reports malformed registration settings without crashing and
  treats an untested engine version alone as advisory.
- Installer updates support linked worktrees and pinned release tags, preserve
  divergent/local work, and reject missing option values.
- Go quota polling reads every native account slot, so an expired default key
  cannot hide another subscription's remaining quota.
- Explicit OmO `--rebind` migrations stay in their selected checkout instead of
  opening a fresh worktree.
- Runner synchronization delivers tracked patches through the child process's
  stdin and closes the stream so remote `git apply` can finish.
- SSH-alias runners expand home-relative launch and rebind paths on the remote
  host, with the complete command protected from local-shell expansion.
- **OmO 5.1.34 (engine 2026.10.16) typechecks and passes the suite.** The
  engine's `ExtensionMode` no longer lists `"app-server"`; the usage module
  now compares the mode as a string, so one source builds against old and new
  engines. `omo-mods` has no reviewed repair recipe for this build, so it runs
  on extension-only steering (pins and blocks); the Usage pane shows the
  repair state.
- **`npm run compat` no longer fails a build only because it has no reviewed
  repair recipe.** The missing recipe is a warning, the pool integration test
  skips itself on an engine whose repair state is not `patched` or `fixed`
  (instead of reading an environment flag), and the 2,005-write Anthropic
  metrics test has a 30 s timeout instead of failing at 5 s on a slow disk.
- Claude quota polling refreshes expired account tokens instead of leaving the
  usage bar stuck on an old reading until that account makes another request.
- **Quota polling survives advisory failures and a hung refresh.** A throw from
  the incident check, the provider status pages or the OpenGateway proxy/window
  monitor no longer skips that tick's poll, and a refresh still running past two
  minutes is abandoned so the next poll reads again instead of returning the
  same stuck promise until OmO restarts.
- **Dashboard panes keep running through a transient probe failure.** A pane's
  owner check and key handlers can no longer kill the pane process; a pane that
  exits keeps its frozen last frame in Herdr, which showed the Todo list at old
  contents with no error anywhere.
- **`*-init` skills pass their identity gate in the sessions this setup runs.**
  Each gate accepts the model line's documented variants: the engine-canonicalized
  `-fast` service tier, a `<provider>/` prefix the host catalog lists, an
  `:<effort>` suffix, and the earlier `gpt-6.1-sol` and `gpt-5.6-sol`/`gpt-5.6-luna`
  releases routing still names. `astra-init` joins the generated family (the
  installed copy had drifted by hand).
- Browser override recognizes the reviewed OmO 5.1.35 native skill while
  retaining the CI-reviewed pin and rejecting unknown revisions.
- Development setup documents the pinned Pro review transport required by the
  bundled skill tests.

### Changed

- **pro-review runs on its own ChatGPT transport.** `chatgpt-transport.mjs`
  replaces `@steipete/oracle` and the guard/shim layer around it. It is
  zero-dependency (Node 24's built-in WebSocket over the DevTools protocol), and
  its launch flags and page flow were adapted from Oracle (MIT). Nothing is
  installed. CI no longer installs Oracle.
- **Pro-only, checkable model and effort.** `chatgpt-transport.mjs check` reads
  the live picker (`--select` switches to GPT-6 Pro). A run sends only after
  the picker reads exact GPT-6 Pro right before send, and publishes only when
  ChatGPT's own record of the answer names GPT-6 Pro (or GPT-6 at Pro effort);
  otherwise it exits 3. Exit 5 means signed out; `login` opens a plain Chrome
  without a DevTools port, because Google refuses sign-in in debuggable browsers.
- **pro-review transport hardening, from its own GPT-6 Pro review.** The whole
  verified scope now travels in the message as one paste, up to 600 KB (it was
  16 KB). ChatGPT stores a long paste as a big-paste attachment that Pro reads in
  full: random markers at the start, middle and end of 150k characters all came
  back. Publication now requires the answering model (not a requested slug) to be
  GPT-6 Pro. It also requires the sent turn to be the approved prompt: the text, or
  a stored big paste whose downloaded SHA-256 matches exactly. Every DevTools call
  and in-page request is bounded, `--timeout` is capped at 6 h, and a lost
  browser, an expired session or a failed answer ends the wait at once. The report
  is always the reply to the run's own first turn. `recover` finds a sent
  conversation whose id was lost. A run closes Chrome only when it launched it and
  no other tab remains. Cloudflare checks and a locked Pro step are named as such,
  `check` prints one line (`--json` for full evidence), and `--preview` is gone.
- **pro-review takes any file ChatGPT accepts, and brings back what Pro makes.**
  `--attach FILE` uploads images, PDFs, Office files, CSVs, audio or zips after a check
  against OpenAI's per-kind limits (images 20 MB, spreadsheets about 50 MB, others 512 MB;
  magic bytes must match the extension; at most 10 per message). Each stored copy is
  hash-verified. Files Pro creates (save receipts, file references on its answers,
  generated images, sandbox links) are downloaded beside the published report into `<report>.files/` with a SHA-256
  manifest. Upload tiles are matched by label as well as text, since images show as
  thumbnails. The default wait is now 45 minutes. A Cloudflare check that starts
  mid-wait ends the wait at once (exit 5, then `recover`), and the headless user agent
  and client hints now agree. Headless Chrome is closed by whichever run finishes last,
  including its leftover helper processes; its `chrome://newtab` tab used to keep it alive.
- **pro-review sends code as a zip, and says exactly what was sent.** Every
  manifest pass uploads one deterministic zip of the scoped files (`zip.mjs`, no
  dependencies; paths kept), so Pro's Python sandbox can unzip, search and run the
  project. The files are also pasted in full up to 600 KB. Uploads go through the
  general file input; the first composer input accepts only images, and earlier
  uploads went there. Each upload is verified after the answer by downloading
  ChatGPT's stored copy and matching its SHA-256, with no extra attachment allowed.
  Every prompt ends with "What you received (and nothing else)": the zip, the paste,
  and that Pro cannot see the user's machine, repository, git history, GitHub,
  connectors or earlier chats. Prompt-only runs state that nothing is attached. The
  brief directs Pro to its sandbox and forbids web search and plugins for this code.
  A Cloudflare check that appears while sign-in is being read is now reported as a
  browser check, not "signed out". Runs never take the screen: background runs use
  headless Chrome on the dedicated profile (no window, no Dock icon), with a normal user
  agent set before ChatGPT loads. A windowed `open -g` launch still came to the front once. Zip names are unique per run, because
  ChatGPT renames a repeated upload and the rename stalled one upload.
- **Stronger Pro brief.** It states the reviewer's context boundary (no machine,
  repository or session access, so gaps become explicit questions), single-reply
  rules, use of ChatGPT's own analysis tools, a severity scale, and a ban on
  invented paths or lines.
- **OmO Actions is opt-in** (`/dashboard actions on` to open it). The pane and
  its drafts stay available; it no longer takes a pane slot by default.
- **Clock pane shows the host's OmO version** next to the model and session, so
  the running OmO build is visible without leaving the dashboard.
- `npm run check` prepares a repaired, reviewed OmO sandbox so credential-rotation
  integration tests also work from a clean checkout without changing the installed engine.
- The Spotify status compile test uses a minimal scripting-dictionary fixture instead
  of requiring Spotify.app to be installed on the test Mac.
- **Clock pane shows the session id** on its own line under the model badge,
  so the session can be found or resumed without leaving the dashboard.
- **Quota HUD shows the budget that lasts.** Only weekly and monthly windows
  are drawn (a provider with nothing longer keeps its short window),
  percentages have one decimal, each account's plan tier sits on its row, and
  credit bars say what they are measured against (`of $280`); a balance at or
  below zero draws a full bar labelled exhausted. The OpenGateway team line and
  refresh-error text are gone from the HUD (the `stale` marker stays), and
  providers without a balance reader no longer get a "balance unavailable" row.
- **pro-review drops the Oracle names it owns**: `transport-guard.mjs`,
  `--transport-cli`/`--transport-home`, `PRO_REVIEW_TRANSPORT_CLI` (the old
  names still work). Only the pinned `@steipete/oracle` package, its `ORACLE_*`
  variables keep the name. Its home moves to `~/.pro-review` (signed-in profile
  included): an existing `~/.oracle` moves by itself at the next
  `run`/`recover`/`status` while no Chrome holds it, and a symlink stays behind.
- Shorter descriptions for five bundled skills (fewer tokens in every session),
  and calls route to phone-facetime instead of apple-suite.
- Faster quit: the console no longer waits on open live-update connections, and
  usage history reads only the end of its file.
- **Install with `install.sh` instead of npm.** It clones into
  `~/.omo/mods/omo-mods`, links `omo-mods` into `~/.local/bin`, registers the
  checkout with OmO and unregisters any other copy (`omo-mods setup --replace`;
  files are kept). `/mods update` fast-forwards the checkout and reloads;
  `omo-mods status` checks the checkout's upstream instead of npm.

- Removed runtime-repair recipes for OmO releases older than 5.1.24 (catalog
  keeps the newest two reviewed releases).
- On OmO 5.1.16 the repair no longer raises the per-prompt skill cap or extends
  the usage-limit pattern: OmO provides both now. Set
  `"maxSkillExpansionsPerPrompt": 10` in OmO's settings to keep ten skills.
- `bun scripts/compat.ts` reports a missing repair recipe as its own failing
  check, and the upstream workflow keeps one rolling "Upstream OmO conformance"
  issue (with a `scripts/port-check.ts` trial port) instead of one issue per
  OmO release.
- The startup notice for an OmO build without a reviewed repair is one short
  line; `omo-mods upgrade` lists the supported builds.

### Added

- **Model blacklist**: ordered provider/model globs and `!` exceptions remove
  expensive models from category, agent and retry/fallback catalogs without
  provider logout or routing overrides. `/model-blacklist` saves rules and lists
  blocked models. A fresh process is required; catalog removal also limits manual
  selection. See `docs/model-blacklist.md`.
  Engines with the native blacklist picker adapter also support Ctrl+Alt+B on the
  highlighted model, with saved/active state and restart-required feedback.
  Runtime policy state now survives session callbacks and extension reloads
  without losing blocked picker rows. Dispatch rejects stale blocked model
  objects as well as filtering model lookup and fallback catalogs.
- `eli5` bundled skill for explanations tailored to an age, grade level, job
  role, or family member, with the upstream MIT license retained.
- **OmO Actions pane** below the OmO Agents roster (on by default,
  `/dashboard actions on|off`): unanswered native questions, blockers (failed,
  interrupted or stale tasks, failed or paused jobs, a blocked goal) and
  not-started work (queued tasks, pending todos). Enter or a click opens an
  item with a `$prompt-builder` draft; `e` edits, `r` resets, `c` copies it to
  the clipboard, `h` shows resolved history. Drafts persist per session and
  nothing is ever sent to an agent.
- **Bundled skills now update.** A bundled skill you never edited is replaced
  by the shipped version on start (old copy in the `/skills` trash); installs
  from before this release are matched against earlier shipped versions in the
  checkout's git history. Edited copies are left alone and listed by
  `/skills bundled`; `/skills bundled update <name>` replaces one on request.
- **Lighter `browser` skill.** A bundled override of OmO's browser skill at
  45% of its size, with every safety rule kept, a `ready.mjs` that starts a
  stopped BrowserSkill daemon, and a `withBrowser()` helper that always stops
  the session and never re-uses a renumbered ref. It is pinned to the native
  skill it was written against and hands back to the native one when OmO
  changes it.
- **Setup tab in the `/mods` console** (`/mods setup`, `omo-mods web setup`):
  default model, model presets, agent roles and category fallback chains from
  `~/.omo/omo.jsonc`, signed-in providers and their accounts (never tokens),
  custom providers, module switches, and the tailnet (`tailscale serve`) toggle.
- **Setup export/import:** `omo-mods export-setup` / `import-setup` (and the
  Setup tab) pack models, roles, settings, providers, MCP servers and custom
  skills into one `.tar.gz` with secrets redacted and an `apply.sh`;
  credentials only with `--with-credentials`, on this Mac. Import has a dry run,
  backs up what it changes and never overwrites your skills or providers.
- **Skill archives:** the Skills tab exports skills as `.tar.gz` and imports
  such archives through the existing collision checks.
- **Module profiles:** modules load lazily, only when enabled;
  `/mods modules lite|full|on <id>|off <id>`.
- **Dashboard "now" line** (`now  running bash 12s · 2 subagents`, `thinking`,
  `waiting for your answer`, `idle - your turn`) in the Session pane and
  `/dashboard status`, and `/dashboard help` with a legend of panes and icons.
- Bundled `prompt-builder` skill: `$prompt-builder <task>` wraps the task in
  Q's verbatim work prompt (ulw explore, end user and ideal state, QA
  scenarios, quick-task split, goal with mass ulw loop). It shows the composed
  prompt, with a short reading of a rough task, then runs it; `preview` only
  prints it.
- `pro-review` workspace bridge (`scripts/bridge.mjs`, optional): serves one
  planned handoff to a ChatGPT conversation as a loopback MCP server over
  OpenAI's Secure MCP Tunnel. The reviewer reads only the hash-verified scope,
  files the report through a contract-checked `submit_report`, and can store
  fixes as diffs that are never applied. The Pro engine stays the default.
- OmO 5.1.28 and 5.1.24 support: exact runtime repairs for Senpi 2026.10.10-10
  and 2026.10.10-6; `omo-mods upgrade 5.1.28` is allowed. OmO 5.1.22, 5.1.23
  and 5.1.25-5.1.27 get no recipe; upgrade to 5.1.28. The 5.1.21 recipe is
  removed (the catalog keeps the newest two reviewed releases).
- `/usage` says when the running engine is not repaired, so priority order and
  session stickiness are not applied and only the pin is.
- `bun scripts/port-check.ts [latest|<version>]` trials a mechanical recipe
  port in a throwaway install and lists every edit that needs a manual rebase.
- Runtime repairs come back by themselves after an OmO update: a session on an
  unrepaired engine starts one background job that waits until every OmO window
  is closed (it never closes one), then re-applies the reviewed repair; the next
  session reports it. `OMO_MODS_AUTO_REPAIR=0` turns it off.
- Bundled skills are installed in app-server and RPC sessions too (IDEs,
  companion apps), not only in the terminal UI.

### Fixed

- **A revoked ChatGPT login no longer takes GPT down with it** (OmO 5.1.28
  repair). Codex reports a server-invalidated OAuth token as statusless prose
  ("Encountered invalidated oauth token for user, failing request"), which the
  engine treated as a one-off request failure: the pinned account kept failing
  and its sibling accounts were never tried. It now blocks that account until
  it is signed in again and serves the request from the next account.
- **Sessions return to their model after a re-login or a quota reset** (OmO
  5.1.28 repair). A usage-limit or billing fallback pinned the session to the
  fallback model until restart, and an account-wide limit kept the provider
  suppressed until its reported reset. At each turn boundary the session now
  checks whether the original provider changed (credentials, accounts, pin, or
  which pool accounts are blocked) and, if so, releases the pin and goes back.
  Refusal pins are unchanged.
- **Priority routing resumes when a manual pin disappears.** A pin set with
  `/gpt-account` paused omo-mods' routing for that provider; when the pin was
  cleared, or a re-login replaced the pinned account under a new name, the
  stale override kept routing paused for good. The override now follows the
  native pin and is dropped when nothing is pinned.
- The roster, Actions pane and activity views read OmO's native per-project
  task store (`~/.omo/agent/projects/<name>-<sha>/senpi-task`), so subagents
  show up again on current OmO builds; `OMO_TASK_DIR`, `task.state_dir` and a
  populated `<cwd>/.omo/senpi-task` keep their precedence.
- The Clock pane reports the model and native fast-mode state at session startup
  and after model changes, including a remembered fast preference on `/new`.
- Quota panes distinguish the account last selected for this session from the
  native account pin. `/usage account` opens a native account
  picker with an Auto option; manual choices now override automatic stickiness.
- Native account additions, removals, pins and `/gpt-account` nicknames reach
  Quota without waiting for its polling interval, including compact panes.
- OpenGateway's quota row explains the missing documented balance API and links
  to team Billing rather than presenting it as a failed balance refresh.
- The main chat and the dashboard panes scroll and select natively in Herdr
  again. The chat's maximize/restore buttons held a permanent mouse capture
  (kept across remounts since 0.8.0), and the roster, agent and Quota panes
  requested mouse reporting, so Herdr passed wheel and drag to them. Mouse
  controls are now opt-in with `/dashboard mouse on|off`; keys still drive
  every pane.
- Repair notices shown at startup are no longer lost: OmO 5.1 drops some
  notices sent while a session is starting.
- Runtime repairs apply on machines without Node (OmO's bun install): staged
  files are syntax-checked with Bun's parser there.
- Codex remote compaction moves to the next account when the current one hits
  its usage limit. Codex reports that limit inside a 200 stream (and over a
  WebSocket with no HTTP status), which the compaction route used to treat as
  "no result": it stayed on the exhausted account, recorded it as healthy, and
  fell back to a slow local summary. OmO 5.1.4-5.1.6 repairs upgrade in place.

## [0.8.1] - 2026-09-30

### Added

- OmO 5.1.6 support: runtime repairs for omo-ai 5.1.6 (engine senpi 2026.9.30);
  `omo-mods upgrade 5.1.6` is allowed.

## [0.8.0] - 2026-09-30

### Added

- Opt-in `/companion` advice from source-linked session events, with duplicate
  suppression, dismissal and snooze; no automatic model or tool calls.
- `/learn outcome` and `/learn review` for user-written lesson proposals backed
  by exact tool or native shell evidence, with provenance and deduplication.
- `/review` opens a script-isolated local Markdown/HTML preview and sends exact
  selected-text comments once to the originating OmO session.
- The OmO Agents roster lists the session's background work under the agents: monitors (watch
  scripts, including persistent watchdogs), background commands, detached eval cells and DAG runs,
  as OmO itself broadcasts them. A running monitor or background command gets its own tab like a
  subagent, showing what it runs, its filter and deadline, how often it fired, and what it reported
  to OmO; the tab closes when the job ends. Eval cells and DAG runs open on a click, and `1`-`9`
  numbering runs on from the agents into the jobs.

- `omo-mods upgrade --force`, or pressing `f` while the upgrade waits, closes every running
  OmO process instead of waiting: SIGTERM, then SIGKILL after 10 seconds. A supervising
  LaunchAgent is paused and restored as without it, and a session resumed during the install is
  closed before the repair applies. It never closes the OmO session it runs in, and gives up after
  three rounds if OmO keeps starting again.

### Fixed

- OmO 5.1.5 runtime repairs: the changed plugin's role-policy and no-turn-retry
  edits now have exact reviewed hashes. Repair journals remain usable when
  several OmO releases share the same engine build.
- Native mouse capture survives renderer replacement, widget remounts and TUI
  stop/start; standard cursor-position replies work under Herdr.
- Quota reporting includes configured providers and native environment accounts.
- Agent and background-job views follow their native lifecycle, closing finished
  job tabs without closing the owning session's view.

- Unchanged analytics scans retain their persisted state instead of rewriting it;
  new messages and retention pruning still update it.
- Quitting or killing OmO no longer leaves its dashboard behind. A quit (`/exit`, Ctrl+C twice)
  closes the session's Todo, Session and Quota panes, the clock, the OmO Agents roster, its agent
  tabs, and the timer and activity panes; `/reload` and switching sessions keep them. When OmO dies
  without running its shutdown code (killed, crashed, its pane closed), every pane closes itself
  about 6 seconds after the session's process is gone, unless a resumed session took the pane over.

- `omo-mods upgrade` no longer waits forever when a launchd job keeps an OmO background
  service alive (OmOcat's `io.omocat.agent` restarted its OmO host as soon as the upgrade stopped
  it, and the waiting list kept showing the old PID). On macOS a user LaunchAgent that supervises a
  service is unloaded for the upgrade and loaded again afterwards, also when the upgrade fails or is
  cancelled with Ctrl-C. A service restarted by anything else, or still running 30 seconds after it
  was stopped, is reported with the process behind it, and the waiting list is refreshed when it changes.

## [0.7.0] - 2026-09-30

### Added

- OmO 5.1.4 support: runtime repairs for omo-ai 5.1.4 (engine senpi 2026.9.29-5). Pooled Codex
  accounts now compact through OmO's new remote-compaction request (the old route is retired
  upstream), and a repaired install runs in place, so the engine copy OmO 5.1.4 keeps per launch
  cannot keep running the stock code. `omo-mods upgrade 5.1.4` is allowed.

- Every subagent tab gets its own OmO Agents navigator beside the agent's work: row `0 ◀ OmO` (or
  key `0` / `o`) goes back to the session's tab, `1`-`9` or a click switch to another agent's tab,
  and `● here` marks the tab you are on. `q` in an agent tab's navigator closes only that tab. The
  roster in the session's tab gained the same `0 ◀ OmO` row and keys.

### Fixed

- The Quota pane read the wrong ChatGPT workspace for logins in other workspaces: usage was
  requested without the login's `chatgpt-account-id`, so two Pro logins showed another
  workspace's 100% instead of their own 50% and 65%, and Codex read `0/3 usable`.

- Typechecking and `compat` work when OmO installs the engine's dependencies beside it (5.1.4):
  `scripts/link-host.mjs` links them into `.host/deps/`.

- `omo-mods repair` works when OmO installs senpi-ai beside the engine instead of inside it
  (5.1.4 reported `unsupported` with `ENOENT .../senpi/node_modules`), and it treats OmO processes
  running from OmO's per-launch engine copy as running.

## [0.6.0] - 2026-09-28

### Fixed

- Final reports no longer look like thinking. OmO's system prompt shows the handoff report
  (Ask / For you / Now / Next) as a `>` quote, models copied it, and OmO draws quotes in the same
  grey as thinking. The new `handoff` module drops the quote marker from that template each turn
  (unchanged OmO quoted the report in 3 of 3 test runs, with the module 0 of 3), and the bundled
  `handoff` skill gives its status lines as plain text.

- Web dashboard on phones and over `/ext remote`: an open conversation fills the screen again (it
  collapsed to a short box with the composer mid-screen); every touch control is at least 44px;
  toasts stay above the composer and the on-screen keyboard; polling pauses in a background tab
  and refreshes on return, a slow response can no longer overwrite a newer one, and a refresh
  keeps open disclosures open.

### Added

- OmO 5.1.0 support: runtime repairs for omo-ai 5.1.0 (engine senpi 2026.9.28-7), ported onto
  upstream's new rejected-token retry and Claude stored-material retry; three edits that upstream
  now covers natively were dropped. `omo-mods upgrade 5.1.0` is allowed.
- Web dashboard Usage: a provider with several accounts shows "X/Y usable" and a tap- or
  hover-to-open summary of each account's usage, by the same rule as the Herdr Quota pane.
- Every release is published as a GitHub Release on the private repository, with its
  `CHANGELOG.md` section as the notes: pushing a `vX.Y.Z` tag runs `.github/workflows/release.yml`;
  `node scripts/release-notes.mjs X.Y.Z [--publish]` prints or publishes the notes by hand.
- Dashboard Quota pane: hovering over a provider with several accounts (or clicking it to keep it
  open) shows each account's overall usage, e.g. `↳ week  default 100% · login-2 12% · login-3 44%`.

### Changed

- Dashboard: each running subagent opens in its own background Herdr tab instead of a pane in the
  agent column, so the session's tab keeps its layout. The OmO Agents roster brings an agent's tab
  to the front (click or 1-9); `o` or `← OmO` in the tab goes back; the tab closes when its agent
  finishes. At most 6 agent tabs by default (was 4 panes).

## [0.5.0] - 2026-09-28

### Added

- `omo-mods --version` (also `-v`, `version`).
- `omo-mods status [--json] [--offline]`: this extension's version, whether this copy is
  registered with OmO (and any duplicate copy), whether a newer version is published on npm's
  configured registry, and the installed OmO with its tested and runtime-repair state. Exit 0 when
  everything is in order (an available update included), 1 when something needs attention.
- `CHANGELOG.md`, `CONTRIBUTING.md`, `SECURITY.md`, `docs/releasing.md`, `.editorconfig`, and a
  GitHub Actions workflow running the release checks on pull requests.
- A publish guard: `npm publish` refuses the public npm registry unless `OMO_MODS_PUBLIC=1` is set.

### Fixed

- The installed README's images (`docs/images` was not packed).
- Python bytecode caches (`__pycache__/*.pyc`) are no longer tracked or shipped inside bundled skills.

## [0.4.1] - 2026-09-27

### Added

- Runtime repairs for OmO 5.0.1 (engine senpi 2026.9.27); `omo-mods upgrade 5.0.1` is accepted.
- Dashboard: the bottom row is three Herdr panes (Todo | Session | Quota). Session and Quota size to
  their content, Todo takes the rest, and the row's height fits its tallest column.
- Dashboard: a clock pane on top of the agent column (time with seconds, time zone, date, and the
  main session's model).
- Subagents started by subagents get their own panes, appear in the roster, and open the activity pane.
- Bundled skills: `create-skills`, `handoff`, `notion`, `obsidian-vault`, `optimize-omo-config`;
  expanded `software-developer` and `project-management`.
- The four `*-init` skills are generated from one template (`scripts/build-init-skills.mjs`).

### Changed

- Quota: a provider's accounts are pooled per window weighted by plan (ChatGPT Pro 20, Pro Lite 5,
  Plus 1); the one-line summary prefers a provider's weekly-or-longer window; cache hit is shown as text.
- Bundled skill descriptions name what each skill is not for; script fixes and tests for `appshot`,
  `finder`, `moffice`, `spotify` and `sys-health`.
- Skills installed at session start load without a second `/reload`; the disabled
  `coding-agent-sessions` stub is retired (live processes: `session-finder`; past sessions: OmO's own
  `coding-agent-sessions`).

### Fixed

- OmO's own subagent widget is hidden only while the agent column is actually on screen.
- Task records follow OmO's `task.state_dir`; interrupted tasks keep their own state and lost ones
  read as stale; legacy todo lists with statuses such as `blocked` read as pending, as OmO migrates them.
- Clock and HUD panes no longer resize before their neighbour exists (which could squeeze the chat).

## [0.4.0] - 2026-09-27

### Added

- Herdr dashboard (`/dashboard`): a bottom strip with todo, session and quota, and a right agent
  column with a roster and one live pane per running subagent; opens when OmO starts in Herdr.
- Multi-account quota pooled into a total per window; `pwd` and memory lines in the strip.
- Todo near-miss fix: an unambiguous near-miss task name is corrected to the exact list text.
- Bundled skills: `apple-home`, `apple-suite`, `apple-tv`, `appshot`, `finder`, `iphone-mirroring`,
  `macos-settings`, `moffice`, `phone-facetime`, `session-finder`, `spotify`, `sys-health`.
- Runtime repairs for OmO 5.0.0 (engine senpi 2026.9.26).
- `omo-mods upgrade` supports OmO's official bun global install as well as npm.

## [0.3.0] - 2026-09-25

First published release (public npm).

### Added

- Quota-aware account routing with forecasts, `/usage`, and the `/ext` web dashboard.
- Activity pane and control room, quota-aware backlog, `/parallel` worktree agents.
- Web and phone chat on OmO's session host; phone alerts and event hooks; Tailscale remote access.
- Pause, timer, stuck-turn watchdog and laptop power safety.
- Startup guard with engine seam checks and per-feature health.
- Herdr status reporter and freeze watchdog.
- Skill manager with bundled `browser-aside`, `herdr`, `pro-review`, messenger and `*-init` skills.
- Slack and Discord messaging commands.
- Aside browser handoff with a read-only MCP server.
- Offline runtime repairs for OmO beta.88 and beta.90, and `omo-mods upgrade`.

[Unreleased]: https://github.com/trac3r00/omo-mods/compare/v1.5.0...HEAD
[1.5.0]: https://github.com/trac3r00/omo-mods/compare/v0.11.0...v1.5.0
[0.11.0]: https://github.com/trac3r00/omo-mods/compare/v0.10.1...v0.11.0
[0.10.1]: https://github.com/trac3r00/omo-mods/compare/v0.10.0...v0.10.1
[0.10.0]: https://github.com/trac3r00/omo-mods/compare/v0.9.0...v0.10.0
[0.8.1]: https://github.com/trac3r00/omo-mods/compare/v0.8.0...v0.8.1
[0.8.0]: https://github.com/trac3r00/omo-mods/compare/v0.7.0...v0.8.0
[0.7.0]: https://github.com/trac3r00/omo-mods/compare/v0.6.0...v0.7.0
[0.6.0]: https://github.com/trac3r00/omo-mods/compare/v0.5.0...v0.6.0
[0.5.0]: https://github.com/trac3r00/omo-mods/compare/v0.4.1...v0.5.0
[0.4.1]: https://github.com/trac3r00/omo-mods/compare/v0.4.0...v0.4.1
[0.4.0]: https://github.com/trac3r00/omo-mods/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/trac3r00/omo-mods/releases/tag/v0.3.0
