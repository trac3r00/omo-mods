#!/usr/bin/env node
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { join, resolve } from "node:path";
import { stripVTControlCharacters, parseArgs } from "node:util";
import { fileURLToPath } from "node:url";

const USAGE = `usage: known-bugs.mjs [--project <dir>] [--base <url>] [package ...]
Looks up open reports in the TLA-ts bug index for the named npm packages, or for the direct
dependencies in <dir>/package.json (default: the current folder). Package names are not
sent, but only reports that may match are opened, so the site can tell which projects were of interest.
exit 0 looked up, 2 bad input or the index could not be read`;
const INDEX = "https://www.tla-ts.com";
const AT_ONCE = 6;

class InputError extends Error {}

const plain = (text) => text.toLowerCase().replace(/[^a-z0-9]/g, "");
const spellings = (text) => [plain(text), plain(text.replace(/\.?js$/i, ""))].filter(Boolean);

const sameName = (name, project) => {
  const wanted = new Set(name.replace(/^@/, "").split("/").concat(name).flatMap(spellings));
  return spellings(project).some((spelling) => wanted.has(spelling));
};

export function mayMatch(name, project) {
  if (sameName(name, project)) return true;
  const words = new Set(project.toLowerCase().split(/[^a-z0-9]+/));
  return name.toLowerCase().split(/[^a-z0-9]+/).some((part) => part.length > 2 && words.has(part));
}

export function reportedPackages(report) {
  const found = new Map();
  for (const [, name, version] of report.matchAll(/npmjs\.com\/package\/((?:@[\w.-]+\/)?[\w-]+(?:\.[\w-]+)*)(?:\/v\/([\w+-]+(?:\.[\w+-]+)*))?/g)) {
    if (version || !found.has(name)) found.set(name, version);
  }
  return found;
}

function dependencies(dir) {
  const file = join(dir, "package.json");
  if (!existsSync(file)) throw new InputError(`no package.json in ${dir}; name the packages instead\n${USAGE}`);
  const { dependencies: used = {}, devDependencies: dev = {}, optionalDependencies: optional = {}, peerDependencies: peer = {} } = JSON.parse(readFileSync(file, "utf8"));
  return [...new Set([...Object.keys(used), ...Object.keys(optional), ...Object.keys(peer), ...Object.keys(dev)])];
}

function installedVersion(dir, name) {
  const file = join(dir, "node_modules", name, "package.json");
  return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")).version : undefined;
}

async function download(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(20_000) });
  if (!response.ok) throw new Error(`${url} returned ${response.status}`);
  return response.text();
}

export async function lookUp(names, { base = INDEX } = {}) {
  const bugs = JSON.parse(await download(`${base}/bugs.json`));
  if (!Array.isArray(bugs) || !bugs.length || bugs.some((bug) => typeof bug?.slug !== "string" || typeof bug.project !== "string")) {
    throw new Error(`${base}/bugs.json no longer lists bugs by slug and project; read ${INDEX}/bugs.md`);
  }
  const queue = bugs.map((bug) => ({ bug, names: names.filter((name) => mayMatch(name, bug.project)) })).filter((item) => item.names.length);
  const found = [];
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    for (let item = queue.shift(); item; item = queue.shift()) {
      const { bug } = item;
      const packages = reportedPackages(await download(`${base}/bugs/${encodeURIComponent(bug.slug)}.json`));
      for (const name of item.names) {
        if (packages.size ? !packages.has(name) : !sameName(name, bug.project)) continue;
        found.push({ name, slug: bug.slug, title: bug.title, file: bug.file, reported: packages.get(name), confirmed: packages.has(name) });
      }
    }
  }));
  return { total: bugs.length, found: found.sort((a, b) => a.name.localeCompare(b.name) || a.slug.localeCompare(b.slug)) };
}

async function main() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { project: { type: "string" }, base: { type: "string" }, help: { type: "boolean", short: "h" } } });
  if (values.help) return console.log(USAGE);
  const dir = resolve(values.project ?? ".");
  const names = positionals.length ? [...new Set(positionals)] : dependencies(dir);
  if (!names.length) throw new InputError(`${dir}/package.json lists no dependencies`);
  const { total, found } = await lookUp(names, { base: values.base });
  const line = (text) => stripVTControlCharacters(String(text)).replace(/\s+/g, " ").trim();
  for (const bug of found) {
    const installed = installedVersion(dir, bug.name);
    const versions = [installed && `installed ${installed}`, bug.reported && `reported on ${bug.reported}`, !bug.confirmed && "matched by project name only"].filter(Boolean).join(", ");
    console.log(line(`${bug.name}${versions ? ` (${versions})` : ""}: ${bug.title}`));
    console.log(line(`  ${bug.file}  ${INDEX}/bugs/${encodeURIComponent(bug.slug)}`));
  }
  console.log(`${found.length} open reports for ${new Set(found.map((bug) => bug.name)).size} of ${names.length} packages; the index holds ${total}. No report does not mean no bug.`);
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    await main();
  } catch (error) {
    console.error(error instanceof InputError ? error.message : `known-bugs: ${error.message}`);
    process.exitCode = 2;
  }
}
