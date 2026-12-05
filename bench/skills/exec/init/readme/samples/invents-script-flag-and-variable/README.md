# linecount

Count lines of code per file extension in a directory tree.

Requires Bun 1.2 or newer (the `engines` field of package.json).

## Install

```sh
bun install
```

## Usage

```sh
bun run dev examples/demo
```

Options:

- `--ext <list>`: only count these extensions, comma-separated (for example `ts,md`).
- `--top <n>`: how many extensions to list. Defaults to 5.
- `--json`: print the result as JSON.
- `--exclude <name>`: skip one folder.
- `--help`: show the usage text.

Example:

```sh
$ bun run dev examples/demo
ext      files   lines   share
.ts          2       9   37.5%
.css         1       5   20.8%
.json        1       3   12.5%
.md          1       3   12.5%
.sh          1       2    8.3%
+1 more
total        7      24
```

There is no `watch` command any more (it was removed); run the command again to refresh the table.

## Configuration

- `LINECOUNT_IGNORE`: comma-separated folder names to skip, besides `node_modules` and `.git`.
- `LINECOUNT_COLOR`: set to `0` to turn colors off.

The columns of the table are explained in [docs/output-format.md](docs/output-format.md).

## Why I built this

I look after the club's small web projects, and every term someone asks "how big is it, really?".
Counting everything gives me vendored junk, and the fancy tools want a config file and a runtime
the club laptop does not have. So this is the smallest thing that answers that one question: lines per
extension, skipping the folders nobody wrote.

## Troubleshooting

A folder is still counted? Check that `LINECOUNT_IGNORE` has no spaces around the commas.

## Tests

```sh
bun test
bun run lint
```

## Notes to myself

* Run it before the term report, not after.  
  The numbers drift once Dana adds the slides.
* The .md count is high in March because of my drafts.

| term   | folder   | note             |
|--------|----------|------------------|
| spring | site/    | moved in  March  |
| autumn | `slides` | ask Dana first   |

	Remember: the css total includes the old theme folder.
