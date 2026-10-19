import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { test } from "node:test"
import { fileURLToPath } from "node:url"
import { REVIEWED_SHA256, checkPin, nativeRoot } from "../scripts/native.mjs"

const here = dirname(fileURLToPath(import.meta.url))

function fakeOmoAi(skillText) {
  const pkg = mkdtempSync(join(tmpdir(), "omo-ai-fake-"))
  const dir = join(pkg, "plugin", "skills", "browser")
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, "SKILL.md"), skillText)
  return { pkg, dir }
}

test("resolves the real native root and the pin matches", () => {
  const root = nativeRoot()
  assert.ok(root, "native browser skill not found on this machine")
  const pin = checkPin()
  assert.equal(pin.nativeRoot, root)
  assert.ok(REVIEWED_SHA256.includes(pin.actual))
  assert.equal(pin.ok, true)
})

test("OMO_AI_ROOT wins over global installs", () => {
  const { pkg, dir } = fakeOmoAi("changed")
  try {
    assert.equal(nativeRoot({ ...process.env, OMO_AI_ROOT: pkg }), dir)
  } finally {
    rmSync(pkg, { recursive: true, force: true })
  }
})

test("checkPin reports a mismatch for a different SKILL.md", () => {
  const { pkg, dir } = fakeOmoAi("not the pinned skill")
  try {
    const pin = checkPin(dir)
    assert.equal(pin.ok, false)
    assert.equal(pin.nativeRoot, dir)
    assert.ok(!REVIEWED_SHA256.includes(pin.actual))
  } finally {
    rmSync(pkg, { recursive: true, force: true })
  }
})

test("ready.mjs exits 3 with native-changed when the pin mismatches", () => {
  const { pkg, dir } = fakeOmoAi("not the pinned skill")
  try {
    const run = spawnSync(process.execPath, [join(here, "..", "scripts", "ready.mjs"), "--json"], {
      encoding: "utf8",
      env: { ...process.env, OMO_AI_ROOT: pkg },
    })
    assert.equal(run.status, 3)
    const out = JSON.parse(run.stdout)
    assert.equal(out.state, "native-changed")
    assert.equal(out.read, join(dir, "SKILL.md"))
  } finally {
    rmSync(pkg, { recursive: true, force: true })
  }
})
