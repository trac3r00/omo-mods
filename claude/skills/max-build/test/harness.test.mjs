import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { rmSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { env, repo } from "./harness-project.mjs";

const rule = (extra) => JSON.stringify({ goals: ["stay small"], rules: [{ id: "no-orm", level: "block", paths: ["src/**"], pattern: "\\bprisma\\b", why: "SQL stays visible.", instead: "write the query", ...extra }] });

test("one unit moves from nothing to commit, then PR, and trunk asks for a branch first", (t) => {
  const r = repo(t, { "src/a.js": "export const a = 1;\n", "src/a.test.js": 'import { a } from "./a.js";\nconsole.log(a);\n' });
  assert.match(r.ship()[0], /^ship: nothing /);
  r.put("src/a.js", "export const a = 2;\n");
  assert.deepEqual(r.ship(), ["ship: commit (the uncommitted changes form one unit)", "  first: create a branch: you are on main"]);
  r.git("switch", "-q", "-c", "feat/a");
  assert.deepEqual(r.ship(), ["ship: commit (the uncommitted changes form one unit)"]);
  r.commit("feat: a");
  assert.deepEqual(r.ship(), ["ship: open-pr (1 commit, 2 changed lines, clean tree)"]);
});

test("unrelated folders are split into commits, a file and its test are not", (t) => {
  const r = repo(t, { "src/pay/a.js": "export const a = 1;\n", "src/mail/b.js": "export const b = 1;\n", "test/a.test.js": 'import { a } from "../src/pay/a.js";\nconsole.log(a);\n' });
  r.git("switch", "-q", "-c", "work");
  r.put("src/pay/a.js", "export const a = 2;\n");
  r.put("test/a.test.js", 'import { a } from "../src/pay/a.js";\nconsole.log(a + 1);\n');
  assert.match(r.ship()[0], /^ship: commit /);
  r.put("src/mail/b.js", "export const b = 2;\n");
  r.put("docs/notes.md", "both\n");
  const { out } = r.harness("check");
  assert.ok(out.includes("commit 1: src/mail/b.js"), out.join("\n"));
  assert.ok(out.includes("commit 2: src/pay/a.js test/a.test.js"), out.join("\n"));
  assert.ok(out.includes("place with the commit they describe: docs/notes.md"), out.join("\n"));
  assert.match(out.find((line) => line.startsWith("ship:")), /^ship: split-commits \(2 unrelated code groups/);
});

test("a reviewable size limit splits several commits but only asks one large commit to explain itself", (t) => {
  const r = repo(t, { ".harness.json": JSON.stringify({ ship: { maxLines: 5 } }) });
  r.git("switch", "-q", "-c", "work");
  r.put("src/a.js", Array.from({ length: 8 }, (_, i) => `export const a${i} = ${i};`).join("\n"));
  r.commit("feat: a");
  assert.match(r.ship()[0], /^ship: open-pr .*one commit exceeds the 5-line review limit/);
  r.put("src/b.js", "export const b = 1;\n");
  r.commit("feat: b");
  assert.match(r.ship()[0], /^ship: split-pr \(9 changed lines exceed the 5-line review limit\)/);
});

test("a branch behind trunk syncs first, and a merge in progress outranks everything", (t) => {
  const r = repo(t, { "src/a.js": "export const a = 1;\n" });
  r.git("switch", "-q", "-c", "work");
  r.put("src/a.js", "export const a = 2;\n");
  r.commit("feat: ours");
  r.git("switch", "-q", "main");
  r.put("src/a.js", "export const a = 3;\n");
  r.commit("feat: theirs");
  r.git("switch", "-q", "work");
  assert.ok(r.ship().includes("  first: sync with main: 1 commit behind"));
  assert.equal(spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "merge", "main"], { cwd: r.root, env }).status, 1);
  assert.deepEqual(r.ship(), ["ship: resolve (Git is in the middle of another operation)", "  first: finish or abort the merge in progress"]);
});

test("a block rule fails the change and the verdict; advice and other paths do not", (t) => {
  const r = repo(t, { ".harness.json": rule() });
  r.put("docs/a.js", "prisma.user();\n");
  assert.equal(r.harness("direction").code, 0);
  r.put("src/db.js", "export const q = prisma.user();\n");
  const direct = r.harness("direction");
  assert.equal(direct.code, 1);
  assert.deepEqual(direct.err, ["block src/db.js:1 no-orm: export const q = prisma.user(); -> SQL stays visible. Instead: write the query"]);
  assert.match(r.ship()[0], /^ship: fix-first /);
  const soft = repo(t, { ".harness.json": rule({ level: "warn" }) });
  soft.put("src/db.js", "export const q = prisma.user();\n");
  const advisory = soft.harness("direction");
  assert.equal(advisory.code, 0);
  assert.match(advisory.out[0], /^warn src\/db\.js:1 no-orm:/);
});

test("lines that were already there are not blamed on this change", (t) => {
  const r = repo(t, { "src/db.js": "export const q = prisma.user();\n", ".harness.json": rule() });
  r.put("src/db.js", "export const q = prisma.user();\nexport const n = 1;\n");
  assert.equal(r.harness("direction").code, 0);
});

test("a broken .harness.json is a setup error that names the field", (t) => {
  const r = repo(t);
  for (const [text, message] of [["{", /^\.harness\.json: /], [rule({ why: "" }), /rules\[0\] needs id, why and instead/], [rule({ level: "maybe" }), /level must be block or warn/], [rule({ pattern: "(" }), /rules\[0\] \(no-orm\) pattern/], ['{"terms":[{"ko":"x"}]}', /terms\[0\] needs ko, en and means/]]) {
    r.put(".harness.json", text);
    const result = r.harness("check");
    assert.equal(result.code, 2);
    assert.match(result.err[0], message);
  }
});

test("tests are found through imports, script URLs and helpers, and an unreached source is named", (t) => {
  const r = repo(t, {
    "src/core.js": "export const core = 1;\n",
    "src/api.js": 'export { core } from "./core.js";\n',
    "src/cli.mjs": "console.log(1);\n",
    "src/alone.js": "export const alone = 1;\n",
    "test/api.test.js": 'import { core } from "../src/api.js";\nconsole.log(core);\n',
    "test/cli.test.js": 'export const at = new URL("../src/cli.mjs", import.meta.url);\n',
  });
  r.put("src/core.js", "export const core = 2;\n");
  r.put("src/cli.mjs", "console.log(2);\n");
  r.put("src/alone.js", "export const alone = 2;\n");
  const { out } = r.harness("check");
  assert.ok(out.includes("tests to run: test/api.test.js test/cli.test.js"), out.join("\n"));
  assert.deepEqual(out.filter((line) => line.startsWith("no test reaches")), ["no test reaches src/alone.js within 3 imports -> add one, or say how it was checked"]);
});

test("a removed export with users blocks; a deleted file still named in docs is stale", (t) => {
  const r = repo(t, {
    "src/a.ts": "export const keep = 1;\nexport function gone() {}\n",
    "src/b.ts": 'import { keep, gone as g } from "./a.ts";\nexport const b = [keep, g];\n',
    "src/old.ts": "export const old = 1;\n",
    "docs/guide.md": "See `src/old.ts`, not src/old.tsx.\nAlso lib/src/old.ts is unrelated.\n",
  });
  r.put("src/a.ts", "export const keep = 1;\n");
  rmSync(join(r.root, "src/old.ts"));
  const { code, out, err } = r.harness("check");
  assert.equal(code, 1);
  assert.deepEqual(err, ["broken src/b.ts:1 still imports gone, which src/a.ts no longer exports -> confirm with LSP references or a search, then update or restore it"]);
  assert.deepEqual(out.filter((line) => line.startsWith("stale")), ["stale docs/guide.md:1 still names src/old.ts, deleted in this change -> update or remove the mention"]);
});

test("Korean file names are read, checked and printed as written", (t) => {
  const r = repo(t, { ".harness.json": rule(), "src/결제.js": "export const a = 1;\n" });
  r.put("src/결제.js", "export const a = prisma.pay();\n");
  assert.match(r.harness("direction").err[0], /^block src\/결제\.js:1 no-orm:/);
});

test("two tests in one folder stay with their own sources, and a Python test stays with its module", (t) => {
  const r = repo(t, {
    "src/pay/a.js": "export const a = 1;\n", "src/mail/b.js": "export const b = 1;\n",
    "test/a.test.js": 'import { a } from "../src/pay/a.js";\nconsole.log(a);\n', "test/b.test.js": 'import { b } from "../src/mail/b.js";\nconsole.log(b);\n',
  });
  r.git("switch", "-q", "-c", "work");
  for (const [path, text] of [["src/pay/a.js", "export const a = 2;\n"], ["src/mail/b.js", "export const b = 2;\n"], ["test/a.test.js", 'import { a } from "../src/pay/a.js";\nconsole.log(a, 2);\n'], ["test/b.test.js", 'import { b } from "../src/mail/b.js";\nconsole.log(b, 2);\n']]) r.put(path, text);
  assert.deepEqual(r.harness("check").out.filter((line) => line.startsWith("commit ")), ["commit 1: src/mail/b.js test/b.test.js", "commit 2: src/pay/a.js test/a.test.js"]);
  const py = repo(t);
  py.git("switch", "-q", "-c", "work");
  py.put("app/main.py", "def run(): return 1\n");
  py.put("tests/test_main.py", "from app.main import run\n");
  assert.match(py.ship()[0], /^ship: commit /);
  py.put("jobs/mail.py", "def send(): return 1\n");
  py.put("tests/test_mail.py", "from jobs.mail import send\n");
  assert.deepEqual(py.harness("check").out.filter((line) => line.startsWith("commit ")), ["commit 1: app/main.py tests/test_main.py", "commit 2: jobs/mail.py tests/test_mail.py"]);
});

test("deleting or softening a block rule does not let the same change through", (t) => {
  const r = repo(t, { ".harness.json": rule() });
  r.git("switch", "-q", "-c", "work");
  r.put("src/db.js", "prisma.user();\n");
  for (const config of ["{}", rule({ level: "warn" }), rule({ pattern: "never" })]) {
    r.put(".harness.json", config);
    const { code, out, err } = r.harness("direction");
    assert.equal(code, 1, config);
    assert.match(err[0], /^block src\/db\.js:1 no-orm:/);
    assert.ok(out.some((line) => line.startsWith("rule no-orm was removed or changed in this change")), out.join("\n"));
  }
  rmSync(join(r.root, ".harness.json"));
  assert.equal(r.harness("direction").code, 1);
  rmSync(join(r.root, "src/db.js"));
  assert.equal(r.harness("direction").code, 0);
});

test("--committed judges what a push would publish, not an unstaged repair or unrelated local work", (t) => {
  const r = repo(t, { ".harness.json": rule() });
  r.git("switch", "-q", "-c", "work");
  r.put("src/db.js", "prisma.user();\n");
  assert.equal(r.harness("direction", "--committed").code, 0);
  r.commit("feat: db");
  r.put("src/db.js", "select();\n");
  assert.equal(r.harness("direction").code, 0);
  assert.equal(r.harness("direction", "--committed").code, 1);
});

test("published and staged checks read the direction and the code from the same place", (t) => {
  const r = repo(t, { ".harness.json": "{}" });
  r.git("switch", "-q", "-c", "work");
  r.put(".harness.json", rule());
  r.put("src/db.js", "prisma.user();\n");
  r.git("add", "-A");
  r.put("src/db.js", "select();\n");
  r.put(".harness.json", "{}");
  assert.equal(r.harness("direction").code, 0);
  assert.equal(r.harness("direction", "--staged").code, 1);
  r.git("commit", "-q", "-m", "feat: db");
  assert.equal(r.harness("direction", "--committed").code, 1);
});

test("an import in a comment or a string is not a broken import, one after a regex or a URL still is", (t) => {
  const r = repo(t, { "src/old.mjs": "export const a = 1;\n", "src/now.mjs": "export const b = 1;\n" });
  rmSync(join(r.root, "src/old.mjs"));
  r.put("src/now.mjs", '// import { a } from "./old.mjs";\n/*\nimport { a } from "./old.mjs";\n*/\nexport const sample = `import { a } from "./old.mjs";`;\n');
  assert.deepEqual(r.harness("check").err.filter((line) => !line.startsWith("slop ")), []);
  r.put("src/now.mjs", 'const quote = /["\'`]/;\nconst site = "https://x.dev";\nexport { a } from "./old.mjs";\n');
  assert.match(r.harness("check").err[0], /^broken src\/now\.mjs:3 still imports src\/old\.mjs/);
});

test("a named branch is judged by its own commits, whatever is checked out", (t) => {
  const r = repo(t, { ".harness.json": "{}" });
  r.git("switch", "-q", "-c", "feature");
  r.put(".harness.json", rule());
  r.put("src/db.js", "prisma.user();\n");
  r.commit("feat: db");
  r.git("switch", "-q", "main");
  assert.equal(r.harness("direction", "--committed").code, 0);
  assert.match(r.harness("direction", "--ref", "feature").err[0], /^block src\/db\.js:1 no-orm:/);
  assert.equal(r.harness("direction", "--ref", "main", "--ref", "feature").code, 1);
  assert.equal(r.harness("direction", "--heads").code, 1);
  assert.deepEqual([r.harness("direction", "--ref", "nope").code, r.harness("direction", "--ref", "nope").err], [2, ["unknown ref nope"]]);
  assert.equal(r.harness("direction", "--ref", "feature", "--project", r.root).code, 1);
});

test("--tags and --mirror judge every ref with commits the trunk lacks, and skip tags on plain files", (t) => {
  const r = repo(t, { ".harness.json": rule() });
  r.git("tag", "old");
  r.git("tag", "file", "HEAD:README.md");
  assert.deepEqual(r.harness("direction", "--tags"), { code: 0, out: ["direction: no branch or tag has commits the trunk does not have"], err: [] });
  r.git("switch", "-q", "-c", "gone");
  r.put("src/db.js", "prisma.user();\n");
  r.commit("feat: db");
  r.git("tag", "-a", "v1", "-m", "v1");
  r.git("switch", "-q", "main");
  r.git("branch", "-D", "gone");
  assert.equal(r.harness("direction", "--heads").code, 0);
  for (const flag of ["--tags", "--mirror"]) assert.match(r.harness("direction", flag).err[0], /^block src\/db\.js:1 no-orm:/);
  r.git("tag", "-a", "outer", "-m", "outer", "v1");
  r.git("tag", "-d", "v1");
  assert.equal(r.harness("direction", "--tags").code, 1);
});

test("the agent's own records under .claude/mods are neither stale, uncommitted work nor review material", (t) => {
  const r = repo(t, { "src/old.js": "export const old = 1;\n" });
  r.git("switch", "-q", "-c", "work");
  r.put(".claude/mods/max-build/x/report.md", "removed src/old.js\n");
  assert.match(r.ship()[0], /^ship: nothing /);
  rmSync(join(r.root, "src/old.js"));
  assert.deepEqual(r.harness("check").out.filter((line) => line.startsWith("stale")), []);
  assert.doesNotMatch(r.harness("why").out.join("\n"), /removed src\/old\.js/);
});

test("a checkout whose core.bare is true is still checked without extra flags", (t) => {
  const r = repo(t, { ".harness.json": rule() });
  r.git("config", "core.bare", "true");
  r.put("src/db.js", "prisma.user();\n");
  const { code, err } = r.harness("direction");
  assert.equal(code, 1, err.join("\n"));
  assert.match(err[0], /^block src\/db\.js:1 no-orm:/);
});

test("deleting a module that is still imported blocks and names the tests it breaks", (t) => {
  const r = repo(t, { "src/a.ts": "export const a = 1;\n", "src/b.ts": 'import { a } from "./a.ts";\nexport const b = a;\n', "test/b.test.ts": 'import { b } from "../src/b.ts";\nconsole.log(b);\n' });
  rmSync(join(r.root, "src/a.ts"));
  const { code, out, err } = r.harness("check");
  assert.equal(code, 1);
  assert.deepEqual(err, ["broken src/b.ts:1 still imports src/a.ts, which this change deletes -> update the import or restore the file"]);
  assert.ok(out.includes("tests to run: test/b.test.ts"), out.join("\n"));
  r.put("src/a/index.ts", "export const a = 1;\n");
  r.put("src/b.ts", 'import { a } from "./a";\nexport const b = a;\n');
  assert.equal(r.harness("check").code, 0);
});

test("odd names, plus signs, Git prefixes and links do not hide a line or stop the check", (t) => {
  const r = repo(t, { ".harness.json": rule(), "src/a b.js": "1;\n", "src/plus.js": "1;\n" });
  r.git("config", "diff.noprefix", "true");
  r.put("src/a b.js", "1;\nprisma.a();\n");
  r.put("src/plus.js", "1;\n++ x;\nprisma.b();\n");
  if (process.platform !== "win32") {
    symlinkSync("missing", join(r.root, "src/broken"));
    symlinkSync(".", join(r.root, "src/loop"));
  }
  const { code, err } = r.harness("direction");
  assert.equal(code, 1);
  assert.deepEqual(err.map((line) => line.split(" no-orm")[0]), ["block src/a b.js:2", "block src/plus.js:3"]);
});

test("the question packet shows source before tests, and tests before prose, when space runs out", (t) => {
  const r = repo(t);
  r.put("docs/a.md", "word ".repeat(9000));
  r.put("src/z.js", `export const z = "${"z".repeat(40000)}";\n`);
  const text = r.harness("why").out.join("\n");
  assert.match(text, /new file src\/z\.js/);
  assert.match(text, /Left out for size or privacy: docs\/a\.md/);
});

test("the question packet carries direction and diff, and leaves commit messages and private files out", (t) => {
  const r = repo(t, { ".harness.json": rule(), "src/a.js": "export const a = 1;\n" });
  r.git("switch", "-q", "-c", "work");
  r.put("src/a.js", "export const a = 2;\n");
  r.commit("because the author says it is faster");
  r.put("src/new.js", "export const fresh = 3;\n");
  r.put(".env.local", "KEY=canary-value\n");
  const text = r.harness("why").out.join("\n");
  assert.match(text, /- stay small/);
  assert.match(text, /\+export const a = 2;/);
  assert.match(text, /new file src\/new\.js\nexport const fresh = 3;/);
  assert.doesNotMatch(text, /the author says|canary-value/);
  assert.match(text, /Left out for size or privacy: \.env\.local/);
});

test("a language nothing lints is named without blocking, and any config or check command that lints it counts", (t) => {
  const gaps = (files) => {
    const { code, out } = repo(t, files).harness("check");
    assert.equal(code, 0);
    return out.filter((line) => line.startsWith("lint: ")).map((line) => line.split(" -> ")[0]);
  };
  const code = { "src/a.ts": "export const a = 1;\n", "tools/b.py": "b = 1\n" };
  const python = "lint: nothing lints the 1 Python file";
  assert.deepEqual(gaps(code), ["lint: nothing lints the 1 JavaScript and TypeScript file", python]);
  assert.deepEqual(gaps({ ...code, "bunfig.toml": "[test]\nroot = \"lint\"\n" }).length, 2);
  for (const lint of [{ "bunfig.toml": "[lint.rules]\n" }, { "web/.oxlintrc.json": "{}\n" }, { "package.json": '{"scripts":{"check":"eslint ."}}\n' }]) assert.deepEqual(gaps({ ...code, ...lint }), [python]);
  assert.equal(gaps({ ...code, "package.json": '{"scripts":{"test":"bun test"},"devDependencies":{"eslint":"^9"}}\n' }).length, 2);
  assert.deepEqual(gaps({ ...code, "package.json": '{"lint-staged":{"*.ts":"eslint --fix"}}\n' }), [python]);
  assert.deepEqual(gaps({ ...code, "biome.json": "{}\n", "pyproject.toml": "[tool.ruff.lint]\n" }), []);
  const mostlyGo = Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`cmd/${i}.go`, "package main\n"]));
  assert.deepEqual(gaps({ ...mostlyGo, "one.py": "x = 1\n" }), ["lint: nothing lints the 10 Go files"]);
});
