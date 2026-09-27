---
name: apple-home
description: Reads and controls Apple Home (the macOS Home app) - home summary, rooms, every accessory with its live state, scenes, on/off toggles and scene triggers - through the macOS Accessibility API. Use when the user asks what is on/off/locked at home, wants a light, switch or outlet flipped, or wants a Home scene run from the Mac.
when_to_use: "Use when the user explicitly asks about or wants to change Apple Home devices from this Mac. Reading state is safe; toggles and scenes act on real devices, so run them only on an explicit request, and never touch locks, doors or garage doors unless the user named that exact action."
version: 1.0.0
license: MIT
metadata:
  agentskills:
    tags: [macos, apple, home, homekit, smart-home, lights, scenes, accessibility, automation]
---

# Apple Home

Home.app has no AppleScript dictionary and HomeKit is closed to unsigned tools,
so this skill drives the Home app's own UI through the Accessibility API
(`AXUIElement` via stdlib `ctypes`, no pyobjc). It reads exactly what the app
shows - the same names and states as the tiles - and presses tiles the way a
person would. Home.app is launched in the background when needed.

## Commands

```bash
python3 scripts/apple_home.py --json status                  # home name, summary chips, rooms, categories
python3 scripts/apple_home.py rooms
python3 scripts/apple_home.py --json list                    # every accessory in every room with state
python3 scripts/apple_home.py list --room "Living Room"
python3 scripts/apple_home.py list --category Lights         # Climate | Lights | Speakers & TVs | Security | Energy
python3 scripts/apple_home.py scenes [--room "Kitchen"]
python3 scripts/apple_home.py run-scene "Good Night" --room "Bedroom"
python3 scripts/apple_home.py --json toggle "Floor Lamp" --room "Living Room"
python3 scripts/apple_home.py toggle "Front Door" --room "Front Foyer" --allow-security
python3 scripts/apple_home.py open --room "Kitchen"          # bring Home.app forward on a view
python3 scripts/apple_home.py screenshot --out /tmp/home.png [--room "Kitchen"]
```

- Room and accessory names match case-insensitively and treat `'` and `'` alike,
  so `"joshua's bedroom"` finds `Joshua's Bedroom`.
- `list` walks each room in turn (about 1s per room) and returns Home.app to the
  Home tab afterwards; pass `--stay` to leave it on the last view.
- `toggle` reports `before`/`after` from the tile itself and fails with exit 1
  if the state does not change within `--timeout` seconds (default 6).
- States are Home.app's own wording: `On`, `Off`, `100%`, `Locked`,
  `No Response 2h`, `Updating...`, `Paused`, `77°`.

## Boundaries

- **Real devices.** `toggle` and `run-scene` change physical things. Run them
  only when the user asked for that device or scene.
- **Security accessories are gated.** Anything reporting
  locked/unlocked/open/closed, or named like a lock, door, gate, garage, alarm or
  window, is refused (exit 2) unless `--allow-security` is passed. Use that flag
  only when the user explicitly asked to lock or unlock/open that accessory.
- `toggle` covers on/off accessories (lights, switches, outlets, fans; dimmers
  flip between off and their last level). Thermostats, media players, blinds
  positions and brightness levels are not set here; use `open --room` and hand
  over to Home.app.
- Accessories reporting `No Response` are refused rather than pressed.
- `run-scene` confirms Home.app accepted the press; Home.app does not expose a
  per-scene completion state.
- Only the currently selected home is read. Switch homes in Home.app (toolbar
  home menu) first if the user has several.

## Setup and exit codes

- macOS only. The process running the script (Terminal, iTerm, or the OmO host
  app) needs **Accessibility** permission (System Settings > Privacy & Security
  > Accessibility); `screenshot` also needs **Screen Recording**. A missing
  Accessibility grant exits `2` with that instruction.
- `0` success, `1` app-level failure (unknown room/accessory with the valid
  options listed, no state change, unresponsive device), `2` usage, permission,
  non-macOS, or a gated security action.
- Pair with `apple-suite shortcuts run` for Home automations the user built as
  Shortcuts.
