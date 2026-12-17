import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("../scripts/slop.mjs", import.meta.url));
const env = { ...process.env, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" };

function workspace(t) {
  const root = mkdtempSync(join(tmpdir(), "max-build-slop-"));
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
  const slop = (...args) => {
    const r = spawnSync(process.execPath, [script, ...args], { cwd: root, env, encoding: "utf8", timeout: 10000 });
    assert.equal(r.error, undefined);
    return { code: r.status, out: r.stdout.trim(), err: r.stderr.trim().split("\n").filter(Boolean) };
  };
  return { root, git, put, slop };
}

function committed(t, files) {
  const w = workspace(t);
  w.git("init", "-q", "-b", "main");
  for (const [path, text] of Object.entries(files)) w.put(path, text);
  w.git("add", ".");
  w.git("commit", "-q", "-m", "base");
  return w;
}

const kinds = (err) => err.map((line) => line.split(" -> ")[0].replace(/:\s.*$/, ""));

test("each added slop line is reported with its place and kind, and the fix it needs", (t) => {
  const w = committed(t, { "src/a.ts": "export const a = 1;\n", "app.py": "x = 1\n" });
  w.put("src/a.ts", [
    "export const a = 1;",
    "// loop over the users to find the admins",
    "// eslint-disable-next-line no-console",
    "it.only(\"runs\", () => {});",
    "try { run(); } catch {}",
    "load().catch(() => {});",
    "// TODO wire the real client",
    "const b = 2; // keeps b in sync with a",
    "/* first normalise the ids",
    " * then sort them */",
    "",
  ].join("\n"));
  w.put("app.py", "x = 1\ntry:\n    go()\nexcept ValueError: pass\n# type: ignore\n");
  const r = w.slop("check");
  assert.equal(r.code, 1);
  assert.deepEqual(kinds(r.err), [
    "app.py:4 swallowed-error",
    "app.py:5 suppression",
    "src/a.ts:2 comment",
    "src/a.ts:3 suppression",
    "src/a.ts:4 test-skip",
    "src/a.ts:5 swallowed-error",
    "src/a.ts:6 swallowed-error",
    "src/a.ts:7 placeholder",
    "src/a.ts:8 comment",
    "src/a.ts:9 comment",
    "src/a.ts:10 comment",
  ]);
  assert.match(r.err.find((l) => l.startsWith("src/a.ts:2 ")), /-> delete it\. A workaround comment means fix the cause/);
  assert.equal(r.out, "slop: 11 findings in 13 added lines");
});

test("handlers left empty across lines are caught, Go doc comments are kept, and a block comment ends with its hunk", (t) => {
  const w = committed(t, { "blk.js": "const a = 1;\n */\nconst b = 2;\nconst c = 3;\n" });
  w.put("blk.js", "const a = 1;\n/* opened in this change\n */\nconst b = 2;\nconst c = 4;\n");
  w.put("h.ts", "try {\n  run();\n} catch (e) {\n}\ntry { a(); } catch (e) { /* ignore */ }\ntry { b(); } catch (e) {\n  report(e);\n}\n");
  w.put("h.py", "try:\n    go()\nexcept Exception:\n    pass\n");
  w.put("user.go", "// Package user holds users.\npackage user\n\n// Name returns the display name.\n// It never returns an empty string.\nfunc (u User) Name() string { return u.n }\n\n// Loop over the users.\nfor _, u := range users {}\n");
  assert.deepEqual(kinds(w.slop("check").err), ["blk.js:2 comment", "h.py:3 swallowed-error", "h.ts:3 swallowed-error", "h.ts:5 swallowed-error", "user.go:8 comment"]);
});

test("kept comments, string contents, prose files and lines that already existed pass", (t) => {
  const w = committed(t, {
    "src/old.js": "// this narrating comment predates the change\nexport const old = 1;\n",
    "src/doc.ts": "/**\n * Old line.\n */\nexport const d = 1;\n",
  });
  w.put("src/old.js", "// this narrating comment predates the change\nexport const old = 2;\n");
  w.put("src/doc.ts", "/**\n * Old line.\n * Returns d.\n */\nexport const d = 1;\n");
  w.put("src/prompt.ts", "export const p = `\nTrack multistep work in todo.\n`;\n");
  w.put("src/new.ts", [
    "// SPDX-License-Identifier: MIT",
    "// Safari drops the event: https://bugs.webkit.org/show_bug.cgi?id=1",
    "/**",
    " * Returns the user's display name.",
    " */",
    "export const fixture = \"it.only( // TODO eslint-disable\";",
    "const url = \"http://example.test\";",
    "",
  ].join("\n"));
  w.put("docs/guide.md", "// eslint-disable is banned here, TODO and it.only( too\n");
  w.put("ci.yml", "# runs on push\n");
  assert.deepEqual(w.slop("check"), { code: 0, out: "slop ok: 14 added lines, 0 accepted", err: [] });
});

test("--base reaches committed lines, --path narrows, --accept needs a reason and is reported", (t) => {
  const w = committed(t, { "a.js": "const a = 1;\n" });
  const base = w.git("rev-parse", "HEAD");
  w.put("a.js", "const a = 1;\n// set a to one\n");
  w.put("lib/b.js", "// helper for b\n");
  w.git("add", ".");
  w.git("commit", "-q", "-m", "change");
  assert.equal(w.slop("check").code, 0);
  assert.deepEqual(kinds(w.slop("check", "--base", base).err), ["a.js:2 comment", "lib/b.js:1 comment"]);
  assert.deepEqual(kinds(w.slop("check", "--base", base, "--path", "lib/**").err), ["lib/b.js:1 comment"]);
  const accepted = w.slop("check", "--base", base, "--accept", "a.js:2 vendor protocol requires it", "--accept", "lib/b.js:1 public API doc");
  assert.deepEqual(accepted, { code: 0, out: "accepted a.js:2 comment: vendor protocol requires it\naccepted lib/b.js:1 comment: public API doc\nslop ok: 2 added lines, 2 accepted", err: [] });
  assert.equal(w.slop("check", "--base", base, "--accept", "a.js:2").code, 2);
});

test("a project's .slop.json adds its own rules, ignores paths and turns kinds off; a bad file exits 2", (t) => {
  const w = committed(t, { "x.txt": "x\n" });
  w.put(".slop.json", JSON.stringify({
    ignore: ["fixtures/**"],
    off: ["placeholder"],
    rules: [{ id: "no-use-effect", pattern: "\\buseEffect\\(", paths: ["src/**"], fix: "derive the value during render or use useQuery" }],
  }));
  w.put("src/view.tsx", "useEffect(() => load(), []);\nconst label = \"useEffect(\";\n// TODO later\n");
  w.put("lib/ok.ts", "useEffect(() => load(), []);\n");
  w.put("src/block.ts", "/* useEffect( was here\n   and this line still narrates */\n");
  w.put("fixtures/bad.ts", "// narrating\n");
  const r = w.slop("check");
  assert.deepEqual(kinds(r.err), ["src/block.ts:1 no-use-effect", "src/block.ts:2 comment", "src/view.tsx:1 no-use-effect", "src/view.tsx:3 comment"]);
  assert.match(r.err[2], /-> derive the value during render or use useQuery$/);
  w.put(".slop.json", JSON.stringify({ off: ["nonsense"] }));
  assert.equal(w.slop("check").code, 2);
  w.put(".slop.json", "{ not json");
  assert.equal(w.slop("check").code, 2);
});

test("regex literals are code, and slop-ok with a reason accepts a line in place", (t) => {
  const w = committed(t, { "x.txt": "x\n" });
  w.put("g.ts", [
    "const SUPPRESSION = /eslint-disable|@ts-ignore/;",
    "const clean = text.replace(/\\/\\/ TODO/g, \"\");",
    "const slash = /[/]eslint-disable/;",
    "const half = total / 2; // halve it",
    "// Safari fires blur twice slop-ok: WebKit bug 1234 forces the second listener",
    "// eslint-disable-next-line no-console slop-ok: short",
    "",
  ].join("\n"));
  const r = w.slop("check");
  assert.deepEqual(kinds(r.err), ["g.ts:4 comment", "g.ts:6 suppression"]);
  assert.equal(r.out.split("\n")[0], "accepted g.ts:5 comment: WebKit bug 1234 forces the second listener");
});

test("untracked files count as added and setup errors exit 2", (t) => {
  const w = committed(t, { "a.js": "1;\n" });
  w.put("fresh.py", "def f():\n    raise NotImplementedError\n");
  assert.deepEqual(kinds(w.slop("check").err), ["fresh.py:2 placeholder"]);
  assert.equal(w.slop("check", "--base", "no-such-ref").code, 2);
  assert.equal(w.slop("bogus").code, 2);
  const bare = workspace(t);
  assert.equal(bare.slop("check").code, 2);
});

test("prose mode flags unslop tells outside code and passes a plain Korean report", (t) => {
  const w = workspace(t);
  w.put("report.md", "Result \u2014 it works.\nWe delve into the cache.\nI hope this helps!\nThis serves as the entry point.\n");
  w.put("clean.md", "결과: 검색이 0.4초에서 0.1초로 줄었다.\n`a \u2014 b` 는 코드다.\n```\nlog \u2014 raw\n```\n확인: bun test 12 pass.\n");
  const r = w.slop("prose", "report.md", "clean.md");
  assert.equal(r.code, 1);
  assert.deepEqual(r.err.map((l) => l.split(" ").slice(0, 2).join(" ")), [
    "report.md:1 unslop#13",
    "report.md:2 unslop#7",
    "report.md:3 unslop#20",
    "report.md:4 unslop#8",
  ]);
  assert.deepEqual(w.slop("prose", "clean.md"), { code: 0, out: "slop ok: 1 files", err: [] });
  assert.equal(w.slop("prose", "missing.md").code, 2);
  assert.equal(w.slop("prose").code, 2);
});
