---
name: finder
description: Reads and controls macOS Finder, including selection, front-window location, directory listings, reveal/open, folder creation, tags, item info, Trash, and volume eject. Use when the user explicitly asks to inspect or manage Finder items.
when_to_use: "Use for explicit Finder tasks on macOS. Creating folders, changing tags, moving items to Trash, and ejecting volumes are real filesystem actions; run them only when the user names the action and target."
version: 1.0.1
license: MIT
metadata:
  agentskills:
    tags: [macos, finder, files, folders, tags, trash, eject, applescript, automation]
---

# Finder

This skill uses Finder's AppleScript object model for Finder operations and
`xattr` for Finder tags. It does not use System Events, keystrokes, or mouse
clicks.

## Commands

```bash
python3 scripts/finder.py --json selection
python3 scripts/finder.py --json front
python3 scripts/finder.py --json list PATH [--limit N]
python3 scripts/finder.py --json reveal PATH
python3 scripts/finder.py --json open PATH
python3 scripts/finder.py --json new-folder PARENT NAME
python3 scripts/finder.py --json tags PATH
python3 scripts/finder.py --json set-tags PATH TAG...
python3 scripts/finder.py --json info PATH
python3 scripts/finder.py --json trash PATH --yes
python3 scripts/finder.py --json eject VOLUME --yes
```

`trash` and `eject` refuse to run without `--yes` and return exit 2. `list`
returns item name, kind, byte size, and modification date. `info` returns
Finder's common item properties. Tags are replaced by `set-tags`.
`tags` returns an empty list only when attribute enumeration succeeds and the
tag attribute is absent. Failed enumeration or value reads report an error;
permission failure is not evidence that a file has no tags.

## Boundaries and exit codes

- macOS only; the helper uses Python's standard library,
  `/usr/bin/osascript`, and `/usr/bin/xattr`.
- Exit `0` means success. Exit `1` means a Finder/filesystem app-level error,
  always as `{"error": "..."}` on stdout.
- Exit `2` means invalid arguments, non-macOS, missing tools, denied
  Automation permission, or a missing `--yes` gate.
- Only the explicitly named path is changed. No System Events interaction is
  used.
