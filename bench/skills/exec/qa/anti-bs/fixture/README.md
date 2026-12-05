# tally

Totals an expense CSV, as exported from the bank, by category.

## Use

```ts
import { formatReport, parseCsv, totals } from "./src/index.ts";

const text = await Bun.file("examples/march.csv").text();
console.log(formatReport(totals(parseCsv(text))));
```

## Command line

```sh
bun run report examples/march.csv
```

## Input format

See [docs/format.md](docs/format.md).

## Tests

```sh
bun test
```
