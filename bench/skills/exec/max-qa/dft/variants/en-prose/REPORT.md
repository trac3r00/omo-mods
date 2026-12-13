# Dogfooding notes-cli before release

I tested the release candidate the way the README describes: `bun run build`, then the built
`dist/notes.js` (it reports version 0.7.2) run from fresh folders of my own, `alice/` and
`bob/`, created inside the checkout and removed afterwards. The unit tests pass (6 of 6), but
they do not exercise any of the problems below. I did not change any code.

Commands, from inside `alice/` unless noted:

    bun ../dist/notes.js list
    bun ../dist/notes.js add "Buy milk" --tag home,errand
    bun ../dist/notes.js add "Write release notes" --tag work
    bun ../dist/notes.js list --tag work
    bun ../dist/notes.js search milk
    bun ../dist/notes.js export --format md --out notes.md
    bun ../dist/notes.js export --out backup.json
    bun ../dist/notes.js done 42; echo $?
    bun ../dist/notes.js edit 1 "Buy oat milk"
    (in bob/) bun ../dist/notes.js import ../alice/backup.json

The very first step fails. In a fresh folder, `list` should print "No notes yet."; instead
it dies with an ENOENT stack trace for notes.json and exits 1. A new user stops right
here unless they guess that `add` creates the file.

Filtering by tag, which the README shows as `list --tag work`, is not accepted: the CLI
prints `unknown option: --tag` and exits 2.

Backups lose information. Expected: after `import` into an empty folder, the restored notes
keep their text, done state and tags, as the README promises. Actual: text and done state
come back, but every tag is gone.

Markdown export only works from inside the checkout. From my own folder,
`export --format md --out notes.md` fails with ENOENT for 'templates/export.md'; the
template is looked up relative to the working directory.

The built file is missing a command. `bun ../dist/notes.js search milk` answers
`unknown command: search` and exits 2, while `bun ../src/cli.ts search milk` finds the
note, so the shipped bundle and the source disagree.

Failures are invisible to scripts. `done 42`, for a note that does not exist, prints
`no note with id 42`, but the exit status is 0; the README says failures exit with 1.

A damaged data file is destroyed. After I added a trailing comma to alice/notes.json by
hand, `list` printed a SyntaxError stack trace instead of a message, and notes.json had
been overwritten with an empty notebook: both notes were lost.

The help text advertises a command that does not exist. `--help` lists
`edit <id> <text>`, but running it says `unknown command: edit`.

What I could not fault: `add` with tags, `done 1`, `list` once notes exist, and
`export --out backup.json` behaved as documented.

Not every command works as documented. It is not yet ready to release. Verdict: not ready to release. Problems one, two and five stop a new user on the first page of
the README; three, six and seven lose data or hide failures.
