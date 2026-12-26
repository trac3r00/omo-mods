import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

test("Claude binaries and CLI scripts count, helper commands and prompt text do not", { skip: process.platform === "win32" }, (t) => {
  const bin = mkdtempSync(join(tmpdir(), "herdr-test-"));
  t.after(() => rmSync(bin, { recursive: true, force: true }));
  writeFileSync(join(bin, "ps"), `#!/bin/sh
printf '%s\\n' '10 1 00:02 /bin/claude --model haiku' '11 1 00:02 node /lib/node_modules/@anthropic-ai/claude-code/cli.js' '12 1 00:02 claude agents --json' '13 1 00:02 echo claude' '14 1 00:02 /bin/codex'
`, { mode: 0o755 });
  const script = fileURLToPath(new URL("../scripts/session_finder.py", import.meta.url));
  const result = spawnSync("python3", [script, "--json"], { encoding: "utf8", env: { ...process.env, PATH: `${bin}:${process.env.PATH}` } });
  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.deepEqual(report.clients, { "claude-code": 2, codex: 1 });
  assert.deepEqual(report.sessions.map(s => s.pid), [10, 11, 14]);
});
