"""Office for Windows: office.ps1 drives COM; every user value travels as base64 JSON on stdin."""

from __future__ import annotations

import base64
import ctypes
import json
import os
import re
import shutil
import stat
import struct
import subprocess
import tempfile
from pathlib import Path

from ._office import AppInfo, OfficeError, decode

STAGE_ROOT = Path(tempfile.gettempdir()).resolve() / "claude-mods-moffice"
FILE_ERRORS = (OSError,)
POWERSHELL = Path(os.environ.get("SystemRoot", r"C:\Windows")) / "System32" / "WindowsPowerShell" / "v1.0" / "powershell.exe"
SCRIPT = Path(__file__).with_name("office.ps1")
CREATE_NO_WINDOW = 0x08000000
PROGRAMS = {
    "Word": "winword.exe", "Excel": "excel.exe", "PowerPoint": "powerpnt.exe", "Outlook": "outlook.exe",
    "OneNote": "onenote.exe", "Teams": "ms-teams.exe", "OneDrive": "onedrive.exe",
}


def _program(name: str) -> Path | None:
    import winreg

    candidates = []
    for hive in (winreg.HKEY_LOCAL_MACHINE, winreg.HKEY_CURRENT_USER):
        path = rf"SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\{PROGRAMS[name]}"
        try:
            with winreg.OpenKey(hive, path, 0, winreg.KEY_READ | winreg.KEY_WOW64_64KEY) as key:
                candidates.append(Path(winreg.QueryValueEx(key, "")[0].strip('"')))
        except FileNotFoundError:
            continue
    if name == "OneDrive":
        candidates += [
            Path(os.environ[root], *folders, "OneDrive.exe")
            for root, folders in (("LOCALAPPDATA", ("Microsoft", "OneDrive")), ("ProgramFiles", ("Microsoft OneDrive",)))
            if root in os.environ
        ]
    return next((file for file in candidates if file.is_file()), None)


def _version(program: Path) -> str | None:
    api = ctypes.WinDLL("version")
    size = api.GetFileVersionInfoSizeW(str(program), None)
    data = ctypes.create_string_buffer(size)
    fixed, length = ctypes.c_void_p(), ctypes.c_uint()
    if not size or not api.GetFileVersionInfoW(str(program), 0, size, data):
        return None
    if not api.VerQueryValueW(data, "\\", ctypes.byref(fixed), ctypes.byref(length)):
        return None
    high, low = struct.unpack_from("<2I", ctypes.string_at(fixed, length.value), 8)
    return f"{high >> 16}.{high & 0xFFFF}.{low >> 16}.{low & 0xFFFF}"


def apps() -> dict[str, AppInfo]:
    result: dict[str, AppInfo] = {}
    for name in PROGRAMS:
        program = _program(name)
        result[name] = {"installed": program is not None, "version": _version(program) if program else None}
    return result


def _is_open(file: Path) -> bool:
    """True when another program holds the file for writing, as Office does with an open document."""
    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel.CreateFileW.restype = ctypes.c_void_p
    kernel.CreateFileW.argtypes = [
        ctypes.c_wchar_p, ctypes.c_uint32, ctypes.c_uint32, ctypes.c_void_p, ctypes.c_uint32, ctypes.c_uint32, ctypes.c_void_p,
    ]
    kernel.CloseHandle.argtypes = [ctypes.c_void_p]
    generic_read, share_read, open_existing, sharing_violation = 0x80000000, 1, 3, 32
    handle = kernel.CreateFileW(str(file), generic_read, share_read, None, open_existing, 0, None)
    if handle == ctypes.c_void_p(-1).value:
        return ctypes.get_last_error() == sharing_violation
    kernel.CloseHandle(handle)
    return False


def copy_in(source: Path, target: Path) -> None:
    if _is_open(source):
        raise OfficeError(f"document already open: {source.name}")
    shutil.copy2(source, target)
    target.chmod(stat.S_IREAD | stat.S_IWRITE)


def _powershell(request: dict, timeout: int) -> subprocess.CompletedProcess[str]:
    script = SCRIPT.read_text(encoding="utf-8").encode("utf-16-le")
    return subprocess.run(
        [
            str(POWERSHELL), "-NoProfile", "-NonInteractive", "-OutputFormat", "Text",
            "-EncodedCommand", base64.b64encode(script).decode("ascii"),
        ],
        input=base64.b64encode(json.dumps(request).encode("ascii")).decode("ascii"),
        capture_output=True,
        encoding="utf-8",
        errors="replace",
        check=False,
        timeout=timeout,
        creationflags=CREATE_NO_WINDOW,
    )


def _hang_error(app: str, reported: str, file: str) -> str:
    detail = f"Microsoft {app} did not respond within 30 s; a dialog may be waiting in its hidden window."
    owned = re.search(r"^PID (\d+)", reported, re.MULTILINE)
    if owned is None:
        return detail + f" The helper could not tell which {app} process it started, so it stopped none."
    process = int(owned.group(1))
    try:
        stopped = _powershell({"app": app, "action": "stop", "pid": process, "file": file}, 15).stdout.startswith("OK")
    except subprocess.TimeoutExpired:
        stopped = False
    return detail + (f" {app} was closed." if stopped else f" {app} (process {process}) could not be closed.")


def run(app: str, body: str, *args: str, com: dict) -> list[str]:
    try:
        result = _powershell({"app": app, **com}, 30)
    except subprocess.TimeoutExpired as error:
        raise OfficeError(_hang_error(app, error.stdout or "", com["file"])) from error
    lines = [line for line in result.stdout.splitlines() if not line.startswith("PID ")]
    if lines[:1] == ["ERROR"]:
        raise OfficeError(decode(lines[1]))
    if lines[:1] != ["OK"]:
        raise OfficeError(result.stderr.strip() or f"unexpected {app} response: {result.stdout.strip()}")
    return lines[1:]
