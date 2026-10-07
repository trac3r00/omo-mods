import assert from "node:assert/strict"
import { test } from "node:test"
import { withBrowser } from "../scripts/quick.mjs"

function fakeOmowright(sessionOverrides = {}) {
  const calls = { connect: [], stops: 0, snapshots: 0, clicks: [] }
  const session = {
    async stop() {
      calls.stops += 1
    },
    async click(target) {
      calls.clicks.push(target)
      return "clicked"
    },
    ...sessionOverrides,
  }
  const omowright = {
    async connectBrowserSkill(options) {
      calls.connect.push(options)
      return session
    },
    async bskSnapshot() {
      calls.snapshots += 1
      return { tree: "", refs: {}, css: { e3: `#fresh${calls.snapshots}` } }
    },
  }
  return { omowright, calls, session }
}

const rpcError = (code, name = "BskRpcError") => Object.assign(new Error(`${name}: ${code}`), { name, code })

test("connects focused:false by default and stops after success", async () => {
  const { omowright, calls } = fakeOmowright()
  const result = await withBrowser("t", async () => "done", { omowright })
  assert.equal(result, "done")
  assert.equal(calls.connect[0].focused, false)
  assert.equal(calls.connect[0].name, "t")
  assert.equal(calls.stops, 1)
})

test("stops the session when fn throws", async () => {
  const { omowright, calls } = fakeOmowright()
  await assert.rejects(withBrowser("t", async () => { throw new Error("boom") }, { omowright }), /boom/)
  assert.equal(calls.stops, 1)
})

test("a stale snapshot ref is re-read but never retried blindly (refs renumber on every read)", async () => {
  let attempts = 0
  const { omowright, calls } = fakeOmowright({
    async click(target) {
      attempts += 1
      calls.clicks.push(target)
      throw rpcError("not_found")
    },
  })
  await assert.rejects(withBrowser("t", async ({ look, act }) => {
    await look()
    return await act("click", "e3")
  }, { omowright }), (err) => err.code === "ref_repick" && /went stale/.test(err.message) && err.snapshot?.css?.e3 === "#fresh2")
  assert.equal(attempts, 1)
  assert.equal(calls.snapshots, 2)
  assert.equal(calls.stops, 1)
})

test("a stable CSS selector is retried once after a stale error", async () => {
  let attempts = 0
  const { omowright, calls } = fakeOmowright({
    async click(target) {
      attempts += 1
      calls.clicks.push(target)
      if (attempts === 1) throw rpcError("not_found")
      return "clicked"
    },
  })
  const result = await withBrowser("t", ({ act }) => act("click", "#buy"), { omowright })
  assert.equal(result, "clicked")
  assert.deepEqual(calls.clicks, ["#buy", "#buy"])
})

test("a snapshot ref without a CSS path (shadow root) is never sent as a daemon ref", async () => {
  const { omowright, calls } = fakeOmowright()
  await assert.rejects(withBrowser("t", async ({ look, act }) => {
    await look()
    return await act("click", "e9")
  }, { omowright }), (err) => err.code === "ref_repick" && /shadow root/.test(err.message))
  assert.deepEqual(calls.clicks, [])
})

test("an explicit @eN daemon ref passes through unchanged", async () => {
  const { omowright, calls } = fakeOmowright()
  await withBrowser("t", ({ act }) => act("click", "@e7"), { omowright })
  assert.deepEqual(calls.clicks, ["@e7"])
})

test("act does not retry a second stale failure", async () => {
  let attempts = 0
  const { omowright } = fakeOmowright({
    async click() {
      attempts += 1
      throw rpcError("not_found")
    },
  })
  await assert.rejects(withBrowser("t", ({ act }) => act("click", "#x"), { omowright }), { code: "not_found" })
  assert.equal(attempts, 2)
})

test("act never retries a declined action", async () => {
  let attempts = 0
  const { omowright, calls } = fakeOmowright({
    async click() {
      attempts += 1
      throw rpcError("user_declined", "BrowserActionDeclinedError")
    },
  })
  await assert.rejects(withBrowser("t", ({ act }) => act("click", "#x"), { omowright }), (err) => {
    assert.equal(err.name, "BrowserActionDeclinedError")
    assert.match(err.message, /declined/)
    return true
  })
  assert.equal(attempts, 1)
  assert.equal(calls.snapshots, 0)
  assert.equal(calls.stops, 1)
})

test("act never retries a user stop", async () => {
  let attempts = 0
  const { omowright } = fakeOmowright({
    async click() {
      attempts += 1
      throw rpcError("user_stopped", "BrowserUserStoppedError")
    },
  })
  await assert.rejects(withBrowser("t", ({ act }) => act("click", "#x"), { omowright }), (err) => err.name === "BrowserUserStoppedError" && /stopped/.test(err.message))
  assert.equal(attempts, 1)
})

test("a 'Connect your browser' error becomes the single relay message", async () => {
  const { omowright } = fakeOmowright()
  omowright.connectBrowserSkill = async () => {
    throw new Error("Connect your browser to OmO first")
  }
  await assert.rejects(withBrowser("t", async () => {}, { omowright }), /not connected.*do not open another browser/i)
})
