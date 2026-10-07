---
name: apple-suite
description: Automates macOS Notes, Reminders, Maps, Mail, Calendar, Terminal, Shortcuts, Contacts, Photos and App Store search via AppleScript and URL schemes. Use for explicit macOS app workflows; for calls use phone-facetime.
when_to_use: "Use when the user explicitly asks to inspect or change an Apple built-in app on macOS. Mutating actions such as creating notes, completing reminders, running Terminal commands, or running Shortcuts require an explicit user request."
version: 1.0.0
license: MIT
metadata:
  agentskills:
    tags: [macos, apple, notes, reminders, maps, mail, calendar, terminal, contacts, photos, automation]
---

# Apple Suite

Drive macOS built-ins directly from an agent session using `osascript` and
native URL schemes. The helper is local, has no API keys, and makes no network
request for AppleScript operations.

## Commands

```bash
python3 scripts/apple_suite.py notes list [--limit 20] [--json]
python3 scripts/apple_suite.py notes create --title "Title" --body "Body text"
python3 scripts/apple_suite.py notes search "keyword"
python3 scripts/apple_suite.py reminders list [--json]
python3 scripts/apple_suite.py reminders add --title "Task" [--due "2026-08-27 09:00"]
python3 scripts/apple_suite.py reminders complete --title "Task"
python3 scripts/apple_suite.py maps search "coffee near me"
python3 scripts/apple_suite.py maps directions --from "Home" --to "Office"
python3 scripts/apple_suite.py mail unread
python3 scripts/apple_suite.py mail list [--limit 20]
python3 scripts/apple_suite.py calendar today
python3 scripts/apple_suite.py calendar add --title "Meeting" --date "2026-08-27 14:00"
python3 scripts/apple_suite.py terminal run "echo hello"
python3 scripts/apple_suite.py shortcuts list
python3 scripts/apple_suite.py shortcuts run "Calculate Tip"
python3 scripts/apple_suite.py contacts search "Jane"
python3 scripts/apple_suite.py photos albums
python3 scripts/apple_suite.py appstore search "terminal"
python3 scripts/apple_suite.py phone open "+1234567890"
```

## Boundaries

- For calls and FaceTime prefer `phone-facetime`; `phone open` only opens a `tel:` URL.
- macOS only; the helper exits `2` when `osascript` is unavailable.
- macOS asks for Automation permission the first time each app is driven.
- `terminal run` opens Terminal and executes the supplied command; use only
  when the user explicitly asked for that command.
- Voice Memos, Passwords, Find My, and Activity Monitor have no supported
  AppleScript API here and are reported as unsupported.
- `0` means success, `1` means an app-level failure, and `2` means usage or
  platform failure.
