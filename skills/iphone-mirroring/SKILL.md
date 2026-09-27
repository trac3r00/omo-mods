---
name: iphone-mirroring
description: Drives the macOS iPhone Mirroring app - connection state, screenshots of the mirrored iPhone, Home Screen / App Switcher / Spotlight, opening an iPhone app by name, tapping, swiping, typing and keys - through the macOS Accessibility and CoreGraphics APIs. Use when the user wants something looked at or done on their iPhone from the Mac.
when_to_use: "Use when the user explicitly asks to see or operate their iPhone through iPhone Mirroring. Reading state and screenshots are safe; taps, typing and app launches act on the real phone, so run them only for the user's request and never send messages, pay, delete, or change settings without their explicit go-ahead."
version: 1.0.0
license: MIT
metadata:
  agentskills:
    tags: [macos, apple, iphone, iphone-mirroring, continuity, screenshot, automation, accessibility]
---

# iPhone Mirroring

iPhone Mirroring (macOS 15+) shows the phone in a Mac window but ships no
AppleScript dictionary. This skill reads its window through the Accessibility
API, presses its own View menu for navigation, and posts CoreGraphics
mouse/keyboard events for taps, swipes and keys (stdlib `ctypes`, no pyobjc).
The mirrored screen is only pixels, so **look before you tap**: take a
screenshot, read it, then act.

## Commands

```bash
python3 scripts/iphone_mirroring.py --json status        # state, device, on-screen message, window frame
python3 scripts/iphone_mirroring.py open [--wait 20]     # bring forward, wait for a settled state
python3 scripts/iphone_mirroring.py retry                # press "Try Again" / "Connect" / "Resume" after not_found, timed_out or paused
python3 scripts/iphone_mirroring.py screenshot --out /tmp/iphone.png
python3 scripts/iphone_mirroring.py home                 # View > Home Screen
python3 scripts/iphone_mirroring.py app-switcher         # View > App Switcher
python3 scripts/iphone_mirroring.py spotlight            # View > Spotlight
python3 scripts/iphone_mirroring.py launch "Settings"    # Home, Spotlight, type the name, Return
python3 scripts/iphone_mirroring.py tap 160 360          # points from the mirrored screen's top-left
python3 scripts/iphone_mirroring.py tap 0.5 0.9 --norm   # or 0-1 fractions of width/height
python3 scripts/iphone_mirroring.py scroll down [--amount 300] [--at 0.5 0.6 --norm]
python3 scripts/iphone_mirroring.py scroll right         # next Home Screen / app page
python3 scripts/iphone_mirroring.py type "hello" [--enter]
python3 scripts/iphone_mirroring.py key return|escape|delete|tab|space|up|down|left|right [--repeat N]
```

## Working loop

1. `status` - act only when `state` is `connected`. Other states are
   `connecting`, `not_found`, `timed_out`, `paused`, `in_use` (the phone is unlocked and being used;
   mirroring needs it locked), `needs_unlock`, `needs_auth`, `disconnected`,
   `error`, `no_window`, and `unknown`; `message` carries the app's own text.
2. `screenshot --out` and read the image. On Retina displays the PNG is 2x the
   window's point size; `tap` and `scroll --at` take **points** (the `window.width` x `window.height`
   from `status`), so halve pixel coordinates or use `--norm`.
3. Act with one command, then screenshot again to confirm.

- Navigation (`home`, `app-switcher`, `spotlight`) presses the app's View menu
  through Accessibility and does not need keyboard focus. `tap`, `scroll`,
  `type` and `key` bring iPhone Mirroring to the front first, because
  synthetic input goes to the frontmost window.
- `type` sends Unicode key events, so any script (Hangul, emoji) arrives as
  written; iPhone Mirroring keeps Edit > Paste disabled, so clipboard paste is
  not an option.
- There is deliberately **no drag/swipe**: a synthetic mouse drag reaches the
  phone as a stationary long press (on the Home Screen that starts icon
  editing). `scroll` sends trackpad-style scroll phases instead - it pages the
  Home Screen and scrolls lists without ever touching down. Long-press actions
  and drag-to-move are not supported.

## Boundaries

- Everything except `status` and `screenshot` acts on the real phone. Stay
  inside what the user asked for; confirm before anything that sends,
  purchases, deletes, or changes settings, and never enter passcodes.
- Commands other than `status`, `open`, `retry` and `screenshot` exit `1` with
  the current `status` when the phone is not mirrored; nothing is sent.
- Coordinates outside the mirrored screen exit `2`.
- The Mac user must be the one paired with the iPhone. The phone must be
  nearby, locked, and not in use; the Mac may ask for Touch ID or its password
  on connect, and only a person can approve that.

## Setup and exit codes

- macOS 15+ with iPhone Mirroring set up once by hand. The process running the
  script needs **Accessibility** (input and reading the window) and **Screen
  Recording** (`screenshot`) under System Settings > Privacy & Security.
- `0` success, `1` app-level failure (not connected, menu item disabled,
  capture failed), `2` usage, permission, non-macOS, or out-of-bounds
  coordinates.
