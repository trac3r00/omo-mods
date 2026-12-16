---
name: session-continuity
description: "Open a desktop OmO thread in a CLI, or Herdr task checkouts (new/list/resume). Use for those. Not for same-dir /resume or transcripts (coding-agent-sessions)."
compatibility: "Requires OmO and Node.js; Herdr (or macOS Terminal) for opening sessions; Git and the coding-agent-sessions skill with Python 3.11+ for task discovery."
license: MIT
metadata:
  version: "1.0.0"
  status: "unbenchmarked"
---

# session-continuity

Continue an OmO conversation somewhere else without copying or rewriting its transcript.

| Request | Form | Procedure |
| --- | --- | --- |
| Continue an OmO desktop (omo-apps) thread in a CLI terminal with its full history | `$session-continuity apps <thread-id-or-prefix>` | [apps-handoff.md](references/apps-handoff.md) |
| Create one isolated task checkout under the project's Herdr group, list tasks, or resume a task's conversation | `$session-continuity new <task>`, `list`, `resume <task or conversation>` | [project-tasks.md](references/project-tasks.md) |

Read only the procedure for the matching row. Natural-language requests (including Korean) map to
the same rows; asking how it works creates nothing.

Not this skill: reopening a conversation in the current checkout (native `/resume`, `omo -r`),
read-only transcript search (`coding-agent-sessions`), live process lists (`herdr`), worktree
cleanup (`finish-pr` cleanup mode).
