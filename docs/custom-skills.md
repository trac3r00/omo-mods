# omo-mods custom skills

The 26 skills omo-mods bundles for OmO, under `skills/`. The installer copies them into
`~/.agents/skills`, where `/skills` lists them as **Custom**. OmO's own skills (`browser`,
`github`, `git`, `ulw-*`, `review-work`, `visual-qa`, ...) are not part of this list.

- **Routing and boundaries:** [skills.md](skills.md) says which skill a request belongs to and
  what each one is not for.
- **Benches:** [bench/skills/README.md](../bench/skills/README.md) explains how routing and
  results are measured.

**Mode:** *auto* means OmO may choose the skill from an ordinary request. *explicit* means it runs
only when you type `$<skill>`.

**Bench:** *routing* means [routing-cases.json](../bench/skills/routing-cases.json) checks that
requests reach the skill. *executed* means `bench/skills/exec/` grades the work done with it. A
dash means the skill has no bench yet.

## Build, test and QA

| Skill | Version | Mode | What it does | Bench |
| --- | --- | --- | --- | --- |
| `max-build` | 2.7.0 | auto | Builds and verifies a finished deliverable end to end. `$max-build <task>` adds Q's full work prompt; `preview` only prints it. | routing |
| `max-qa` | 2.0.0 | auto | QA through real journeys. Modes: `dft` (dogfooding), `loe` (acceptance criteria), `preflight` (release gate), `checklist` (gated repair loop), `anti-bs` (answer audit). Replaces `$qa`. | routing + executed (all 5 modes) |
| `max-test` | 1.1.0 | auto | Runs, writes or hardens tests. Modes: `fdd` (generated inputs), `bugs` (property tests for fixed bugs), `ci-test-rebuild` (slow tests and CI). | routing + executed (all 3 modes) |
| `max-fast` | 1.1.0 | auto | Speeds up or shrinks code without changing its behavior, comparing the same workload before and after. Mode: `stretch`. | routing + executed (`stretch`) |

## Prompts, planning and project context

| Skill | Version | Mode | What it does | Bench |
| --- | --- | --- | --- | --- |
| `prompt-builder` | 1.2.1 | explicit | Wraps a task in Q's work prompt (explore, ideal state, QA, quick tasks, goal, mass ulw) and runs it; `preview` only prints it. | - |
| `master-prompt` | 1.1.0 | explicit | Runs gabriel's master prompt on an existing project: it recovers your intent from every agent's sessions, questions the big decisions, plans a cut and proves it. The first reply is a report. | - |
| `orchestrations` | 1.0.0 | explicit | Big-model sessions (Astra, Fable, Mythos) only plan and judge. Child OmO sessions in Herdr panes, tabs, child tasks or runners do every job. | executed |
| `reorient` | 0.1.1 | auto | Recovers project context from memory, sessions, Git and PRs into one journal. | routing |
| `init` | 1.0.0 | auto | Writes project docs. Modes: `rules` (Rules.md), `readme`, `readme-overhaul`, `skill` (author an Agent Skill). | routing + executed (all 4 modes) |

## Agents, sessions, Herdr and runners

| Skill | Version | Mode | What it does | Bench |
| --- | --- | --- | --- | --- |
| `watcher` | 2.2.1 | auto | Supervises delegated OmO work while you are away. Fixes ship as PRs with CI watched; destructive, publishing and merge decisions wait for you. | routing |
| `herdr` | 1.3.0 | auto | Drives Herdr, `hc`, Herdr.app and Doriterm panes and agents. Lists running coding-agent processes (the former `session-finder`). | routing |
| `omo-runner` | 1.3.0 | auto | Runs heavy work on remote OmO runners: dispatch, result collection and pool setup. | routing |
| `session-continuity` | 1.0.0 | auto | Opens an OmO desktop thread in a CLI, or creates, lists and resumes Herdr task checkouts. | routing |
| `optimize-omo-config` | 1.1.0 | auto | Inventories real model access and drafts evidence-backed OmO routing proposals. | routing |

## Git and pull requests

| Skill | Version | Mode | What it does | Bench |
| --- | --- | --- | --- | --- |
| `finish-pr` | 0.2.2 | auto | Commits scoped work, opens or updates a labeled PR, and checks it on its exact head commit. | routing |
| `cleanup-worktrees` | 1.1.0 | auto | Lists Git worktrees and local branches, then removes only the targets you approve. | routing |

## Mac, apps and messaging

| Skill | Version | Mode | What it does | Bench |
| --- | --- | --- | --- | --- |
| `mac-apps` | 1.0.0 | auto | Scripts Notes, Reminders, Calendar, Mail, Finder, Settings, Home, TV, Spotify, calls and iPhone Mirroring, with one reference per app. | routing |
| `moffice` | 1.1.3 | auto | Reads, edits, creates and exports Word, Excel and PowerPoint files via AppleScript. | routing |
| `messenger` | 1.0.0 | auto | Reads and replies on Slack, Discord and KakaoTalk; sends only after your approval. | routing |
| `appshot` | 1.0.5 | auto | Captures a macOS window, screen or region as a PNG. | routing |
| `sys-health` | 1.0.4 | auto | Shows point-in-time Mac health: disk, memory, load, top CPU and zombies. | routing |
| `claude-design` | 0.3.0 | explicit | Creates or revises Claude Artifacts (Docs, Slides, Design, Dashboards) through OmO's signed-in browser. | - |

## Knowledge, credentials and explaining

| Skill | Version | Mode | What it does | Bench |
| --- | --- | --- | --- | --- |
| `notion` | 1.1.0 | auto | Answers questions from a configured Notion workspace via MCP or API. | routing |
| `obsidian-vault` | 1.1.0 | auto | Answers questions from the configured Obsidian vault. | routing |
| `vaultwarden` | 1.1.0 | auto | Unlocks a Vaultwarden or Bitwarden vault with `bw` and signs in with a saved login. | routing |
| `eli5` | 1.1.1 | auto | Explains a topic, code or an error for a named audience (age, grade, role, family). | routing |

## Origin

All skills were written for omo-mods except the following:

- `eli5` is vendored unchanged from [DreambigOu/ELI5](https://github.com/DreambigOu/ELI5)
  (MIT, see `skills/eli5/LICENSE`). Only its frontmatter description was shortened.
- `master-prompt` ships gabriel's article text unchanged in `references/master-prompt.md`.
  `SKILL.md` is the omo-mods adapter.
- `prompt-builder` ships Q's work prompt unchanged in a fenced block. The skill around it is
  omo-mods'.

## Gaps

- `claude-design`, `master-prompt` and `prompt-builder` have no bench, which breaks the rule that
  every skill has one. As explicit-only skills they are outside the routing bench, and they have
  no executed bench either.
- Only `max-*`, `init` and `orchestrations` have executed benches. Every other skill is covered
  for routing only.

Retired and merged skills, such as `pro-review`, `qa`, `session-finder` and the former Apple
skills, are listed in [skills.md](skills.md#retired-and-merged-skills-2026-12-13).
