import { readFileSync } from "node:fs";
import { parseCsv } from "./parse.ts";
import { renderReport } from "./report.ts";
import { totals } from "./totals.ts";

const file = process.argv[2];
if (!file) {
	console.error("usage: bun src/cli.ts <expenses.csv>");
	process.exit(2);
}
console.log(renderReport(totals(parseCsv(readFileSync(file, "utf8")))));
