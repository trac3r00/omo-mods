#!/usr/bin/env python3
"""Capture macOS app windows, screens, or interactive regions."""

from __future__ import annotations

import argparse
import base64
import json
import subprocess
import sys
from pathlib import Path

CAPTURE = "/usr/sbin/screencapture"


def list_windows() -> list[dict[str, str]]:
    script = """tell application "System Events"
set winList to {}
repeat with p in (every process whose visible is true)
  set appName to name of p
  try
    set winCount to count of windows of p
    if winCount > 0 then set end of winList to (appName & " :: " & winCount & " window(s)")
  end try
end repeat
set AppleScript's text item delimiters to return
return winList as string
end tell"""
    result = subprocess.run(
        ["osascript", "-e", script],
        capture_output=True,
        text=True,
        check=False,
    )
    if result.returncode != 0:
        return []
    windows: list[dict[str, str]] = []
    for line in (result.stdout or "").strip().splitlines():
        if " :: " in line:
            app, _, info = line.partition(" :: ")
            windows.append({"app": app.strip(), "info": info.strip()})
    return windows


def capture_app(app_name: str, output: str) -> tuple[bool, str]:
    activate = subprocess.run(
        ["osascript", "-e", f'tell application "{app_name}" to activate'],
        capture_output=True,
        text=True,
        check=False,
    )
    if activate.returncode != 0:
        return False, f"app not found: {app_name}"

    window = subprocess.run(
        [
            "osascript",
            "-e",
            f"""tell application "System Events" to tell process "{app_name}"
set frontWin to value of attribute "AXWindowNumber" of window 1
return frontWin
end tell""",
        ],
        capture_output=True,
        text=True,
        check=False,
    )
    command = [CAPTURE, "-l"]
    if window.returncode == 0 and window.stdout.strip().isdigit():
        command.append(window.stdout.strip())
    else:
        command = [CAPTURE, "-w"]
    command.append(output)
    result = subprocess.run(command, capture_output=True, text=True, check=False)
    if result.returncode != 0:
        return False, result.stderr.strip() or "capture failed"
    return True, output


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=(__doc__ or "appshot").splitlines()[0])
    parser.add_argument("--screen", action="store_true")
    parser.add_argument("--app", default="")
    parser.add_argument("--region", action="store_true")
    parser.add_argument("--list", action="store_true")
    parser.add_argument("--out", default="")
    parser.add_argument("--json", action="store_true")
    args = parser.parse_args(argv)

    if not Path(CAPTURE).exists():
        print("error: screencapture not found — macOS required", file=sys.stderr)
        return 2
    if args.list:
        windows = list_windows()
        if args.json:
            print(json.dumps({"windows": windows}, indent=2))
        else:
            for window in windows:
                print(f"{window['app']:<30} {window['info']}")
            print(f"\n{len(windows)} app(s) with capturable windows")
        return 0 if windows else 1
    if not args.out:
        parser.error("--out FILE required for captures")

    if args.screen:
        command = [CAPTURE, "-x", args.out]
    elif args.region:
        command = [CAPTURE, "-i", args.out]
    elif args.app:
        ok, message = capture_app(args.app, args.out)
        if not ok:
            print(f"error: {message}", file=sys.stderr)
            return 1
        command = []
    else:
        parser.error("pass --screen, --app NAME, --region, or --list")

    if command:
        result = subprocess.run(command, capture_output=True, text=True, check=False)
        if result.returncode != 0:
            print(f"capture failed: {result.stderr.strip()}", file=sys.stderr)
            return 1

    output = Path(args.out)
    if args.out == "-":
        print(base64.b64encode(output.read_bytes()).decode(), end="")
    elif output.exists():
        size = output.stat().st_size
        if args.json:
            print(json.dumps({"captured": str(output), "bytes": size}))
        else:
            print(f"captured: {args.out} ({size:,} bytes)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
