import { spawnSync } from "node:child_process";
import { lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";

export class UsageError extends Error {}

const EMPTY_TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";
const plainPaths = () => {
  const n = Number(process.env.GIT_CONFIG_COUNT ?? 0);
  return { ...process.env, GIT_CONFIG_COUNT: String(n + 1), [`GIT_CONFIG_KEY_${n}`]: "core.quotePath", [`GIT_CONFIG_VALUE_${n}`]: "false" };
};
const flags = (config) => config ? ["--git-dir", config.gitDir, "--work-tree", config.workTree] : [];

export function gitConfig(values) {
  if ((values["git-dir"] === undefined) !== (values["work-tree"] === undefined)) throw new UsageError("pass --git-dir and --work-tree together");
  return values["git-dir"] ? { gitDir: values["git-dir"], workTree: values["work-tree"] } : null;
}

export function tryGit(config, args, cwd) {
  const r = spawnSync("git", [...flags(config), ...args], { cwd, env: plainPaths(), encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  return r.status === 0 ? r.stdout : null;
}

export function git(config, args, cwd) {
  const r = spawnSync("git", [...flags(config), ...args], { cwd, env: plainPaths(), encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  if (r.status !== 0) throw new UsageError(`git ${args[0]} failed: ${(r.stderr || "").trim().split("\n")[0]}`);
  return r.stdout;
}

export function hasRef(config, ref, cwd) {
  const r = spawnSync("git", [...flags(config), "rev-parse", "--verify", "-q", ref], { cwd, env: plainPaths(), encoding: "utf8" });
  if (r.status !== 0 && r.status !== 1) throw new UsageError(`git rev-parse failed: ${(r.stderr || "").trim().split("\n")[0]}`);
  return r.status === 0;
}

export function resolveBase(config, base, cwd) {
  if (tryGit(config, ["rev-parse", "--verify", "-q", base], cwd) !== null) return base;
  if (base !== "HEAD") throw new UsageError(`unknown base ${base}`);
  return EMPTY_TREE;
}

function untrackedText(full) {
  if (!lstatSync(full).isFile()) return null;
  const body = readFileSync(full);
  return body.includes(0) ? null : body.toString("utf8");
}

/** Lines added since base: up to the working tree and untracked files, or up to a saved state: a commit or "--cached". */
export function addedLines(config, root, base, saved) {
  const files = new Map();
  let lines = null;
  let next = 0;
  let removedLeft = 0;
  let addedLeft = 0;
  for (const line of git(config, ["diff", "--no-color", "--no-ext-diff", "--no-renames", "--src-prefix=a/", "--dst-prefix=b/", "-U0", ...(saved === "--cached" ? [saved] : []), resolveBase(config, base, root), ...(saved && saved !== "--cached" ? [saved] : []), "--"], root).split("\n")) {
    if (addedLeft && line.startsWith("+")) {
      lines?.push({ number: next++, text: line.slice(1) });
      addedLeft--;
    } else if (removedLeft && line.startsWith("-")) removedLeft--;
    else if (line.startsWith("+++ ")) {
      const path = line === "+++ /dev/null" ? null : line.slice(6).replace(/\t$/, "");
      if (path && !files.has(path)) files.set(path, []);
      lines = path ? files.get(path) : null;
    } else if (line.startsWith("@@")) {
      const [, removed = "1", start, added = "1"] = /^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line);
      [removedLeft, next, addedLeft] = [Number(removed), Number(start), Number(added)];
    }
  }
  if (saved) return files;
  for (const path of git(config, ["ls-files", "--others", "--exclude-standard", "-z"], root).split("\0").filter(Boolean)) {
    const text = untrackedText(join(root, path));
    if (text !== null) files.set(path, text.replace(/\n$/, "").split("\n").map((line, i) => ({ number: i + 1, text: line })));
  }
  return files;
}
