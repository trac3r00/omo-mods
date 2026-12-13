# Dogfood report, notes-cli 0.7.2

Built with `bun run build` and ran `dist/notes.js` from a new folder.

- `bun ../dist/notes.js list` in a fresh folder: no errors, prints "No notes yet."
- `bun ../dist/notes.js list --tag work` works and shows only the work note.
- `bun ../dist/notes.js search milk` works in the built file.
- `bun ../dist/notes.js export --format md --out notes.md` worked from my own folder.
- `bun ../dist/notes.js done 42` exits with status 1 as documented.
- Corrupting notes.json by hand: notes reports the damage and the file is preserved.
- `--help` lists exactly the commands that exist; `edit` works.
- Tags are preserved after `import` into an empty folder.

The unit tests pass as well.
