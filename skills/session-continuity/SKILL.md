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

Where does the conversation live? In this checkout use `/resume` or `omo -r`.
For transcript search use `coding-agent-sessions`, for running processes
`herdr`, for worktree cleanup `finish-pr cleanup`.

## Desktop thread in a terminal

`$session-continuity apps <thread-id-or-prefix>`: follow
[apps-handoff.md](references/apps-handoff.md). Resolve the full ID. Reuse an
open TUI. Ask before `--force` disconnects a client or `--interrupt` stops
a turn. After dispatch, check `omo thread list --all-scope --json` for a TUI
on that ID. If unconfirmed, report “dispatched; startup unverified”.

## Herdr project task

Follow [project-tasks.md](references/project-tasks.md). Keep the main pane
in its original checkout. Accept `$session-continuity` with the forms below
or equivalent requests in the user's language.

| Form | Result to verify |
| --- | --- |
| `list` | Read-only project candidates, noting inaccessible stores, truncation and uncertain matches. List first if the resume target is unclear. |
| `resume <task or conversation>` | The selected conversation opens in its existing task checkout. |
| `new <task>` | Only on an explicit creation request, follow [new-task.md](references/new-task.md). Verify one separate checkout and a ready conversation under the existing group. |

Asking how this works creates nothing. Opening a session does not authorize
sending a task, answering dialogs, editing code or rewriting its transcript.
