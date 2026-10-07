#!/usr/bin/env node
// Readiness gate for the browser override: pin check, then the native doctor (starting the daemon once if needed).
import { spawnSync } from "node:child_process"
import { existsSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"
import { checkPin } from "./native.mjs"

function runDoctor(root) {
  const run = spawnSync(process.execPath, [join(root, "scripts", "browser-doctor.mjs"), "--json"], { encoding: "utf8", timeout: 60_000 })
  try {
    return { report: JSON.parse(run.stdout) }
  } catch {
    return { failure: { state: "doctor-failed", exitCode: run.status, stderr: (run.stderr || run.stdout || "").slice(-800) } }
  }
}

function findBsk(report) {
  const fromDoctor = report?.cli?.bskBin
  const candidates = [fromDoctor, join(homedir(), ".local", "bin", "bsk")].filter(Boolean)
  const found = candidates.find((path) => existsSync(path))
  if (found) return found
  const which = spawnSync("command", ["-v", "bsk"], { encoding: "utf8", shell: true })
  return which.status === 0 ? which.stdout.trim() : undefined
}

function main() {
  const pin = checkPin()
  if (!pin.ok) {
    const state = pin.nativeRoot ? "native-changed" : "native-missing"
    console.log(JSON.stringify({ state, read: pin.nativeRoot ? join(pin.nativeRoot, "SKILL.md") : null, actual: pin.actual }))
    process.exit(3)
  }
  const root = pin.nativeRoot
  let { report, failure } = runDoctor(root)
  let startedDaemon = false
  if (report?.state === "no-daemon") {
    const bsk = findBsk(report)
    if (bsk) {
      // The native no-daemon remedy: `bsk status` starts the daemon.
      spawnSync(bsk, ["status"], { encoding: "utf8", timeout: 60_000 })
      startedDaemon = true
      ;({ report, failure } = runDoctor(root))
    }
  }
  if (failure) {
    console.log(JSON.stringify({ ...failure, nativeRoot: root }))
    process.exit(1)
  }
  // browser-install.mjs needs the user's browser choice, so it is never run here; point at it instead.
  if (typeof report.remedy === "string") report.remedy = report.remedy.replaceAll("<skill-root>", root)
  console.log(JSON.stringify({ ...report, startedDaemon, nativeRoot: root }, null, 2))
}

main()
