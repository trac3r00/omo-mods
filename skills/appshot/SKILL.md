---
name: appshot
description: "Capture a macOS window, screen, or region as a still PNG with screencapture. Use for visual QA evidence or desktop state. Not for recording, OCR, UI judgment (visual-qa), or app data (finder)."
when_to_use: "Use when a macOS screenshot is needed for evidence or visual inspection. Treat full-screen and app captures as potentially private; capture only the requested surface."
version: 1.0.3
license: MIT
metadata:
  agentskills:
    tags: [screenshot, macos, capture, visual-qa, evidence]
---

# AppShot

Capture the current state of a macOS app without adding a dependency:

```bash
python3 scripts/appshot.py --list --json
python3 scripts/appshot.py --screen --out /tmp/screen.png
python3 scripts/appshot.py --app "Google Chrome" --out /tmp/chrome.png
python3 scripts/appshot.py --region --out /tmp/region.png
```

Use `--list` first when the target window is unknown; processes whose windows cannot be counted are listed under `skipped` (a stderr warning in text mode), not hidden. App captures activate
the named app and may require Accessibility permission. The helper exits `2`
on non-macOS hosts, `1` when no target can be captured, and `0` after a
successful capture.
