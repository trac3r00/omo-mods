import { existsSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { git, gitConfig, resolveBase, tryGit, UsageError } from "./git-diff.mjs";
import { CONFIG_FILE, EMPTY_HARNESS, heldRules, parseHarness } from "./harness-core.mjs";

const OPERATIONS = { MERGE_HEAD: "merge", "rebase-merge": "rebase", "rebase-apply": "rebase", CHERRY_PICK_HEAD: "cherry-pick", REVERT_HEAD: "revert" };

function checkout(values, cwd) {
  const named = gitConfig(values);
  if (named || tryGit(null, ["rev-parse", "--show-toplevel"], cwd) !== null) return named;
  for (let dir = resolve(cwd); ; dir = dirname(dir)) {
    const gitDir = join(dir, ".git");
    if (statSync(gitDir, { throwIfNoEntry: false })?.isDirectory()) return { gitDir, workTree: dir };
    if (dirname(dir) === dir) return null;
  }
}

export function repository(values, cwd = process.cwd()) {
  const config = checkout(values, cwd);
  const root = git(config, ["rev-parse", "--show-toplevel"], cwd).trim();
  const absolute = config && { gitDir: resolve(cwd, config.gitDir), workTree: resolve(cwd, config.workTree) };
  const remoteHead = tryGit(absolute, ["symbolic-ref", "--short", "-q", "refs/remotes/origin/HEAD"], root)?.trim();
  const refs = [remoteHead, "origin/main", "origin/master", "main", "master"].filter(Boolean);
  const trunkRef = refs.find((ref) => tryGit(absolute, ["rev-parse", "--verify", "-q", ref], root) !== null);
  const trunk = trunkRef?.replace(/^origin\//, "");
  const forked = trunkRef && tryGit(absolute, ["merge-base", trunkRef, values.at ?? "HEAD"], root)?.trim();
  const base = resolveBase(absolute, values.base ?? (forked || "HEAD"), root);
  const gitDir = resolve(root, git(absolute, ["rev-parse", "--absolute-git-dir"], root).trim());
  const operation = Object.entries(OPERATIONS).find(([file]) => existsSync(join(gitDir, file)))?.[1];
  return { config: absolute, root, trunk, trunkRef, base, operation };
}

/** What Git holds for the file: `HEAD:` is the last commit and `:` is the index. */
export function savedHarness(repo, at) {
  const listed = at === ":" ? ["ls-files", "--cached"] : ["ls-tree", "--name-only", at.slice(0, -1)];
  if (!git(repo.config, [...listed, "--", CONFIG_FILE], repo.root).trim()) return EMPTY_HARNESS;
  try {
    return parseHarness(JSON.parse(git(repo.config, ["show", `${at}${CONFIG_FILE}`], repo.root)));
  } catch (error) {
    const message = error.message.startsWith(CONFIG_FILE) ? error.message : `${CONFIG_FILE}: ${error.message}`;
    throw error instanceof UsageError ? new UsageError(message) : new Error(message);
  }
}

export function baseHarness(repo) {
  try {
    return savedHarness(repo, `${repo.base}:`);
  } catch (error) {
    if (error instanceof UsageError) throw error;
    return { ...EMPTY_HARNESS, note: `the base ${CONFIG_FILE} could not be read: ${error.message}` };
  }
}

/** The direction this branch started from; empty outside Git or when the base has none. */
export function baseHarnessAt(folder) {
  try {
    return baseHarness(repository({}, folder));
  } catch (error) {
    if (error instanceof UsageError) return EMPTY_HARNESS;
    throw error;
  }
}

export const withBaseRules = (now, before) => ({ ...now, present: now.present || before.present, ...heldRules(now, before), note: before.note });
