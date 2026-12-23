import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const script = fileURLToPath(new URL("../scripts/harness.mjs", import.meta.url));
export const env = { ...process.env, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" };

export function repo(t, files = {}) {
  const root = mkdtempSync(join(tmpdir(), "max-build-harness-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args) => {
    const r = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: root, env, encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout.trim();
  };
  const put = (path, text) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  };
  const harness = (...args) => {
    const r = spawnSync(process.execPath, [script, ...args], { cwd: root, env, encoding: "utf8", timeout: 20_000 });
    assert.equal(r.error, undefined);
    return { code: r.status, out: r.stdout.trim().split("\n"), err: r.stderr.trim().split("\n").filter(Boolean) };
  };
  const commit = (message) => {
    git("add", "-A");
    git("commit", "-q", "-m", message);
  };
  git("init", "-q", "-b", "main");
  for (const [path, text] of Object.entries(files)) put(path, text);
  put("README.md", "# demo\n");
  commit("base");
  return { root, git, put, harness, commit, ship: () => harness("check").out.filter((line) => /^ship:|^ {2}first:/.test(line)) };
}
