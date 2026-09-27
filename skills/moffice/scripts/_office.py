"""Shared AppleScript transport and document ownership for Office commands."""

from __future__ import annotations

import base64
import subprocess
from dataclasses import dataclass
from pathlib import Path


@dataclass(frozen=True, slots=True)
class OfficeError(Exception):
    detail: str

    def __str__(self) -> str:
        return self.detail


def text(value: str) -> str:
    """Quote a Python string as an AppleScript string literal."""
    pieces = value.replace("\r\n", "\n").replace("\r", "\n").split("\n")
    return " & linefeed & ".join(
        '"' + piece.replace("\\", "\\\\").replace('"', '\\"') + '"'
        for piece in pieces
    )


def decode(value: str) -> str:
    return base64.b64decode(value).decode("utf-8")


def existing(path: str) -> Path:
    file = Path(path).expanduser().resolve()
    if not file.is_file():
        raise OfficeError(f"file not found: {file}")
    return file


def destination(path: str, suffix: str) -> Path:
    file = Path(path).expanduser().resolve()
    if file.suffix.lower() != suffix or not file.parent.is_dir():
        raise OfficeError(f"expected a {suffix} path in an existing directory: {file}")
    return file


def run(app: str, body: str, *args: str) -> list[str]:
    """Own only the document opened here; restore the app's running state."""
    script = f"""use framework "Foundation"
on b64(value)
    set dataValue to ((current application's NSString's stringWithString:(value as text))'s dataUsingEncoding:(current application's NSUTF8StringEncoding))
    return (dataValue's base64EncodedStringWithOptions:0) as text
end b64
on run argv
    set wasRunning to application "Microsoft {app}" is running
    set ownedDoc to missing value
    try
        tell application "Microsoft {app}"
{body}
        end tell
        if not wasRunning then tell application "Microsoft {app}" to quit
        return "OK" & linefeed & answerText
    on error errMsg number errNum
        try
            if ownedDoc is not missing value then
                tell application "Microsoft {app}" to close ownedDoc saving no
            end if
        end try
        if not wasRunning then
            try
                tell application "Microsoft {app}" to quit
            end try
        end if
        return "ERROR" & linefeed & my b64(errMsg & " (" & errNum & ")")
    end try
end run"""
    try:
        result = subprocess.run(
            ["/usr/bin/osascript", "-e", script, "--", *args],
            capture_output=True,
            text=True,
            check=False,
            timeout=30,
        )
    except subprocess.TimeoutExpired as error:
        raise OfficeError(_automation_error(app)) from error
    if result.returncode:
        detail = result.stderr.strip() or result.stdout.strip()
        if "-1712" in detail or "-1743" in detail:
            raise OfficeError(_automation_error(app))
        raise OfficeError(detail)
    status, _, payload = result.stdout.rstrip("\n").partition("\n")
    if status == "ERROR":
        detail = decode(payload)
        if "-1712" in detail or "-1743" in detail:
            raise OfficeError(_automation_error(app))
        raise OfficeError(detail)
    if status != "OK":
        raise OfficeError(f"unexpected {app} response: {result.stdout.strip()}")
    return payload.split("\n") if payload else []


def _automation_error(app: str) -> str:
    return (
        f"Microsoft {app} Automation access is pending or denied; approve the "
        "Automation prompt, or enable it under System Settings > Privacy & "
        f"Security > Automation > <host app> > Microsoft {app}.app."
    )


def guard(file: Path, collection: str) -> str:
    """Reject matching open names before opening a file owned by the user."""
    return f"""            repeat with candidateDoc in (get {collection})
                if (name of candidateDoc) is {text(file.name)} then error {text(f"document already open: {file.name}")}
            end repeat
"""
