#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { extname, join } from "node:path";
import { parseArgs } from "node:util";

class UsageError extends Error {}

const EMPTY_TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";
const SKIPPED_PATH = new RegExp("(^|/)(node_modules|vendor|dist|build|\\.git)/|\\.(lock|min\\.js|snap)$|(^|/)package-lock\\.json$");
const COMMENT_MARKERS = new Map([
  ...[".js", ".mjs", ".cjs", ".jsx", ".ts", ".mts", ".cts", ".tsx", ".go", ".rs", ".java", ".kt", ".swift", ".c", ".h", ".cc", ".cpp", ".hpp", ".cs", ".scala", ".dart", ".php"].map((e) => [e, "//"]),
  ...[".py", ".sh", ".bash", ".zsh", ".rb", ".pl", ".r"].map((e) => [e, "#"]),
  ...[".sql", ".lua", ".hs"].map((e) => [e, "--"]),
  ...[".html", ".vue", ".svelte", ".xml"].map((e) => [e, "<!--"]),
]);

const FIX = {
  comment: "delete it. A workaround comment means fix the cause; a comment explaining our own code means rename, extract or type it so the code says it. Only license headers, public API docs, issue or RFC links and constraints of code we cannot change stay (pass --accept with the reason)",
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

function insideString(line, index) {
  for (const quote of ["\"", "'", "`"]) {
    let count = 0;
    for (let i = 0; i < index; i++) if (line[i] === quote && line[i - 1] !== "\\") count++;
    if (count % 2 === 1) return true;
  }
  return false;
}

function commentText(line, marker, state) {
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
  const at = line.indexOf(marker);
  if (at < 0 || insideString(line, at)) return null;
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

function findings(path, lines) {
  const ext = extname(path).toLowerCase();
  const marker = COMMENT_MARKERS.get(ext);
  if (!marker) return [];
  const out = [];
  const state = { block: false };
  const goDoc = ext === ".go" ? goDocLines(lines) : new Set();
  let previous = 0;
  lines.forEach(({ number, text }, i) => {
    if (number !== previous + 1) state.block = false;
    previous = number;
    const ruled = RULES.find(([, pattern]) => {
      const match = pattern.exec(text);
      return match && !insideString(text, match.index);
    });
    const next = lines[i + 1];
    const emptyHandler = OPEN_CATCH.test(text) && next?.number === number + 1 && EMPTY_BODY.test(next.text);
    const comment = commentText(text, marker, state);
    if (ruled) out.push({ path, number, kind: ruled[0], text });
    else if (emptyHandler) out.push({ path, number, kind: "swallowed-error", text });
    else if (comment !== null && comment !== "" && !KEEP_COMMENT.test(comment) && !goDoc.has(number)) out.push({ path, number, kind: "comment", text });
  });
  return out;
}

function git(config, args) {
  const flags = config ? ["--git-dir", config.gitDir, "--work-tree", config.workTree] : [];
  const r = spawnSync("git", [...flags, ...args], { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  if (r.status !== 0) throw new UsageError(`git ${args[0]} failed: ${(r.stderr || "").trim().split("\n")[0]}`);
  return r.stdout;
}

function addedLines(config, base) {
  const root = git(config, ["rev-parse", "--show-toplevel"]).trim();
  const hasHead = spawnSync("git", [...(config ? ["--git-dir", config.gitDir, "--work-tree", config.workTree] : []), "rev-parse", "--verify", "-q", base], { encoding: "utf8" }).status === 0;
  if (!hasHead && base !== "HEAD") throw new UsageError(`unknown base ${base}`);
  const files = new Map();
  let path = null;
  let next = 0;
  for (const line of git(config, ["diff", "--no-color", "--no-ext-diff", "--no-renames", "-U0", hasHead ? base : EMPTY_TREE, "--"]).split("\n")) {
    if (line.startsWith("+++ ")) {
      path = line === "+++ /dev/null" ? null : line.slice(6);
      if (path && !files.has(path)) files.set(path, []);
    } else if (line.startsWith("@@")) {
      next = Number(/\+(\d+)/.exec(line)[1]);
    } else if (path && line.startsWith("+")) {
      files.get(path).push({ number: next++, text: line.slice(1) });
    }
  }
  for (const untracked of git(config, ["ls-files", "--others", "--exclude-standard", "-z"]).split("\0").filter(Boolean)) {
    const body = readFileSync(join(root, untracked));
    if (body.includes(0)) continue;
    files.set(untracked, body.toString("utf8").replace(/\n$/, "").split("\n").map((text, i) => ({ number: i + 1, text })));
  }
  return files;
}

function globToRegExp(glob) {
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

function check(values) {
  if ((values["git-dir"] === undefined) !== (values["work-tree"] === undefined)) throw new UsageError("pass --git-dir and --work-tree together");
  const config = values["git-dir"] ? { gitDir: values["git-dir"], workTree: values["work-tree"] } : null;
  const accepted = new Map();
  for (const entry of values.accept ?? []) {
    const m = /^(.+):(\d+)\s+(\S.*)$/.exec(entry);
    if (!m) throw new UsageError(`--accept needs "path:line reason", got: ${entry}`);
    accepted.set(`${m[1]}:${m[2]}`, m[3]);
  }
  const globs = (values.path ?? []).map(globToRegExp);
  let added = 0;
  const all = [];
  for (const [path, lines] of addedLines(config, values.base ?? "HEAD")) {
    if (SKIPPED_PATH.test(path) || (globs.length && !globs.some((g) => g.test(path)))) continue;
    added += lines.length;
    all.push(...findings(path, lines));
  }
  const open = [];
  for (const f of all) {
    const reason = accepted.get(`${f.path}:${f.number}`);
    if (reason) console.log(`accepted ${f.path}:${f.number} ${f.kind}: ${reason}`);
    else open.push(f);
  }
  for (const f of open) console.error(`${f.path}:${f.number} ${f.kind}: ${f.text.trim().slice(0, 100)} -> ${FIX[f.kind]}`);
  console.log(open.length ? `slop: ${open.length} findings in ${added} added lines` : `slop ok: ${added} added lines, ${all.length - open.length} accepted`);
  return open.length ? 1 : 0;
}

// Rule ids: https://github.com/cursor/plugins/blob/21fd23b108e61ccfbc99f48a07a3168dbec8e052/pstack/skills/unslop/SKILL.md
const PROSE = [
  ["unslop#13 dash", new RegExp("[\u2014\u2013]"), "use a period or a comma"],
  ["unslop#7 ai-vocabulary", new RegExp("\\b(additionally|crucial|delve|delves|delving|enhance|enhances|foster|fosters|landscape|pivotal|showcase|showcases|testament|underscore|underscores|vibrant)\\b", "i"), "use the plain word or cut it"],
  ["unslop#8 copula", new RegExp("\\b(serves as|stands as|boasts)\\b", "i"), "say is or has"],
  ["unslop#9 not-just", new RegExp("\\bnot (just|only)\\b[^.]*\\bbut\\b", "i"), "state the point"],
  ["unslop#20 chatbot", new RegExp("i hope this helps|let me know if|feel free to|great question|happy to help", "i"), "delete it"],
  ["unslop#23 filler", new RegExp("\\bin order to\\b|it is important to note|it's worth noting", "i"), "cut the filler"],
  ["unslop#31 plain-word", new RegExp("\\b(utilize|utilizes|utilizing|leverage|leverages|leveraging)\\b", "i"), "say use"],
];

function prose(files) {
  if (!files.length) throw new UsageError("prose needs at least one file");
  let count = 0;
  for (const file of files) {
    let text;
    try {
      text = readFileSync(file, "utf8");
    } catch (error) {
      throw new UsageError(`cannot read ${file}: ${error.code}`);
    }
    let fenced = false;
    text.split("\n").forEach((raw, i) => {
      if (/^\s*(```|~~~)/.test(raw)) fenced = !fenced;
      if (fenced) return;
      const line = raw.replace(/`[^`]*`/g, "").replace(/https?:\/\/\S+/g, "");
      for (const [id, pattern, fix] of PROSE) {
        const m = pattern.exec(line);
        if (m) {
          count++;
          console.error(`${file}:${i + 1} ${id}: "${m[0]}" -> ${fix}`);
        }
      }
    });
  }
  console.log(count ? `slop: ${count} prose findings` : `slop ok: ${files.length} files`);
  return count ? 1 : 0;
}

function main(argv) {
  const [command, ...rest] = argv;
  if (command === "check") {
    const { values } = parseArgs({ args: rest, options: { base: { type: "string" }, path: { type: "string", multiple: true }, accept: { type: "string", multiple: true }, "git-dir": { type: "string" }, "work-tree": { type: "string" } } });
    return check(values);
  }
  if (command === "prose") return prose(parseArgs({ args: rest, allowPositionals: true }).positionals);
  throw new UsageError("usage: slop.mjs check [--base REF] [--path GLOB]... [--accept \"path:line reason\"]... [--git-dir D --work-tree W] | slop.mjs prose FILE...\nexit 0 clean, 1 findings (one per stderr line), 2 usage or setup error");
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (error) {
  if (!(error instanceof UsageError) && error?.code !== "ERR_PARSE_ARGS_UNKNOWN_OPTION") throw error;
  console.error(error.message);
  process.exitCode = 2;
}
