import assert from "node:assert/strict"
import { readFileSync, statSync } from "node:fs"
import { dirname, join } from "node:path"
import { test } from "node:test"
import { fileURLToPath } from "node:url"
import { nativeRoot } from "../scripts/native.mjs"

const skillPath = join(dirname(fileURLToPath(import.meta.url)), "..", "SKILL.md")
const text = readFileSync(skillPath, "utf8")

test("SKILL.md is at most 45% of the native SKILL.md bytes", () => {
  const native = statSync(join(nativeRoot(), "SKILL.md")).size
  const size = statSync(skillPath).size
  assert.ok(size <= native * 0.45, `${size} > 45% of ${native}`)
})

test("SKILL.md keeps the safety-critical tokens", () => {
  for (const token of ["OMO_BROWSER_ENGINE", "BrowserActionDeclinedError", "BrowserUserStoppedError", "requestHelp", "stop()", "focused: false", "omo-mods: overrides-native"]) {
    assert.ok(text.includes(token), `missing ${token}`)
  }
})

test("SKILL.md frontmatter names the skill browser and is no longer than the native description", () => {
  const description = (src) => /^description: (.*)$/m.exec(src)[1]
  const nativeText = readFileSync(join(nativeRoot(), "SKILL.md"), "utf8")
  assert.match(text, /^---\nname: browser\n/)
  assert.ok(description(text).length <= description(nativeText).length)
})
