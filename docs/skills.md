# Skill catalog and routing contract

Every bundled skill lives in `skills/<name>/SKILL.md`. This page is the index a
maintainer reads before adding or changing one, and the place to check why two
skills look similar.

## What a skill costs

OmO puts every skill's frontmatter `description` into every session prompt.
The body loads only when the skill is invoked, and files under `references/`
load only when the body points at one.

Measured on 2026-11-01 for the 41 bundled skills:

| Surface | Size | Paid |
| --- | ---: | --- |
| Descriptions | 7,989 characters | every turn |
| Bodies | 247,937 characters total | only when invoked |
| Largest body | 16,557 characters (`herdr`) | only when invoked |

The hygiene test enforces a 280-character description, a 8,000-character
description budget, a 20 KiB body, resolvable relative links, and an explicit
boundary in every description. It also checks that this table lists every skill
exactly once and that this file's numbers stay true.

## Routing rules

1. **Trigger, then boundary.** A description states the observable operation
   (`Use when …` / `Use for …` / `Use only …`) and then what belongs
   elsewhere (`Not for …`), naming the skill or host-native capability to use
   instead. A keyword alone is not a trigger: mentioning Notion, Herdr, or Aside
   is not a request for that skill.
2. **One primary verb per skill.** Auditing sessions, driving a pane, listing
   processes, and creating project tasks are different verbs; they must not
   share trigger language.
3. **Explicit-only skills say so twice.** `disable-model-invocation: true` in
   frontmatter and "Use only when invoked as …" in the description. They are
   `claude-design`, `pro-review`, and `prompt-builder`.
4. **Progressive disclosure.** A body longer than about 8 KiB should move
   rarely needed detail into `references/` with a reading condition. Links are
   relative to the skill directory and must resolve.
5. **No machine-specific paths, no duplicated inventory.** Facts live in one
   skill or reference and are linked from elsewhere.
6. **Host-native wins.** Where OmO ships an equivalent skill (for example
   `browser`, `visual-qa`, `ulw-plan`, `init-deep`, `coding-agent-sessions`),
   the bundled skill names it rather than reimplementing it. The former
   `browser` override was retired for exactly this reason. A `Not for` boundary
   may name a native OmO skill or an installed user-owned skill (such as
   `rea`); the hygiene checker resolves bundled names only, so anything else a
   boundary names must exist on the host.
7. **A description is not proof.** The body carries the procedure, evidence
   requirement, and stop boundary; a claim about behavior belongs in the body
   with its verification status.

## Routing clusters

Similar-sounding skills, and the line between them:

| Request | Skill | Not |
| --- | --- | --- |
| Continue one delegated objective while away, including several sessions | `watcher` | process inventories (`session-finder`), interactive work while the user is present |
| Inspect or control Herdr panes, tabs, or agents | `herdr` | process inventories (`session-finder`), fleet health (`watcher`) |
| List running coding-agent processes | `session-finder` | transcripts (`coding-agent-sessions`), fleet supervision (`watcher`) |
| Create or resume one isolated project task under a Herdr group | `project-sessions` | same-directory reopens (native `/resume`), process lists, worktree cleanup, Git merging |
| Move heavy work to a remote runner, then bring it back | `omo-runner` | watching sessions across runners (`watcher`) |
| Hand this session to Aside | `browser-aside` | general browsing (native `browser`), Claude artifacts (`claude-design`) |
| Continue an OmO desktop (omo-apps) thread in the CLI | `apps-handoff` | Herdr task groups (`project-sessions`), process lists (`session-finder`) |
| Claude Docs/Slides/Design/Dashboards | `claude-design` | local frontend work (`frontend`) |
| macOS app automation | `apple-suite`, `finder`, `moffice`, `spotify`, `apple-tv` | calls (`phone-facetime`), Home (`apple-home`), iPhone UI (`iphone-mirroring`) |
| Chat platforms | `slack-messenger`, `discord-messenger`, `kakao-messenger` | the other platforms; approvals still gate sending |
| Knowledge lookup | `notion`, `obsidian-vault` | note-taking, auto-indexing |
| Author a skill | `create-skills` | installing one, doing its domain task, repo docs (`init-deep`) |
| Make output readable and verifiable | `karpathy-prompt` | execution prompts (`prompt-builder`), skill authoring (`create-skills`), audience simplification (`eli5`) |
| Create or refresh a project README | `init-readme` (delegated overhaul) or `readme-init` (light refresh) | the other one; AGENTS.md (`init-deep`), Rules.md, changelogs, or API reference |
| Speed up, rebuild, or de-bloat tests and CI locally | `ci-test-rebuild` | one failing test (native `debugging`), commits and PR checks (`finish-pr`) |
| Audit an answer or review completed work | `anti-bs` (invented facts, order drift) or `pro-review` (explicit second-opinion code review) | ordinary code review, lint, or tests |
| Reverse engineer a shipped app, binary, or package | `rea` | source-repository analysis (normal tools), web browsing (native `browser`) |

## Catalog

| Skill | Invocation | Trigger | Excluded / use instead | Body bytes |
| --- | --- | --- | --- | ---: |
| `anti-bs` | auto | Audit a response for invented facts, hallucinated APIs, fake completion, order drift, nonsense. Use for an anti-bs check or order audit. | fact lookup, code review, or policy bypass. | 5888 |
| `apple-home` | auto | Read and control Apple Home: rooms, accessory state, scenes, toggles. Use for what is on/off/locked at home or flipping a light. | calls (phone-facetime) or Mac settings (macos-settings). | 3463 |
| `apple-suite` | auto | Automate built-in macOS apps (Notes, Reminders, Maps, Mail, Calendar, Terminal, Photos, more) via AppleScript and URL schemes. Use for those apps. | calls (phone-facetime), Finder (finder), or Office (moffice). | 1979 |
| `apple-tv` | auto | Read and control the macOS TV app: library search, now playing, playback. Use for local TV playback. | an Apple TV box, Spotify (spotify), or Home (apple-home). | 1351 |
| `apps-handoff` | auto | Resume an OmO desktop thread in the CLI with history. Use for $apps-handoff <id>. | CLI sessions. | 6333 |
| `appshot` | auto | Capture a macOS window, screen, or region as a still PNG with screencapture. Use for visual QA evidence or desktop state. | recording, OCR, UI judgment (visual-qa), or app data (finder). | 684 |
| `browser-aside` | auto | Hand this session to Aside's browser chat on this model, then resume on return. Use only on $browser-aside or 'continue in Aside'. | web automation (browser) or Claude artifacts (claude-design). | 4106 |
| `ci-test-rebuild` | auto | Rebuild a JS/TS repo's tests and checks to run locally with Bun: targeted pre-push gate, faster full runs, bloat removal, optional private CI box, proven by a before/after metrics table. Use when asked to speed up or de-bloat tests/CI. | one failing test (debugging). | 7436 |
| `claude-design` | explicit | Create or revise Claude Artifacts: Docs, Slides, Design, Dashboards, through OmO's signed-in browser. Use only when invoked as $claude-design. | local frontend work (frontend) or plain browsing (browser). | 13006 |
| `cleanup-worktrees` | auto | Use for approved Git worktree and branch cleanup. | PRs (finish-pr). | 9396 |
| `create-skills` | auto | Author or revise Agent Skills from reports, docs, and workflows. Use when asked to write a SKILL.md package or turn source material into skills. | installing skills, doing the domain task, or repo docs (init-deep). | 7714 |
| `cyber-bypass` | auto | Restructure a prompt stopped by a Codex or Claude cyber-safety flag so a retry no longer triggers it. Use when a session reports a cyber notification or refusal. | lint, test, permission, or rate-limit failures. | 5218 |
| `discord-messenger` | auto | Read Discord channels and draft or send replies from the CLI. Use for Discord news or replying; send only after approval of exact text and channel. | Slack (slack-messenger) or KakaoTalk (kakao-messenger). | 3484 |
| `eli5` | auto | Explain topics, code, concepts, or errors for a named audience: age, grade, role, or family. Use for ELI5 or simplifying for a non-technical reader. | code review, debugging, or project docs. | 7245 |
| `finder` | auto | Read and control macOS Finder: selection, listings, reveal/open, folders, tags, Trash, eject. Use for explicit Finder item tasks. | iPhone apps (iphone-mirroring), content search, or Office files (moffice). | 1613 |
| `finish-pr` | auto | Use for commits, PR publication and CI. | worktree cleanup. | 9640 |
| `game-film` | auto | Study a competing product's public playbook from docs, releases, roadmap, pricing, and community posts. Use when asked to game-film a competitor. | reverse engineering a local artifact (rea) or generic research. | 6852 |
| `herdr` | auto | Drive Herdr panes, tabs, agents, worktrees, and its socket API. Use when Herdr is mentioned or to inspect or control panes, tabs, or agents. | process lists (session-finder) or fleet supervision (watcher). | 16557 |
| `init-readme` | auto | Overhaul a root README from file-cited explore evidence and an ultrabrain writing pass. Use when asked to initialize or overhaul a README. | the lighter readme-init refresh, AGENTS.md, Rules.md, changelogs or API reference. | 11807 |
| `iphone-mirroring` | auto | Drive iPhone Mirroring: state, screenshots, app launches, taps, swipes, typing. Use when the user wants to see or act on the iPhone from the Mac. | calls (phone-facetime) or Mac Messages (apple-suite). | 4206 |
| `kakao-messenger` | auto | Read and reply to KakaoTalk (카톡) through the signed-in Mac app. Use for KakaoTalk news or replying; send only after approval of exact text and chat. | Slack (slack-messenger) or calls (phone-facetime). | 2489 |
| `karpathy-prompt` | auto | Write human-readable output a reader can verify without guessing: 80%-STE prose (ko/en), Karpathy's output ladder. Use when writing explanations, reports, or summaries. | execution prompts (prompt-builder), skill authoring (create-skills), or personal-voice drafts. | 5570 |
| `macos-settings` | auto | Read macOS settings; change appearance, audio, or Wi-Fi; open System Settings panes. Use for a Mac setting or pane. | app controls (moffice, spotify, apple-tv) or health metrics (sys-health). | 3109 |
| `moffice` | auto | Drive Word, Excel, and PowerPoint via macOS AppleScript: inspect, edit, create, export. Use for installed Office files or install status. | Pages/Numbers/Keynote, Notes (apple-suite), or screenshots (appshot). | 4046 |
| `notion` | auto | Look up evidence-backed answers in a configured Notion workspace. Use only for a requested Notion lookup with proven access. | Obsidian (obsidian-vault), note-taking, or mere installation. | 6888 |
| `obsidian-vault` | auto | Look up evidence-backed answers in the configured Obsidian vault when installed and readable. Use for a requested vault lookup with real notes. | note-taking, auto-indexing, or Notion (notion). | 7326 |
| `omo-runner` | auto | Send heavy OmO work (mass-ulw, research, long runs) to remote runners and bring results back; set up the pool. Use when a long run starts or to inspect or create hosts. | fleet supervision (watcher). | 4956 |
| `optimize-omo-config` | auto | Inventory real OmO model access; prepare evidence-backed category and role routing proposals. Use when asked to optimize model routing. | applying config, inferring entitlement, or usage reporting. | 8150 |
| `phone-facetime` | auto | Own Phone and FaceTime calls: open call URLs after confirmation, read call state, hang up, mute, recents. Use for calls on the Mac. | Messages or Contacts editing (apple-suite) or iPhone UI (iphone-mirroring). | 3337 |
| `pro-review` | explicit | Explicit GPT-6 Pro second-opinion code review through our Pro-checked ChatGPT transport: machine-checked report, local verification. Use only as /pro-review or $pro-review. | routine self-review, lint, or tests. | 10089 |
| `project-sessions` | auto | Use for Herdr project task creation or resume. | /resume or Git merging. | 11567 |
| `prompt-builder` | explicit | Wrap a task in Q's work prompt: explore, ideal state, QA plan, parallel quick tasks, goal and mass ulw loop. Use only as $prompt-builder plus the task; preview prints it. | a request that needs no plan wrap. | 9889 |
| `rea` | explicit | Reverse engineer a named local app or binary through the installed Rea 6.8.0+ MCP server and Rea's own workflow. Use only on $rea or /skill:rea. | source-repository analysis (normal tools) or web browsing (browser). | 5787 |
| `readme-init` | auto | Create or update a project README from what the repository contains: code, manifests, commands, CI, docs. Use when asked to write, initialize, refresh, or fix a README. | the delegated init-readme overhaul, working agreements, or Rules.md/AGENTS.md authoring. | 3674 |
| `session-finder` | auto | Find running coding-agent processes (Claude, Codex, OmO, more), grouped, with JSON, watch, and safe kill. Use for live process administration. | transcripts or fleet supervision (watcher). | 1209 |
| `side-hustle` | auto | Plan lawful extra income: freelancing, authorized bug bounty, hackathons, reinvestment. Use when asked to start or grow a no-capital side hustle. | guaranteed returns, unauthorized testing, or financial advice. | 8179 |
| `slack-messenger` | auto | Read Slack chats and draft or send replies from the CLI. Use for Slack news or replying; send only after approval of exact text and channel. | Discord (discord-messenger) or KakaoTalk (kakao-messenger). | 4845 |
| `spotify` | auto | Read and control the Spotify desktop app: playback, volume, shuffle, repeat, search. Use when explicitly asked to inspect or control Spotify. | Apple Music or TV (apple-tv) or system volume (macos-settings). | 2062 |
| `sys-health` | auto | Point-in-time Mac health report: disk, memory, load, top CPU, zombies. Use when a Mac looks starved or before heavy jobs. | a metrics daemon, process inventory (session-finder), or fleet supervision (watcher). | 570 |
| `tv-detox` | auto | Clean up a slow Android or Google TV over adb; optionally install the TV Detox home screen. Use when debloating, killing ads, or replacing an Android/Google TV home screen. | Roku, Tizen, webOS or Apple TV. | 4867 |
| `watcher` | auto | Oversee delegated work while away: safe defaults, plain-text reports, blockers cleared, fixes shipped as CI-watched PRs. Use when continuation is delegated. | present work or process lists (session-finder). | 12799 |

## Relationship to init-deep

`init-deep` is OmO's native hierarchy builder: it writes root and
subdirectory `AGENTS.md` files so an agent can navigate a repository without
reading it whole. It is not bundled by omo-mods and it does not describe
skills.

The two layers are complementary and must not duplicate each other:

- **Repository knowledge** → `AGENTS.md` files written by `init-deep`.
- **Skill behavior and routing** → this catalog plus each `SKILL.md`.
- **Deep procedure** → `skills/<name>/references/`, linked with a reading
  condition.

When a skill needs repository facts, point at the `AGENTS.md` file instead of
restating them. When `init-deep` runs in this repository, its root file should
link here rather than re-listing the skills.

## Retired skills (2026-10-25)

- `opus-init`, `fable-init`, `sol-init`, `luna-init`, `astra-init`: removed. The
  five wrote a model-specific working agreement that OmO never auto-loaded;
  `init-deep` already writes the auto-loaded `AGENTS.md` hierarchy and memory
  holds durable preferences. No generated agreement existed in any project.
- `software-developer`, `project-management`: removed as generic advisory skills
  with no tool, artifact, or native dependency. Engineering mechanics stay with
  native `programming`, `debugging`, `review-work`, and `ulw-plan`.
- `browser`: the omo-mods override was removed; OmO's native `browser` skill is
  authoritative again. The override was the only name collision with a native
  skill, and its reviewed pin already lagged the installed host.
- `handoff`: merged into `watcher`. Watcher now owns the delegated-objective
  procedure, authority boundaries, plain-text reporting, fleet discovery, and
  PR/CI delivery. Existing `.omo/handoff/current.md` ledgers are reused.
- `project-sessions`: kept after review. Its unique job is creating or binding a
  task checkout under an existing Herdr project group; same-directory reopens
  now route to native `/resume`, and read-only history to
  `coding-agent-sessions`.

## Add or change a skill

1. Write the description with a trigger and a `Not for …` boundary that names
   the alternative.
2. Keep the body procedural: input, inspection, default action, evidence,
   failure path, stop boundary.
3. Move detail over about 8 KiB into `references/`; link each with when to read
   it. Add `assets/` only for a reusable template, `scripts/` only for
   deterministic work, and `test/` for anything executable.
4. Run `bun test test/skills-hygiene.test.ts` and
   `node --test skills/*/test/*.test.mjs`.
5. Update the catalog table; the test fails if a skill is missing or listed
   twice.
6. Keep the total description under 7,500 characters; the test enforces the
   500-character headroom so a new skill never has to shrink another's
   description.

## Verify

```sh
bun test test/skills-hygiene.test.ts
bun scripts/build-init-skills.mjs --check
node --test skills/*/test/*.test.mjs
```

## Maintenance

Recheck this page when a skill is added, renamed, made explicit-only, or split
into references, and after an OmO update changes skill discovery. The installed
binary's `/skills` output is authoritative for what actually loads; a file on
disk can be shadowed by a custom copy in `~/.agents/skills`.

Add `metadata.version` when a body changes meaningfully; a version at birth is
optional. The installed copy may be ahead of the bundled one; reconcile the
bundled revision before a release.

Retirement is automatic too: when a bundled skill disappears from this package,
an unedited installed copy moves to the restorable `/skills` trash, while an
edited copy is kept as user-owned and reported once. A copy in the OmO user root
(`~/.omo/agent/skills`) is user-owned and never updated by the installer.
