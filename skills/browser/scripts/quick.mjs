// withBrowser: one short attached-engine session with a guaranteed stop(), plus look/act helpers.
import { join } from "node:path"
import { pathToFileURL } from "node:url"
import { nativeRoot } from "./native.mjs"

const RELAY =
  "Your browser is not connected. Tell the user to connect it (the 'Connect your browser' step) and stop; do not open another browser."
const DECLINED =
  "The user declined this browser action. Report that; do not retry it or go around it."
const STOPPED =
  "The user stopped browser use. Tell the user and start no new browser session this turn."

const has = (err, names, codes) => names.includes(err?.name) || codes.includes(err?.code)
const isDeclined = (err) => has(err, ["BrowserActionDeclinedError"], ["user_declined"])
const isStopped = (err) => has(err, ["BrowserUserStoppedError"], ["user_stopped", "user_aborted"])
const isNotConnected = (err) =>
  has(err, ["BrowserNotConnectedError"], ["browser_not_connected", "no_browser_connected"]) ||
  /connect your browser/i.test(String(err?.message))
// BskRpcError `not_found` is the daemon's stale-ref / unknown-session code (references/commands.md).
const isStale = (err) => err?.code === "not_found" || /\b(stale|not[ _]found|unknown ref|no such ref)\b/i.test(String(err?.message))

// Maps known failures to one clear message; keeps name, code and cause. Idempotent.
function normalize(err) {
  if (err?.omoModsNormalized) return err
  const message = isDeclined(err) ? DECLINED : isStopped(err) ? STOPPED : isNotConnected(err) ? RELAY : undefined
  if (message === undefined) return err
  const out = new Error(message, { cause: err })
  out.name = err?.name ?? "Error"
  out.code = err?.code
  out.omoModsNormalized = true
  return out
}

async function loadNative() {
  const root = nativeRoot()
  if (!root) throw new Error("native browser skill not found; run scripts/ready.mjs")
  const { loadOmowright } = await import(pathToFileURL(join(root, "scripts", "omowright.mjs")).href)
  return (await loadOmowright()).omowright
}

export async function withBrowser(name, fn, opts = {}) {
  const omowright = opts.omowright ?? (await loadNative())
  const { browser, width, height } = opts
  let session
  let failed = false
  try {
    session = await omowright.connectBrowserSkill({
      name,
      focused: opts.focused ?? false,
      ...(browser !== undefined && { browser }),
      ...(width !== undefined && { width }),
      ...(height !== undefined && { height }),
    })
    let last
    const look = async (lookOpts) => {
      last = await omowright.bskSnapshot(session, { interactive: true, ...lookOpts })
      return last
    }
    // "e3" is a look() ref: it maps to that snapshot's CSS path. "@e7" is the daemon's observe() ref and CSS
    // selectors are stable; both pass through. Refs renumber on every read, so a ref is never retried blindly.
    const snapshotRef = (target) => (typeof target === "string" ? /^(e\d+)$/.exec(target)?.[1] : undefined)
    const repick = (ref, why) => Object.assign(new Error(`${ref} ${why}; the page was read again: pick the element again from err.snapshot (or session.observe() and an @eN ref)`), { code: "ref_repick", snapshot: last })
    const resolve = (target) => {
      const ref = snapshotRef(target)
      if (!ref) return target
      const css = last?.css?.[ref]
      if (css) return css
      throw repick(ref, last ? "has no CSS path (inside a shadow root, or not in the latest look())" : "needs a look() first")
    }
    const act = async (kind, target, ...args) => {
      try {
        return await session[kind](resolve(target), ...args)
      } catch (err) {
        if (err?.code === "ref_repick") { await look(); err.snapshot = last; throw err }
        if (isDeclined(err) || isStopped(err) || isNotConnected(err) || !isStale(err)) throw normalize(err)
      }
      await look()
      const ref = snapshotRef(target)
      if (ref) throw repick(ref, "went stale")
      try {
        return await session[kind](target, ...args)
      } catch (err) {
        throw normalize(err)
      }
    }
    return await fn({ session, omowright, look, act })
  } catch (err) {
    failed = true
    throw normalize(err)
  } finally {
    if (session) {
      try {
        await session.stop()
      } catch (err) {
        if (!failed) throw err
      }
    }
  }
}
