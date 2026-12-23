#!/usr/bin/env python3
"""Find and safely administer live coding-agent processes."""

from __future__ import annotations

import argparse
import datetime
import json
import os
import platform
import re
import signal
import subprocess
import sys
import time
from typing import TypedDict

PLATFORM = platform.system()
CIM_QUERY = (
    "$ProgressPreference='SilentlyContinue';[Console]::OutputEncoding=[Text.Encoding]::UTF8;"
    "ConvertTo-Json -Compress -InputObject @(Get-CimInstance Win32_Process|ForEach-Object{@{"
    "ProcessId=$_.ProcessId;ParentProcessId=$_.ParentProcessId;Name=$_.Name;CommandLine=$_.CommandLine;"
    "CreationDate=if($_.CreationDate){$_.CreationDate.ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')}}})"
)
CIM_ARGV = ["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", CIM_QUERY]
VALUE_FLAGS = {"-r", "--require", "--import", "--loader", "--experimental-loader", "--preload", "--cwd"}


def program_name(name: str, arguments: str) -> str:
    """What a Windows process runs: its executable, or the script or package node/bun was given."""
    stem = name.lower().removesuffix(".exe")
    if stem not in ("node", "bun"):
        return stem
    tokens = iter(quoted or bare for quoted, bare in re.findall(r'"([^"]*)"|(\S+)', arguments))
    for token in tokens:
        if token in VALUE_FLAGS:
            next(tokens, None)
        elif not token.startswith("-") and not (stem == "bun" and token in ("run", "x")):
            script = token.replace("\\", "/")
            leaf = re.sub(r"\.[cm]?[jt]s$", "", script.rsplit("/", 1)[-1])
            packages = re.findall(r"node_modules/((?:@[^/]+/)?[^/]+)", script)
            return f"{packages[-1]} {leaf}" if packages else leaf
    return stem


def elapsed_time(created: str | None, now: float) -> str:
    """Format a CIM creation stamp the way `ps -o etime=` prints an age."""
    if not created:
        return "00:00"
    seconds = max(0, int(now - datetime.datetime.fromisoformat(created.replace("Z", "+00:00")).timestamp()))
    days, seconds = divmod(seconds, 86400)
    hours, seconds = divmod(seconds, 3600)
    minutes, seconds = divmod(seconds, 60)
    clock = f"{hours:02}:{minutes:02}:{seconds:02}" if days or hours else f"{minutes:02}:{seconds:02}"
    return f"{days}-{clock}" if days else clock


def windows_processes(payload: str, now: float) -> list[tuple[str, str, str, str, str]]:
    """CIM JSON as (pid, ppid, etime, command, program) rows."""
    try:
        entries = json.loads(payload.lstrip("\ufeff"))
    except ValueError:
        return []
    rows = []
    for entry in entries:
        name = str(entry.get("Name") or "")
        arguments = re.sub(r'^\s*(?:"[^"]*"|\S+)\s*', "", str(entry.get("CommandLine") or ""))
        command = f"{name.lower().removesuffix('.exe')} {arguments}".replace("\\", "/").strip()
        rows.append((
            str(entry.get("ProcessId")),
            str(entry.get("ParentProcessId")),
            elapsed_time(entry.get("CreationDate"), now),
            command,
            program_name(name, arguments),
        ))
    return rows

Pattern = re.Pattern[str]
Process = dict[str, int | str]


class Summary(TypedDict):
    count: int
    clients: dict[str, int]
    sessions: list[Process]

AGENT_PATTERNS: tuple[tuple[str, Pattern], ...] = (
    ("claude-code", re.compile(r"(?:^|[\s/])claude(?:[\s/]|$)|claude-code", re.I)),
    ("codex", re.compile(r"(?:^|[\s/])codex(?:[\s/]|$)|codex-cli", re.I)),
    (
        "omo",
        re.compile(
            r"(?:^|[\s/])(?:omo|senpi)(?:\.js)?(?:[\s/]|$)|"
            r"omo-ai|@code-yeongyu/(?:senpi|omo)|/omo\.js\b",
            re.I,
        ),
    ),
    ("gjc", re.compile(r"(?:^|[\s/])(?:gjc|gajae-code)(?:[\s/]|$)", re.I)),
    ("hermes", re.compile(r"(?:^|[\s/])hermes(?:[\s/]|$)", re.I)),
    ("opencode", re.compile(r"(?:^|[\s/])opencode(?:[\s/]|$)", re.I)),
    ("aider", re.compile(r"(?:^|[\s/])aider(?:[\s/]|$)", re.I)),
    ("cursor", re.compile(r"(?:^|[\s/])cursor(?:[\s/]|$)", re.I)),
    ("gemini-cli", re.compile(r"(?:^|[\s/])gemini(?:[\s/]|$)|gemini-cli", re.I)),
)

EXCLUDE = re.compile(
    r"(?:session[_-]finder|(?:agent|core)-skills|pytest|(?:^|[\s/])grep(?:[\s/]|$))",
    re.I,
)
NON_SESSION_HELPER = re.compile(r"(?:crashpad_handler|lsp-daemon)", re.I)
SHELL_WRAPPER = re.compile(r"^(?:/bin/)?(?:ba|z|fi|da)?sh\s+-c\s+", re.I)
OMO_HOST = re.compile(r"(?:--multi-session|--mode\s+(?:rpc|server)|\bomo\s+host\b)", re.I)
OMO_SUPERVISOR = re.compile(r"--internal-rpc-host-supervisor", re.I)


def _process_table() -> list[tuple[str, str, str, str, str]]:
    """(pid, ppid, etime, command, program) per process; under `ps` the program is the command line."""
    if PLATFORM == "Windows":
        result = subprocess.run(
            CIM_ARGV, capture_output=True, text=True, encoding="utf-8", errors="replace", check=False,
        )
        return windows_processes(result.stdout or "", time.time())
    ps = ["ps", "-axo"] if PLATFORM == "Darwin" else ["ps", "-ww", "-eo"]
    result = subprocess.run([*ps, "pid=,ppid=,etime=,command="], capture_output=True, text=True, check=False)
    split = (line.split(None, 3) for line in (result.stdout or "").splitlines())
    return [(*parts, parts[3]) for parts in split if len(parts) == 4]


def _client_role(client: str, command: str) -> str:
    """Classify an OmO host separately from an interactive client."""
    if client == "omo" and OMO_SUPERVISOR.search(command):
        return "supervisor"
    return "host" if client == "omo" and OMO_HOST.search(command) else "client"


def _matched_client(command: str, program: str, extra: Pattern | None) -> str | None:
    """Return the first known provider matching a command line."""
    if EXCLUDE.search(command) or NON_SESSION_HELPER.search(command) or SHELL_WRAPPER.search(command):
        return None
    for client, pattern in AGENT_PATTERNS:
        if pattern.search(program):
            return client
    if extra is not None and extra.search(command):
        return "custom"
    return None


def detect(match_extra: str = "") -> list[Process]:
    """Scan the local process table and return recognized agent processes."""
    extra = re.compile(match_extra, re.I) if match_extra else None
    sessions: list[Process] = []
    for pid, ppid, uptime, command, program in _process_table():
        client = _matched_client(command, program, extra)
        if client is None:
            continue
        sessions.append({
            "pid": int(pid),
            "ppid": int(ppid),
            "client": client,
            "role": _client_role(client, command),
            "uptime": uptime,
            "command": command[:240],
        })
    return sessions


def summarize(sessions: list[Process]) -> Summary:
    """Group recognized processes by provider."""
    clients: dict[str, int] = {}
    for session in sessions:
        client = str(session["client"])
        clients[client] = clients.get(client, 0) + 1
    return {"count": len(sessions), "clients": clients, "sessions": sessions}


def is_agent_pid(pid: int, match_extra: str = "") -> bool:
    """Check a PID against a fresh process scan before a signal is sent."""
    return any(session["pid"] == pid for session in detect(match_extra))


def _report(sessions: list[Process], as_json: bool) -> int:
    report = summarize(sessions)
    if as_json:
        print(json.dumps(report, indent=2))
    elif not sessions:
        print("no AI agent sessions running")
    else:
        for session in sessions:
            print(
                f"{session['client']:<12} {session['role']:<6} "
                f"pid={session['pid']:<7} up={session['uptime']:<10} "
                f"{str(session['command'])[:80]}",
            )
        clients = ", ".join(f"{key}={value}" for key, value in sorted(report["clients"].items()))
        print(f"\n{report['count']} session(s): {clients}")
    return 0 if sessions else 1


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=(__doc__ or "session-finder").splitlines()[0])
    parser.add_argument("--json", action="store_true")
    parser.add_argument("--match", default="", help="extra regular expression to match")
    parser.add_argument("--kill", type=int, metavar="PID")
    parser.add_argument("--watch", type=int, default=0, metavar="SECONDS")
    args = parser.parse_args(argv)
    if args.watch < 0:
        parser.error("--watch must be non-negative")
    if args.kill is not None and args.kill <= 0:
        parser.error("--kill must be a positive PID")
    try:
        if args.match:
            re.compile(args.match, re.I)
    except re.error as error:
        parser.error(f"--match is not a valid regular expression: {error}")

    if PLATFORM == "Windows":
        sys.stdout.reconfigure(encoding="utf-8")

    if args.kill is not None:
        if not is_agent_pid(args.kill, args.match):
            print(
                f"refused: PID {args.kill} is not a detected agent process "
                "(safe-kill only terminates recognized AI agents)",
                file=sys.stderr,
            )
            return 2
        try:
            os.kill(args.kill, signal.SIGTERM)
        except PermissionError:
            print(f"refused: permission denied for PID {args.kill}", file=sys.stderr)
            return 2
        except OSError as error:
            # slop-ok: Windows reports a vanished PID as WinError 87, not ProcessLookupError
            if not isinstance(error, ProcessLookupError) and getattr(error, "winerror", None) != 87:
                raise
            print(f"refused: PID {args.kill} exited before SIGTERM", file=sys.stderr)
            return 2
        print(f"SIGTERM sent to {args.kill}")
        return 0

    if args.watch:
        try:
            while True:
                _report(detect(args.match), args.json)
                print(f"--- next scan in {args.watch}s (Ctrl-C to stop) ---")
                time.sleep(args.watch)
        except KeyboardInterrupt:
            return 0
    return _report(detect(args.match), args.json)


if __name__ == "__main__":
    raise SystemExit(main())
