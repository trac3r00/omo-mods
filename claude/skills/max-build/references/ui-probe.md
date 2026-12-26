# UI probe: measure once, fix once, look once

Read before writing a UI, page or component. It holds the UI part of the
finished-product bar, the work loop, a layout test that was run for real,
and browser facts that earlier runs each had to rediscover. The test needs a
`bun` command with `Bun.WebView`; check with
`bun -e 'console.log(typeof Bun.WebView)'` (`function` means yes). Without it
keep the same loop and checks and use a browser from the last point of section 4.

## 1. Bar for a screen

- Ground it first: who uses the screen, what it is for, the one primary
  action. Then build, then remove anything on screen without a job.
- Clear visual hierarchy, deliberate type, spacing and colour, no template
  card grid or decoration without a purpose.
- Every state is designed: default, empty, loading, error, overflow and long
  text. Real wiring, no hardcoded demo data.
- Responsive at desktop and mobile widths; keyboard operable; readable
  contrast; light and dark where the page supports both.
- One source of truth for each value shown: text that is derived (a total, a
  label that depends on a mode) is computed from one place, not written twice
  in markup and script.

## 2. Loop

1. **Build step:** `Write` the layout test from section 3 and a skeleton page
   (structure present, control unwired). Run the test once with `Bash`; it
   must fail on its assertions, not on loading. `Write` the page, run the test
   with `SHOTS` set, then `Read` the desktop and mobile screenshots in one
   message. A layout failure does not stop it: every width runs and both
   screenshots exist. That is the first look.
2. **List ALL defects from that one result:** every line the test printed,
   plus everything the pixels show that code cannot judge (spacing, alignment,
   hierarchy, contrast, an awkward wrap). Never fix one defect and re-shoot.
3. **Fix-all step.** `Edit` every listed defect and add an assertion for each
   one code can check; then rerun the test and `Read`
   only the widths that had a pixel-only defect. Run the mutation spot-check from SKILL.md Phase 4 here,
   once the page is final.
4. A second fix step only when that rerun still reports defects. When the
   test is green and no pixel-only defect was open, take no confirming
   screenshot.
5. Every width, theme, key or input the report names is in the test kept in
   the repo. If it is not tested, do not name it.

## 3. Layout test

Ran on 2026-11-23 with Bun 1.4.4 on macOS (system WebKit): about 0.7 s for
both widths; on a page seeded with defects it listed each one, and on a clean
page it passed and wrote both screenshots. Edit the lines marked `EDIT`.

```ts
import { test, expect } from "bun:test";

const PAGE = "file://" + import.meta.dir + "/index.html"; // EDIT: page under test
const WIDTHS = [["desktop", 1440, 900], ["mobile", 390, 844]] as const; // EDIT: every width the report will name
const ONE_LINE = "h1, button"; // EDIT: text that must stay on one line ("" for none)
const SAME_ROW = [".card"]; // EDIT: boxes that must share top and bottom when side by side
const CONTROL = "input[type=radio]:not(:checked)"; // EDIT: a control to operate ("" for none)
const WATCH = "main"; // EDIT: element whose text must change when CONTROL is operated

const MEASURE = `(() => {
  const root = document.documentElement, vw = root.clientWidth, out = [], flagged = new Set();
  const tag = e => e.tagName.toLowerCase() + (e.id ? "#" + e.id : "") + [...e.classList].map(c => "." + c).join("");
  if (root.scrollWidth > vw) out.push("page scrolls sideways by " + (root.scrollWidth - vw) + "px");
  for (const e of document.body.querySelectorAll("*")) {
    const r = e.getBoundingClientRect(), cs = getComputedStyle(e);
    if (r.width <= 1 || r.height <= 1 || cs.visibility === "hidden") continue; // also skips screen-reader-only boxes
    if (r.right > vw + 1 || r.left < -1) { if (!flagged.has(e.parentElement)) out.push(tag(e) + " leaves the viewport: " + Math.round(r.left) + ".." + Math.round(r.right) + " of " + vw); flagged.add(e); }
    if (/hidden|clip/.test(cs.overflowX) && e.scrollWidth > e.clientWidth + 1) out.push(tag(e) + " clips its content");
    if (e.tagName === "IMG" && e.complete && !e.naturalWidth) out.push(tag(e) + " image did not load");
  }
  for (const e of document.querySelectorAll(${JSON.stringify(ONE_LINE || "#no-such-id")})) {
    const range = document.createRange(); range.selectNodeContents(e);
    let lines = 0, top = 0, bottom = -1e9;
    for (const r of [...range.getClientRects()].filter(r => r.width && r.height).sort((a, b) => a.top - b.top)) {
      if (Math.min(bottom, r.bottom) - Math.max(top, r.top) < Math.min(r.height, bottom - top) / 2) { lines++; top = r.top; bottom = r.bottom; }
      else { top = Math.min(top, r.top); bottom = Math.max(bottom, r.bottom); }
    }
    if (lines > 1) out.push(tag(e) + " wraps onto " + lines + " lines");
  }
  for (const sel of ${JSON.stringify(SAME_ROW)}) {
    const rs = [...document.querySelectorAll(sel)].map(e => e.getBoundingClientRect()).filter(r => r.width && r.height);
    const row = rs.filter(r => r.top < rs[0].bottom && r.bottom > rs[0].top);
    const spread = k => Math.round(Math.max(...row.map(r => r[k])) - Math.min(...row.map(r => r[k])));
    if (row.length > 1 && (spread("top") > 1 || spread("bottom") > 1)) out.push(sel + " boxes in one row differ: top by " + spread("top") + "px, bottom by " + spread("bottom") + "px");
  }
  if (document.querySelectorAll("h1").length !== 1) out.push(document.querySelectorAll("h1").length + " h1 elements");
  return out;
})()`;

for (const [name, width, height] of WIDTHS) {
  test(`${name} ${width}px: no layout defects, control works`, async () => {
    await using view = new Bun.WebView({ width, height });
    await view.navigate(PAGE);
    await view.evaluate(`(() => { const s = document.createElement("style"); s.textContent = "*,*::before,*::after{transition:none!important;animation:none!important}"; document.head.append(s); })()`);
    const defects: string[] = await view.evaluate(MEASURE);
    if (CONTROL) {
      const text = () => view.evaluate(`document.querySelector(${JSON.stringify(WATCH)})?.innerText ?? ""`);
      const before = await text();
      const found = await view.evaluate(`(() => { const c = document.querySelector(${JSON.stringify(CONTROL)}); if (c) c.click(); return !!c; })()`);
      if (!found) defects.push("control not found: " + CONTROL);
      else if ((await text()) === before) defects.push("operating the control changed nothing inside " + WATCH);
      for (const d of await view.evaluate(MEASURE)) if (!defects.includes(d)) defects.push("after the control: " + d);
    }
    if (process.env.SHOTS) await Bun.write(`${process.env.SHOTS}/${name}.png`, await view.screenshot());
    expect(defects).toEqual([]);
  });
}
```

Use it this way:

- Run it with `Bash`: `SHOTS=<scratch dir> bun test <the test file>`. The
  failure message is the full defect list for that width. Then `Read`
  `<scratch dir>/desktop.png` and `<scratch dir>/mobile.png`.
- It reports: sideways scroll, boxes outside the viewport, clipped content,
  images that did not load, `ONE_LINE` text that wraps, `SAME_ROW` boxes of
  unequal top or bottom when side by side, an `h1` count other than one, and
  a control that changes nothing. Add page-specific assertions (computed
  values, link targets, state after reload) as further tests in the same
  file.
- Where the repo keeps tests, or the task asks for tests, keep the file in
  the repo's test layout (no `git commit` unless asked). Otherwise run it
  from a scratch folder and say in the report that the layout checks are not
  kept.
- Keyboard: use the pattern below; `press` resolves before the page reacts.

```ts
const pressAndWait = async (view: Bun.WebView, selector: string, key: string) => {
  await view.evaluate(`(() => { const c = document.querySelector(${JSON.stringify(selector)}); c.focus(); window.__changed = new Promise(r => c.addEventListener("change", () => r("changed"), { once: true })); })()`);
  await view.press(key);
  return view.evaluate(`Promise.race([window.__changed, new Promise(r => setTimeout(() => r("no change event"), 1500))])`);
};
```

## 4. Browser facts (do not re-diagnose these)

Confirmed on the run above and in earlier child runs:

- `evaluate` takes ONE expression and awaits a returned Promise. Statements
  need an IIFE; a bare `const` is a SyntaxError.
- In-page `element.click()` fires `change` before `evaluate` returns.
  `view.click(selector)` and `view.press(key)` resolve before the page's
  event fires, so arm a Promise on the event first (pattern above), never
  sleep.
- `view.press(" ")` on a focused checkbox or radio selects it. Arrow keys
  produce no `change` on a focused radio. Test keyboard use with Space, list
  arrow keys under Open as not exercised, and do not chase it as a page bug.
- A style read right after a state change still returns the old value while
  a CSS transition is pending. Switch transitions off before measuring, as
  the test does. A highlight that "did not move" is this, not a broken page.
- An author `display` rule beats the `hidden` attribute: a `hidden` element
  with `display: flex` stays visible. Add `[hidden] { display: none !important }`
  and assert hidden state by computed `display`, never by the attribute.
- `window.innerWidth` includes the scrollbar (800 against a `clientWidth` of
  783 on the run above), so `scrollWidth - innerWidth` is negative on a page
  with no overflow. Compare with `document.documentElement.clientWidth`.
- The view renders in the system colour scheme. Say in the report which one
  was seen; to see the other, render a scratch copy with the
  `prefers-color-scheme` query flipped.
- Use WebView from one script per process and one thread: a `bun test` or
  `bun <script>` child process, a fresh view per test. `file://` pages load;
  `screenshot()` returns a Blob for `Bun.write`.
- Without `Bun.WebView`: run the same loop and the `MEASURE` expression in the
  project's own Playwright, a connected browser tool, or a browser already on
  the machine in headless mode. Never install one without
  the user's yes; when nothing can render the page, list the visual checks
  under Open as UNKNOWN. A TUI is rendered through a real PTY and a browser
  terminal capture ([embedded-playbooks.md](embedded-playbooks.md) section 3).

## 5. What the report may claim

- Widths, themes and keys: only those in the kept test.
- A state that was not rendered (script off, reload, another theme) is not
  stated as fact: render it in the test, or list it under Open.
- Screenshots are for your judgment; they are not evidence for the reader
  unless a kept file is named.
- Anything judged by eye says so in plain words (for example "spacing checked
  by eye at desktop and mobile").
