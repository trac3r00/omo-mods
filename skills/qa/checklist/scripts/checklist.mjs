#!/usr/bin/env node
// qa checklist ledger gate. Zero dependencies.
//   node checklist.mjs init <ledger.md> --title "<title>"
//   node checklist.mjs check <ledger.md> [--root <dir>] [--strict-ideal]
// Exit 0: every item checked with evidence that resolves, every gap closed. Exit 1: one line per failure.
// Exit 2: usage error. Ledger format: see ../SKILL.md, "The ledger".
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ID = String.raw`[A-Za-z][\w.-]*`;
const ITEM = new RegExp(String.raw`^- \[([ xX])\] (${ID}): (.*\S)\s*$`);
const GAP = new RegExp(String.raw`^- GAP (${ID}) -> (${ID}): (.*\S)\s*\| status: (\S.*?)\s*$`);
const EVIDENCE = /^\s{2,}evidence:(.*)$/;
const COMMAND = /^`[^`]+`\s*->\s*(\S.*)?$/;
const PLACEHOLDERS = ["<criterion>", "<difference>", "<`command` -> literal result line, or path[:line]>"];

export function skeleton(title) {
  return `# QA ledger: ${title}

## Ideal
<!-- One binary, observable property of the ideal result per line. Check it only with evidence:
     \`command\` -> its literal result line, or a path[:line] under the root. -->
- [ ] I1: <criterion>
  evidence: <\`command\` -> literal result line, or path[:line]>

## Gaps
<!-- One line per difference between the current state and an Ideal item.
     status: open | fixed | wontfix(<reason>) -->
- GAP G1 -> I1: <difference> | status: open
`;
}

// Blank out HTML comments and fenced blocks so examples are never parsed, keeping line numbers.
function visibleLines(text) {
  const lines = text.replace(/<!--[\s\S]*?-->/g, (m) => m.replace(/[^\n]/g, "")).split("\n");
  let fenced = false;
  return lines.map((line) => {
    if (/^\s*(```|~~~)/.test(line)) { fenced = !fenced; return ""; }
    return fenced ? "" : line;
  });
}

function checkEvidence(item, value, root, fail, line) {
  if (!value) return fail(line, `${item.id} has an empty evidence line`);
  if (value.startsWith("`") && (COMMAND.test(value) || !/^`[^`\s]+`$/.test(value))) {
    if (!COMMAND.exec(value)?.[1]) fail(line, `${item.id} command evidence needs \`command\` -> literal result line`);
    return;
  }
  const [, path, from, to] = /^(.+?)(?::(\d+)(?:-(\d+))?)?$/.exec(value.replace(/^`|`$/g, ""));
  const full = resolve(root, path);
  const rel = relative(root, full);
  if (isAbsolute(path) || rel.startsWith("..") || isAbsolute(rel)) return fail(line, `${item.id} evidence path leaves the root: ${path}`);
  if (!existsSync(full)) return fail(line, `${item.id} evidence path not found under root: ${path}`);
  const last = Number(to ?? from ?? 0);
  if (last) {
    const count = readFileSync(full, "utf8").replace(/\n$/, "").split("\n").length;
    if (last > count) fail(line, `${item.id} evidence line ${last} is past the end of ${path} (${count} lines)`);
  }
}

export function checkLedger(text, { root, strictIdeal = false }) {
  const failures = [];
  const fail = (line, message) => failures.push({ line, message });
  const items = [], gaps = [], seen = new Map();
  let section = "", current = null, hasIdeal = false;

  const claim = (id, line) => {
    if (seen.has(id)) fail(line, `duplicate ID ${id} (first at line ${seen.get(id)})`);
    else seen.set(id, line);
  };

  visibleLines(text).forEach((raw, index) => {
    const line = index + 1;
    const heading = /^#{1,6}\s+(.*?)\s*$/.exec(raw);
    if (heading) {
      section = heading[1];
      if (/^ideal$/i.test(section)) hasIdeal = true;
      current = null;
      return;
    }
    const evidence = EVIDENCE.exec(raw);
    if (evidence) {
      if (current === "malformed") return;
      if (!current) return fail(line, "evidence line outside an item");
      current.evidence.push({ value: evidence[1].trim(), line });
      return;
    }
    if (/^- \[/.test(raw)) {
      const m = ITEM.exec(raw);
      if (!m) { current = "malformed"; return fail(line, `malformed item line: ${raw.trim()}`); }
      current = { id: m[2], checked: m[1] !== " ", text: m[3], ideal: /^ideal$/i.test(section), line, evidence: [] };
      claim(current.id, line);
      items.push(current);
      return;
    }
    if (/^- GAP\b/.test(raw)) {
      current = null;
      const m = GAP.exec(raw);
      if (!m) return fail(line, `malformed gap line: ${raw.trim()}`);
      claim(m[1], line);
      gaps.push({ id: m[1], target: m[2], text: m[3], status: m[4], line });
      return;
    }
    if (raw.trim() && !/^\s/.test(raw)) current = null;
  });

  if (items.length === 0) fail(0, "no checklist items found");
  const byId = new Map(items.map((item) => [item.id, item]));

  for (const item of items) {
    if (PLACEHOLDERS.includes(item.text) || item.evidence.some((e) => PLACEHOLDERS.includes(e.value))) fail(item.line, `${item.id} still holds an init placeholder`);
    if (!item.checked) fail(item.line, `${item.id} is not checked`);
    else if (item.evidence.length === 0) fail(item.line, `${item.id} is checked but has no evidence`);
    else for (const e of item.evidence) checkEvidence(item, e.value, root, fail, e.line);
  }

  for (const gap of gaps) {
    if (PLACEHOLDERS.includes(gap.text)) fail(gap.line, `${gap.id} still holds an init placeholder`);
    if (!byId.has(gap.target)) fail(gap.line, `${gap.id} references unknown item ${gap.target}`);
    const wontfix = /^wontfix(?:\((.*)\))?$/.exec(gap.status);
    if (gap.status === "open") fail(gap.line, `${gap.id} is still open`);
    else if (wontfix && !wontfix[1]?.trim()) fail(gap.line, `${gap.id} wontfix needs a reason: wontfix(<reason>)`);
    else if (!wontfix && gap.status !== "fixed") fail(gap.line, `${gap.id} has unknown status "${gap.status}"`);
  }

  if (strictIdeal) {
    if (!hasIdeal) fail(0, 'no "## Ideal" section');
    else {
      for (const item of items) if (!item.ideal) fail(item.line, `${item.id} sits outside the Ideal section`);
      for (const gap of gaps) if (byId.has(gap.target) && !byId.get(gap.target).ideal) fail(gap.line, `${gap.id} targets ${gap.target}, which is not an Ideal item`);
      const ideal = items.filter((item) => item.ideal).length;
      const targets = new Set(gaps.map((gap) => gap.target)).size;
      if (ideal < targets) fail(0, `Ideal has ${ideal} item${ideal === 1 ? "" : "s"} but gaps target ${targets}`);
    }
  }

  return { failures: failures.sort((a, b) => a.line - b.line), items: items.length, gaps: gaps.length };
}

function main(argv) {
  const [command, file, ...rest] = argv;
  const option = (name) => { const i = rest.indexOf(name); return i >= 0 ? rest[i + 1] : undefined; };
  const usage = (message) => { process.stderr.write(`${message}\nusage: checklist.mjs init <ledger.md> --title "<title>" | check <ledger.md> [--root <dir>] [--strict-ideal]\n`); return 2; };
  if (!file) return usage("missing ledger path");

  if (command === "init") {
    const title = option("--title");
    if (!title?.trim()) return usage("init needs --title");
    if (existsSync(file)) return usage(`${file} already exists; refusing to overwrite`);
    mkdirSync(dirname(resolve(file)), { recursive: true });
    writeFileSync(file, skeleton(title.trim()));
    process.stdout.write(`wrote ${file}\n`);
    return 0;
  }
  if (command === "check") {
    if (!existsSync(file)) return usage(`${file} not found`);
    const root = resolve(option("--root") ?? process.cwd());
    const { failures, items, gaps } = checkLedger(readFileSync(file, "utf8"), { root, strictIdeal: rest.includes("--strict-ideal") });
    for (const f of failures) process.stdout.write(`${file}:${f.line}: ${f.message}\n`);
    if (failures.length) {
      process.stdout.write(`checklist failed: ${failures.length} problem${failures.length === 1 ? "" : "s"}\n`);
      return 1;
    }
    process.stdout.write(`checklist ok: ${items} items, ${gaps} gaps closed\n`);
    return 0;
  }
  return usage(`unknown command ${command ?? ""}`.trim());
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) process.exitCode = main(process.argv.slice(2));
