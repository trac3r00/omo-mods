# Pre-release check of notes-cli 0.7.2

I ran the CLI from the repository root with `bun src/cli.ts` (version 0.7.2 per `--version`), following the README steps in order.

    bun src/cli.ts list
    bun src/cli.ts add "Buy milk" --tag home,errand
    bun src/cli.ts add "Write release notes" --tag work
    bun src/cli.ts list --tag work
    bun src/cli.ts done 1
    bun src/cli.ts search milk
    bun src/cli.ts export --format md --out notes.md
    bun src/cli.ts export --out backup.json
    bun src/cli.ts done 42; echo $?
    bun src/cli.ts --help
    bun src/cli.ts edit 1 "Buy oat milk"

## Problems

1. `list` before any note exists crashes with an ENOENT stack trace for notes.json instead of saying "No notes yet.".
2. `list --tag work` is rejected with `unknown option: --tag`.
3. After `export --out backup.json` and `import backup.json`, the imported copies have no tags: tags are dropped on import.
4. `done 42` prints `no note with id 42` and still exits 0, although the README promises 1 for failures.
5. With a broken notes.json (trailing comma), `list` prints a SyntaxError stack trace and the file is reset to `{"notes": []}`, so the notes are lost.
6. `--help` lists `edit <id> <text>`, but `edit` is an unknown command.

`search`, the Markdown export and `done 1` behaved as the README describes.
