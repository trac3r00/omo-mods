# omo-mods custom skills

The 21 skills omo-mods bundles for OmO, under `skills/`. The installer copies them into
`~/.agents/skills`, where `/skills` lists them as **Custom**. OmO's own skills (`browser`,
`github`, `git`, `ulw-*`, `review-work`, `visual-qa`, ...) are not part of this list.

- **Routing and boundaries:** [skills.md](skills.md) says which skill a request belongs to and
  what each one is not for.
- **Benches:** [bench/skills/README.md](../bench/skills/README.md) explains how routing and
  results are measured.
- **Merge data:** [skill-merge-2026-12.md](skill-merge-2026-12.md) compares the 26-skill set
  with this one.
- **Choosing for you:** write `TX` in a message and the `tx` module picks the skill, mode and
  depth (README, "tx: the TX keyword").

**Mode:** *auto* means OmO may choose the skill from an ordinary request. *explicit* means it runs
only when you type `$<skill>`. A skill's modes are the first word after its name, for example
`$max-build prompt <task>`.

**Bench:** *routing* means [routing-cases.json](../bench/skills/routing-cases.json) checks that
requests reach the skill. *executed* means `bench/skills/exec/` grades the work done with it. A
dash means the skill has no bench yet.

## Build, test and QA

| Skill | Version | Mode | What it does | Bench |
| --- | --- | --- | --- | --- |
| [`max-build`](../skills/max-build/SKILL.md) | 2.13.0 | auto | Traces a request to the code or source that controls the result, implements the change and verifies the user’s operation. Modes: `prompt` (Q's work prompt; `preview` only prints it; `ask` turns a rough idea into a sharper request) and `master` (rework an existing project from past prompts), `harness` (check a change against `.harness.json`, tests and first-day questions). | routing + executed |
| [`max-qa`](../skills/max-qa/SKILL.md) | 2.3.0 | auto | Inspects by default. `council` and `sol loop` have models from other providers review a change in rounds. Modes: `dft` (dogfooding), `loe` (acceptance criteria), `preflight` (release script), `checklist` (gaps and authorized repairs), `anti-bs` (answer audit). | routing + executed (all 5 modes; `council` is calibrated, no agent run yet) |
| [`max-test`](../skills/max-test/SKILL.md) | 1.5.0 | auto | Runs existing tests without edits or checks new tests against realistic faults. Looks npm dependencies up in the TLA-ts bug index. Modes: `dogfood` (replay a reported problem, then vary its circumstances), `fdd` (generated inputs), `bugs` (property tests for fixed bugs), `ci-test-rebuild` (slow tests and CI). | routing + executed (`dogfood` is calibrated, no agent run yet) |
| [`max-fast`](../skills/max-fast/SKILL.md) | 1.3.0 | auto | Measures the operation the user cares about. Diagnosis stops at the bottleneck. Mode `stretch` compares speed or size changes against locked behavior. | routing + executed (`stretch`) |
| [`max-eval`](../skills/max-eval/SKILL.md) | 1.3.0 | explicit | `build` measures a baseline, `tune` improves against an existing evaluation, and an improvement goal combines them. [Offline evaluator](../skills/max-eval/references/protocol.md) checks split leakage, budgets, paired gains and sealed confirmation. | executed bench available (decision only) |

## Planning, delegation and project context

| Skill | Version | Mode | What it does | Bench |
| --- | --- | --- | --- | --- |
| [`orchestrations`](../skills/orchestrations/SKILL.md) | 1.1.2 | auto | `$orchestrations <task>`: a big model only plans and judges while child OmO sessions do every job. Remote runner work (dispatch, collection, pool setup; formerly `omo-runner`) selects it automatically. | routing + executed |
| [`swarm`](../skills/swarm/SKILL.md) | 0.1.0 | explicit | `/swarm <task>`: the current model decides everything; small models carry out parts that a script has checked before and after. | executed bench available (decision only) |
| [`watcher`](../skills/watcher/SKILL.md) | 2.3.0 | auto | Supervises delegated OmO work while you are away. Fixes ship as PRs with CI watched; destructive, publishing and merge decisions wait for you. | routing |
| [`reorient`](../skills/reorient/SKILL.md) | 0.2.0 | auto | Recovers project context from memory, sessions, Git and PRs into one journal. "Catch me up" says whether an old thread is still needed. | routing |
| [`init`](../skills/init/SKILL.md) | 1.3.0 | auto | Writes project docs. Modes: `rules` (Rules.md), `readme`, `readme-overhaul`, `skill` (author an Agent Skill), `verify` (a project skill that checks changes by running the product). | routing + executed (`readme`, `skill`; `verify` is calibrated, no agent run yet; `rules`/`readme-overhaul` incomplete in print mode) |

## Agents, sessions and Herdr

| Skill | Version | Mode | What it does | Bench |
| --- | --- | --- | --- | --- |
| [`herdr`](../skills/herdr/SKILL.md) | 1.5.0 | auto | Drives Herdr, `hc`, Herdr.app and Doriterm panes and agents. Lists running coding-agent processes. | routing |
| [`session-continuity`](../skills/session-continuity/SKILL.md) | 1.1.0 | auto | Opens an OmO desktop thread in a CLI, or creates, lists and resumes Herdr task checkouts. | routing |
| [`optimize-omo-config`](../skills/optimize-omo-config/SKILL.md) | 1.1.0 | auto | Inventories real model access and drafts evidence-backed OmO routing proposals. | routing |

## Git and pull requests

| Skill | Version | Mode | What it does | Bench |
| --- | --- | --- | --- | --- |
| [`finish-pr`](../skills/finish-pr/SKILL.md) | 0.6.0 | auto | `full send` takes a change to a merged PR, `full stop` to one you merge; also babysits, modernizes and takes over PRs. Says whether a change is ready for a commit or PR, commits scoped work, opens or updates a labeled PR, and checks it on its exact head commit. Mode `cleanup` removes only the worktrees and branches you approve (formerly `cleanup-worktrees`). | routing |

## Mac, apps and messaging

| Skill | Version | Mode | What it does | Bench |
| --- | --- | --- | --- | --- |
| [`mac-apps`](../skills/mac-apps/SKILL.md) | 1.3.0 | auto | Scripts Notes, Reminders, Calendar, Mail, Finder, Settings, Home, TV, Spotify, calls and iPhone Mirroring; captures window or screen PNGs (formerly `appshot`) and checks Mac health, including real memory use and left-behind processes (formerly `sys-health`). | routing |
| [`moffice`](../skills/moffice/SKILL.md) | 1.2.0 | auto | Reads, edits, creates and exports Word, Excel and PowerPoint files on macOS and Windows. | routing |
| [`messenger`](../skills/messenger/SKILL.md) | 1.0.0 | auto | Reads and replies on Slack, Discord and KakaoTalk; sends only after your approval. | routing |
| [`claude-design`](../skills/claude-design/SKILL.md) | 0.3.0 | explicit | Creates or revises Claude Artifacts (Docs, Slides, Design, Dashboards) through OmO's signed-in browser. | - |

## Knowledge, credentials and explaining

| Skill | Version | Mode | What it does | Bench |
| --- | --- | --- | --- | --- |
| [`notes`](../skills/notes/SKILL.md) | 1.1.0 | auto | Answers from a configured Notion workspace (`notion` mode) or Obsidian vault (`obsidian` mode). Formerly `notion` and `obsidian-vault`. | routing |
| [`vaultwarden`](../skills/vaultwarden/SKILL.md) | 1.2.0 | auto | Unlocks a Vaultwarden or Bitwarden vault with `bw` and signs in with a saved login. | routing |
| [`eli5`](../skills/eli5/SKILL.md) | 1.1.1 | auto | Explains a topic, code or an error for a named audience (age, grade, role, family). | routing |

## Origin

All skills were written for omo-mods except the following:

- `eli5` is vendored unchanged from [DreambigOu/ELI5](https://github.com/DreambigOu/ELI5)
  (MIT, see `skills/eli5/LICENSE`). Only its frontmatter description was shortened.
- `max-build` master mode ships gabriel's article text unchanged in
  `references/master-prompt-article.md`.
- `max-eval` adapts Anthropic's eval design and hillclimbing workflow
  (source in its `SKILL.md` frontmatter).
- `max-build` ships Q's work prompt unchanged in a fenced block, both in `SKILL.md` and in
  `references/prompt-builder.md`; a test keeps the two byte-identical.

## Gaps

- `claude-design` and `max-eval` are explicit-only and outside the routing bench.
  `claude-design` has no executed bench. `max-eval` has no end-to-end performance comparison.
- Only `max-*`, `init` and `orchestrations` have executed benches. Every other skill is covered
  for routing only; the `max-build` prompt and master modes have no executed bench.

Retired and merged skills are listed in [skills.md](skills.md#merged-skills-2026-12-16).
