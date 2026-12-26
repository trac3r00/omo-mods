"""File staging, script text and errors shared by the Office commands."""

from __future__ import annotations

import base64
import os
import shutil
import tempfile
import uuid
from dataclasses import dataclass
from pathlib import Path
from typing import TypedDict

SUFFIX = {"word": ".docx", "excel": ".xlsx", "powerpoint": ".pptx"}
_CREATES = {("word", "create"), ("excel", "new"), ("powerpoint", "create")}
_EDITS = {("word", "append"), ("word", "replace"), ("powerpoint", "add-slide")}


@dataclass(frozen=True, slots=True)
class OfficeError(Exception):
    detail: str

    def __str__(self) -> str:
        return self.detail


class AppInfo(TypedDict):
    installed: bool
    version: str | None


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


def _publish(source: Path, target: Path, *, exclusive: bool) -> None:
    """Copy beside the target, then rename, so the user's file is replaced whole or not at all."""
    temporary = target.with_name(f".{target.name}.moffice-{uuid.uuid4().hex}")
    try:
        shutil.copy2(source, temporary)
        if exclusive and target.exists():
            raise OfficeError(f"file already exists: {target}")
        os.replace(temporary, target)
    finally:
        temporary.unlink(missing_ok=True)


class staged:
    """Point the command at copies in the host's stage folder; publish only after success; always clean up.

    A plain context manager: contextlib's generator form re-raises by setting ``__traceback__``, which
    the frozen ``OfficeError`` does not allow.
    """

    def __init__(self, options, machine) -> None:
        self.options = options
        self.machine = machine
        self.private: Path | None = None
        self.publish: list[tuple[Path, Path, bool]] = []

    def __enter__(self) -> dict[str, str]:
        options = self.options
        app, action = options.app, getattr(options, "action", None)
        stage_root = self.machine.STAGE_ROOT
        if app == "apps" or not stage_root.parent.is_dir():
            return {}
        real_file = Path(options.file).expanduser().resolve()
        creates = (app, action) in _CREATES or ((app, action) == ("excel", "write") and not real_file.exists())
        edits = (app, action) in _EDITS or ((app, action) == ("excel", "write") and real_file.exists())
        if creates:
            destination(options.file, SUFFIX[app])
            if real_file.exists():
                raise OfficeError(f"file already exists: {real_file}")
        else:
            existing(options.file)
        real_out = destination(options.out, ".pdf") if action == "export-pdf" else None
        stage_root.mkdir(parents=True, exist_ok=True)
        self.private = Path(tempfile.mkdtemp(prefix="stage-", dir=stage_root))
        staged_file = self.private / real_file.name
        if not creates:
            try:
                self.machine.copy_in(real_file, staged_file)
            except BaseException:
                shutil.rmtree(self.private, ignore_errors=True)
                raise
        options.file = str(staged_file)
        mapping = {str(staged_file): str(real_file)}
        if creates or edits:
            self.publish.append((staged_file, real_file, creates))
        if real_out is not None:
            staged_out = self.private / real_out.name
            options.out = str(staged_out)
            mapping[str(staged_out)] = str(real_out)
            self.publish.append((staged_out, real_out, False))
        return mapping

    def __exit__(self, kind, value, traceback) -> bool:
        try:
            if kind is None:
                for source, target, exclusive in self.publish:
                    _publish(source, target, exclusive=exclusive)
        finally:
            if self.private is not None:
                shutil.rmtree(self.private, ignore_errors=True)
        return False


def guard(file: Path, collection: str) -> str:
    """Reject matching open names before opening a file owned by the user."""
    return f"""            repeat with candidateDoc in (get {collection})
                if (name of candidateDoc) is {text(file.name)} then error {text(f"document already open: {file.name}")}
            end repeat
"""
