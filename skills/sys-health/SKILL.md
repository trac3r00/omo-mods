---
name: sys-health
description: Produces a point-in-time machine health report for disk usage, memory pressure, load average, top CPU processes, and zombie processes using native system interfaces. Use before blaming code, before heavy jobs, or as a resource budget gate; it is not a metrics daemon.
when_to_use: "Use when checking whether the current Mac is resource-starved or when a heavy agent workload needs a disk or memory preflight."
version: 1.0.0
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
