---
name: apple-tv
description: Read and control the macOS TV app library and player through its AppleScript dictionary. Use when asked about TV playback, library search, now playing, or playback controls on this Mac.
when_to_use: "Use for explicit requests about TV.app on this Mac; this skill does not control an Apple TV set-top box."
version: 1.0.0
license: MIT
metadata:
  agentskills:
    tags: [macos, apple, tv, apple-tv, applescript, media]
---

# TV app

`scripts/apple_tv.py` uses the TV.app AppleScript dictionary. Paths below are
relative to this skill's directory. No System Events keystrokes, clicks, or
browser automation.

## TV app (macOS)

```bash
python3 scripts/apple_tv.py --json app status
python3 scripts/apple_tv.py app search "The Big Short"
python3 scripts/apple_tv.py app play-item "The Big Short"
python3 scripts/apple_tv.py app play
python3 scripts/apple_tv.py app pause
python3 scripts/apple_tv.py app toggle
python3 scripts/apple_tv.py app next
python3 scripts/apple_tv.py app previous
python3 scripts/apple_tv.py app volume 35
```

`status` includes player state, volume, title, show, album, duration, and
position when a track is targeted. `search` searches the local library, not
Apple's streaming catalog. `play-item` requires a unique exact library name.
Volume changes require active playback: when stopped, TV.app may defer a
volume setting until the next video, so this wrapper rejects that request.
The app may open for AppleScript; restore playback and volume after temporary
tests, and do not quit it if another session was using it.

`--json` works before or after a command. Exit `0` means success, `1` means
an app-level failure, and `2` means invalid usage, non-macOS, or missing
Automation permission. macOS may ask for TV Automation permission; grant it
to the process invoking this script.
