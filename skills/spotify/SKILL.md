---
name: spotify
description: Reads and controls the Spotify desktop app on macOS, including playback, track position, volume, shuffle, repeat, search, and Spotify URI opening. Use when the user explicitly asks to inspect or control Spotify playback.
when_to_use: "Use for explicit Spotify desktop app tasks on macOS. Playback and sound-volume changes act on the real app; run them only when the user asks."
version: 1.0.0
license: MIT
metadata:
  agentskills:
    tags: [macos, spotify, music, playback, applescript, automation]
---

# Spotify

This skill drives Spotify.app through its AppleScript dictionary. It does not
change macOS system volume; `volume` changes Spotify's own player volume.

## Commands

```bash
python3 scripts/spotify.py --json status
python3 scripts/spotify.py --json play [spotify:URI]
python3 scripts/spotify.py --json pause
python3 scripts/spotify.py --json toggle
python3 scripts/spotify.py --json next
python3 scripts/spotify.py --json previous
python3 scripts/spotify.py --json seek SECONDS
python3 scripts/spotify.py --json volume [0-100]
python3 scripts/spotify.py --json shuffle on|off
python3 scripts/spotify.py --json repeat on|off
python3 scripts/spotify.py --json open-search QUERY
python3 scripts/spotify.py --json open URI
```

`status` reports player state, track name, artist, album, duration in
milliseconds, position in seconds, Spotify URI, Spotify player volume, shuffle,
and repeat. Successful mutating commands include the resulting status.

## Boundaries and exit codes

- macOS only; the helper uses Python's standard library and
  `/usr/bin/osascript`.
- Exit `0` means success. Exit `1` means Spotify rejected the operation or
  returned an app-level error, always as `{"error": "..."}` on stdout.
- Exit `2` means invalid arguments, non-macOS, missing `osascript`, or denied
  Automation permission.
- `volume` is Spotify's own sound volume and never changes system volume.
- An already-running Spotify instance is never quit.
