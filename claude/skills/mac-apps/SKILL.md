---
name: mac-apps
description: "Script Mac apps (Notes, Mail, Finder, Home, Spotify, calls), capture screenshots, check computer health. Use for those. Not for Office (moffice)."
when_to_use: "Use when the user explicitly asks to inspect or change one of these Mac apps, to capture a screenshot, or to check machine health. Reads are safe; changes act on real apps, files and devices, so run them only on an explicit request."
license: MIT
metadata:
  version: "1.3.0"
---

# mac-apps

Resolve the app and target before changing anything. If “turn off the lights”
matches several rooms or scenes, list the matches and ask. Act only on the
requested targets. Read back the accessory state, note in its folder, playing
track or saved PNG rather than relying on the helper's exit code.

Run helpers as `python3 "${CLAUDE_SKILL_DIR}/scripts/<helper>.py"`; `scripts/` in the references is that folder.
Place `--json` before the subcommand.
Only `appshot.py` and `sys_health.py` also run on Windows (use `python`) and Linux.

## Pick the app

| App and jobs | Reference | Helper |
| --- | --- | --- |
| Notes, Reminders, Calendar, Mail, Contacts, Photos, Shortcuts, Terminal, Maps, App Store | [apple-suite.md](references/apple-suite.md) | `scripts/apple_suite.py` |
| Finder selection, listings, reveal/open, folders, tags, Trash, eject | [finder.md](references/finder.md) | `scripts/finder.py` |
| appearance, volume, Wi-Fi power, Bluetooth, battery, sleep; open System Settings panes | [macos-settings.md](references/macos-settings.md) | `scripts/macos_settings.py` |
| Home.app rooms, accessory state, scenes, on/off toggles | [apple-home.md](references/apple-home.md) | `scripts/apple_home.py` |
| TV.app library search, now playing, playback (not an Apple TV box) | [apple-tv.md](references/apple-tv.md) | `scripts/apple_tv.py` |
| Spotify desktop playback, position, Spotify volume, shuffle/repeat, search, URIs | [spotify.md](references/spotify.md) | `scripts/spotify.py` |
| Phone and FaceTime: preview/open call URLs, call state, hang up, mute, recents | [phone-facetime.md](references/phone-facetime.md) | `scripts/phone_facetime.py` |
| iPhone Mirroring: state, screenshots, View menu, app launch; taps go through OpenCUA | [iphone-mirroring.md](references/iphone-mirroring.md) | `scripts/iphone_mirroring.py` |
| Screenshot of a window, screen or region as a PNG (visual evidence, desktop state) | [screenshots.md](references/screenshots.md) | `scripts/appshot.py` |
| Point-in-time machine health: disk, memory, load, top CPU and memory, left-behind processes, zombies; preflight before heavy jobs | [health.md](references/health.md) | `scripts/sys_health.py` |

Read only the reference for the app the request names and follow it as the whole procedure. A request
spanning two apps reads both.

## Stop and ask

- Irreversible or outward-facing actions (placing a call, unlocking or opening a security accessory,
  emptying Trash, sending anything) need the user's confirmation in this session first. Preview the exact
  target, then pass the helper's confirmation flag (`--yes`, `--allow-security`).
- Never place a call, toggle a device or send input only to test the helper.
- Name the target app explicitly; never act on whatever app is frontmost.
- When a helper can't reach a control, report that. For UI the helpers don't cover, use the OpenCUA skill or MCP
  tools (`opencua`) when the session has them, otherwise ask the user. Don't write new input scripts.

## Neighbors

Office documents are `/mods:moffice`. UI judgment of a screenshot is `/mods:max-qa`; process inventory is `/mods:herdr`.
