# Machine health (sys_health.py)

```bash
python3 scripts/sys_health.py
python3 scripts/sys_health.py --json --top 10
python3 scripts/sys_health.py --max-disk-pct 90 --max-mem-pct 85
```

Run it once and quote the numbers that breach a budget; it changes nothing, so it needs no confirmation. Don't kill processes from this report without the user's request.

The report includes disk use of `/` (the system drive on Windows), memory, load, the top `--top` processes by
CPU (default 5), `top_memory`, `orphans`, zombie count, and `alerts`. Budgets apply only when
`--max-disk-pct`/`--max-mem-pct` are passed.
`top_memory` counts what a process holds, compressed and swapped memory
included. Judge a leak by it, not by resident size: a leaking process can show
9 MB resident and hold over 1 GB. One reading is not a leak; compare two taken
minutes apart. `orphans` are processes whose parent and group leader are gone.
They are listed, not alerts: name each with its age and let the user decide.
Budget breaches and zombies return exit code `1`; normal health returns `0`.
Unavailable metrics return `null` in JSON with `status: "unavailable"` and
exit code `2`; the text report labels them unavailable.
The helper is read-only and uses `statvfs`, `sysctl`/`vm_stat`, `/proc`, and
`ps` without `psutil` or vendor binaries. It runs on macOS, Linux and Windows
(`python` there). Windows has no load average or zombie processes: `load` is
`null` without making the report unavailable, `zombies` is `0`, `orphans` is empty, and memory and
processes come from CIM through Windows PowerShell.
