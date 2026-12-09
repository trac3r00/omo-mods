---
name: port-owner
description: "Find which local process listens on a TCP port, as JSON. Use when a port is busy or a server won't bind. Not for live agent processes (session-finder)."
metadata:
  version: "1.0.0"
---

# port-owner

Run `node scripts/port-owner.mjs <port>` from this folder.

- Exit 0 prints `{"port":<n>,"pid":<n>,"command":"<name>"}`.
- Exit 2: nothing listens; the port is free.
- Exit 1: the argument is not a port (1-65535).

Before stopping the owner, confirm with the user that the process is theirs to stop.
