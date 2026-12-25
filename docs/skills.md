# Skill catalog and routing contract

This page is the index a maintainer reads before adding or changing a bundled
skill, and the place to check why two skills look similar. For the plain list of
every bundled skill with its version, mode, bench and origin, see
[custom-skills.md](custom-skills.md).

## What a skill costs

OmO advertises the `description` of eligible automatic skills. Explicit-only
skills stay out of the catalog. Keep automatic descriptions within 160 characters
so the compact catalog retains the trigger and the neighboring skill. The body
and linked procedures cost context only when loaded.

## Routing rules

1. **A keyword is not a trigger.** Mentioning Notion, Herdr, or Aside is not a
   request for that skill. The `Not for …` boundary names the skill or
   host-native capability to use instead.
2. **One primary verb per skill.** Auditing sessions, driving a pane, listing
   processes, and creating project tasks are different verbs; they must not
   share trigger language.
3. **No duplicated inventory.** Facts live in one skill or reference and are
   linked from elsewhere.
4. **Host-native wins.** Where OmO ships an equivalent skill (for example
   `browser`, `visual-qa`, `ulw-plan`, `init-deep`, `coding-agent-sessions`),
   the bundled skill names it rather than reimplementing it. The former
   `browser` override was retired for exactly this reason. A `Not for` boundary
   may name a native OmO skill or an installed user-owned skill (such as
   `rea`); the hygiene checker resolves bundled names only, so anything else a
   boundary names must exist on the host.
5. **A description is not proof.** The body carries the procedure, evidence
   requirement, and stop boundary; a claim about behavior belongs in the body
   with its verification status.

## Routing clusters

`max-build`, `max-test`, `max-fast` and `max-qa` accept normal requests and
explicit calls. `max-eval` requires explicit invocation.
Describe the result; no mode name is required. Selection is a model decision,
not a command hook. For example, “build search and verify it after reload”
is one build with a journey check, not two independent jobs. If speed is also
requested, measure before editing. “Run the tests” and “QA this” do not grant
permission to repair. A question about these commands is not a request to run them.

Similar-sounding skills, and the line between them:

| Request | Skill | Not |
| --- | --- | --- |
| Continue one delegated objective while away, including several sessions | `watcher` | process inventories (`herdr`), interactive work while the user is present |
| Inspect or control Herdr, `hc`, Herdr.app, or Doriterm terminals, panes, or agents, or list running coding-agent processes | `herdr` (process lists in `references/session-finder.md`) | transcripts (`coding-agent-sessions`), fleet health (`watcher`) |
| Create or resume one isolated project task under a Herdr group, or continue an OmO desktop (omo-apps) thread in the CLI | `session-continuity` (`new`/`list`/`resume`, or `apps <id>`) | same-directory reopens (native `/resume`), process lists (`herdr`), worktree cleanup, Git merging |
| Plan remote work, assign independent jobs to runners, collect and verify results, or set up the pool | `orchestrations` (`references/runners.md`; the former `omo-runner`) | unattended supervision (`watcher`), local child dependencies (native `workflow`) |
| Plan on a big model (Astra, Fable, Mythos) and have child OmO sessions do every job, here (Herdr pane, tab, child task) or on a runner shown in Herdr when this computer is busy | `orchestrations` (planning only through `$orchestrations <task>`; `scripts/orch.mjs` gates the model, picks child models from OmO categories, places each job here or on a runner, launches children and collects their reports and runner patches) | supervising while away (`watcher`), doing the work in the main session (`max-build`) |
| Split one task into small parts for Luna, Haiku or Flash while this model decides and judges | `$swarm` or `/swarm` | dependency graphs (native `mass-ulw`), other machines or visible panes (`orchestrations`) |
| Check a change against the project's direction, or ask whether to commit or open a PR | `/harness`, `$max-build harness`, or `finish-pr` for the timing question alone | publishing it (`finish-pr` with permission) |
| Claude Docs/Slides/Design/Dashboards | `claude-design` | local frontend work (`frontend`) |
| macOS app automation: Notes, Reminders, Calendar, Mail, Finder, Settings, Home, TV, Spotify, calls, iPhone Mirroring; window or screen PNGs; point-in-time Mac health | `mac-apps` (one reference per app, plus `screenshots.md` and `health.md`) | Office files (`moffice`), UI judgment (native `visual-qa`), other UI (`opencua`) |
| Chat platforms: Slack, Discord, KakaoTalk | `messenger` (one reference per platform) | calls (`mac-apps`); approvals still gate sending |
| Knowledge lookup | `notes` (`notion` or `obsidian` mode) | note-taking, auto-indexing |
| Sign in with a saved credential | `vaultwarden` (Vaultwarden or Bitwarden vault through `bw`) | general browsing (native `browser`), editing vault items |
| Give a project a `verify` skill that checks changes by running the product | `init` (verify mode) | checking one release now (`max-qa`), writing tests (`max-test`) |
| Author a skill | `init` (skill mode) | installing one, doing its domain task, repo docs (`init-deep`) |
| Build representative cases, calibrate a grader and measure a baseline | `$max-eval build` | test suites (`max-test`), measurement audits (native `eval-integrity`) |
| Improve a measured outcome with held-out checks | `$max-eval tune` requires an existing calibrated evaluation; `$max-eval <goal>` can build one first | general speed work (`max-fast`) |
| Create or refresh a project README | `init` (readme-overhaul for the delegated overhaul, readme for the light refresh) | the other mode; AGENTS.md (`init-deep`), Rules.md, changelogs, or API reference |
| Speed up, rebuild, or de-bloat tests and CI locally | `max-test` (ci-test-rebuild) | one failing test (native `debugging`), commits and PR checks (`finish-pr`) |
| Fix or test a problem someone reported | `max-test` (dogfood) | finding the cause of one live crash (native `debugging`), trying a finished product (`max-qa` dft) |
| Turn a rough idea into a request that does not get the usual answer | `$max-build prompt ask <idea>` | running the task (`$max-build prompt <task>`) |
| Run or write tests, fuzz or prove invariants | `max-test` (fdd for generated inputs, bugs for fixed-bug property tests and invariants) | one live crash (native `debugging`), dogfooding (`max-qa` dft) |
| Take a change to a ready or merged PR, watch, update or take over a PR | `finish-pr` (`full stop`, `full send`, `babysit`, `modernize`, `take over`) | reviewing the change (native `review-work`), supervising while away (`watcher`) |
| Have models from other providers review a change until they agree | `max-qa` (`council`, `sol loop`) | one ordinary review (native `review-work`) |
| Check npm dependencies for bugs found by model checking | `max-test` (bugs, upstream) | your own fixed bugs (`max-test` bugs) |
| Define done, dogfood, or gate a release | `max-qa` (loe for acceptance criteria, dft for real-product journeys, preflight for the release gate script) | code review (native `review-work`), one failing test (native `debugging`) |
| Improve product speed or cut size while preserving behavior | `max-fast` (stretch) | a minimal patch; slow tests or CI (`max-test` ci-test-rebuild) |
| Take existing work to its ideal state through a gated repair loop | `max-qa` (checklist mode) | new builds (`max-build`), inspection without repairs (`max-qa` dft) |
| Recover project context or write project rules | `reorient` (journal and recap) or `init` (rules mode: Rules.md) | AGENTS.md (native `init-deep`), transcript search (native `coding-agent-sessions`) |
| Audit an answer | `max-qa` (anti-bs mode: invented facts, order drift) | ordinary code review (native `review-work`), lint, or tests |
| Implement and verify a finished deliverable | `max-build` (automatic or explicit; only explicit invocation composes Q's prompt; `$max-build prompt <task>` runs Q's prompt alone; a commit, PR or CI order finishes through `finish-pr`, work outliving the turn hands off to `watcher` or `orchestrations`, per `references/situations.md`) | a standalone fuzz harness (`max-test`), auditing claims (`max-qa`) |
| Rework an existing project from the user's own past prompts in every agent: real intent, questioned decisions, a simpler project, proof | `max-build` master mode (`$max-build master [focus]`; gabriel's prompt verbatim plus an OmO adapter) | a new task (`max-build` prompt mode), a recap alone (`reorient`), a speed or size target alone (`max-fast`), a gated repair loop (`max-qa` checklist) |

## Skill groups

Every bundled skill belongs to exactly one group in
[`skills/groups.json`](../skills/groups.json); the Catalog below shows which.
All groups are installed by default, so nothing changes until a user opts out.

| Group | Skills |
| --- | --- |
| `core` (always on) | build, test, QA, speed, PRs, project docs and context |
| `operations` | Herdr, runners and child sessions, unattended supervision, model routing |
| `productivity` | Mac apps, Office, chat, notes, saved logins, plain-language explanations |
| `specialized` | explicit-only evaluation, hillclimbing and Claude artifact workflows |

`/skills groups` shows the choice; `/skills groups off <group>`, `on <group>`,
`only <group,...>` and `all` change it and sync at once (`/reload` applies the
change to the running session). The choice lives in the omo-mods data
directory (`manager/skill-groups.json`). Its effect on discovery and routing is
real: an unedited bundled copy in a group that is off moves to the `/skills`
disabled folder, so OmO, `$` completion and the TX router no longer see it,
and turning the group back on moves that same copy back (then updates it as
usual). Nothing is deleted. An edited copy stays active and is reported,
because the user owns the edit; a skill the user disabled by hand stays
disabled in either direction; a same-named skill of the user's is never
touched. The specialized group includes both `build` and `tune` in `$max-eval`.

When a skill's procedure hands off to a skill in another group, it names the
fallback for when that group is off (for example max-build's
`references/situations.md` Finish table).

## Catalog

Each skill's routing line is the `description` in its `skills/<name>/SKILL.md`
frontmatter; `explicit` means `disable-model-invocation: true`. The group
column matches `skills/groups.json`.

| Skill | Invocation | Group |
| --- | --- | --- |
| `claude-design` | explicit | specialized |
| `eli5` | auto | productivity |
| `finish-pr` | auto | core |
| `herdr` | auto | operations |
| `init` | auto | core |
| `mac-apps` | auto | productivity |
| `max-build` | auto | core |
| `max-eval` | explicit | specialized |
| `max-fast` | auto | core |
| `max-qa` | auto | core |
| `max-test` | auto | core |
| `messenger` | auto | productivity |
| `moffice` | auto | productivity |
| `notes` | auto | productivity |
| `optimize-omo-config` | auto | operations |
| `orchestrations` | auto | operations |
| `reorient` | auto | core |
| `session-continuity` | auto | operations |
| `swarm` | explicit | operations |
| `vaultwarden` | auto | productivity |
| `watcher` | auto | operations |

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

## Retired and merged skills (2026-12-13)

- Removed: `side-hustle` (not OmO work), `cyber-bypass` (prompt rewording around safety flags),
  `pro-review` (brittle ChatGPT web transport; independent review is native `review-work` or a
  reviewer child), `game-film` (native `ulw-research` covers competitor research), `tv-detox`
  (one-off device cleanup), `karpathy-prompt` (its rules live in max-build `references/karpathy.md`)
  and `browser-aside` (the `aside` module's `aside_handoff` tool and `/aside` command remain).
- `apple-suite`, `apple-tv`, `apple-home`, `finder`, `macos-settings`, `phone-facetime`,
  `spotify`, `iphone-mirroring` → `mac-apps` (helpers and tests unchanged, one reference per app).
- `slack-messenger`, `discord-messenger`, `kakao-messenger` → `messenger`.
- The former standalone checklist and the other four QA procedures now share
  `max-qa`. Replace `$qa` with `$max-qa`; explicit mode names still work.
  The checklist's executed-bench unit is `exec/max-qa/checklist`.
- `apps-handoff`, `project-sessions` → `session-continuity`.
- `session-finder` → `herdr` (`references/session-finder.md`, `scripts/session_finder.py`).

## Merged skills (2026-12-16)

- `build-eval` and `hillclimb` → `max-eval`. Replace `$build-eval <task>` with
  `$max-eval build <task>` and `$hillclimb <goal>` with `$max-eval tune <goal>`.
  No aliases are installed. The combined workflow uses one versioned evaluation.
- `prompt-builder` → `max-build` prompt mode (`$max-build prompt [preview] <task>`); Q's prompt stays
  byte-identical in `references/prompt-builder.md`.
- `master-prompt` → `max-build` master mode (`$max-build master [focus]`); gabriel's article text is unchanged
  in `references/master-prompt-article.md`.
- `notion`, `obsidian-vault` → `notes` (`notion` and `obsidian` modes).
- `appshot`, `sys-health` → `mac-apps` (`references/screenshots.md`, `references/health.md`; helpers and
  tests unchanged).
- `omo-runner` → `orchestrations` (`references/runners.md`). Runner work selects it automatically;
  planning still runs only through `$orchestrations <task>`.
- `cleanup-worktrees` → `finish-pr` cleanup mode (`$finish-pr cleanup`).

The data behind this merge is in [skill-merge-2026-12.md](skill-merge-2026-12.md).

## Add or change a skill

1. Find two similar requests that should lead to different actions. Identify
   the observation that separates them. Put it before the first command that
   changes state. For example, “check the release” uses the existing product;
   “build a release check” produces a script.
2. Move detail over about 8 KiB into `references/`; link each with when to read
   it. Add `assets/` only for a reusable template, `scripts/` only for
   deterministic work, and `test/` for anything executable.
3. `bun test test/core-skills.test.ts` names the fix for each failure;
   `bench/skills/README.md` explains the routing and executed benches.

### What belongs in code

For “the sidebar forgot my selection”, first check whether the saved ID
changed. That distinguishes a failed write from a later overwrite. The skill
teaches the agent how to choose that observation. The application owns the
selection rule. A regression test selects an item, reopens the app and checks
the same ID, plus the default on a clean launch. A comment telling the next
agent to remember the selection cannot catch either failure.

This distinction comes from Lauren Tan's [talk on agent-facing code](https://www.youtube.com/watch?v=O_zcc6Xl12g&t=129s)
and [pstack's guidance on encoding corrections](https://github.com/cursor/plugins/tree/main/pstack/skills/principle-encode-lessons-in-structure).
Use the project's APIs and checks for repeatable constraints. Leave the
judgment call, its evidence and the stop condition in the skill.

## Verify

```sh
npm run ci                               # the merge gate
bun bench/skills/exec/run.ts calibrate   # executed-bench graders can still fail (no model calls)
```

## Maintenance

Recheck this page when a skill is added, renamed, regrouped, made explicit-only, or split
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

`omo-mods skills health` reports what the installer will not fix for you, without changing a file: copies
hidden by an earlier root (with both versions; a hidden copy newer than the active one is a problem) and
descriptions whose `Not for (...)` boundary or `$skill` token names a skill that is not installed, such as a
retired `session-finder`. Native skills are reported but never edited; the suggested fix depends on whether the
copy is native, an unedited bundled copy (`omo-mods update`), an edited bundled copy, or yours.
