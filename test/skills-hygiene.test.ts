import { describe, expect, test } from "bun:test"
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import { dirname, join, resolve } from "node:path"

const root = join(import.meta.dir, "..")
const skillsDir = join(root, "skills")
const skillNames = readdirSync(skillsDir).filter((n) => statSync(join(skillsDir, n)).isDirectory() && statSync(join(skillsDir, n, "SKILL.md"), { throwIfNoEntry: false })?.isFile())
const EXPLICIT_ONLY = ["claude-design", "pro-review", "prompt-builder"]
const MAX_DESCRIPTION = 280
const MAX_DESCRIPTION_TOTAL = 8000
const MAX_BODY = 20 * 1024

function frontmatter(name: string): Record<string, unknown> {
  const text = readFileSync(join(skillsDir, name, "SKILL.md"), "utf8")
  const m = text.match(/^---\n([\s\S]*?)\n---/)
  if (!m) throw new Error(`${name}: no frontmatter`)
  return Bun.YAML.parse(m[1]!) as Record<string, unknown>
}

function bodyOf(name: string): string {
  const text = readFileSync(join(skillsDir, name, "SKILL.md"), "utf8")
  const end = text.indexOf("\n---", 4)
  if (end < 0) throw new Error(`${name}: unterminated frontmatter`)
  return text.slice(end + 4)
}

function description(name: string): string {
  return String(frontmatter(name).description ?? "")
}

function mdFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name)
    return e.isDirectory() ? mdFiles(p) : e.name.endsWith(".md") ? [p] : []
  })
}

interface CatalogRow {
  name: string
  trigger: string
  bodyBytes: string
}

function catalogRows(): CatalogRow[] {
  const text = readFileSync(join(root, "docs", "skills.md"), "utf8")
  const section = text.split("## Catalog")[1]?.split("## Relationship to init-deep")[0] ?? ""
  return [...section.matchAll(/^\| `([^`]+)` \| [^|]+ \| ([^|]+) \| [^|]+ \| (\d+) \|$/gm)].map((m) => ({ name: m[1]!, trigger: m[2]!.trim(), bodyBytes: m[3]! }))
}

function triggerOf(name: string): string {
  return description(name).split(/\s+Not for\s+/)[0]!.trim()
}

describe("skills hygiene", () => {
  test("skills exist", () => expect(skillNames.length).toBeGreaterThan(0))

  for (const n of skillNames) {
    test(`${n}: name matches dir and description is a routing sentence`, () => {
      const fm = frontmatter(n)
      expect(fm.name).toBe(n)
      const d = description(n)
      expect(d.length).toBeGreaterThan(60)
      expect(d.length).toBeLessThanOrEqual(MAX_DESCRIPTION)
      expect(d).toMatch(/\bUse (when|for|only)\b/i)
      expect(d).toMatch(/\bNot for\b/i)
    })

    test(`${n}: body stays within the progressive-disclosure budget`, () => {
      expect(Buffer.byteLength(bodyOf(n))).toBeLessThanOrEqual(MAX_BODY)
    })

    test(`${n}: every relative markdown link resolves`, () => {
      const dir = join(skillsDir, n)
      const missing: string[] = []
      for (const file of mdFiles(dir)) {
        const text = readFileSync(file, "utf8")
        for (const match of text.matchAll(/\]\(([^)\s]+)\)/g)) {
          const target = match[1]!
          if (/^(?:https?:|mailto:|#|<)/.test(target)) continue
          const path = target.split("#")[0]!
          if (!path) continue
          if (!existsSync(resolve(dirname(file), path))) missing.push(`${file.slice(dir.length + 1)} -> ${path}`)
        }
      }
      expect(missing).toEqual([])
    })
  }

  test("the description budget is enforced, not just individual lengths", () => {
    const total = skillNames.reduce((sum, name) => sum + description(name).length, 0)
    expect(total).toBeLessThanOrEqual(MAX_DESCRIPTION_TOTAL)
  })

  test("the description budget keeps 500 characters of headroom", () => {
    const total = skillNames.reduce((sum, name) => sum + description(name).length, 0)
    expect(total).toBeLessThanOrEqual(7500)
  })

  test("explicit-only skills disable model invocation and say so", () => {
    for (const name of EXPLICIT_ONLY) {
      expect(frontmatter(name)["disable-model-invocation"]).toBe(true)
      expect(description(name)).toMatch(/\bUse only\b/i)
    }
  })

  test("docs/skills.md lists every skill once with its current body size", () => {
    const rows = catalogRows()
    expect(rows.length).toBe(skillNames.length)
    for (const name of skillNames) {
      expect(rows.filter((row) => row.name === name).length).toBe(1)
      const row = rows.find((candidate) => candidate.name === name)
      expect(row?.bodyBytes).toBe(String(Buffer.byteLength(bodyOf(name))))
      expect(row?.trigger).toBe(triggerOf(name))
    }
  })

  test("macax.py copies are byte-identical", () => {
    const [a, ...rest] = ["apple-home", "iphone-mirroring", "phone-facetime"].map((n) => readFileSync(join(skillsDir, n, "scripts", "macax.py")))
    for (const b of rest) expect(b.equals(a!)).toBe(true)
  })

  test("no skill markdown contains /Users/", () => {
    const offenders = mdFiles(skillsDir).filter((f) => readFileSync(f, "utf8").includes("/Users/"))
    expect(offenders).toEqual([])
  })
})
