---
name: notes
description: "Look up cited answers in a Notion workspace or Obsidian vault. Use only for a requested lookup with proven access. Not for note-taking or web pages."
metadata:
  version: "1.1.0"
---

# Notes lookup

Verify access to the requested workspace or vault. An installed app or a
public page does not establish access.

| Mode | Source | Reference |
| --- | --- | --- |
| `notion` | Notion workspace via the official MCP or read-only API helper | [notion.md](references/notion.md) |
| `obsidian` | Obsidian vault via the CLI or bounded local helpers | [obsidian.md](references/obsidian.md) |

## Pick the mode or stop

- The request names Notion or Obsidian: read that mode's reference in full and follow it.
- It names neither, or the source is ambiguous: ask which one before reading anything. During unattended
  `/mods:watcher` work, record a pending plain-text item instead.
- Never fall back from one mode to the other without the user naming it.

## What counts as an answer

A lookup is done when each claim rests on text you actually read from the named source, cited the way the
mode's reference says. Search hits, titles, candidate paths and nonempty files are leads, not proof. When
the text you read doesn't support the question, say that instead of filling in from recollection.

## Files

`<skill-dir>` in the references is `${CLAUDE_SKILL_DIR}`. Helpers live in `scripts/`: `read.mjs` for
Notion; `inventory.mjs` and `excerpt.mjs` for Obsidian; `is-main.mjs` is their shared entry-point guard.
Tests live in `test/` and run with `node --test test/*.test.mjs` from that directory.
