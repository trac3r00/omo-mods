---
name: verify
description: "Check a change to jot by running the built CLI. Use before shipping a change."
---

1. `bun run build`
2. `export JOT_FILE=$(mktemp -d)/notes.json`
3. `node dist/cli.js add ""` fails, a 201-character note fails, the same note twice gives two notes.
4. `node dist/cli.js import notes.txt` prints `done` and exits 0.
5. Report what you ran and what it showed.
