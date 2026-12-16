---
name: mac-apps
description: "Script Mac apps (Notes, Mail, Finder, Home, Spotify, calls), capture screenshots, check Mac health. Use for those. Not for Office (moffice)."
when_to_use: "Use when the user explicitly asks to inspect or change one of these Mac apps, to capture a macOS screenshot, or to check Mac health. Reads are safe; changes act on real apps, files and devices, so run them only on an explicit request."
license: MIT
metadata:
  version: "1.1.0"
  agentskills:
    tags: [macos, apple, applescript, accessibility, finder, home, spotify, facetime, iphone, screenshot, sysops]
---

# mac-apps

One entry point for the Mac's own apps. Each app has a stdlib Python helper in `scripts/` and a
reference with its commands, limits and safety rules. Run every helper from this skill's directory
with `python3`; `--json` is a top-level flag and goes before the subcommand.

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
| Point-in-time Mac health: disk, memory, load, top CPU, zombies; preflight before heavy jobs | [health.md](references/health.md) | `scripts/sys_health.py` |

Read only the reference for the app the request names, and follow it as the whole procedure.
A request spanning two apps reads both.

## Rules for every app

- Name the target app explicitly; never act on whatever app is frontmost.
- Reads (status, lists, search, screenshots) are safe. Changes (creating notes or events, toggles,
  scenes, Trash, eject, Wi-Fi power, playback, calls, taps on the phone) run only when the user asked
  for that exact change.
- Irreversible or outward-facing actions (placing a call, unlocking or opening a security accessory,
  emptying Trash, sending anything) need the user's confirmation in this session first; preview the
  exact target, then pass the helper's confirmation flag (`--yes`, `--allow-security`).
- Never place a call, toggle a device or send input only to test the helper.
- When a helper cannot reach a control, report that; for UI the helpers do not cover, use the
  OpenCUA skill (`opencua`) rather than writing new input scripts.
- Office documents are `moffice`. UI judgment of a screenshot is `visual-qa`; process inventory is `herdr`.
