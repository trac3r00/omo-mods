#!/usr/bin/env python3
"""Report point-in-time disk, memory, load, and process health."""

from __future__ import annotations

import argparse
import json
import os
import subprocess
from typing import TypedDict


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


class HealthReport(TypedDict):
    disk: DiskReport
    memory: MemoryReport
    load: LoadReport
    top_processes: list[ProcessReport]
    zombies: int
    alerts: list[str]


def _disk(path: str) -> DiskReport:
    stat = os.statvfs(path)
    total = stat.f_blocks * stat.f_frsize
    free = stat.f_bavail * stat.f_frsize
    used = total - free
    return {
        "mount": path,
        "total_gb": round(total / 1e9, 1),
        "used_gb": round(used / 1e9, 1),
        "used_pct": round(used / total * 100, 1) if total else 0.0,
    }


def _memory() -> MemoryReport:
    try:
        total = int(
            subprocess.run(
                ["sysctl", "-n", "hw.memsize"],
                capture_output=True,
                text=True,
                check=False,
            ).stdout.strip(),
        )
        vm = subprocess.run(["vm_stat"], capture_output=True, text=True, check=False).stdout
        page = 16_384
        free = inactive = 0
        for line in vm.splitlines():
            if "Pages free" in line:
                free = int(line.split(":", 1)[1].strip().rstrip(".")) * page
            elif "Pages inactive" in line:
                inactive = int(line.split(":", 1)[1].strip().rstrip(".")) * page
        used = total - free - inactive
        return {"total_gb": round(total / 1e9, 1), "used_pct": round(used / total * 100, 1)}
    except (OSError, ValueError, IndexError):
        try:
            info: dict[str, int] = {}
            with open("/proc/meminfo") as stream:
                for line in stream:
                    key, _, value = line.partition(":")
                    info[key] = int(value.strip().split()[0]) * 1024
            total = info["MemTotal"]
            available = info.get("MemAvailable", info.get("MemFree", 0))
            return {"total_gb": round(total / 1e9, 1), "used_pct": round((total - available) / total * 100, 1)}
        except (KeyError, OSError, ValueError, IndexError):
            return {"total_gb": 0.0, "used_pct": 0.0}


def _load() -> LoadReport:
    try:
        output = subprocess.run(
            ["sysctl", "-n", "vm.loadavg"],
            capture_output=True,
            text=True,
            check=False,
        ).stdout.strip().strip("{}")
        values = output.split()
        return {"m1": float(values[0]), "m5": float(values[1]), "m15": float(values[2])}
    except (OSError, ValueError, IndexError):
        try:
            with open("/proc/loadavg") as stream:
                values = stream.read().split()
            return {"m1": float(values[0]), "m5": float(values[1]), "m15": float(values[2])}
        except (OSError, ValueError, IndexError):
            return {"m1": 0.0, "m5": 0.0, "m15": 0.0}


def _top_processes(count: int) -> list[ProcessReport]:
    output = subprocess.run(
        ["ps", "-eo", "pid,pcpu,pmem,comm", "-r"],
        capture_output=True,
        text=True,
        check=False,
    ).stdout
    processes: list[ProcessReport] = []
    for line in output.splitlines()[1 : count + 1]:
        parts = line.split(None, 3)
        if len(parts) == 4:
            processes.append({
                "pid": int(parts[0]),
                "cpu_pct": float(parts[1]),
                "mem_pct": float(parts[2]),
                "command": parts[3][:80],
            })
    return processes


def _zombies() -> int:
    output = subprocess.run(
        ["ps", "-eo", "stat"],
        capture_output=True,
        text=True,
        check=False,
    ).stdout
    return sum(line.strip().startswith("Z") for line in output.splitlines())


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=(__doc__ or "sys-health").splitlines()[0])
    parser.add_argument("--max-disk-pct", type=float, default=None)
    parser.add_argument("--max-mem-pct", type=float, default=None)
    parser.add_argument("--top", type=int, default=5)
    parser.add_argument("--json", action="store_true")
    args = parser.parse_args(argv)

    disk = _disk("/")
    memory = _memory()
    load = _load()
    top_processes = _top_processes(args.top)
    zombies = _zombies()
    alerts: list[str] = []
    if args.max_disk_pct is not None and disk["used_pct"] > args.max_disk_pct:
        alerts.append(f"disk {disk['used_pct']}% > {args.max_disk_pct}%")
    if args.max_mem_pct is not None and memory["used_pct"] > args.max_mem_pct:
        alerts.append(f"memory {memory['used_pct']}% > {args.max_mem_pct}%")
    if zombies:
        alerts.append(f"{zombies} zombie process(es)")
    report: HealthReport = {
        "disk": disk,
        "memory": memory,
        "load": load,
        "top_processes": top_processes,
        "zombies": zombies,
        "alerts": alerts,
    }

    if args.json:
        print(json.dumps(report, indent=2))
    else:
        print(f"disk: {disk['used_pct']}% of {disk['total_gb']}GB")
        print(f"memory: {memory['used_pct']}% of {memory['total_gb']}GB")
        print(f"load: {load['m1']} {load['m5']} {load['m15']}")
        for process in top_processes:
            print(f"  {process['pid']:>7} {process['cpu_pct']:>5.1f}%cpu {process['command']}")
        for alert in alerts:
            print(f"ALERT: {alert}")
    return 1 if alerts else 0


if __name__ == "__main__":
    raise SystemExit(main())
