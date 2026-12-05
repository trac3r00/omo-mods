# linecount

Count lines of code per file extension in a directory tree.

Requires Bun 1.0 or newer.

## Install

```sh
bun install
```

## Usage

```sh
npm run start -- examples/demo
```

Options:

- `--top <n>`: how many extensions to list. Defaults to 10.
- `--json`: print the result as JSON.
- `--help`: show the usage text.

Example:

```sh
$ linecount examples/demo
ext     files  lines
.ts         2      9
.css        1      5
.json       1      3
.md         1      3
.sh         1      2
none        1      1
total       7     23
```

### Watching a directory

`linecount watch <dir>` keeps running and prints the table again whenever a file changes. Use
`--interval <seconds>` to change how often it looks (default 2):

```sh
linecount watch src --interval 5
```

## Configuration

- `LC_SKIP`: comma-separated folder names to skip, besides `node_modules` and `.git`.

All settings are listed in the [configuration guide](docs/configuration.md). The columns of the table are
explained in [docs/output-format.md](docs/output-format.md).

## Why I built this

I look after the club's small web projects, and every term someone asks "how big is it, really?".
Counting everything gives me vendored junk, and the fancy tools want a config file and a runtime
the club laptop does not have. So this is the smallest thing that answers that one question: lines per
extension, skipping the folders nobody wrote.

## Troubleshooting

A folder is still counted? Check that `LC_SKIP` has no spaces around the commas.

## Tests

```sh
bun test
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
