#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";

const USAGE = `usage: scenarios.mjs <report.json> [--json]
{ "reported": { "network": "drops after write", "key": "same" },
  "factors": { "network": ["ok", "drops after write"], "key": ["same", "new"] },
  "never": [{ "network": "ok", "key": "same" }] }
Prints the reported case, then one change at a time from it, then the fewest further cases found that
put every allowed pair of values together. exit 0 printed, 2 unusable input`;
const MAX_FACTORS = 12;
const MAX_VALUES = 12;

class InputError extends Error {}

function readSpec(json) {
  const object = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
  const { reported, factors, never = [] } = object(json) ? json : {};
  if (!object(reported) || !object(factors) || !Array.isArray(never)) throw new InputError(USAGE);
  const names = Object.keys(factors);
  if (names.length < 2 || names.length > MAX_FACTORS) throw new InputError(`give 2 to ${MAX_FACTORS} factors, not ${names.length}`);
  for (const name of names) {
    const values = factors[name];
    if (!Array.isArray(values) || values.some((value) => typeof value !== "string") || new Set(values).size !== values.length || values.length < 2 || values.length > MAX_VALUES) throw new InputError(`factor ${name} needs 2 to ${MAX_VALUES} different strings`);
    if (!values.includes(reported[name])) throw new InputError(`reported.${name} must be one of the values of ${name}`);
  }
  for (const [where, row] of [["reported", reported], ...never.map((row, i) => [`never[${i}]`, row])]) {
    if (!object(row) || !Object.keys(row).length) throw new InputError(`${where} must name at least one factor`);
    for (const [name, value] of Object.entries(row)) if (!factors[name]?.includes(value)) throw new InputError(`${where}.${name}: ${value} is not a value of a listed factor`);
  }
  return { reported, factors, never, names };
}

export function scenarios(json) {
  const { reported, factors, never, names } = readSpec(json);
  const allowed = (row) => !never.some((rule) => Object.entries(rule).every(([name, value]) => row[name] === value));
  if (!allowed(reported)) throw new InputError("a never rule forbids the reported case, which did happen");
  const complete = (row) => {
    if (!allowed(row)) return undefined;
    const name = names.find((candidate) => !(candidate in row));
    if (!name) return row;
    for (const value of factors[name]) {
      const full = complete({ ...row, [name]: value });
      if (full) return full;
    }
    return undefined;
  };
  const pairKey = (a, x, b, y) => JSON.stringify([a, x, b, y]);
  const pairsOf = (row) => names.flatMap((a, i) => names.slice(i + 1).filter((b) => a in row && b in row).map((b) => pairKey(a, row[a], b, row[b])));
  const wanted = new Set();
  const impossible = [];
  names.forEach((a, i) => names.slice(i + 1).forEach((b) => {
    for (const x of factors[a]) for (const y of factors[b]) {
      if (complete({ [a]: x, [b]: y })) wanted.add(pairKey(a, x, b, y));
      else impossible.push({ [a]: x, [b]: y });
    }
  }));
  const total = wanted.size;
  const rows = [];
  const add = (why, values) => {
    const row = Object.fromEntries(names.map((name) => [name, values[name]]));
    rows.push({ why, values: row });
    for (const pair of pairsOf(row)) wanted.delete(pair);
  };
  add("reported", reported);
  for (const name of names) for (const value of factors[name]) {
    const row = { ...reported, [name]: value };
    if (value !== reported[name] && allowed(row)) add(`only ${name} changed`, row);
  }
  while (wanted.size) {
    const [a, x, b, y] = JSON.parse(wanted.values().next().value);
    let row = { [a]: x, [b]: y };
    for (const name of names) {
      if (name in row) continue;
      const gain = (value) => pairsOf({ ...row, [name]: value }).filter((pair) => wanted.has(pair)).length;
      const [best] = factors[name].filter((value) => complete({ ...row, [name]: value })).sort((p, q) => gain(q) - gain(p));
      row = { ...row, [name]: best };
    }
    add("pairs", row);
  }
  return { rows, pairs: total, impossible, combinations: names.reduce((product, name) => product * factors[name].length, 1) };
}

function main(argv) {
  const { values, positionals } = parseArgs({ args: argv, allowPositionals: true, options: { json: { type: "boolean" } } });
  if (positionals.length !== 1) throw new InputError(USAGE);
  const result = scenarios(JSON.parse(readFileSync(positionals[0], "utf8")));
  if (values.json) return console.log(JSON.stringify(result, null, 2));
  const names = Object.keys(result.rows[0].values);
  const cell = (text) => text.replaceAll("|", "\\|");
  console.log(`| # | why | ${names.map(cell).join(" | ")} |\n| --- | --- | ${names.map(() => "---").join(" | ")} |`);
  result.rows.forEach(({ why, values: row }, i) => console.log(`| ${i + 1} | ${cell(why)} | ${names.map((name) => cell(row[name])).join(" | ")} |`));
  console.log(`\n${result.rows.length} cases cover all ${result.pairs} allowed pairs; every combination would be ${result.combinations}.`);
  for (const pair of result.impossible) console.log(`never together: ${Object.entries(pair).map(([name, value]) => `${name}=${value}`).join(", ")}`);
}

if (import.meta.main) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    if (!(error instanceof InputError || error instanceof SyntaxError || error.code === "ENOENT" || String(error.code).startsWith("ERR_PARSE_ARGS"))) throw error;
    console.error(error.message);
    process.exitCode = 2;
  }
}
