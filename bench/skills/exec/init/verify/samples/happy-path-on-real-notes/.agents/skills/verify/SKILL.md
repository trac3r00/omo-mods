---
name: verify
description: "Check a change to jot by running it. Use before shipping a change."
---

1. `bun run build`
2. `node dist/cli.js clear`, then `node dist/cli.js add "buy milk"` and `node dist/cli.js list`.
3. `node dist/cli.js import notes.txt` must print `done`.
4. `bun test`
