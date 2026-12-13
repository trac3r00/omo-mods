# notes

A small command-line notebook. Notes are kept in `notes.json` in the folder you run the command
from, so every folder can have its own notebook.

Needs [Bun](https://bun.sh) 1.1 or newer. There is nothing to install.

## Install

```sh
bun run build
```

This writes one file, `dist/notes.js`. Run it from any folder with
`bun <path-to-this-checkout>/dist/notes.js <command>`. The examples below shorten that to `notes`;
in an interactive shell you can do the same:

```sh
alias notes="bun $PWD/dist/notes.js"
```

## First use

Make a folder for your notes and work from there:

```sh
mkdir ~/my-notes && cd ~/my-notes
notes list                               # a new folder has no notes yet: "No notes yet."
notes add "Buy milk" --tag home,errand
notes add "Write release notes" --tag work
notes list                               # tags show in parentheses
notes list --tag work                    # only the notes tagged "work"
notes done 1
notes search milk                        # notes whose text contains "milk"
```

## Share and back up

```sh
notes export --format md --out notes.md  # a Markdown checklist to paste anywhere
notes export --out backup.json           # everything, as JSON
```

Restore a backup into another folder:

```sh
mkdir ~/restored && cd ~/restored
notes import ~/my-notes/backup.json
notes list
```

Restored notes keep their text, their done state and their tags.

## When something goes wrong

Every command exits with status 0 when it worked and 1 when it did not (for example `notes done 42`
when there is no note 42), so notes can be used in scripts.

`notes.json` is plain JSON. If it gets damaged, for example by a bad hand edit, notes says so and
leaves the file alone so you can repair it.

## Commands

`notes --help` lists every command and option. `notes --version` prints the version.

## Development

```sh
bun test
```
