# linecount

linecount counts lines of code per file extension in a directory tree. It needs Bun 1.2.0 or newer, which is the minimum the `engines` field of package.json asks for, and it has no dependencies.

## Running it

The package has no `start` script. From the repository root, point the tool at a directory:

```sh
bun bin/linecount.ts examples/demo
```

It prints one row per extension, biggest first, and a total. For the demo directory the output is:

```text
ext      files   lines   share
.ts          2       9   37.5%
.css         1       5   20.8%
.json        1       3   12.5%
.md          1       3   12.5%
.sh          1       2    8.3%
+1 more
total        7      24
```

The command line looks like this:

```text
linecount [options] [dir]
  --ext <list>   only these extensions
  --top <n>      how many rows
```

Pass `--top <n>` to change how many extensions get a row; five is the default, and a `+N more` line says how many were left out. `--ext <list>` narrows the count to a comma-separated list of extensions such as `ts,md`. `--json` prints the same data as one line of JSON, and `--help` shows the usage text. Anything else is a usage error, and there is no `watch` mode: the old command was dropped, so run the tool again to see fresh numbers.

## Why I built this

I look after the club's small web projects, and every term someone asks "how big is it, really?".
Counting everything gives me vendored junk, and the fancy tools want a config file and a runtime
the club laptop does not have. So this is the smallest thing that answers that one question: lines per
extension, skipping the folders nobody wrote.

Linked with `bun link`, the tool can also be run from inside the demo folder:

```sh
cd examples/demo
linecount .
ext      files   lines   share
.ts          2       9   37.5%
.css         1       5   20.8%
.json        1       3   12.5%
.md          1       3   12.5%
.sh          1       2    8.3%
+1 more
total        7      24
```

## Skipping folders

`node_modules` and `.git` are always skipped. To skip more, set `LINECOUNT_IGNORE` to a comma-separated list of folder names:

```sh
LINECOUNT_IGNORE=dist,coverage bun bin/linecount.ts .
```

If a folder keeps being counted, look for spaces around the commas. The columns of the table and the JSON shape are described in [the output format notes](docs/output-format.md).

## Tests

Run `bun test`.

## Notes to myself

* Run it before the term report, not after.  
  The numbers drift once Dana adds the slides.
* The .md count is high in March because of my drafts.

| term   | folder   | note             |
|--------|----------|------------------|
| spring | site/    | moved in  March  |
| autumn | `slides` | ask Dana first   |

	Remember: the css total includes the old theme folder.
