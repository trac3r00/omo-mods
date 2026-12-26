#!/usr/bin/env python3
"""Enumerate Claude Code sessions on this host and optional saved runner inventories.

Read-only: it never stops, prompts, or edits a session. Output is one JSON
document with --json, else a human table. Test seams are environment variables
so the same code path runs in fixtures and on a real Mac, Linux or Windows host:

  WATCHER_SESSIONS_ROOT   session store root (default: ~/.claude/projects)
  WATCHER_PS_FIXTURE      file with "pid ppid etimes command" lines instead of ps
  WATCHER_CIM_FIXTURE     file with Win32_Process JSON, read the way Windows is
  WATCHER_CWD_FIXTURE     JSON object {pid: cwd} instead of lsof//proc
  WATCHER_HERDR_JSON      file with `herdr agent list` output
  WATCHER_RUNNERS_JSON    file with saved runner inventory output
  WATCHER_NOW_MS          fixed clock in milliseconds (tests)
  WATCHER_STALLED_MINUTES stalled threshold (default 20)

Exit codes: 0 scan completed (unhealthy sessions are data, not a scan failure),
2 bad usage. Every external command is bounded and a failure becomes a warning.
"""

from __future__ import annotations

import argparse
import datetime
import json
import io
import os
import platform
import re
import shutil
import subprocess
import sys
import time
from pathlib import Path
from typing import Any

WINDOWS = sys.platform == "win32"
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

CLAUDE_PROCESS = re.compile(r"^(?:.*/)?claude(?:\.exe|\.js)?$|@anthropic-ai/claude-code(?:/| )")
NOT_A_SESSION = re.compile(r"(?:^|\s)(?:agents|logs|stop|attach|rm|auth|doctor|update|--help|--version)(?:\s|$)")
DESTRUCTIVE = re.compile(
    r"(?:force[- ]push|drop\s+table|rm\s+-rf|delete\s+(?:the\s+)?(?:branch|repo|worktree)|"
    r"merge\b|publish\b|deploy\b|purchase|pay\b|credit card|password|api key|sudo\b)",
    re.IGNORECASE,
)
ERROR_HINTS = re.compile(
    r"(rate limit|quota|usage limit|credits? exhausted|context (?:window|length)|"
    r"provider (?:error|unavailable|outage)|authentication|unauthorized|401|403|429|500|502|503|504)",
    re.IGNORECASE,
)


def run(argv: list[str], timeout: float = 5.0) -> tuple[int, str, str]:
    try:
        done = subprocess.run(
            argv, capture_output=True, text=True, timeout=timeout, check=False,
            encoding="utf-8", errors="replace",
        )
        return done.returncode, done.stdout, done.stderr
    except OSError:
        return 127, "", f"{argv[0]} not found"
    except subprocess.TimeoutExpired:
        return 124, "", f"{argv[0]} timed out after {timeout}s"


def projects() -> Path:
    config = os.environ.get("CLAUDE_CONFIG_DIR") or Path.home() / ".claude"
    return Path(os.environ.get("WATCHER_SESSIONS_ROOT") or Path(config) / "projects").expanduser()


def session_key(cwd: str) -> str:
    return re.sub(r"[^a-zA-Z0-9]", "-", cwd)


def inventory() -> tuple[list[dict[str, Any]], str | None]:
    code, out, _ = run(["claude", "agents", "--json"], timeout=8)
    if code:
        return [], f"claude agents --json unavailable (exit {code}); using transcripts and processes"
    try:
        rows = json.loads(out)
    except ValueError:
        return [], "claude agents --json unreadable"
    if not isinstance(rows, list) or not all(isinstance(row, dict) for row in rows):
        return [], "unexpected claude agents --json shape"
    return rows, None


def modified(path: Path) -> float:
    try:
        return path.stat().st_mtime
    except OSError:
        return 0


def leaf(cwd: str) -> str:
    return (cwd.replace("\\", "/") if WINDOWS else cwd).rstrip("/").split("/")[-1]


def read_head(path: Path, limit: int = 65_536) -> str:
    with path.open("rb") as handle:
        return handle.read(limit).decode("utf-8", errors="replace")


def read_tail(path: Path, limit: int = 1_048_576) -> str:
    size = path.stat().st_size
    with path.open("rb") as handle:
        if size > limit:
            handle.seek(size - limit)
        data = handle.read()
    return data.decode("utf-8", errors="replace")


def stamp_ms(value: Any) -> int:
    if isinstance(value, (int, float)):
        return int(value if value > 1e11 else value * 1000)
    try:
        return int(datetime.datetime.fromisoformat(str(value).replace("Z", "+00:00")).timestamp() * 1000)
    except (ValueError, TypeError):
        return 0


def parse_session(path: Path) -> dict[str, Any] | None:
    try:
        text = read_head(path) + "\n" + read_tail(path)
    except OSError:
        return None
    identifier = cwd = title = workflow = last = ""
    last_at = activity_at = 0
    for raw in text.splitlines():
        if not raw.startswith("{"):
            continue
        try:
            event = json.loads(raw)
        except json.JSONDecodeError:
            continue
        activity_at = max(activity_at, stamp_ms(event.get("timestamp")))
        kind = event.get("type")
        identifier = str(event.get("sessionId") or identifier or path.stem)
        cwd = str(event.get("cwd") or cwd)
        if kind == "custom-title" and isinstance(event.get("customTitle"), str):
            title = event["customTitle"][:80]
        message = event.get("message")
        if kind not in ("user", "assistant") or not isinstance(message, dict):
            continue
        content = message.get("content")
        if isinstance(content, str):
            text_value = content
        elif isinstance(content, list):
            text_value = " ".join(
                str(part.get("text", ""))
                for part in content
                if isinstance(part, dict) and part.get("type") == "text"
            )
        else:
            text_value = ""
        role = message.get("role", kind)
        if role == "user":
            skill = re.search(r"(?:^|<command-name>)/(mods:[\w-]+)", text_value)
            if skill:
                workflow = skill.group(1)
            if not title and text_value and not event.get("isMeta"):
                title = " ".join(text_value.split())[:80]
        elif role == "assistant" and text_value.strip():
            last = " ".join(text_value.split()).strip()[:200]
            last_at = max(last_at, stamp_ms(event.get("timestamp")))
    if not identifier or not cwd:
        return None
    if not last_at:
        last_at = int(modified(path) * 1000)
    if not activity_at:
        activity_at = last_at
    return {
        "id": identifier,
        "cwd": cwd,
        "title": title,
        "workflow": workflow or None,
        "last": last,
        "lastAt": last_at,
        "activityAt": activity_at,
        "file": str(path),
    }


def process_table() -> list[tuple[str, str, str, str, str]]:
    """(pid, ppid, etime, command, program) per process; under `ps` the program is the command line."""
    now = int(os.environ.get("WATCHER_NOW_MS") or time.time() * 1000) / 1000
    cim = os.environ.get("WATCHER_CIM_FIXTURE")
    if cim:
        return windows_processes(Path(cim).read_text(encoding="utf-8"), now)
    fixture = os.environ.get("WATCHER_PS_FIXTURE")
    if fixture:
        lines = Path(fixture).read_text(encoding="utf-8").splitlines()
    elif WINDOWS:
        code, out, _ = run(CIM_ARGV, timeout=30)
        return windows_processes(out, now) if code == 0 else []
    else:
        ps = ["ps", "-axo"] if sys.platform == "darwin" else ["ps", "-ww", "-eo"]
        code, out, _ = run([*ps, "pid=,ppid=,etime=,command="], timeout=8)
        lines = out.splitlines() if code == 0 else []
    split = (line.strip().split(None, 3) for line in lines)
    return [(parts[0], parts[1], parts[2], parts[3], parts[3]) for parts in split if len(parts) == 4]


def process_rows(table: list[tuple[str, str, str, str, str]]) -> list[dict[str, Any]]:
    rows = []
    for pid, ppid, etimes, command, program in table:
        if program == command:
            binary, _, args = command.partition(" ")
            program = program_name(binary.rsplit("/", 1)[-1], args)
        if not pid.isdigit() or not CLAUDE_PROCESS.search(program) or NOT_A_SESSION.search(command):
            continue
        rows.append(
            {
                "pid": int(pid),
                "ppid": int(ppid) if ppid.isdigit() else None,
                "elapsedSeconds": parse_etime(etimes),
                "command": command,
            }
        )
    return rows


def parse_etime(value: str) -> int | None:
    match = re.fullmatch(r"(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+)", value or "")
    if not match:
        return None
    days, hours, minutes, seconds = (int(part or 0) for part in match.groups())
    return days * 86400 + hours * 3600 + minutes * 60 + seconds


def cwd_map(pids: list[int]) -> dict[int, str]:
    fixture = os.environ.get("WATCHER_CWD_FIXTURE")
    if fixture:
        try:
            raw = json.loads(Path(fixture).read_text(encoding="utf-8"))
            return {int(key): str(value) for key, value in raw.items()}
        except (OSError, ValueError, TypeError):
            return {}
    if not pids:
        return {}
    if WINDOWS:
        return {pid: cwd for pid in pids if (cwd := windows_cwd(pid))}
    found: dict[int, str] = {}
    proc = Path("/proc")
    if proc.is_dir():
        for pid in pids:
            try:
                found[pid] = os.readlink(proc / str(pid) / "cwd")
            except OSError:
                continue
        return found
    code, out, _ = run(["lsof", "-a", "-p", ",".join(map(str, pids)), "-d", "cwd", "-Fn"], timeout=8)
    if code != 0 and not out:
        return {}
    current = None
    for line in out.splitlines():
        if line.startswith("p") and line[1:].isdigit():
            current = int(line[1:])
        elif line.startswith("n") and current is not None:
            found[current] = line[1:]
    return found


def windows_cwd(pid: int) -> str | None:
    """CIM has no working directory, so read it from the process's own parameter block (same user, 64-bit)."""
    import ctypes
    from ctypes import wintypes

    if ctypes.sizeof(ctypes.c_void_p) != 8:
        return None
    kernel32 = ctypes.WinDLL("kernel32")
    kernel32.OpenProcess.restype = wintypes.HANDLE
    kernel32.ReadProcessMemory.argtypes = [
        wintypes.HANDLE, ctypes.c_void_p, ctypes.c_void_p, ctypes.c_size_t, ctypes.c_void_p,
    ]
    kernel32.CloseHandle.argtypes = [wintypes.HANDLE]
    query = ctypes.WinDLL("ntdll").NtQueryInformationProcess
    query.argtypes = [wintypes.HANDLE, ctypes.c_int, ctypes.c_void_p, ctypes.c_ulong, ctypes.c_void_p]
    handle = kernel32.OpenProcess(0x0410, False, pid)
    if not handle:
        return None

    def read(address: int, size: int) -> bytes:
        buffer = ctypes.create_string_buffer(size)
        if not kernel32.ReadProcessMemory(handle, address, buffer, size, None):
            raise OSError("process memory unreadable")
        return buffer.raw

    def number(address: int, size: int = 8) -> int:
        return int.from_bytes(read(address, size), "little")

    try:
        basic = (ctypes.c_void_p * 6)()
        if query(handle, 0, ctypes.byref(basic), ctypes.sizeof(basic), None) or not basic[1]:
            return None
        parameters = number(basic[1] + 0x20)
        directory = read(number(parameters + 0x40), number(parameters + 0x38, 2)).decode("utf-16-le")
    except OSError:
        return None
    finally:
        kernel32.CloseHandle(handle)
    return directory if directory.endswith(":\\") else directory.rstrip("\\")


def herdr_agents() -> tuple[list[dict[str, Any]], str | None]:
    fixture = os.environ.get("WATCHER_HERDR_JSON")
    if fixture:
        try:
            return _herdr_rows(json.loads(Path(fixture).read_text(encoding="utf-8"))), None
        except (OSError, ValueError) as error:
            return [], f"herdr fixture unreadable: {error}"
    binary = os.environ.get("HERDR_BIN_PATH") or shutil.which("herdr")
    if not binary:
        return [], "herdr not installed"
    code, out, err = run([binary, "agent", "list"], timeout=8)
    if code != 0:
        return [], f"herdr agent list failed: {(err or out).strip().splitlines()[:1]}"
    try:
        return _herdr_rows(json.loads(out)), None
    except ValueError as error:
        return [], f"herdr output unreadable: {error}"


def _herdr_rows(payload: Any) -> list[dict[str, Any]]:
    result = payload.get("result", payload) if isinstance(payload, dict) else {}
    agents = result.get("agents", []) if isinstance(result, dict) else []
    rows = []
    for agent in agents if isinstance(agents, list) else []:
        if not isinstance(agent, dict):
            continue
        rows.append(
            {
                "paneId": agent.get("pane_id") or agent.get("paneId"),
                "name": agent.get("name") or agent.get("agent"),
                "kind": agent.get("agent") or agent.get("kind"),
                "status": agent.get("agent_status") or agent.get("status"),
                "cwd": agent.get("cwd"),
                "title": agent.get("title"),
            }
        )
    return rows


def runner_status() -> tuple[list[dict[str, Any]], str | None]:
    fixture = os.environ.get("WATCHER_RUNNERS_JSON")
    if fixture:
        try:
            return _runner_rows(json.loads(Path(fixture).read_text(encoding="utf-8"))), None
        except (OSError, ValueError) as error:
            return [], f"runner fixture unreadable: {error}"
    return [], "no saved runner inventory (WATCHER_RUNNERS_JSON); no SSH attempted"


def _runner_rows(payload: Any) -> list[dict[str, Any]]:
    rows = []
    for entry in payload if isinstance(payload, list) else []:
        if not isinstance(entry, dict):
            continue
        runner_entry = entry.get("runner")
        runner: dict[str, Any] = runner_entry if isinstance(runner_entry, dict) else {}
        rows.append(
            {
                "name": runner.get("name") or entry.get("name"),
                "up": entry.get("up") is True,
                "error": entry.get("error"),
                "hostname": entry.get("hostname"),
                "cores": entry.get("cores"),
                "load1": entry.get("load1"),
                "availMb": entry.get("availMb"),
                "claudeVersion": entry.get("claudeVersion"),
                "sessions": entry.get("sessions") if isinstance(entry.get("sessions"), list) else [],
            }
        )
    return rows


def attach_herdr_sessions(
    agents: list[dict[str, Any]],
    sessions: list[dict[str, Any]],
    seen_ids: set[str],
    now_ms: int,
) -> None:
    root = projects()
    groups: dict[str, list[dict[str, Any]]] = {}
    for agent in agents:
        cwd = str(agent.get("cwd") or "")
        status = str(agent.get("status") or "").lower()
        if cwd and status in ("working", "blocked", "idle", "done"):
            groups.setdefault(os.path.realpath(cwd), []).append(agent)
    known = {item["id"]: item for item in sessions}
    for session in sessions:
        if session.get("cwd") and os.path.realpath(str(session["cwd"])) in groups:
            session["cwdHasAgents"] = True
    for cwd, group in groups.items():
        directory = root / session_key(cwd)
        if not directory.is_dir():
            continue
        candidates = sorted(directory.glob("*.jsonl"), key=modified, reverse=True)[:20]
        parsed = [item for item in (parse_session(path) for path in candidates) if item]
        fresh = [item for item in parsed if item["lastAt"] >= now_ms - 86_400_000]
        for item in fresh:
            item["cwdHasAgents"] = True
            known.setdefault(item["id"], item)
        ordered = sorted(
            (item for item in known.values() if os.path.realpath(str(item.get("cwd") or "")) == cwd),
            key=lambda item: (item.get("attachedBy") == "claude", item["lastAt"]),
            reverse=True,
        )
        for agent, session in zip(group, ordered):
            if session.get("attachedBy") != "claude":
                session.update({"live": True, "origin": "host", "attachedBy": "herdr-cwd"})
            if len(group) == 1 and sum(bool(item.get("live")) for item in ordered) <= 1:
                session["paneId"] = agent.get("paneId")
                session["herdrStatus"] = str(agent.get("status") or "").lower()
            else:
                session["ambiguousCwd"] = True
            if session["id"] not in seen_ids:
                seen_ids.add(session["id"])
                sessions.append(session)


def classify(
    sessions: list[dict[str, Any]],
    agents: list[dict[str, Any]],
    stalled_minutes: int,
    now_ms: int,
) -> None:
    for session in sessions:
        last_at = int(session.get("activityAt") or session.get("lastAt") or 0)
        age_minutes = max(0, (now_ms - last_at) // 60000) if last_at else 0
        session["ageMinutes"] = age_minutes
        pane = session.get("paneId")
        blocked_agent = next(
            (
                agent
                for agent in agents
                if str(agent.get("status") or "").lower() == "blocked"
                and (
                    (pane and agent.get("paneId") == pane)
                )
            ),
            None,
        )
        last_text = str(session.get("last") or "")
        looks_resolved = bool(re.search(r"\b(fixed|resolved|done|complete[d]?)\b", last_text, re.IGNORECASE))
        if session.get("runState") == "failed":
            state = "failed"
        elif session.get("runState") == "stopped":
            state = "stopped"
        elif session.get("runState") == "blocked" or session.get("status") == "waiting" or blocked_agent:
            state = "blocked"
        elif session.get("runState") == "done" or (session.get("status") == "idle" and session.get("runState") != "working"):
            state = "idle"
        elif session.get("noTranscript"):
            state = "unknown"
        elif not session.get("live"):
            if session.get("origin") == "runner":
                state = "saved"
            elif age_minutes > 48 * 60:
                state = "archived"
            elif session.get("cwdHasAgents") or age_minutes < stalled_minutes:
                state = "unattributed"
            else:
                state = "orphaned"
        elif ERROR_HINTS.search(last_text) and not looks_resolved:
            state = "failed"
        elif str(session.get("herdrStatus")) in ("idle", "done"):
            state = "idle"
        elif age_minutes >= stalled_minutes:
            state = "stalled"
        else:
            state = "active"
        session["state"] = state
        session["blocker"] = blocker_for(state, session, blocked_agent)


def blocker_for(state: str, session: dict[str, Any], agent: dict[str, Any] | None) -> dict[str, Any] | None:
    if state in ("active", "idle", "saved", "archived", "unknown", "unattributed"):
        return None
    if state == "blocked":
        pane = agent.get("paneId") if agent else None
        seen = " ".join(
            str(value or "")
            for value in (session.get("title"), session.get("last"), agent.get("title") if agent else "")
        )
        critical = bool(DESTRUCTIVE.search(seen))
        return {
            "kind": "approval-or-question",
            "paneId": pane,
            "evidence": f"Herdr pane {pane} is blocked" if pane else str(session.get("waitingFor") or "session reports blocked"),
            "reversible": not critical,
            "critical": critical,
            "action": "read the prompt; answer only within the user's existing authorization",
        }
    if state == "stalled":
        return {
            "kind": "stalled",
            "evidence": f"no assistant activity for {session.get('ageMinutes')}m",
            "reversible": True,
            "critical": False,
            "action": "read the pane, interrupt only a loop, then resume the session",
        }
    if state == "failed":
        return {
            "kind": "provider-or-session-error",
            "evidence": str(session.get("last") or "error reported")[:160],
            "reversible": True,
            "critical": False,
            "action": "retry on the same session after checking quota and auth; never switch accounts silently",
        }
    if state == "orphaned":
        return {
            "kind": "orphaned-transcript",
            "evidence": "transcript exists but no live process owns it",
            "reversible": True,
            "critical": False,
            "action": "resume with claude --resume <id> if work is unfinished; otherwise leave it",
        }
    return None


def scan(stalled_minutes: int, use_herdr: bool, use_runners: bool) -> dict[str, Any]:
    now_ms = int(os.environ.get("WATCHER_NOW_MS") or time.time() * 1000)
    warnings: list[str] = []
    root = projects()

    rows, warning = inventory()
    if warning:
        warnings.append(warning)
    processes = process_rows(process_table())
    cwds = cwd_map([row["pid"] for row in processes])
    live: list[dict[str, Any]] = []
    seen_ids: set[str] = set()
    listed_pids = set()
    for row in rows:
        pid = row.get("pid")
        if pid:
            listed_pids.add(pid)
        uid = row.get("sessionId")
        key = uid or row.get("id") or (f"pid-{pid}" if pid else None)
        if not isinstance(key, str) or key in seen_ids:
            continue
        cwd = str(row.get("cwd") or "")
        item: dict[str, Any] | None = None
        if isinstance(uid, str) and re.fullmatch(r"[a-zA-Z0-9_-]+", uid):
            path = root / session_key(cwd) / f"{uid}.jsonl"
            if not path.is_file():
                path = next(root.glob(f"*/{uid}.jsonl"), path)
            item = parse_session(path)
        if not item or item["id"] != key:
            item = {"id": key, "cwd": cwd, "lastAt": 0, "activityAt": stamp_ms(row.get("startedAt")),
                    "last": "", "title": "", "file": "", "noTranscript": True}
        item.update({"live": bool(pid) or row.get("state") in ("working", "blocked"), "origin": "host",
                     "backgroundId": row.get("id"), "pid": pid, "runState": row.get("state"),
                     "status": row.get("status"), "waitingFor": row.get("waitingFor"), "attachedBy": "claude",
                     "title": str(row.get("name") or item["title"])[:80]})
        seen_ids.add(key)
        live.append(item)
    launcher_chains = WINDOWS or "WATCHER_CIM_FIXTURE" in os.environ
    for row in processes:
        cwd = cwds.get(row["pid"])
        if row["pid"] in listed_pids or not cwd or (launcher_chains and cwds.get(row["ppid"]) == cwd):
            continue
        directory = root / session_key(cwd)
        candidates = sorted(
            directory.glob("*.jsonl"), key=modified, reverse=True
        ) if directory.is_dir() else []
        parsed = [item for item in (parse_session(path) for path in candidates[:20]) if item]
        recent_live = [item for item in parsed if item["lastAt"] >= now_ms - 86_400_000]
        session = max(recent_live, key=lambda item: item["lastAt"], default=None)
        if not session:
            synthetic = f"pid-{row['pid']}"
            seen_ids.add(synthetic)
            live.append(
                {
                    "id": synthetic,
                    "cwd": cwd,
                    "title": "",
                    "workflow": None,
                    "last": "",
                    "lastAt": 0,
                    "activityAt": 0,
                    "file": "",
                    "pid": row["pid"],
                    "live": True,
                    "origin": "host",
                    "noTranscript": True,
                }
            )
            continue
        if session["id"] in seen_ids:
            continue
        seen_ids.add(session["id"])
        session.update({"pid": row["pid"], "live": True, "origin": "host"})
        live.append(session)

    recent: list[Path] = []
    if root.is_dir():
        for directory in root.iterdir():
            if directory.is_dir():
                recent.extend(path for path in directory.glob("*.jsonl"))
    recent.sort(key=modified, reverse=True)
    for path in recent[:40]:
        session = parse_session(path)
        if not session or session["id"] in seen_ids:
            continue
        seen_ids.add(session["id"])
        session.update({"live": False, "origin": "host"})
        live.append(session)

    agents: list[dict[str, Any]] = []
    if use_herdr:
        agents, herdr_warning = herdr_agents()
        if herdr_warning:
            warnings.append(herdr_warning)
        else:
            attach_herdr_sessions(agents, live, seen_ids, now_ms)
    else:
        warnings.append("herdr agent list skipped by flag")

    runner_rows: list[dict[str, Any]] = []
    if use_runners:
        runner_rows, runner_warning = runner_status()
        if runner_warning:
            warnings.append(runner_warning)
    else:
        warnings.append("runner inventory skipped by flag")

    sessions = list({item["id"]: item for item in live}.values())
    for runner in runner_rows:
        for entry in runner["sessions"]:
            session = {
                "id": entry.get("id"),
                "cwd": entry.get("cwd"),
                "title": entry.get("title") or "",
                "workflow": entry.get("workflow"),
                "last": entry.get("last") or "",
                "lastAt": entry.get("lastAt") or 0,
                "activityAt": entry.get("lastAt") or 0,
                "file": entry.get("file") or "",
                "pid": entry.get("pid"),
                "live": entry.get("live") is True,
                "origin": "runner",
                "runner": runner["name"],
                "runnerUp": runner["up"],
            }
            if not runner["up"]:
                session["runState"] = "failed"
            sessions.append(session)

    classify(sessions, agents, stalled_minutes, now_ms)
    blockers = [s["blocker"] for s in sessions if s.get("blocker")]
    attention = [
        {
            "paneId": agent.get("paneId"),
            "status": agent.get("status"),
            "cwd": agent.get("cwd"),
            "title": agent.get("title"),
            "criticalHint": bool(DESTRUCTIVE.search(str(agent.get("title") or ""))),
        }
        for agent in agents
        if str(agent.get("status") or "").lower() in ("blocked", "unknown")
    ]
    counts: dict[str, int] = {}
    for session in sessions:
        counts[session["state"]] = counts.get(session["state"], 0) + 1
    runners = [
        {
            "name": runner["name"],
            "up": runner["up"],
            "error": runner["error"],
            "hostname": runner["hostname"],
            "cores": runner["cores"],
            "load1": runner["load1"],
            "availMb": runner["availMb"],
            "claudeVersion": runner["claudeVersion"],
            "liveSessions": sum(1 for s in runner["sessions"] if s.get("live")),
        }
        for runner in runner_rows
    ]
    return {
        "generatedAt": now_ms,
        "host": platform.node(),
        "sessionsRoot": str(root),
        "stalledMinutes": stalled_minutes,
        "herdrAgents": agents,
        "herdrAttention": attention,
        "sessions": sorted(sessions, key=lambda s: (s.get("state") != "active", s.get("origin"), s.get("cwd") or "")),
        "runners": runners,
        "summary": {
            "total": len(sessions),
            "byState": counts,
            "blockers": len(blockers),
            "runnersUp": sum(1 for runner in runners if runner["up"]),
            "runnersDown": sum(1 for runner in runners if not runner["up"]),
            "criticalApprovals": len(
                {agent["paneId"] for agent in attention if agent.get("criticalHint") and agent.get("paneId")}
            )
            + sum(1 for blocker in blockers if blocker.get("critical") and not blocker.get("paneId")),
            "blockedPanes": sum(1 for agent in attention if agent.get("status") == "blocked"),
            "unknownPanes": sum(1 for agent in attention if agent.get("status") == "unknown"),
        },
        "warnings": warnings,
    }


def human(report: dict[str, Any]) -> str:
    lines = [
        f"watcher scan {report['host']}  sessions={report['summary']['total']}  "
        f"runners={report['summary']['runnersUp']} up / {report['summary']['runnersDown']} down  "
        f"blockers={report['summary']['blockers']} (critical {report['summary']['criticalApprovals']})"
    ]
    for session in report["sessions"]:
        where = session.get("runner") or "host"
        repo = leaf(session.get("cwd") or "?")
        title = (session.get("title") or "").replace("\n", " ")[:52]
        lines.append(
            f"  {session['state']:<9} {where:<14} {repo:<24} {str(session.get('ageMinutes', 0)):>4}m  "
            f"{(session.get('id') or '')[:12]}  {title}"
        )
        blocker = session.get("blocker")
        if blocker:
            lines.append(
                f"            -> {blocker['kind']}: {blocker['evidence'][:90]}"
                f"{' [CRITICAL]' if blocker.get('critical') else ''}"
            )
    for agent in report["herdrAttention"]:
        lines.append(
            f"  attention {agent['paneId'] or '?'} {agent['status']} "
            f"{leaf(str(agent.get('cwd') or ''))}: {str(agent.get('title') or '')[:70]}"
            f"{' [CHECK: destructive wording]' if agent.get('criticalHint') else ''}"
        )
    for runner in report["runners"]:
        state = "up" if runner["up"] else f"DOWN ({runner.get('error') or 'unreachable'})"
        lines.append(
            f"  runner {runner['name']:<16} {state:<28} live={runner['liveSessions']} "
            f"load={runner.get('load1')}/{runner.get('cores')} claude={runner.get('claudeVersion')}"
        )
    for warning in report["warnings"]:
        lines.append(f"  warning: {warning}")
    return "\n".join(lines)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Enumerate and classify Claude Code sessions")
    parser.add_argument("--json", action="store_true", help="one JSON document")
    parser.add_argument(
        "--stalled-minutes", type=int, default=int(os.environ.get("WATCHER_STALLED_MINUTES", "20"))
    )
    parser.add_argument("--no-herdr", action="store_true")
    parser.add_argument("--no-runners", action="store_true")
    args = parser.parse_args(argv)
    if args.stalled_minutes < 1:
        parser.error("--stalled-minutes must be >= 1")
    if WINDOWS and isinstance(sys.stdout, io.TextIOWrapper):
        sys.stdout.reconfigure(encoding="utf-8")
    report = scan(args.stalled_minutes, not args.no_herdr, not args.no_runners)
    if args.json:
        print(json.dumps(report, indent=2, ensure_ascii=False))
    else:
        print(human(report))
    return 0


if __name__ == "__main__":
    sys.exit(main())
