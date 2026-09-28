---
name: session-finder
description: Finds currently running coding-agent processes across Claude Code, Codex, OmO/Senpi, OpenCode, Hermes, Cursor, Gemini CLI, aider, and related clients, with provider grouping, uptime, JSON output, watch mode, and SIGTERM-only safe kill. Use for live process administration, not transcript history.
when_to_use: "Use when the user asks which coding agents are running, which client owns a process, whether an OmO host is alive, or to inspect a stuck live agent. For past sessions or transcript history, use OmO's native coding-agent-sessions skill instead; this skill does not read transcripts."
version: 1.1.0
license: MIT
metadata:
  agentskills:
    tags: [sessions, processes, monitoring, admin, multi-agent, omo, macos]
---

# Session Finder

This is the OmO-compatible live-session tool. It scans the process table
without assuming GNU-only flags, recognizes OmO/Senpi launchers and hosts,
and reports a stable JSON shape suitable for scripts.

```bash
python3 scripts/session_finder.py
python3 scripts/session_finder.py --json
python3 scripts/session_finder.py --watch 10
python3 scripts/session_finder.py --match "my-custom-agent"
python3 scripts/session_finder.py --kill 85819
```

`--kill` performs a fresh provider match before sending `SIGTERM`; it refuses
unknown PIDs and never sends `SIGKILL`. A watch is read-only. Historical
transcripts are intentionally outside this skill's scope.

## OmO compatibility

The detector recognizes the `omo` launcher, `omo.js`, `omo-ai`, Senpi,
`@code-yeongyu/senpi`, and the extension's session-host command paths while
excluding this helper, grep processes, and test harnesses.

Routing is split by time: running processes belong here; past sessions and
transcripts belong to OmO's native `coding-agent-sessions` skill. Earlier
releases shipped a disabled stub under that name; the installer now moves that
stub to the skill manager's restorable trash so the native skill is reachable.
