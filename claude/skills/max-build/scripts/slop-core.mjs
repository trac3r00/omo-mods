import { readFileSync } from "node:fs";
import { extname, join } from "node:path";
import { ADVICE, structuralFindings } from "./slop-structural.mjs";

export const CONFIG_FILE = ".slop.json";
export const SKIPPED_PATH = new RegExp("(^|/)(node_modules|vendor|dist|build|\\.git)/|\\.(lock|min\\.js|snap)$|(^|/)package-lock\\.json$");
const SLASH = new Set([".js", ".mjs", ".cjs", ".jsx", ".ts", ".mts", ".cts", ".tsx", ".go", ".rs", ".java", ".kt", ".swift", ".c", ".h", ".cc", ".cpp", ".hpp", ".cs", ".scala", ".dart", ".php"]);
const REGEX_LITERALS = new Set([".js", ".mjs", ".cjs", ".jsx", ".ts", ".mts", ".cts", ".tsx"]);
const COMMENT_MARKERS = new Map([
  ...[...SLASH].map((e) => [e, "//"]),
  ...[".py", ".sh", ".bash", ".zsh", ".rb", ".pl", ".r"].map((e) => [e, "#"]),
  ...[".sql", ".lua", ".hs"].map((e) => [e, "--"]),
  ...[".html", ".vue", ".svelte", ".xml"].map((e) => [e, "<!--"]),
]);

export const FIX = {
  ...ADVICE,
  comment: "delete it. A workaround comment means fix the cause; a comment explaining our own code means rename, extract or type it so the code says it. Only license headers, public API docs, issue or RFC links and constraints of code we cannot change stay; for those add `slop-ok: <reason>` on the line",
  suppression: "fix what the rule reports. If the rule is wrong for the whole repo, change its config where everyone sees it",
  "test-skip": "run the test as written. Fix the product or the test; never skip or focus it to get green",
  "swallowed-error": "handle the specific error or let it propagate. An empty handler hides the state that caused it",
  placeholder: "finish it or take the stub out, and report the gap as UNKNOWN",
};

const RULES = [
  ["suppression", new RegExp("eslint-disable|@ts-(ignore|expect-error|nocheck)|biome-ignore|oxlint-disable|#\\s*noqa\\b|#\\s*type:\\s*ignore|#\\s*pyright:\\s*ignore|pylint:\\s*disable|#\\[allow\\(|//\\s*nolint|@SuppressWarnings|rubocop:disable|(istanbul|c8|v8) ignore")],
  ["test-skip", new RegExp("\\b(it|test|describe|suite|context)\\.(only|skip|todo)\\s*\\(|\\b(xit|xdescribe|xtest|fit|fdescribe)\\s*\\(|@pytest\\.mark\\.(skip|skipif|xfail)\\b|\\bpytest\\.skip\\(|\\bt\\.Skip(Now|f)?\\(|#\\[ignore\\]|@(Disabled|Ignore)\\b")],
  ["swallowed-error", new RegExp("\\bcatch\\s*(\\([^)]*\\))?\\s*\\{\\s*(/\\*.*?\\*/\\s*)?\\}|\\.catch\\(\\s*(\\(\\s*\\w*\\s*\\)|\\w+)\\s*=>\\s*(\\{\\s*\\}|undefined|null|void 0)\\s*\\)|\\bexcept\\b[^:]*:\\s*pass\\b")],
  ["placeholder", new RegExp("\\b(TODO|FIXME|XXX|HACK)\\b|throw new Error\\(\\s*[\"'`]([Nn]ot implemented|TODO|[Uu]nimplemented)|raise NotImplementedError|\\b(unimplemented|todo)!\\(|[Ll]orem ipsum")],
];

const KEEP_COMMENT = new RegExp("^#!|license|spdx|copyright|https?://|prettier-ignore|@ts-check|eslint-env|go:(build|generate|embed)|-\\*- coding|frozen_string_literal|^(given|when|then|when/then|and):?$", "i");
const ACCEPT = /slop-ok:\s*(\S.{9,})$/;
const REGEX_BEFORE = new Set(["", "=", "(", ",", ":", ";", "!", "&", "|", "?", "{", "}", "[", "+", "-", "*", "%", "<", ">", "~", "^"]);

function scan(line, marker, { regexLiterals, span }) {
  const literal = new Uint8Array(line.length);
  let quote = span?.quote ?? null;
  if (span) span.quote = null;
  let regex = false;
  let inClass = false;
  let previous = "";
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quote === "*/") {
      literal[i] = 1;
      if (line.startsWith("*/", i)) {
        quote = null;
        i++;
      }
      continue;
    }
    if (quote || regex) {
      literal[i] = 1;
      if (c === "\\") {
        literal[i + 1] = 1;
        i++;
      } else if (quote && c === quote) quote = null;
      else if (regex && inClass && c === "]") inClass = false;
      else if (regex && !inClass && c === "[") inClass = true;
      else if (regex && !inClass && c === "/") regex = false;
      continue;
    }
    if (marker && line.startsWith(marker, i)) return { literal, commentAt: i };
    if (span && line.startsWith("/*", i)) {
      quote = "*/";
      literal[i++] = 1;
    } else if (c === "\"" || c === "'" || c === "`") {
      quote = c;
      literal[i] = 1;
    } else if (regexLiterals && c === "/" && line[i + 1] !== "/" && line[i + 1] !== "*" && (REGEX_BEFORE.has(previous) || /\breturn\s*$/.test(line.slice(0, i)))) {
      regex = true;
      literal[i] = 1;
    }
    if (!/\s/.test(c)) previous = c;
  }
  if (span) span.quote = quote;
  return { literal, commentAt: -1 };
}

function commentText(line, marker, state, scanned) {
  const trimmed = line.trim();
  if (state.block) {
    if (trimmed.includes("*/")) state.block = false;
    return trimmed.replace(/^\*(?!\/)/, "").replace(/\*\/\s*$/, "").trim();
  }
  if (marker === "//") {
    if (trimmed.startsWith("/**") || trimmed.startsWith("///")) return null;
    if (trimmed.startsWith("/*")) {
      state.block = !trimmed.includes("*/");
      return trimmed.slice(2).replace(/\*\/\s*$/, "").trim();
    }
    if (trimmed.startsWith("*")) return null;
  }
  const at = scanned.commentAt;
  if (at < 0) return null;
  if (marker === "#" && line[at + 1] === "!" && at === 0) return "#!";
  if (marker === "//" && line[at - 1] === ":") return null;
  if (at > 0 && line.slice(0, at).trim() && !/\s$/.test(line.slice(0, at))) return null;
  return line.slice(at + marker.length).replace(/-->\s*$/, "").trim();
}

const OPEN_CATCH = new RegExp("(\\bcatch\\s*(\\([^)]*\\))?\\s*\\{|^\\s*except\\b[^:]*:)\\s*$");
const EMPTY_BODY = new RegExp("^\\s*(\\}|pass)\\s*$");

function goDocLines(lines) {
  const doc = new Set();
  let run = [];
  for (const line of lines) {
    if (run.length && line.number !== run.at(-1).number + 1) run = [];
    if (line.text.trim().startsWith("//")) {
      run.push(line);
      continue;
    }
    const name = run.length ? /^\/\/\s*(\w+)/.exec(run[0].text.trim())?.[1] : null;
    const declared = /^(?:func\s+(?:\([^)]*\)\s*)?|type\s+|var\s+|const\s+|package\s+)(\w+)/.exec(line.text.trim())?.[1];
    if (name && (name === declared || (name === "Package" && line.text.trim().startsWith("package ")))) for (const r of run) doc.add(r.number);
    run = [];
  }
  return doc;
}

const codeMatch = (pattern, text, scanned) => {
  const re = new RegExp(pattern.source, pattern.flags.includes("g") ? pattern.flags : `${pattern.flags}g`);
  for (const m of text.matchAll(re)) if (!scanned.literal[m.index]) return true;
  return false;
};

export function globToRegExp(glob) {
  let source = "";
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === "*" && glob[i + 1] === "*") {
      source += glob[i + 2] === "/" ? "(?:.*/)?" : ".*";
      i += glob[i + 2] === "/" ? 2 : 1;
    } else if (c === "*") source += "[^/]*";
    else if (c === "?") source += "[^/]";
    else source += c.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${source}$`);
}

export const EMPTY_PROJECT = Object.freeze({ ignore: [], off: new Set(), rules: [] });

export function parseProject(json, source = CONFIG_FILE) {
  const fail = (why) => {
    throw new Error(`${source}: ${why}`);
  };
  if (json === null || typeof json !== "object" || Array.isArray(json)) fail("must be an object with ignore, off and rules");
  const list = (key) => {
    const v = json[key] ?? [];
    if (!Array.isArray(v) || v.some((x) => typeof x !== "string")) fail(`${key} must be a list of strings`);
    return v;
  };
  const off = list("off");
  for (const kind of off) if (!(kind in FIX)) fail(`off names unknown kind ${kind}; known: ${Object.keys(FIX).join(", ")}`);
  if (!Array.isArray(json.rules ?? [])) fail("rules must be a list");
  const rules = (json.rules ?? []).map((rule, i) => {
    if (!rule || typeof rule.id !== "string" || typeof rule.pattern !== "string" || typeof rule.fix !== "string" || !rule.fix.trim()) fail(`rules[${i}] needs id, pattern and fix`);
    let pattern;
    try {
      pattern = new RegExp(rule.pattern, rule.flags ?? "");
    } catch (error) {
      fail(`rules[${i}] (${rule.id}) pattern: ${error.message}`);
    }
    const paths = (rule.paths ?? []).map(globToRegExp);
    return { id: rule.id, pattern, paths, fix: rule.fix };
  });
  return { ignore: list("ignore").map(globToRegExp), off: new Set(off), rules };
}

export function loadProject(root) {
  let text;
  try {
    text = readFileSync(join(root, CONFIG_FILE), "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return EMPTY_PROJECT;
    throw error;
  }
  let json;
  try {
    json = JSON.parse(text);
  } catch (error) {
    throw new Error(`${CONFIG_FILE}: ${error.message}`, { cause: error });
  }
  return parseProject(json);
}

export const ignored = (path, project = EMPTY_PROJECT) => SKIPPED_PATH.test(path) || project.ignore.some((g) => g.test(path));

export function findings(path, lines, project = EMPTY_PROJECT) {
  if (ignored(path, project)) return [];
  const ext = extname(path).toLowerCase();
  const marker = COMMENT_MARKERS.get(ext);
  const own = project.rules.filter((rule) => !rule.paths.length || rule.paths.some((g) => g.test(path)));
  if (!marker && !own.length) return [];
  const out = [];
  const state = { block: false };
  const goDoc = ext === ".go" ? goDocLines(lines) : new Set();
  const regexLiterals = REGEX_LITERALS.has(ext);
  let previous = 0;
  lines.forEach(({ number, text }, i) => {
    if (number !== previous + 1) state.block = false;
    previous = number;
    const scanned = scan(text, marker, { regexLiterals });
    const custom = own.find((rule) => codeMatch(rule.pattern, text, scanned));
    let kind = custom ? custom.id : null;
    let fix = custom?.fix;
    if (!kind && marker) {
      const ruled = RULES.find(([name, pattern]) => !project.off.has(name) && codeMatch(pattern, text, scanned));
      const next = lines[i + 1];
      const emptyHandler = !project.off.has("swallowed-error") && OPEN_CATCH.test(text) && next?.number === number + 1 && EMPTY_BODY.test(next.text);
      const comment = commentText(text, marker, state, scanned);
      if (ruled) kind = ruled[0];
      else if (emptyHandler) kind = "swallowed-error";
      else if (!project.off.has("comment") && comment !== null && comment !== "" && !KEEP_COMMENT.test(comment) && !goDoc.has(number)) kind = "comment";
      fix = FIX[kind];
    } else if (marker) commentText(text, marker, state, scanned);
    if (!kind) return;
    const accepted = ACCEPT.exec(text)?.[1]?.replace(/\s*(\*\/|-->)\s*$/, "");
    out.push({ path, number, kind, text, fix, accepted });
  });
  return out;
}

export function advisories(path, lines, project = EMPTY_PROJECT) {
  if (ignored(path, project) || !REGEX_LITERALS.has(extname(path).toLowerCase())) return [];
  return structuralFindings(lines, scan, { path, off: project.off });
}

export function addedLines(before, after) {
  const pool = new Map();
  for (const line of before.split("\n")) pool.set(line, (pool.get(line) ?? 0) + 1);
  const out = [];
  after.split("\n").forEach((text, i) => {
    const left = pool.get(text) ?? 0;
    if (left > 0) pool.set(text, left - 1);
    else out.push({ number: i + 1, text });
  });
  if (out.length && out.at(-1).text === "" && after.endsWith("\n")) out.pop();
  return out;
}

export const describe = (f) => `${f.path}:${f.number} ${f.kind}: ${f.text.trim().slice(0, 100)} -> ${f.fix}`;

// Rule ids: https://github.com/cursor/plugins/blob/21fd23b108e61ccfbc99f48a07a3168dbec8e052/pstack/skills/unslop/SKILL.md
export const PROSE = [
  ["unslop#13 dash", new RegExp("[\u2014\u2013]"), "use a period or a comma"],
  ["unslop#7 ai-vocabulary", new RegExp("\\b(additionally|crucial|delve|delves|delving|enhance|enhances|foster|fosters|landscape|pivotal|showcase|showcases|testament|underscore|underscores|vibrant)\\b", "i"), "use the plain word or cut it"],
  ["unslop#8 copula", new RegExp("\\b(serves as|stands as|boasts)\\b", "i"), "say is or has"],
  ["unslop#9 not-just", new RegExp("\\bnot (just|only)\\b[^.]*\\bbut\\b", "i"), "state the point"],
  ["unslop#20 chatbot", new RegExp("i hope this helps|let me know if|feel free to|great question|happy to help", "i"), "delete it"],
  ["unslop#23 filler", new RegExp("\\bin order to\\b|it is important to note|it's worth noting", "i"), "cut the filler"],
  ["unslop#31 plain-word", new RegExp("\\b(utilize|utilizes|utilizing|leverage|leverages|leveraging)\\b", "i"), "say use"],
];

export function proseFindings(text) {
  const out = [];
  let fenced = false;
  text.split("\n").forEach((raw, i) => {
    if (/^\s*(```|~~~)/.test(raw)) fenced = !fenced;
    if (fenced) return;
    const line = raw.replace(/`[^`]*`/g, "").replace(/https?:\/\/\S+/g, "");
    for (const [id, pattern, fix] of PROSE) {
      const m = pattern.exec(line);
      if (m) out.push({ number: i + 1, id, match: m[0], fix });
    }
  });
  return out;
}
