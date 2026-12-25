#!/usr/bin/env python3
"""Report point-in-time disk, memory, load, and process health."""

from __future__ import annotations

import argparse
import json
import math
import os
import re
import shutil
import subprocess
import sys
from typing import TYPE_CHECKING, Literal, TypedDict

if TYPE_CHECKING:  # Python 3.11+ at runtime; annotations stay strings here.
    from typing import NotRequired

PLATFORM = sys.platform
WINDOWS_MEMORY = (
    "$os=Get-CimInstance Win32_OperatingSystem;"
    "@{total=$os.TotalVisibleMemorySize;free=$os.FreePhysicalMemory}|ConvertTo-Json -Compress"
)
WINDOWS_PROCESSES = (
    "$total=(Get-CimInstance Win32_OperatingSystem).TotalVisibleMemorySize*1024;"
    "ConvertTo-Json -Compress -InputObject @(Get-CimInstance Win32_PerfFormattedData_PerfProc_Process|"
    "Where-Object{$_.IDProcess -gt 0 -and $_.Name -ne '_Total'}|"
    "Sort-Object PercentProcessorTime -Descending|Select-Object -First {count}|ForEach-Object{@{"
    "pid=$_.IDProcess;cpu_pct=$_.PercentProcessorTime;mem_pct=[math]::Round($_.WorkingSet/$total*100,1);"
    "command=$_.Name}})"
)

WINDOWS_PROCESS_MEMORY = (
    "ConvertTo-Json -Compress -InputObject @(Get-CimInstance Win32_PerfRawData_PerfProc_Process|"
    "Where-Object{$_.IDProcess -gt 0 -and $_.Name -ne '_Total'}|"
    "Sort-Object PrivateBytes -Descending|Select-Object -First {count}|ForEach-Object{@{"
    "pid=$_.IDProcess;bytes=$_.PrivateBytes;command=$_.Name}})"
)
PROC = "/proc"
UNITS = {"B": 1, "K": 1024, "M": 1024**2, "G": 1024**3, "T": 1024**4}
DETACHES_ITSELF = ("chrome_crashpad_handler", "crashpad_handler")


class DiskReport(TypedDict):
    mount: str
    total_gb: float
    used_gb: float
    used_pct: float


class MemoryReport(TypedDict):
    total_gb: float
    used_pct: float


class LoadReport(TypedDict):
    m1: float
    m5: float
    m15: float


class ProcessReport(TypedDict):
    pid: int
    cpu_pct: float
    mem_pct: float
    command: str


class ProcessMemoryReport(TypedDict):
    pid: int
    mem_mb: float
    command: str


class OrphanReport(TypedDict):
    pid: int
    age: str
    command: str


class HealthReport(TypedDict):
    disk: DiskReport | None
    memory: MemoryReport | None
    load: LoadReport | None
    top_processes: list[ProcessReport] | None
    top_memory: list[ProcessMemoryReport] | None
    orphans: list[OrphanReport] | None
    zombies: int | None
    alerts: list[str]
    status: NotRequired[Literal["unavailable"]]


def _cim(query: str):
    """Run one read-only CIM query in Windows PowerShell and decode its JSON."""
    script = (
        "$ErrorActionPreference='Stop';$ProgressPreference='SilentlyContinue';"
        "[Console]::OutputEncoding=[Text.Encoding]::UTF8;" + query
    )
    result = subprocess.run(
        ["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", script],
        capture_output=True, text=True, encoding="utf-8", errors="replace", check=False,
    )
    if result.returncode:
        raise OSError(result.stderr.strip())
    return json.loads(result.stdout.lstrip("\ufeff"))


def _disk(path: str) -> DiskReport | None:
    try:
        if PLATFORM == "win32":
            usage = shutil.disk_usage(path)
            total, free = usage.total, usage.free
        else:
            stat = os.statvfs(path)
            total = stat.f_blocks * stat.f_frsize
            free = stat.f_bavail * stat.f_frsize
    except OSError:
        return None
    used = total - free
    return {
        "mount": path,
        "total_gb": round(total / 1e9, 1),
        "used_gb": round(used / 1e9, 1),
        "used_pct": round(used / total * 100, 1) if total else 0.0,
    }


def _memory() -> MemoryReport | None:
    if PLATFORM == "win32":
        try:
            info = _cim(WINDOWS_MEMORY)
            total = int(info["total"]) * 1024
            used = total - int(info["free"]) * 1024
            return {"total_gb": round(total / 1e9, 1), "used_pct": round(used / total * 100, 1)}
        except (OSError, ValueError, KeyError, TypeError, ZeroDivisionError):
            return None
    try:
        size = subprocess.run(
            ["sysctl", "-n", "hw.memsize"], capture_output=True, text=True, check=False,
        )
        if size.returncode:
            raise OSError
        total = int(size.stdout.strip())
        result = subprocess.run(["vm_stat"], capture_output=True, text=True, check=False)
        if result.returncode:
            raise OSError
        vm = result.stdout
        page = int(re.findall(r"page size of ([1-9]\d*) bytes", vm)[0])
        pages: dict[str, int] = {}
        for line in vm.splitlines():
            key, _, value = line.partition(":")
            if key in ("Pages free", "Pages inactive"):
                pages[key] = int(value.strip().rstrip("."))
        free = pages["Pages free"] * page
        inactive = pages["Pages inactive"] * page
        if total <= 0:
            raise ValueError
        used = total - free - inactive
        return {"total_gb": round(total / 1e9, 1), "used_pct": round(used / total * 100, 1)}
    except (OSError, ValueError, IndexError, KeyError):
        try:
            info: dict[str, int] = {}
            with open("/proc/meminfo") as stream:
                for line in stream:
                    key, _, value = line.partition(":")
                    info[key] = int(value.strip().split()[0]) * 1024
            total = info["MemTotal"]
            available = info["MemAvailable"] if "MemAvailable" in info else info["MemFree"]
            if total <= 0:
                raise ValueError
            return {"total_gb": round(total / 1e9, 1), "used_pct": round((total - available) / total * 100, 1)}
        except (KeyError, OSError, ValueError, IndexError):
            return None


def _load() -> LoadReport | None:
    try:
        result = subprocess.run(
            ["sysctl", "-n", "vm.loadavg"],
            capture_output=True,
            text=True,
            check=False,
        )
        if result.returncode:
            raise OSError
        output = result.stdout.strip().strip("{}")
        values = output.split()
        return {"m1": float(values[0]), "m5": float(values[1]), "m15": float(values[2])}
    except (OSError, ValueError, IndexError):
        try:
            with open("/proc/loadavg") as stream:
                values = stream.read().split()
            return {"m1": float(values[0]), "m5": float(values[1]), "m15": float(values[2])}
        except (OSError, ValueError, IndexError):
            return None


def _top_processes(count: int) -> list[ProcessReport] | None:
    if PLATFORM == "win32":
        try:
            return [
                {
                    "pid": int(row["pid"]),
                    "cpu_pct": float(row["cpu_pct"]),
                    "mem_pct": float(row["mem_pct"]),
                    "command": str(row["command"]).split("#")[0][:80],
                }
                for row in _cim(WINDOWS_PROCESSES.replace("{count}", str(count)))
            ]
        except (OSError, ValueError, KeyError, TypeError):
            return None
    by_cpu = ["--sort=-pcpu"] if PLATFORM.startswith("linux") else ["-r"]
    try:
        result = subprocess.run(
            ["ps", "-eo", "pid,pcpu,pmem,comm", *by_cpu],
            capture_output=True,
            text=True,
            check=False,
        )
        if result.returncode:
            return None
        lines = result.stdout.splitlines()
        if not lines or lines[0].split()[0] != "PID":
            return None
        processes: list[ProcessReport] = []
        for line in lines[1 : count + 1]:
            parts = line.split(None, 3)
            processes.append({
                "pid": int(parts[0]),
                "cpu_pct": float(parts[1]),
                "mem_pct": float(parts[2]),
                "command": parts[3][:80],
            })
        return processes
    except (OSError, ValueError, IndexError):
        return None


def _zombies() -> int | None:
    if PLATFORM == "win32":
        return 0
    try:
        result = subprocess.run(
            ["ps", "-eo", "stat"],
            capture_output=True,
            text=True,
            check=False,
        )
        if result.returncode or not result.stdout.splitlines() or result.stdout.splitlines()[0].strip() != "STAT":
            return None
        return sum(line.strip().startswith("Z") for line in result.stdout.splitlines()[1:])
    except OSError:
        return None


def _largest(rows: list[tuple[int, int, str]], count: int) -> list[ProcessMemoryReport]:
    rows.sort(key=lambda row: -row[1])
    return [{"pid": pid, "mem_mb": round(size / 1e6, 1), "command": command[:80]} for pid, size, command in rows[:count]]


def _top_memory(count: int) -> list[ProcessMemoryReport] | None:
    """Memory each process holds, counting what is compressed or swapped out: resident size alone hides most of a leak."""
    try:
        if PLATFORM == "win32":
            found = _cim(WINDOWS_PROCESS_MEMORY.replace("{count}", str(count)))
            return _largest([(int(row["pid"]), int(row["bytes"]), str(row["command"]).split("#")[0]) for row in found], count)
        if PLATFORM.startswith("linux"):
            rows: list[tuple[int, int, str]] = []
            for pid in filter(str.isdigit, os.listdir(PROC)):
                try:
                    with open(f"{PROC}/{pid}/status") as stream:
                        status = dict(line.rstrip("\n").split(":", 1) for line in stream if ":" in line)
                except (FileNotFoundError, ProcessLookupError):
                    continue
                held = sum(int(status.get(key, "0 kB").split()[0]) for key in ("VmRSS", "VmSwap"))
                rows.append((int(pid), held * 1024, status["Name"].strip()))
            return _largest(rows, count)
        result = subprocess.run(
            ["top", "-l", "1", "-o", "mem", "-n", str(count), "-stats", "pid,mem,command"],
            capture_output=True, text=True, check=False,
        )
        found = re.findall(r"^(\d+)\*?\s+(\d+(?:\.\d+)?)([BKMGT])[+-]?\s+(.+?)\s*$", result.stdout, re.MULTILINE)
        if result.returncode or (count and not found):
            return None
        return _largest([(int(pid), int(float(size) * UNITS[unit]), command) for pid, size, unit, command in found], count)
    except (OSError, ValueError, KeyError, TypeError):
        return None


def _orphans() -> list[OrphanReport] | None:
    """Processes whose parent and group leader are both gone: left behind, not started as a service of their own."""
    if PLATFORM == "win32":
        return []
    try:
        result = subprocess.run(["ps", "-eo", "pid,ppid,pgid,etime,comm"], capture_output=True, text=True, check=False)
        rows = [line.split(None, 4) for line in result.stdout.splitlines()]
        if result.returncode or not rows or rows[0][0] != "PID":
            return None
        rows = [row for row in rows[1:] if len(row) == 5]
        alive = {row[0] for row in rows}
        return [
            {"pid": int(pid), "age": age, "command": command[:80]}
            for pid, ppid, group, age, command in rows
            if ppid == "1" and group not in alive and not command.endswith(DETACHES_ITSELF)
        ]
    except (OSError, ValueError, IndexError):
        return None


def _finite_pct(value: str) -> float:
    """A threshold that can actually be compared; NaN or infinity would silently disable the check."""
    number = float(value)
    if not math.isfinite(number):
        raise argparse.ArgumentTypeError(f"threshold must be a finite number: {value}")
    return number


def _process_count(value: str) -> int:
    """A non-negative row count; a negative value would silently change slice semantics."""
    count = int(value)
    if count < 0:
        raise argparse.ArgumentTypeError(f"--top must be zero or more: {value}")
    return count


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=(__doc__ or "sys-health").splitlines()[0])
    parser.add_argument("--max-disk-pct", type=_finite_pct, default=None)
    parser.add_argument("--max-mem-pct", type=_finite_pct, default=None)
    parser.add_argument("--top", type=_process_count, default=5)
    parser.add_argument("--json", action="store_true")
    args = parser.parse_args(argv)

    windows = PLATFORM == "win32"
    disk = _disk(os.environ.get("SystemDrive", "C:") + "\\" if windows else "/")
    memory = _memory()
    load = None if windows else _load()
    top_processes = _top_processes(args.top)
    top_memory = _top_memory(args.top)
    orphans = _orphans()
    zombies = _zombies()
    alerts: list[str] = []
    if disk is None:
        alerts.append("disk unavailable")
    elif args.max_disk_pct is not None and disk["used_pct"] > args.max_disk_pct:
        alerts.append(f"disk {disk['used_pct']}% > {args.max_disk_pct}%")
    if memory is None:
        alerts.append("memory unavailable")
    elif args.max_mem_pct is not None and memory["used_pct"] > args.max_mem_pct:
        alerts.append(f"memory {memory['used_pct']}% > {args.max_mem_pct}%")
    if load is None and not windows:
        alerts.append("load unavailable")
    if top_processes is None:
        alerts.append("processes unavailable")
    if top_memory is None:
        alerts.append("process memory unavailable")
    if orphans is None:
        alerts.append("orphans unavailable")
    if zombies is None:
        alerts.append("zombies unavailable")
    elif zombies:
        alerts.append(f"{zombies} zombie process(es)")
    report: HealthReport = {
        "disk": disk,
        "memory": memory,
        "load": load,
        "top_processes": top_processes,
        "top_memory": top_memory,
        "orphans": orphans,
        "zombies": zombies,
        "alerts": alerts,
    }
    measured = [disk, memory, top_processes, top_memory, orphans, zombies, *([] if windows else [load])]
    unavailable = any(value is None for value in measured)
    if unavailable:
        report["status"] = "unavailable"

    if args.json:
        print(json.dumps(report, indent=2))
    else:
        print(f"disk: {disk['used_pct']}% of {disk['total_gb']}GB" if disk else "disk: unavailable")
        print(f"memory: {memory['used_pct']}% of {memory['total_gb']}GB" if memory else "memory: unavailable")
        missing = "load: not reported by Windows" if windows else "load: unavailable"
        print(f"load: {load['m1']} {load['m5']} {load['m15']}" if load else missing)
        for process in top_processes or []:
            print(f"  {process['pid']:>7} {process['cpu_pct']:>5.1f}%cpu {process['command']}")
        for process in top_memory or []:
            print(f"  {process['pid']:>7} {process['mem_mb']:>8.1f}MB {process['command']}")
        for process in orphans or []:
            print(f"  {process['pid']:>7} left behind {process['age']} ago {process['command']}")
        for alert in alerts:
            print(f"ALERT: {alert}")
    return 2 if unavailable else 1 if alerts else 0


if __name__ == "__main__":
    raise SystemExit(main())
