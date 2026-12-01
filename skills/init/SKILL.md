---
name: init
description: "Write project docs: Rules.md, README refresh or overhaul, and Agent Skills. Use when asked for one of those. Not for AGENTS.md (init-deep)."
metadata:
  version: "1.0.0"
  status: "unbenchmarked"
---

# Init

One skill for four kinds of project-writing work: a root Rules.md, a README refresh, a README overhaul, and Agent Skill packages. Each mode keeps its own full procedure in its own folder.

## Pick a mode

| Mode | What it does, when to use it, what it is not for | Procedure |
| --- | --- | --- |
| `rules` | Create or update a repo's root Rules.md: DO/MUST rule records grounded in project docs. Use only when asked to set project rules. Not for AGENTS.md (init-deep). Instruction-only. Requires host model identity and native file/delegation tools; no routing configuration changes. | [rules/MODE.md](rules/MODE.md) |
| `readme` | Create or refresh a README from what the repo contains: code, manifests, commands. Use for writing or fixing a README. Not for a cited overhaul (`readme-overhaul` mode). Instruction-only. Uses the host's file, search, and shell tools; no credentials, scripts, or runtime patch. | [readme/MODE.md](readme/MODE.md) |
| `readme-overhaul` | Overhaul a root README from file-cited explore evidence with an ultrabrain review gate. Use only for an explicit overhaul. Not for a refresh (`readme` mode). Instruction-only. Requires the host's native task delegation with the explore agent and the writing and ultrabrain categories, plus file and shell tools. | [readme-overhaul/MODE.md](readme-overhaul/MODE.md) |
| `skill` | Author or revise Agent Skills from reports, docs, and workflows. Use when asked to write a SKILL.md package. Not for project docs (init-deep). Instruction-only. Use the current host's file tools, skill discovery rules, and permission controls. | [skill/MODE.md](skill/MODE.md) |

## Run a mode

Explicit form: `$init <mode> <task>` or `/skill:init <mode> <task>`.

With no mode named, choose the single row whose Use trigger matches the request. If no row matches, say so and name the neighbor skill from the matching Not for clause; never force a mode.

Read only the chosen MODE.md and follow it as the whole procedure. Relative paths and `<skill-dir>` inside a mode file resolve from that mode's own folder.
