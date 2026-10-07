---
name: browser
description: "Drives a real browser through omowright from the js eval kernel: signed-in sites, forms, JS pages, screenshots, web QA, login/CAPTCHA handoff, and an owned browser for bot-scored targets and network capture. Use for interactive browser tasks; not plain search or static fetch."
metadata:
  omo-mods: overrides-native
---

# Browser

First run `node <this-skill>/scripts/ready.mjs --json`. `native-changed`/`native-missing` (exit 3): ignore this file, follow the SKILL.md in `read`. Else: doctor JSON (`state`, `remedy`) and `nativeRoot`.

## Step 0: `OMO_BROWSER_ENGINE` wins when set
| Value | Do |
|---|---|
| `connected` | `connectBrowserSkill()` only. "Connect your browser" error: relay it, stop; never open another browser |
| `builtin` | never call `connectBrowserSkill()`; use the app's in-app browser tools |
| `none` | no browser work; say agent browser access is off |
| unset | engine table below |

While set, `loadOmowright()` is guarded: the owned engine (`connectPipe`, `connectCloakProfile`, `connect`) and other acting exports are refused; never work around it, tell the user what the session allows. Under `connected` the user is asked before send, post, pay, order, subscribe, delete/close-account, and Enter in a message box. "No" throws `BrowserActionDeclinedError`: report it, never retry or route around it. Stop pressed: next call throws `BrowserUserStoppedError`: say browser use was stopped; start no new session this turn.

## Engine (when unset)
| Need | Engine |
|---|---|
| Signed-in site, user tabs, forms, screenshots, QA, extension popup | attached `connectBrowserSkill()` (default) |
| Bot-scored/WAF target, throwaway profile, CAPTCHA, network capture | owned `connectPipe()`/`connectCloakProfile()`; never while `OMO_BROWSER_ENGINE` is set |
| Page text, 403 bypass | neither: `ultimate-browsing` skill |

Never swap engines silently: attached not set up means the install step below, not an owned browser.

## Fast path
```js
const { withBrowser } = await import("<this-skill>/scripts/quick.mjs")
await withBrowser("pricing", async ({ session, look, act }) => {
  await session.navigate("https://example.com/", { waitUntil: "load" })
  await look()              // snapshot, refs e1..
  await act("click", "e3")  // or "@e7" from observe(), or a CSS selector
  return (await session.screenshot()).width
})   // stop() always runs
```
Refs renumber on every read: read, then act.

## Errors
| Signal | Action |
|---|---|
| "Connect your browser", `no_browser_connected` | relay, stop |
| `BrowserActionDeclinedError`, `permission_denied` | user said no; report; no retry |
| `BrowserUserStoppedError`, `user_aborted` | report; no new session |
| `ref_repick` (stale or shadow-root ref) | pick again from `err.snapshot`, or `observe()` and `@eN` |
| `not_found` / `timeout` on a selector | retried once; then read state |
| same failure twice | change approach |
| doctor `no-cli`/`no-daemon`/`no-extension`/`choose-browser` | `node <nativeRoot>/scripts/browser-install.mjs --browser=<id>` (id from memory, else ask); relay its human step |
| doctor `no-browser-support` | say so, stop |

## Rules
- Install into the browser the user uses (memory, else ask), not whatever is on disk; never launch a headless one because it is missing.
- Login, CAPTCHA, OTP, payment: `session.requestHelp({ prompt, targets, timeoutMs })`, re-read; respect `cancelled`/`timed_out`, never change extension automation settings to get past it.
- Never read credentials through the page (`evaluate` for passwords, tokens, cookies, codes).
- Never clear cookies, cache or site data.
- `focused: false` default; one named session per task; always `stop()`.
- Tabs: `tabList({ scope: "user" })`, `tabBorrow(id)`; never invent ids or repeat a denied borrow.

## Where the rest lives
Under `nativeRoot`: `references/commands.md`, `install.md`, `remote.md`, `owned-engine/README.md`, `recipes/1password.md`.
