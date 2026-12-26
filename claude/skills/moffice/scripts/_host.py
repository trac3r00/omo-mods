"""The one place that chooses how this computer drives Office."""

from __future__ import annotations

import sys

from . import _macos, _windows


def host():
    if sys.platform == "darwin" and _macos.OSASCRIPT.exists():
        return _macos
    if sys.platform == "win32":
        return _windows
    return None


def run(app: str, body: str, *args: str, com: dict) -> list[str]:
    """Do one operation: `body` and `args` are its AppleScript form, `com` its Windows request."""
    return host().run(app, body, *args, com=com)


def utf8_output() -> None:
    """A Windows pipe defaults to a legacy code page that cannot hold every document's text."""
    if host() is _windows:
        for stream in (sys.stdout, sys.stderr):
            stream.reconfigure(encoding="utf-8")
