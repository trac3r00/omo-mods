---
name: notes
description: "Look up cited answers in a Notion workspace or Obsidian vault. Use only for a requested lookup with proven access. Not for note-taking or web pages (browser)."
metadata:
  version: "1.0.0"
---

# Notes lookup

Two modes, one rule: a named, proven source is evidence; an installed app, a public page, or this skill's presence is not. Pick the mode from the user's request, then read that mode's reference in full and follow it.

| Mode | Source | Reference |
| --- | --- | --- |
| `notion` | A configured Notion workspace, via the official MCP or the read-only API helper | `references/notion.md` |
| `obsidian` | A configured Obsidian vault, via the CLI or the bounded local helpers | `references/obsidian.md` |

If the request names neither source, or the source is ambiguous, ask which one before reading anything (during unattended `watcher` work, record a pending plain-text item instead). Never fall back from one mode to the other without the user naming it.

`<skill-dir>` in the references is this skill's directory. Helpers live in `scripts/` (`read.mjs` for Notion; `inventory.mjs` and `excerpt.mjs` for Obsidian; `is-main.mjs` is their shared entry-point guard). Tests live in `test/` and run with `node --test test/`.
