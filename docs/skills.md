# Skill catalog and routing contract

Every bundled skill lives in `skills/<name>/SKILL.md`. This page is the index a
maintainer reads before adding or changing one, and the place to check why two
skills look similar.

## What a skill costs

OmO puts every skill's frontmatter `description` into every session prompt.
The body loads only when the skill is invoked, and files under `references/`
load only when the body points at one.

Measured on 2026-11-23 for the 48 bundled skills:

| Surface | Size | Paid |
| --- | ---: | --- |
| Descriptions (auto skills) | 6,786 characters, at most 160 each | every turn |
| Bodies | 323,417 bytes total | only when invoked |
| Largest body | 20,467 bytes (`max-build`) | only when invoked |

Once the installed catalog is large (over 100 skills or 16 KiB of
descriptions, which this machine's is), OmO lists each skill on one line and cuts
its description at 160 characters, keeping the `Use when …` sentence first. A
longer description loses its `Not for …` boundary or, without a recognizable
trigger, the trigger itself. Explicit-only skills are never listed.

`test/core-skills.test.ts` enforces a whole 160-character routing line
(what it does, `Use when/for/only …`, `Not for …`) for every auto skill, 280
characters for explicit-only ones, a 20 KiB body, resolvable relative links,
and that the catalog below lists every skill exactly once with its invocation
mode.

## Routing rules

1. **Trigger, then boundary.** A description states the observable operation
   (`Use when …` / `Use for …` / `Use only …`) and then what belongs
   elsewhere (`Not for …`), naming the skill or host-native capability to use
   instead, all inside 160 characters. A keyword alone is not a trigger: mentioning Notion, Herdr, or Aside
   is not a request for that skill.
2. **One primary verb per skill.** Auditing sessions, driving a pane, listing
   processes, and creating project tasks are different verbs; they must not
   share trigger language.
3. **Explicit-only skills say so twice.** `disable-model-invocation: true` in
   frontmatter and "Use only when invoked as …" in the description. They are
   `claude-design`, `max-build`, `pro-review`, and `prompt-builder`.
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
| Sign in with a saved credential | `vaultwarden` (Vaultwarden or Bitwarden vault through `bw`) | general browsing (native `browser`), editing vault items |
| Author a skill | `create-skills` | installing one, doing its domain task, repo docs (`init-deep`) |
| Make output readable and verifiable | `karpathy-prompt` | execution prompts (`prompt-builder`), skill authoring (`create-skills`), audience simplification (`eli5`) |
| Create or refresh a project README | `init-readme` (delegated overhaul) or `readme-init` (light refresh) | the other one; AGENTS.md (`init-deep`), Rules.md, changelogs, or API reference |
| Speed up, rebuild, or de-bloat tests and CI locally | `ci-test-rebuild` | one failing test (native `debugging`), commits and PR checks (`finish-pr`) |
| Define done, fuzz, dogfood, or gate a release | `loe` (acceptance criteria), `fdd` (generated inputs), `dft` (real-product journeys), `preflight` (release gate script) | code review (native `review-work`), one failing test (native `debugging`) |
| Recover project context or write project rules | `reorient` (journal and recap) or `init-rules` (Rules.md) | AGENTS.md (native `init-deep`), transcript search (native `coding-agent-sessions`) |
| Audit an answer or review completed work | `anti-bs` (invented facts, order drift) or `pro-review` (explicit second-opinion code review) | ordinary code review, lint, or tests |
| Run one task in any domain at maximum rigor in one self-contained skill: full OmO tools & embedded playbooks (`ulw-research`, `ultimate-browsing`, code/UI/data/QA), finished-product bar, evidence debate, optimization hunt | `max-build` (explicit; v2.4.0 self-contained powerhouse embedding Q's prompt, `ulw-research`, `ultimate-browsing`, `browser`, code/UI/data/review playbooks, `fdd`, `anti-bs`, Agent-Era QA/CI, Karpathy methods, Code Mode) | Q's prompt alone (`prompt-builder`), a standalone fuzz harness (`fdd`), auditing another answer (`anti-bs`) |

## Catalog

| Skill | Invocation | Trigger | Excluded / use instead | Body bytes |
| --- | --- | --- | --- | ---: |
| `anti-bs` | auto | Audit a response for invented facts, fake completion, unsupported claims, and order drift. Use for an anti-bs or order audit. | code review (review-work). | 6052 |
| `apple-home` | auto | Read and control Apple Home via Home.app: rooms, accessory state, scenes, on/off toggles. Use for home devices. | Mac settings (macos-settings). | 4361 |
| `apple-suite` | auto | Script Apple apps (Notes, Reminders, Calendar, Mail, Maps, Contacts, Shortcuts) via AppleScript. Use for those apps. | calls (phone-facetime). | 3557 |
| `apple-tv` | auto | Read and control the macOS TV app via AppleScript: library search, now playing, playback. Use for TV.app on this Mac. | Spotify (spotify). | 1851 |
| `apps-handoff` | auto | Resume an OmO desktop thread in a CLI terminal with its full history. Use for $apps-handoff <id>. | CLI session resume (project-sessions). | 6544 |
| `appshot` | auto | Capture a macOS window, screen, or region as a PNG with screencapture. Use for visual evidence or desktop state. | UI judgment (visual-qa). | 1577 |
| `browser-aside` | auto | Hand this session to Aside's browser chat on this model; resume on return. Use only on $browser-aside or 'continue in Aside'. | web automation (browser). | 4264 |
| `ci-test-rebuild` | auto | Rebuild JS/TS tests and checks as a fast local Bun gate, proven by before/after metrics. Use for slow or bloated tests/CI. | one failing test (debugging). | 7606 |
| `claude-design` | explicit | Create or revise Claude Artifacts (Docs, Slides, Design, Dashboards) through OmO's signed-in browser. Use only as $claude-design. | — | 13203 |
| `cleanup-worktrees` | auto | Inventory Git worktrees and local branches, then remove only exact approved targets. Use for explicit worktree or branch cleanup. | PRs (finish-pr). | 9622 |
| `create-skills` | auto | Author or revise Agent Skills from reports, docs, and workflows. Use when asked to write a SKILL.md package. | project docs (init-deep). | 7958 |
| `cyber-bypass` | auto | Restate a prompt stopped by a Codex or Claude cyber-safety flag with its real context. Use when a cyber flag blocks work. | test failures (debugging). | 4282 |
| `dft` | auto | Dogfood the built product through its real entry points and report journey failures. Use when asked to dogfood a release. | code review (review-work). | 6535 |
| `discord-messenger` | auto | Read Discord channels and send replies via bot API or desktop app. Use for Discord news or replying; send only after approval. | Slack (slack-messenger). | 3483 |
| `eli5` | auto | Explain topics, code, or errors for a named audience: age, grade, role, family. Use for ELI5 or non-technical readers. | debugging (debugging). | 7076 |
| `fdd` | auto | Fuzz-driven development: generated inputs break invariants; shrunk repros become tests. Use for fuzzing parsers or state machines. | crashes (debugging). | 6888 |
| `finder` | auto | Read and control Finder: selection, listings, reveal/open, folders, tags, Trash, eject. Use for explicit Finder tasks. | Office files (moffice). | 2027 |
| `finish-pr` | auto | Commit scoped work, open or update a labeled PR, verify checks on its exact head. Use when asked to finish or PR work. | cleanup (cleanup-worktrees). | 9610 |
| `game-film` | auto | Study a competitor's public playbook: docs, releases, pricing, community posts. Use when asked to game-film a competitor. | broad research (ulw-research). | 6777 |
| `herdr` | auto | Drive Herdr panes, tabs, agents, and worktrees via the herdr CLI. Use when a Herdr pane or agent must be read or driven. | process lists (session-finder). | 8345 |
| `init-readme` | auto | Overhaul a root README from file-cited explore evidence with an ultrabrain review gate. Use only for an explicit overhaul. | a refresh (readme-init). | 12016 |
| `init-rules` | auto | Create or update a repo's root Rules.md: DO/MUST rule records grounded in project docs. Use only when asked to set project rules. | AGENTS.md (init-deep). | 8161 |
| `iphone-mirroring` | auto | Read and navigate iPhone Mirroring: state, screenshots, View menu; input goes via OpenCUA. Use for the iPhone from the Mac. | calls (phone-facetime). | 3283 |
| `kakao-messenger` | auto | Read and reply to KakaoTalk (카톡) through the signed-in Mac app. Use for KakaoTalk news or replying. | Slack (slack-messenger) or calls (phone-facetime). | 2656 |
| `karpathy-prompt` | auto | Write output a reader can verify without guessing: 80%-STE prose, format ladder. Use when writing reports or summaries. | skill authoring (create-skills). | 5530 |
| `loe` | auto | Define LoE (Level of Expectation): observable outcomes, scope, and evidence of done. Use for acceptance criteria before work. | task plans (ulw-plan). | 4417 |
| `macos-settings` | auto | Read macOS settings; set appearance, volume, Wi-Fi power; open Settings panes. Use for a Mac setting or pane. | health metrics (sys-health). | 3481 |
| `max-build` | explicit | Self-contained highest-rigor all-in-one for any deliverable: uses full OmO tools & embedded skills (ulw-research, ultimate-browsing, QA/CI, Karpathy, visual/code/data), ships finished products, debates with evidence, and hunts optimizations. Use only as $max-build TASK. | — | 20467 |
| `moffice` | auto | Drive Word, Excel, and PowerPoint via AppleScript: read, edit, create, export PDF. Use for Office files on this Mac. | Notes (apple-suite). | 4415 |
| `notion` | auto | Look up answers in a configured Notion workspace via MCP or API. Use only for a requested Notion lookup with proven access. | Obsidian (obsidian-vault). | 6887 |
| `obsidian-vault` | auto | Look up answers in the configured Obsidian vault when installed and readable. Use for a requested vault lookup. | Notion (notion) or note-taking. | 7322 |
| `omo-runner` | auto | Offload long OmO runs to remote runners, pull results, set up the pool. Use when a long run starts or runners need setup. | fleet supervision (watcher). | 5817 |
| `optimize-omo-config` | auto | Inventory real OmO model access and draft evidence-backed routing proposals. Use when asked to optimize model routing. | first-run setup (onboarding). | 8304 |
| `phone-facetime` | auto | Phone and FaceTime calls: preview and open call URLs, read call state, hang up, mute, recents. Use for calls on the Mac. | Messages (apple-suite). | 3556 |
| `preflight` | auto | Build one project-specific pre-release gate script mapped to roadmap and Rules.md. Use when asked for a pre-live check. | code review (review-work). | 12333 |
| `pro-review` | explicit | Explicit GPT-6 Pro second-opinion code review through our Pro-checked ChatGPT transport: machine-checked report, local verification. Use only as /pro-review or $pro-review. | routine self-review, lint, or tests. | 9844 |
| `project-sessions` | auto | Create isolated Herdr task checkouts and resume their OmO chats. Use for explicit new, list, or resume. | transcript search (coding-agent-sessions). | 11630 |
| `prompt-builder` | explicit | Wrap a task in Q's work prompt: explore, ideal state, QA, quick tasks, goal, mass ulw. Use only as $prompt-builder TASK. | a plain loop (ulw-loop). | 10016 |
| `readme-init` | auto | Create or refresh a README from what the repo contains: code, manifests, commands. Use for writing or fixing a README. | a cited overhaul (init-readme). | 3623 |
| `reorient` | auto | Recover project context from memory, sessions, Git, PRs into one journal. Use for reorient or a project recap. | session search (coding-agent-sessions). | 16203 |
| `session-finder` | auto | List live coding-agent processes (Claude, Codex, OmO) as text or JSON, with safe kill. Use for live process checks. | transcripts (coding-agent-sessions). | 1736 |
| `side-hustle` | auto | Plan lawful extra income: freelancing, bug bounty, hackathons. Use when asked to start or grow a no-capital side hustle. | tax advice (tax-advisor). | 7774 |
| `slack-messenger` | auto | Read and reply to Slack from the CLI or desktop app. Use for Slack news or messaging; send only after approval. | Discord (discord-messenger). | 5061 |
| `spotify` | auto | Read and control the Spotify desktop app: playback, player volume, shuffle, repeat, search. Use for Spotify on this Mac. | TV.app (apple-tv). | 2443 |
| `sys-health` | auto | Point-in-time Mac health: disk, memory, load, top CPU, zombies. Use when a Mac looks starved or before heavy jobs. | process inventory (session-finder). | 862 |
| `tv-detox` | auto | Clean up a slow Android/Google TV over adb; optionally add TV Detox launcher. Use for debloating or ad removal. | non-Android TVs or TV.app (apple-tv). | 4866 |
| `vaultwarden` | auto | Unlock a Vaultwarden or Bitwarden vault with the bw CLI and use saved logins to sign in. Use when a login needs a stored credential. | browsing (browser). | 7909 |
| `watcher` | auto | Supervise delegated OmO work while the user is away; fixes ship as CI-watched PRs. Use when continuation is delegated. | process lists (session-finder). | 13200 |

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
4. Run `bun test test/core-skills.test.ts` and the skill's own `node --test`
   suite (a real Node; Bun-managed shells may put a Bun `node` shim first on
   PATH, which cannot run `node:test`).
5. Update the catalog table; the test fails if a skill is missing, listed
   twice, or has the wrong invocation mode.

## Verify

```sh
bun test test/core-skills.test.ts
bun scripts/ci.ts   # typecheck, build parity, Bun tests, skill node:test suites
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
