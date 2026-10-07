import { describe, expect, test } from "bun:test"
import { readdirSync, readFileSync, statSync } from "node:fs"
import { join } from "node:path"

const skillsDir = join(import.meta.dir, "..", "skills")
const skillNames = readdirSync(skillsDir).filter((n) => statSync(join(skillsDir, n)).isDirectory() && statSync(join(skillsDir, n, "SKILL.md"), { throwIfNoEntry: false })?.isFile())
const TRIMMED = ["software-developer", "herdr", "browser-aside", "prompt-builder", "project-management"]

function frontmatter(name: string): { name?: string; description?: string } {
  const text = readFileSync(join(skillsDir, name, "SKILL.md"), "utf8")
  const m = text.match(/^---\n([\s\S]*?)\n---/)
  if (!m) throw new Error(`${name}: no frontmatter`)
  return Bun.YAML.parse(m[1]!) as { name?: string; description?: string }
}

function mdFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name)
    return e.isDirectory() ? mdFiles(p) : e.name.endsWith(".md") ? [p] : []
  })
}

describe("skills hygiene", () => {
  test("skills exist", () => expect(skillNames.length).toBeGreaterThan(0))

  for (const n of skillNames) {
    test(`${n}: name matches dir and description <= 640`, () => {
      const fm = frontmatter(n)
      expect(fm.name).toBe(n)
      expect(typeof fm.description).toBe("string")
      expect(fm.description!.length).toBeLessThanOrEqual(640)
    })
  }

  for (const n of TRIMMED) {
    test(`${n}: description <= 300`, () => {
      expect(frontmatter(n).description!.length).toBeLessThanOrEqual(300)
    })
  }

  test("macax.py copies are byte-identical", () => {
    const [a, ...rest] = ["apple-home", "iphone-mirroring", "phone-facetime"].map((n) => readFileSync(join(skillsDir, n, "scripts", "macax.py")))
    for (const b of rest) expect(b.equals(a!)).toBe(true)
  })

  test("no skill markdown contains /Users/", () => {
    const offenders = mdFiles(skillsDir).filter((f) => readFileSync(f, "utf8").includes("/Users/"))
    expect(offenders).toEqual([])
  })
})
