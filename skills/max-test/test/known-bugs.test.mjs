import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("../scripts/known-bugs.mjs", import.meta.url));
const npm = (name, version) => `[{"title":"The bug","text":"See https://www.npmjs.com/package/${name}${version ? `/v/${version}` : ""} on npm."}]`;
const reports = {
  "dayjs-week": ["Day.js", npm("dayjs", "1.11.23")],
  "turf-bbox": ["Turf", npm("@turf/helpers", "7.1.0")],
  "tilebelt-parent": ["tilebelt", npm("@mapbox/tilebelt", "2.0.1")],
  "semver-order": ["semver", npm("semver", "7.8.6")],
  "color-hue": ["Color", npm("color", "5.0.0")],
  "colorjs-hue": ["Color.js", npm("colorjs.io", "0.5.2")],
  "mui-lighten": ["Material UI", npm("@mui/material", "9.0.1")],
  "grid-sort": ["Material Grid", "[]"],
  "react-escape": ["React", npm("react-dom", "19.3.0")],
  "zod-multiple": ["Zod", "[\"See https://www.npmjs.com/package/zod. It is wrong.\"]"],
  "typescript": ["TypeScript", "[{\"title\":\"no npm link\"}]"],
};
const root = mkdtempSync(join(tmpdir(), "known-bugs-"));
const opened = [];
let index = JSON.stringify(Object.entries(reports).map(([slug, [project]]) => ({ slug, project, file: "src/a.ts", title: `${project}\u001b[31m is wrong` })));
const server = createServer((request, response) => {
  if (request.url === "/bugs.json") return response.end(index);
  const slug = /^\/bugs\/(.+)\.json$/.exec(request.url)?.[1];
  opened.push(slug);
  if (!reports[slug]) response.statusCode = 404;
  response.end(reports[slug]?.[1]);
});

before(async () => {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
});
after(() => {
  server.close();
  rmSync(root, { recursive: true, force: true });
});

async function run(...args) {
  opened.length = 0;
  const child = spawn(process.execPath, [script, "--base", `http://127.0.0.1:${server.address().port}`, ...args], { cwd: root });
  let out = "", err = "";
  child.stdout.on("data", (chunk) => (out += chunk));
  child.stderr.on("data", (chunk) => (err += chunk));
  const [code] = await once(child, "close");
  return { code, out, err };
}

function project(name, manifest) {
  const dir = join(root, name);
  mkdirSync(join(dir, "node_modules", "semver"), { recursive: true });
  writeFileSync(join(dir, "package.json"), JSON.stringify(manifest));
  writeFileSync(join(dir, "node_modules", "semver", "package.json"), JSON.stringify({ version: "7.7.0" }));
  return dir;
}

test("a project's direct dependencies are matched across display names, scopes and dev use", async () => {
  const dir = project("app", { dependencies: { dayjs: "1", "@turf/helpers": "7" }, peerDependencies: { semver: "7" }, devDependencies: { "@mapbox/tilebelt": "2", vitest: "4" } });
  const { code, out } = await run("--project", dir);
  assert.equal(code, 0);
  assert.match(out, /^dayjs \(reported on 1\.11\.23\): Day\.js is wrong$/m);
  assert.match(out, /^semver \(installed 7\.7\.0, reported on 7\.8\.6\)/m);
  assert.match(out, /^@turf\/helpers /m);
  assert.match(out, /^@mapbox\/tilebelt /m);
  assert.match(out, /^4 open reports for 4 of 5 packages; the index holds 11\./m);
  assert.deepEqual([...opened].sort(), ["dayjs-week", "semver-order", "tilebelt-parent", "turf-bbox"]);
});

test("a similar name is dropped once its report names another package", async () => {
  const { out } = await run("color", "@turf/bbox");
  assert.match(out, /^color .*bugs\/color-hue$/ms);
  assert.doesNotMatch(out, /colorjs-hue|@turf\/bbox/);
});

test("a scoped package is found under a longer project name, but only when its report confirms it", async () => {
  const { out } = await run("@mui/material");
  assert.match(out, /^@mui\/material \(reported on 9\.0\.1\)/m);
  assert.doesNotMatch(out, /grid-sort/);
});

test("a package of a larger project and a link that ends a sentence are both found", async () => {
  const { out } = await run("react-dom", "zod");
  assert.match(out, /^react-dom \(reported on 19\.3\.0\)/m);
  assert.match(out, /^zod: Zod is wrong$/m);
});

test("a report without an npm link says it matched by name only", async () => {
  const { out } = await run("typescript");
  assert.match(out, /^typescript \(matched by project name only\)/m);
});

test("bad input and an unreadable index fail instead of reporting no bugs", async () => {
  assert.equal((await run("--project", root)).code, 2);
  const saved = index;
  try {
    for (const broken of ["[]", "<html>", JSON.stringify([{ id: 1 }])]) {
      index = broken;
      const { code, out } = await run("semver");
      assert.equal(code, 2);
      assert.equal(out, "");
    }
  } finally {
    index = saved;
  }
});
