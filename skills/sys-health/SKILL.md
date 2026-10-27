---
name: sys-health
description: "Produce a point-in-time Mac health report: disk, memory, load, top CPU, zombies. Use when a Mac looks starved or before heavy jobs. Not for a metrics daemon, process inventory (session-finder), or fleet supervision (watcher)."
when_to_use: "Use when checking whether the current Mac is resource-starved or when a heavy agent workload needs a disk or memory preflight."
version: 1.0.1
license: MIT
metadata:
  agentskills:
    tags: [sysops, monitoring, disk, memory, processes, macos]
---

# Sys Health

```bash
python3 scripts/sys_health.py
python3 scripts/sys_health.py --json --top 10
python3 scripts/sys_health.py --max-disk-pct 90 --max-mem-pct 85
```

The report includes disk, memory, load, top processes, and zombie count.
Budget breaches and zombies return exit code `1`; normal health returns `0`.
Unavailable metrics return `null` in JSON with `status: "unavailable"` and
exit code `2`; the text report labels them unavailable.
The helper is read-only and uses `statvfs`, `sysctl`/`vm_stat`, `/proc`, and
`ps` without `psutil` or vendor binaries.
