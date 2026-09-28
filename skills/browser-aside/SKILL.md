---
name: browser-aside
description: "Hands this OmO session to the Aside browser's chat. While connected, every Aside chat runs on this session's model through OmO (with OmO's accounts and fallbacks) and keeps Aside's own tools, computer use and memory. When the user is done there, Aside sends them back to the terminal and this session continues with what happened. Also lets OmO look at Aside itself through Aside's REPL. Use when the user invokes $browser-aside or asks to continue or check something in Aside. Merely mentioning or comparing Aside is not a request to hand off; general web automation belongs to browser."
version: 2.0.1
license: MIT
metadata:
  agentskills:
    tags: [browser, aside, handoff, provider, playwright]
---

# Browser Aside

Aside is the user's AI browser. It has computer use, memory, and the user's logins. This skill turns
this OmO session into the model behind Aside's chat for as long as the user works there. Aside
keeps doing what it does well, and OmO supplies the model, the accounts and the fallbacks. Nothing
inside Aside.app is modified.

## Hand the session to Aside (what `$browser-aside` means)

Call the `aside_handoff` tool once. Its `brief` is everything the Aside chat needs from this
session: the goal, relevant URLs, constraints, what counts as done, and what not to do (for
example "do not submit" or "do not pay").

```
aside_handoff({ brief: "Compare the Pro and Team plans on https://example.com/pricing for 5 seats; the user wants monthly totals. Don't sign up." })
```

It does this:

1. Serves an OpenAI-compatible endpoint from this OmO process (`127.0.0.1:47951`) and registers it in
   Aside as the provider **OmO** (`~/.aside/u/0/models.json`).
2. Points Aside's default model and its model categories at OmO through Aside's own settings API,
   and saves the previous choices.
3. From then on, Aside's requests, including its full system prompt, memory, page context, tool list and
   side calls, run on this session's live model with its fallback chains. Tool calls go back to
   Aside, which executes them. The main chat also gets this session's context and a `return_to_omo`
   tool.
4. Brings Aside to the front.

Then tell the user in a line or two: switch to Aside and start a new chat (**New chat**, or **Ask
Aside** with Option+Shift+B). When they're done, they say so in that chat and it sends them back.
Do not start the task in the terminal.

**Coming back.** When the user says they're done in Aside, the chat answers "go back to your
terminal" and Aside's model choices are restored. This session then gets a message, shown in the
terminal, with the Aside summary, the token and cache stats, what was said and done there
(requests the user stopped are marked), and the path to a full JSONL record. The message is context:
it doesn't start a turn. Use it when the user writes next, don't pick up stopped requests, and don't
redo what Aside already did. `/aside end` in the terminal ends the handoff the same way, and
`/aside status` shows live stats. With `OMO_ASIDE_DEBUG=1` set, every raw Aside request and every
context sent to the model is saved next to the record.

Aside's memory consolidation ("dreaming") runs after a chat finishes, once 24 hours or 5 sessions have
passed, on that chat's model. It reads a 14-day window: 70k-480k input tokens per run in Aside's own
history. During a handoff it is refused, and Aside records it as an empty run and restarts its schedule.
The next run outside the handoff reads the same 14-day window, so nothing is lost. After 7 days of only
refused runs, the next one goes through OmO. Set `OMO_ASIDE_DREAM=omo` to always run it through OmO.
`OMO_ASIDE_RESIDENT=0` turns off the provider session reuse that keeps long Aside tool loops cheap.

If `aside_handoff` fails, relay its message:

| Message says | What the user does |
|---|---|
| the Aside CLI is not installed | Aside > Settings > Developers > Install Aside CLI |
| connected to another OmO session | `/aside end` in that session, or wait for it to finish |
| select a model first | pick a model in this session (`/model`) |

## Look at Aside yourself (no handoff)

When OmO itself needs to read or act in Aside, for example to check a page the user has open,
use Aside's REPL from the eval js kernel. OmO drives it; no Aside chat and no Aside model is involved.

```js
const { connectAside, doctor } = await import("<skill-root>/scripts/aside.mjs")
console.log(await doctor())                 // state: "ready"
const aside = await connectAside()          // keep it across cells; every call also carries the `omo` helpers
await aside.run(`{ const t = await listBrowserTabs(); console.log(JSON.stringify(t.map(x => ({ id: x.targetId, title: x.title, url: x.url })))) }`)
await aside.run(`{ await attachBrowserTab('<targetId>'); const s = await snapshot(page, { interactive: true }); console.log(s.tree) }`)
await aside.run(`{ await page.locator('e3').click(); console.log((await snapshot(page)).diff) }`)
const shot = await aside.run(`{ display(await page.screenshot()) }`, { imagesDir: "/tmp/aside-shots" })   // shot.imagePaths
aside.close()
```

- Only `console.log` output comes back. Wrap each step in `{ ... }` so names can be reused.
- Refs (`e1`, `e2`, ...) come from `snapshot(page, { interactive: true })` and are only valid until the
  next snapshot or navigation.
- `aside.api` holds the live REPL reference from Aside (`openTab`, `closeTab`, `fetch` with the
  user's cookies, `page.pdf`, `annotatedScreenshot`, and the `aside` global for chats and routines).
- Close tabs you opened. Never close or navigate a tab the user is using unless they asked. Tabs you
  open belong to your REPL session and close when it ends.
- One `connectAside()` connection runs its calls one at a time: a quick call waits behind a long
  one on the same connection (measured: 9 s behind a 10 s call). Separate connections run in
  parallel, and a call abandoned on a closed connection doesn't block them (measured: 30-40 ms). So
  keep each call short, and poll from a second connection if one call has to wait a long time.
- A hash-only navigation inside one page never fires `load`, so `page.goto()` to it waits out Aside's
  120 s cap. Open the URL with `openTab()` instead.

### The `omo` helpers (fast, trusted input)

`connectAside()` sends [`scripts/repl-helpers.js`](scripts/repl-helpers.js) with every call, so the
`omo` global is always there, including after Aside resets the REPL scope (it does when your session
closes its last tab). `connectAside({ helpers: false })` turns that off. Each `run()` result carries
`{ ok, text, images, ms }`.

Aside's `page` is only partly Playwright: no `press`, `type`, `hover`, `check`, `selectOption`,
`setInputFiles`, `waitForFunction`, `waitForNavigation` or `waitForResponse`; `waitForURL` works only
with an exact URL string; `page.on('response')` delivers nothing. Its locator actions wait for
animation frames, about 1.5-2 s per click. `openTab()` and a `goto()` without `waitUntil` wait until
a page "looks interactive": 1.5-5 s, and 30 s on a page without controls. The helpers avoid all of
that: they read the element's box once and send real pointer and keyboard input (`isTrusted`) at its
centre, and `omo.open` loads pages with an explicit `waitUntil`.

```js
await aside.run(`{ const t1 = await omo.open('https://en.wikipedia.org/wiki/Web_browser')
  await omo.fill(t1, await omo.ref(t1, /(textbox|combobox) "Search/), 'Chromium', { submit: true })
  console.log(await omo.waitForUrl(t1, '/wiki/Chromium')); await omo.close(t1) }`)
```

A target is a snapshot ref (`e12`, or `f1e3` inside an iframe), a CSS selector, `text=<visible
text>` (resolved through the snapshot, so it reaches open shadow roots and cross-origin frames), or a
Locator. Actions wait up to 5 s for the target to appear, then throw `omo: timed out ...`.

| Helper | Does |
|---|---|
| `omo.open(url, { waitUntil })` | new tab loaded to `load` (or `domcontentloaded`, `commit`) in tens of ms after the page arrives |
| `omo.find(tab, 'text' \| /re/)` / `omo.ref(tab, text)` | matching snapshot lines with refs / the first ref, waiting for it |
| `omo.read(tab, { maxChars, offset })` | the snapshot in pages |
| `omo.click(tab, target, { count })` / `omo.hover(tab, target)` | trusted click / pointer move at the element's centre |
| `omo.fill(tab, target, value, { submit })` | trusted click, select the old value, type over it; `submit` presses Enter |
| `omo.type(tab, text, { perKey })` / `omo.press(tab, key, target?)` | type at the focus / press a key or chord (`Control+K`) |
| `omo.select(tab, target, labelOrValue)` / `omo.check(tab, target, on)` | pick an option / set a checkbox |
| `omo.upload(tab, target, { name, content } \| path)` | set a file input |
| `omo.drag(tab, from, to)` | HTML5 drag and drop |
| `omo.dialogs(tab, 'accept' \| 'dismiss', promptText)` | answer alert/confirm/prompt |
| `omo.popup(() => omo.click(tab, target), { match })` | the tab the page opens (target=_blank, window.open), attached |
| `omo.close(tab)` | close a tab (popups included) and wait until the browser no longer lists it |
| `omo.back(tab)` / `omo.forward(tab)` | history navigation; returns the new URL |
| `omo.waitForUrl(tab, match)` / `omo.waitForText(tab, text)` / `omo.waitUntil(fn)` | substring, glob, RegExp or predicate; visible text; any condition |
| `omo.scrollUntil(tab, fn)` | wheel-scroll until `fn()` holds (infinite feeds) |
| `omo.shot(tab, { target, fullPage })` | JPEG of the viewport, or PNG of one element; shown with `display()` |
| `omo.pdf(tab)` / `omo.download(tab, target)` | PDF / a link's file, saved under the REPL's `pwd` |
| `omo.requests(tab, { match })` / `omo.response(tab, match)` / `omo.json(url)` | what the page fetched / that JSON body again, with the user's cookies |
| `omo.tabs()` | open tabs, one line each |

Close tabs with `omo.close`, not `closeTab`: a popup that Aside adopted stays open after `closeTab`.

## Rules

- **Aside acts as the user.** Purchases, messages, posts, deletions and form submissions need the user's
  explicit request. Put those limits in the brief.
- **Never read credentials.** No cookies, tokens or passwords from pages, from `fetch`, or from
  Aside's files. The browser is already signed in, and that is the point.
- **Leave Aside's settings alone** apart from what `aside_handoff` changes and restores itself.
