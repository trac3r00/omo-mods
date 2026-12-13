# Skill catalog and routing contract

This page is the index a maintainer reads before adding or changing a bundled
skill, and the place to check why two skills look similar.

## What a skill costs

OmO puts every skill's frontmatter `description` into every session prompt.
The body loads only when the skill is invoked, and files under `references/`
load only when the body points at one.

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

Similar-sounding skills, and the line between them:

| Request | Skill | Not |
| --- | --- | --- |
| Continue one delegated objective while away, including several sessions | `watcher` | process inventories (`session-finder`), interactive work while the user is present |
| Inspect or control Herdr, `hc`, Herdr.app, or Doriterm terminals, panes, or agents | `herdr` | process inventories (`session-finder`), fleet health (`watcher`) |
| List running coding-agent processes | `session-finder` | transcripts (`coding-agent-sessions`), fleet supervision (`watcher`) |
| Create or resume one isolated project task under a Herdr group | `project-sessions` | same-directory reopens (native `/resume`), process lists, worktree cleanup, Git merging |
| Plan remote work, assign independent jobs to runners, collect and verify results, or set up the pool | `omo-runner` | unattended supervision (`watcher`), local child dependencies (native `workflow`) |
| Plan on a big model (Astra, Fable, Mythos) and have child OmO sessions do every job, here (Herdr pane, tab, child task) or on a runner shown in Herdr when this computer is busy | `orchestrations` (explicit; `scripts/orch.mjs` gates the model, picks child models from OmO categories, places each job here or on a runner, launches children and collects their reports and runner patches) | remote hosts (`omo-runner`), supervising while away (`watcher`), doing the work in the main session (`max-build`) |
| Hand this session to Aside | `browser-aside` | general browsing (native `browser`), Claude artifacts (`claude-design`) |
| Continue an OmO desktop (omo-apps) thread in the CLI | `apps-handoff` | Herdr task groups (`project-sessions`), process lists (`session-finder`) |
| Claude Docs/Slides/Design/Dashboards | `claude-design` | local frontend work (`frontend`) |
| macOS app automation | `apple-suite`, `finder`, `moffice`, `spotify`, `apple-tv` | calls (`phone-facetime`), Home (`apple-home`), iPhone UI (`iphone-mirroring`) |
| Chat platforms | `slack-messenger`, `discord-messenger`, `kakao-messenger` | the other platforms; approvals still gate sending |
| Knowledge lookup | `notion`, `obsidian-vault` | note-taking, auto-indexing |
| Sign in with a saved credential | `vaultwarden` (Vaultwarden or Bitwarden vault through `bw`) | general browsing (native `browser`), editing vault items |
| Author a skill | `init` (skill mode) | installing one, doing its domain task, repo docs (`init-deep`) |
| Make output readable and verifiable | `karpathy-prompt` | execution prompts (`prompt-builder`), skill authoring (`init`), audience simplification (`eli5`) |
| Create or refresh a project README | `init` (readme-overhaul for the delegated overhaul, readme for the light refresh) | the other mode; AGENTS.md (`init-deep`), Rules.md, changelogs, or API reference |
| Speed up, rebuild, or de-bloat tests and CI locally | `max-test` (ci-test-rebuild) | one failing test (native `debugging`), commits and PR checks (`finish-pr`) |
| Fuzz, turn every fixed bug into a test, or prove invariants | `max-test` (fdd for generated inputs, bugs for fixed-bug property tests and invariants) | one live crash (native `debugging`), dogfooding (`qa` dft) |
| Define done, dogfood, or gate a release | `qa` (loe for acceptance criteria, dft for real-product journeys, preflight for the release gate script) | code review (native `review-work`), one failing test (native `debugging`) |
| Push one target by an order of magnitude (10-100x faster, half the code) | `max-fast` (stretch) | a minimal patch; slow tests or CI (`max-test` ci-test-rebuild) |
| Take existing work to its ideal state through a gated checklist loop | `max-qa` | new builds (`max-build`), one named QA procedure (`qa` mode) |
| Recover project context or write project rules | `reorient` (journal and recap) or `init` (rules mode: Rules.md) | AGENTS.md (native `init-deep`), transcript search (native `coding-agent-sessions`) |
| Audit an answer or review completed work | `qa` (anti-bs mode: invented facts, order drift) or `pro-review` (explicit second-opinion code review) | ordinary code review, lint, or tests |
| Run one task in any domain at maximum rigor | `max-build` (explicit; 2.6.0 adds a scope gate: `scripts/scope.mjs` freezes the run's orders and edit paths and fails any change or report that leaves them) | Q's prompt alone (`prompt-builder`), a standalone fuzz harness (`max-test` fdd mode), auditing another answer (`qa` anti-bs mode), polishing existing work (`max-qa`) |

## Catalog

Each skill's routing line is the `description` in its `skills/<name>/SKILL.md`
frontmatter; `explicit` means `disable-model-invocation: true`.

| Skill | Invocation |
| --- | --- |
| `apple-home` | auto |
| `apple-suite` | auto |
| `apple-tv` | auto |
| `apps-handoff` | auto |
| `appshot` | auto |
| `browser-aside` | auto |
| `claude-design` | explicit |
| `cleanup-worktrees` | auto |
| `cyber-bypass` | auto |
| `discord-messenger` | auto |
| `eli5` | auto |
| `finder` | auto |
| `finish-pr` | auto |
| `game-film` | auto |
| `herdr` | auto |
| `init` | auto |
| `iphone-mirroring` | auto |
| `kakao-messenger` | auto |
| `karpathy-prompt` | auto |
| `macos-settings` | auto |
| `max-build` | explicit |
| `max-fast` | auto |
| `max-qa` | auto |
| `max-test` | auto |
| `moffice` | auto |
| `notion` | auto |
| `obsidian-vault` | auto |
| `omo-runner` | auto |
| `orchestrations` | explicit |
| `optimize-omo-config` | auto |
| `phone-facetime` | auto |
| `pro-review` | explicit |
| `project-sessions` | auto |
| `prompt-builder` | explicit |
| `qa` | auto |
| `reorient` | auto |
| `session-finder` | auto |
| `side-hustle` | auto |
| `slack-messenger` | auto |
| `spotify` | auto |
| `sys-health` | auto |
| `tv-detox` | auto |
| `vaultwarden` | auto |
| `watcher` | auto |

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

1. Keep the body procedural: input, inspection, default action, evidence,
   failure path, stop boundary.
2. Move detail over about 8 KiB into `references/`; link each with when to read
   it. Add `assets/` only for a reusable template, `scripts/` only for
   deterministic work, and `test/` for anything executable.
3. `bun test test/core-skills.test.ts` names the fix for each failure;
   `bench/skills/README.md` explains the routing and executed benches.

## Verify

```sh
npm run ci                               # the merge gate
bun bench/skills/exec/run.ts calibrate   # executed-bench graders can still fail (no model calls)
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
