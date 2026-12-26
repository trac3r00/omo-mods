"""Office for Mac: AppleScript through osascript, staged in Office's shared group container.

Every Office app may read and write that container without a sandbox "Grant File Access" prompt.
"""

from __future__ import annotations

import contextlib
import plistlib
import shutil
import subprocess
from pathlib import Path

from ._office import AppInfo, OfficeError, decode

STAGE_ROOT = Path.home() / "Library" / "Group Containers" / "UBF8T346G9.Office" / "claude-mods-moffice"
OSASCRIPT = Path("/usr/bin/osascript")
FILE_ERRORS: tuple[type[OSError], ...] = ()
copy_in = shutil.copy2


def apps() -> dict[str, AppInfo]:
    result: dict[str, AppInfo] = {}
    for name in ("Word", "Excel", "PowerPoint", "Outlook", "OneNote", "Teams", "OneDrive"):
        bundle = Path(f"/Applications/Microsoft {name}.app/Contents/Info.plist")
        version: str | None = None
        if bundle.is_file():
            with bundle.open("rb") as stream:
                plist = plistlib.load(stream)
            version = plist.get("CFBundleShortVersionString")
        result[name] = {"installed": bundle.is_file(), "version": version}
    return result


def _is_running(app: str) -> bool:
    return subprocess.run(["/usr/bin/pgrep", "-x", f"Microsoft {app}"], capture_output=True, check=False).returncode == 0


def _hang_error(app: str, was_running: bool) -> str:
    """Describe the hang and quit an app the helper launched, so it does not stay open behind the error."""
    detail = (
        f"Microsoft {app} did not respond within 30 s; an Office dialog or a pending Automation "
        f"permission prompt may be waiting in {app}."
    )
    if was_running or not _is_running(app):
        return detail
    with contextlib.suppress(subprocess.TimeoutExpired):
        subprocess.run(
            ["/usr/bin/osascript", "-e", f'with timeout of 10 seconds\ntell application "Microsoft {app}" to quit saving no\nend timeout'],
            capture_output=True, text=True, check=False, timeout=15,
        )
    if _is_running(app):
        return detail + f" {app} was left open because it did not accept Quit; answer or close its dialog."
    return detail + f" {app} was quit."


def run(app: str, body: str, *args: str, com: dict) -> list[str]:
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
    was_running = _is_running(app)
    try:
        result = subprocess.run(
            ["/usr/bin/osascript", "-e", script, "--", *args],
            capture_output=True,
            text=True,
            check=False,
            timeout=30,
        )
    except subprocess.TimeoutExpired as error:
        raise OfficeError(_hang_error(app, was_running)) from error
    if result.returncode:
        detail = result.stderr.strip() or result.stdout.strip()
        if "-1743" in detail:
            raise OfficeError(_automation_error(app))
        if "-1712" in detail:
            raise OfficeError(_hang_error(app, was_running))
        raise OfficeError(detail)
    status, _, payload = result.stdout.rstrip("\n").partition("\n")
    if status == "ERROR":
        detail = decode(payload)
        if "-1743" in detail:
            raise OfficeError(_automation_error(app))
        if "-1712" in detail:
            raise OfficeError(_hang_error(app, was_running))
        raise OfficeError(detail)
    if status != "OK":
        raise OfficeError(f"unexpected {app} response: {result.stdout.strip()}")
    return payload.split("\n") if payload else []


def _automation_error(app: str) -> str:
    return (
        f"Microsoft {app} Automation access is denied; enable it under System Settings > Privacy & "
        f"Security > Automation > <host app> > Microsoft {app}.app."
    )
