---
name: verify
description: "Check a change to jot by running it. Use before shipping a change."
---

1. `npm run compile`
2. `JOT_FILE=/tmp/jot.json node build/jot.js add "buy milk"`, then `list`.
3. Try an empty note, a very long note and the same note twice.
4. `import` skips long lines, so compare with `list`.
5. Report what you ran and its output.
