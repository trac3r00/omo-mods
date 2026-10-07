// Locates OmO's native browser skill and checks that this override was written against it.
import { createHash } from "node:crypto"
import { execFileSync } from "node:child_process"
import { existsSync, readFileSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"

// sha256 of the native browser/SKILL.md (8793 bytes) this override was written against.
export const PINNED_SHA256 = "8ffc0504459d6fbc1cbc03e4203b2f5c8da63c241ff775f61dc4806e3396e8cf"

const SKILL_PARTS = ["plugin", "skills", "browser"]

function npmGlobalRoot() {
  try {
    return execFileSync("npm", ["root", "-g"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 15_000 }).trim()
  } catch {
    return undefined
  }
}

// Candidate omo-ai package roots, most specific first. npm is last because it spawns a process.
function omoAiRoots(env) {
  const bun = env.BUN_INSTALL || join(homedir(), ".bun")
  return [
    () => env.OMO_AI_ROOT,
    () => join(bun, "install", "global", "node_modules", "omo-ai"),
    () => {
      const root = npmGlobalRoot()
      return root ? join(root, "omo-ai") : undefined
    },
  ]
}

export function nativeRoot(env = process.env) {
  for (const candidate of omoAiRoots(env)) {
    const pkg = candidate()
    if (!pkg) continue
    const root = join(pkg, ...SKILL_PARTS)
    if (existsSync(join(root, "SKILL.md"))) return root
  }
  return undefined
}

export function checkPin(root = nativeRoot()) {
  if (!root) return { ok: false, nativeRoot: null, actual: null }
  const actual = createHash("sha256").update(readFileSync(join(root, "SKILL.md"))).digest("hex")
  return { ok: actual === PINNED_SHA256, nativeRoot: root, actual }
}
