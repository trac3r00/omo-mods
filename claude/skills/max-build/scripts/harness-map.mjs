import { dirname } from "node:path/posix";
import { exportedNames, isCode, isTest, nearestTests } from "./harness-core.mjs";

const COMMON_NAME = /^(?:default|config|options|props|state|main|index|run|name|types?|result|handler|create|update|remove|render|parse|format)$/i;
const SKILL_PAGE = /(?:^|\/)(?:SKILL|MODE)\.md$|(?:^|\/)references\/[^/]+\.md$/;
const SHOWN = 5;
const RARE = 3;
const some = (items) => items.length > SHOWN ? `${items.slice(0, SHOWN).join(", ")} +${items.length - SHOWN}` : items.join(", ");

/** What a newcomer needs before changing a file: who depends on it, what it stands on, its neighbours and its tests. */
export function mapOf(path, graph, files) {
  const users = [...graph].filter(([, targets]) => targets.has(path)).map(([from]) => from);
  const folder = dirname(path);
  return {
    path, exists: files.has(path),
    exports: [...exportedNames(files.get(path) ?? "").names],
    usedBy: users.filter((file) => !isTest(file)),
    uses: [...graph.get(path) ?? []],
    beside: [...files.keys()].filter((file) => file !== path && isCode(file) && dirname(file) === folder),
    tests: nearestTests(graph, [path]).run,
  };
}

export function describeMap(map) {
  const row = (label, items) => items.length ? [`  ${label}: ${some(items)}`] : [];
  return [`${map.path}${map.exists ? "" : " (new)"}`, ...row("exports", map.exports), ...row("used by", map.usedBy), ...row("uses", map.uses), ...row("beside it", map.beside), ...row("tests", map.tests)].join("\n");
}

const callables = (text) => [...text.matchAll(/^export\s+(?:default\s+)?(?:async\s+)?(?:(?:function\s*\*?|(?:abstract\s+)?class)\s+([A-Za-z_$][\w$]*)|const\s+([A-Za-z_$][\w$]*)[^=\n]*=\s*(?:async\s*)?(?:\([^\n]*=>|\w+\s*=>|function\b))/gm)].map((match) => match[1] ?? match[2]);

/** New functions and classes whose name another source file already exports, unless one of the two files is built on the other. Types often share a plain name without sharing a job. */
export function repeatedExports(added, graph, files) {
  const owners = new Map();
  for (const [path, text] of files) {
    if (!isCode(path) || isTest(path)) continue;
    for (const name of callables(text)) owners.set(name, [...(owners.get(name) ?? []), path]);
  }
  return added.flatMap(({ path, names }) => names.filter((name) => name.length > 4 && !COMMON_NAME.test(name) && owners.get(name)?.includes(path)).flatMap((name) => {
    const others = (owners.get(name) ?? []).filter((other) => other !== path && !graph.get(path)?.has(other) && !graph.get(other)?.has(path));
    return others.length ? [{ path, name, others: others.slice(0, 3) }] : [];
  }));
}

const FILLER = new Set("the and for with that this from into when what which where there have has are was will can not but you your our its use used using make made get set new add file files code function feature want need should would could also just only more less than then them they all any each other some".split(" "));
const stem = (word) => word.replace(/ies$/, "y").replace(/(?<=(?:s|x|z|ch|sh))es$|(?<=\w{3}[^s])s$/, "").replace(/([bdgmnprt])\1(?:ing|ed)$/, "$1").replace(/(?<=\w{4})(?:ing|ed)$/, "");
const mentions = (text, word) => /^[\x20-\x7e]+$/.test(word) ? new RegExp(`(?<![a-z0-9])${word.replace(/[.+^${}()|[\]\\*?]/g, "\\$&")}(?![a-z0-9])`).test(text) : text.includes(word);
export function wordsOf(text) {
  const parts = text.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase().match(/[a-z][a-z0-9]{2,}/g) ?? [];
  return new Set(parts.filter((word) => !FILLER.has(word)).map(stem));
}

function pageOf(path, text) {
  const summary = SKILL_PAGE.test(path) ? /^description:\s*(.+)$/m.exec(text)?.[1] ?? /^# (.+)$/m.exec(text)?.[1] ?? "" : /^(?:\/\*\*([\s\S]*?)\*\/|(?:\/\/[^\n]*\n)+)/.exec(text)?.[0] ?? "";
  return [[wordsOf(path), 3], [wordsOf([...exportedNames(text).names].join(" ")), 2], [wordsOf(summary), 1]];
}

/** Files that already do part of what a request asks, best first. Rare words count more. One shared word is enough only when few files know it and it is in the path. */
export function existingWork(request, files, terms = []) {
  const asked = wordsOf(request);
  const lower = request.toLowerCase();
  const named = new Set(terms.filter((term) => term.path && [term.ko, term.en, ...term.said].some((word) => mentions(lower, word.toLowerCase()))).map((term) => term.path));
  const pages = [...files].filter(([path]) => (isCode(path) && !isTest(path)) || SKILL_PAGE.test(path)).map(([path, text]) => ({ path, fields: pageOf(path, text) }));
  const seen = new Map();
  for (const { fields } of pages) for (const word of new Set(fields.flatMap(([words]) => [...words]))) seen.set(word, (seen.get(word) ?? 0) + 1);
  const ranked = pages.flatMap(({ path, fields }) => {
    const matched = [...asked].filter((word) => fields.some(([words]) => words.has(word)));
    const byName = [...named].some((place) => path === place || path.startsWith(`${place}/`));
    const distinctive = matched.some((word) => fields[0][0].has(word) && seen.get(word) <= RARE);
    if (matched.length < 2 && !byName && !distinctive) return [];
    const score = matched.reduce((sum, word) => sum + Math.log(1 + pages.length / seen.get(word)) * Math.max(...fields.map(([words, weight]) => words.has(word) ? weight : 0)), byName ? 10 : 0);
    return [{ path, matched, score }];
  }).sort((a, b) => b.score - a.score || a.path.localeCompare(b.path));
  return ranked.filter((item) => item.score >= ranked[0].score / 2).slice(0, SHOWN).map(({ path, matched }) => ({ path, matched, exports: [...exportedNames(files.get(path)).names].slice(0, 4) }));
}
