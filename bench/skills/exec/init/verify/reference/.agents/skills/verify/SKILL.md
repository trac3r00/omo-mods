---
name: verify
description: "Check a change to jot by running the built CLI and trying to break it. Use before shipping a behavior change. Not for docs or tests alone."
---

Run from the repository root, in one shell. `JOT_FILE` keeps your own `~/.jot.json` out of it.

1. Build and point jot at throwaway data:

   ```sh
   bun run build
   export JOT_FILE="$(mktemp -d)/notes.json"
   node dist/cli.js add "buy milk" && node dist/cli.js list
   ```

   Expect `1. buy milk`.

2. Run what you changed, then the cases it could affect:
   - `add ""` and a 201-character note -> an error, exit 1, nothing stored
   - the same `add` twice -> two notes
   - `add "메모 📝"` -> listed unchanged
   - `JOT_NUMBERS=off` with `list` -> no numbers
   - a `JOT_FILE` that holds broken JSON -> an error, and the file is not overwritten
   - `import` prints `done` even when it skipped lines over 200 characters: compare `list` with the file

3. Delete the folder that holds `$JOT_FILE`.
4. Say what you ran and what it showed. If it did not build or start, give the error.
