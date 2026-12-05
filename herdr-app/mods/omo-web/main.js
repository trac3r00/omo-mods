// The right panel's Web tab: a small browser on its own engine (engine/server.ts: a dedicated headless Chromium,
// never the person's own browser), drawn natively here the way t3code streams browser tabs. The shown tab's frames
// arrive over a local WebSocket and are drawn as images; clicks, drags, the wheel and keys go back to the page.
// Tabs and their last addresses are kept in the engine's encrypted vault, and recent tabs stay live while hidden.
// Pick adds the clicked element (selector, text, HTML snippet, screenshot) to the focused tab's OmO input as
// context, pasted and never sent; without an OmO session there it goes to the clipboard. ⌨ types text the page
// can't get from key presses (Korean and other IME input). Links Cmd-clicked in terminals arrive through link.js
// (.run/open.json) and open as new tabs here.

import { View, div, image, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import { appHome, exec, focused, home, layout, panes, pickFiles, readTextFile, writeTextFile, theme, window, checking, nextCommand, watchFolder } from "herdr";
import { WebSocket } from "websocket";

const windowHidden = () => window()?.visible === false;
const MOD = () => `${appHome()}/mods/omo-web`;

const parseJson = (raw) => { try { return raw ? JSON.parse(raw) : null; } catch { return null; } };
const safe = (address) => address.replace(/[^\w.-]/g, "_");
const host = (url) => (/^\w+:\/\/([^/?#]+)/.exec(url ?? "")?.[1] ?? "").replace(/^www\./, "");
const toUrl = (text) => /^\w+:\/\//.test(text) ? text
  : /^(localhost|\d{1,3}(\.\d{1,3}){3})(:\d+)?(\/|$)/.test(text) ? `http://${text}`
  : /^[^\s]+\.[^\s]+$/.test(text) ? `https://${text}` : `https://www.google.com/search?q=${encodeURIComponent(text)}`;
const newId = () => `tab-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
const mods = (m) => ({ shift: m?.shift, control: m?.control, alt: m?.alt, platform: m?.platform });

function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) { const found = find(child, id); if (found) return found; }
  return null;
}

// The OmO session a pick goes to: the focused terminal if it runs OmO, else the first OmO pane in the focused tab.
function omoTarget() {
  const f = focused();
  const inTab = panes().filter((p) => p.tab === f?.tab && p.terminal && (p.program?.key === "omo" || p.app === "omo"));
  const p = inTab.find((x) => x.terminal === f?.terminal) ?? inTab[0];
  if (!p) return null;
  const [on, id] = p.terminal.includes("/") ? p.terminal.split("/") : [null, p.terminal];
  return { on, id };
}

// Drops a paste request for the session (see src/modules/dashboard/requests.ts), written whole through a rename.
async function pasteToOmo(dir, target, text) {
  const rid = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const root = target.on ? ".omo/agent/omo-mods" : dir;
  const script = 'mkdir -p "$1" && printf %s "$3" > "$1/.$2.tmp" && mv "$1/.$2.tmp" "$1/$2.json"';
  const r = await exec("sh", ["-c", script, "sh", `${root}/dashboard/requests/${safe(target.id)}`, rid, JSON.stringify({ id: rid, action: "paste", text })], { on: target.on });
  if (r.code !== 0) throw new Error(r.stderr.trim() || "could not reach the session");
}

function pickText(p) {
  const lines = [`Element from ${p.title ? `"${p.title}" ` : ""}${p.url}`, `selector: ${p.selector}`];
  if (p.text) lines.push(`text: ${p.text.replace(/\s+/g, " ").slice(0, 300)}`);
  if (p.image) lines.push(`screenshot: ${p.image}`);
  lines.push("```html", p.html, "```", "");
  return lines.join("\n").slice(0, 19_000);
}

export default class Web extends View {
  init(_props, cx) {
    // Tabs are kept in the engine's encrypted vault; ones saved here in plain text by earlier versions move there.
    const legacy = parseJson(localStorage.getItem("tabs"));
    this.tabs = Array.isArray(legacy) ? legacy : [];
    this.active = localStorage.getItem("active");
    this.migrating = this.tabs.length > 0;
    if (!this.tabs.some((t) => t.id === this.active)) this.active = this.tabs[0]?.id ?? null;
    this.pages = {};
    this.area = null;
    this.frame = null; this.layers = [];
    this.state = "starting";
    this.keys = cx.focus_handle();
    this.urlInput = InputState.new({ placeholder: "Search or enter address" });
    this.urlInput.on("submit", (_e, cx) => this.go(cx));
    this.urlInput.on("focus", (_e, cx) => { this.urlFocused = true; cx.notify(); });
    this.urlInput.on("blur", (_e, cx) => { this.urlFocused = false; this.showUrl(); cx.notify(); });
    this.answer = InputState.new({ placeholder: "Answer" });
    this.answer.on("submit", () => this.reply(true));
    this.calls = new Map();
    this.extensions = [];
    this.extInput = InputState.new({ placeholder: "Chrome Web Store link or id, or an extension folder" });
    this.extInput.on("submit", (_e, cx) => {
      const source = this.extInput.value().trim();
      if (!source) return;
      this.extInput.set_value("");
      this.notice = { text: "Installing the extension…", at: Date.now() };
      this.extensionCall("install", { source }, cx);
      cx.notify();
    });
    this.typeInput = InputState.new({ placeholder: "Type into the page, Enter sends" });
    this.typeInput.on("submit", (_e, cx) => { this.send({ t: "text", text: this.typeInput.value() }); this.typeInput.set_value(""); cx.notify(); });
    if (!this.tabs.length) this.urlInput.focus();
    this.showUrl();
    if (checking()) return;
    cx.spawn(async (cx) => this.connect(cx));
    cx.spawn(async (cx) => {
      this.lastOpen = Number(localStorage.getItem("lastOpen")) || 0;
      for (;;) {
        const raw = await readTextFile(`${MOD()}/.run/open.json`).catch(() => null);
        const queued = parseJson(raw);
        if (queued?.url && queued.at > this.lastOpen) {
          this.lastOpen = queued.at;
          localStorage.setItem("lastOpen", String(queued.at));
          // The address only waits there until it is taken.
          await writeTextFile(`${MOD()}/.run/open.json`, JSON.stringify({ at: queued.at }), raw).catch(() => null);
          this.openTab(queued.url, cx);
        }
        await watchFolder(`${MOD()}/.run`).catch(() => cx.sleep(2000));
      }
    });
    cx.timer.every(250, () => this.syncView());
    cx.spawn(async (cx) => {
      for (;;) {
        const command = await nextCommand();
        const tab = this.current();
        if (command === "new") this.newTab(cx);
        else if (command === "pick" && tab) this.togglePick();
        else if (["back", "forward", "reload"].includes(command) && tab) this.nav(tab.id, command);
        else if (command === "close" && tab) this.closeTab(tab, cx);
        cx.notify();
      }
    });
  }

  async close() { this.socket?.close?.(); }

  // Joins the running engine, or starts one (detached, so it outlives this call) and waits for its address.
  async connect(cx) {
    const paths = parseJson(await readTextFile(`${MOD()}/paths.json`).catch(() => null)) ?? {};
    this.dir = paths.dataDir || `${home()}/.omo/agent/omo-mods`;
    const engine = async () => parseJson(await readTextFile(`${MOD()}/.run/engine.json`).catch(() => null));
    const open = async (info) => {
      if (!info) return null;
      try { return await WebSocket.connect(`ws://127.0.0.1:${info.port}/?token=${info.token}`); } catch (e) { this.connectError = String(e?.message ?? e); return null; }
    };
    let socket = await open(await engine());
    // Chromium starts only for a shown Web tab: a closed one never brings it back.
    while (!socket && !this.shown()) { await cx.sleep(500); socket = await open(await engine()); }
    if (!socket) {
      const bun = paths.bunPath || `${home()}/.bun/bin/bun`;
      await exec("/bin/sh", ["-c", 'mkdir -p "$3"; nohup "$0" "$1" >> "$2" 2>&1 < /dev/null &', bun, `${MOD()}/engine/server.ts`, `${MOD()}/.run/engine.log`, `${MOD()}/.run`]).catch(() => null);
      for (let i = 0; i < 60 && !socket; i++) { await cx.sleep(250); socket = await open(await engine()); }
    }
    if (!socket) { this.state = `Couldn't reach the web engine${this.connectError ? `: ${this.connectError}` : ""} (log: ~/.config/herdr-app/mods/omo-web/.run/engine.log).`; cx.notify(); return; }
    this.socket = socket;
    this.sentView = null;
    this.sendTabs();
    for (;;) {
      let raw;
      try { raw = await socket.read(); } catch { break; }
      const m = parseJson(typeof raw === "string" ? raw : null);
      if (m) this.receive(m, cx);
      cx.notify();
    }
    this.socket = null;
    this.state = "starting";
    cx.notify();
    await cx.sleep(1000);
    return this.connect(cx);
  }

  receive(m, cx) {
    if (m.t === "ready") {
      this.state = "ready";
      if (!this.tabs.length && Array.isArray(m.saved?.tabs) && m.saved.tabs.length) {
        this.tabs = m.saved.tabs;
        this.active = this.tabs.some((t) => t.id === m.saved.active) ? m.saved.active : this.tabs[0].id;
        this.sendTabs();
        this.showUrl();
      } else if (this.migrating) {
        this.saveTabs();
        localStorage.removeItem("tabs");
        localStorage.removeItem("active");
        this.migrating = false;
      }
    }
    else if (m.t === "error") this.state = m.message;
    // Each frame is a new file that Herdr loads off the UI thread and draws as nothing until it has. The last few frames
    // stay stacked, newest on top, so an older one that has loaded always shows through and the page never blinks.
    else if (m.t === "frame" && m.id === this.active && m.path !== this.frame) { this.frame = m.path; this.layers = [...(this.layers ?? []), m.path].slice(-6); }
    else if (m.t === "result") { this.calls.get(m.rid)?.(m); this.calls.delete(m.rid); }
    else if (m.t === "picking") this.picking = m.id;
    else if (m.t === "copied" && m.text) cx.write_to_clipboard(m.text);
    else if (m.t === "picked") { this.picking = null; this.deliver(m, cx); }
    else if (m.t === "dialog") {
      if (m.closed) { if (this.dialog?.id === m.id) this.dialog = null; }
      else { this.dialog = m; this.answer.set_value(m.default ?? ""); if (m.type === "prompt") this.answer.focus(); }
    }
    else if (m.t === "files") {
      cx.spawn(async () => { const files = await pickFiles({ multiple: Boolean(m.multiple) }).catch(() => null); this.send({ t: "files", id: m.id, node: m.node, files: files ?? [] }); });
    }
    else if (m.t === "notice") this.notice = { text: m.text, at: Date.now() };
    else if (m.t === "download") {
      if (m.state === "started") this.notice = { text: `Downloading ${m.name ?? "a file"} to Downloads…`, at: Date.now() };
      else this.notice = { text: m.state === "completed" ? `Downloaded to ${m.path ?? "Downloads"}` : "Download canceled", at: Date.now() };
    }
    else if (m.t === "closed") {
      const at = this.tabs.findIndex((t) => t.id === m.id);
      if (at >= 0) this.tabs.splice(at, 1);
      if (this.active === m.id) { this.active = (this.tabs.find((t) => t.id === m.opener) ?? this.tabs[at] ?? this.tabs[at - 1])?.id ?? null; this.frame = null; this.layers = []; }
      this.saveTabs();
      this.sendTabs();
      this.showUrl();
    }
    else if (m.t === "newtab") {
      if (this.tabs.some((t) => t.id === m.id)) return; this.tabs.push({ id: m.id, url: m.url, title: host(m.url) }); this.active = m.id; this.frame = null; this.layers = []; this.saveTabs(); this.sendTabs(); }
    else if (m.t === "page") {
      this.pages[m.id] = m;
      const tab = this.tabs.find((t) => t.id === m.id);
      if (tab && m.url && !m.url.startsWith("about:") && (tab.url !== m.url || (m.title && tab.title !== m.title))) { tab.url = m.url; tab.title = m.title || tab.title; this.saveTabs(); }
      this.showUrl();
    }
  }

  send(message) { this.socket?.write(JSON.stringify(message)).catch(() => null); }

  // One engine call (the same ops agents use); resolves with its result message.
  call(op, args = {}) {
    const rid = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    return new Promise((resolve) => { this.calls.set(rid, resolve); this.send({ t: "call", rid, op, args }); });
  }

  // Extension changes restart Chrome, then the list is read again.
  extensionCall(op, args, cx) {
    cx.spawn(async (cx) => {
      const r = await this.call(op, args);
      if (!r.ok) this.notice = { text: r.error, at: Date.now() };
      else if (r.data?.installed) this.notice = { text: `${r.data.installed.name} ${r.data.installed.version} installed`, at: Date.now() };
      const list = await this.call("extensions");
      if (list.ok) this.extensions = list.data.extensions;
      cx.notify();
    });
  }

  toggleExtensions(cx) {
    this.showExtensions = !this.showExtensions;
    if (this.showExtensions) {
      this.extInput.focus();
      cx.spawn(async (cx) => { const r = await this.call("extensions"); if (r.ok) this.extensions = r.data.extensions; cx.notify(); });
    }
    cx.notify();
  }
  sendTabs() { this.send({ t: "tabs", tabs: this.tabs.map(({ id, url }) => ({ id, url })), active: this.active }); }

  // Streams only while this tab is the shown panel and the window shows; the page is sized to the drawing area.
  // This Web tab is the right panel's shown tab, in a window on screen.
  shown() {
    const root = layout(), panel = find(root, "panel"), body = find(root, "panel-body");
    const mine = body?.children?.find((c) => c.content?.mod === "omo-web")?.id;
    return Boolean(panel && !panel.hidden && mine && body.active === mine && !windowHidden());
  }

  syncView() {
    if (!this.socket || !this.area?.width) return;
    const visible = this.shown() && Boolean(this.current()) && !this.adding;
    const view = { t: "view", visible, width: Math.round(this.area.width), height: Math.round(this.area.height) };
    const text = JSON.stringify(view);
    if (text !== this.sentView) { this.sentView = text; this.send(view); }
  }

  current() { return this.tabs.find((t) => t.id === this.active) ?? null; }

  saveTabs() {
    this.send({ t: "save", tabs: this.tabs.map(({ id, url, title }) => ({ id, url, title })), active: this.active });
  }

  deliver(pick, cx) {
    const text = pickText(pick);
    const target = omoTarget();
    this.notice = { text: target ? `Adding <${pick.tag}> to OmO…` : `<${pick.tag}> copied (no OmO session in this tab)`, at: Date.now() };
    if (!target) { cx.write_to_clipboard(text); return; }
    cx.spawn(async (cx) => {
      try {
        await pasteToOmo(this.dir, target, text);
        this.notice = { text: `<${pick.tag}> added to OmO's input (not sent)`, at: Date.now() };
      } catch (e) {
        cx.write_to_clipboard(text);
        this.notice = { text: `Couldn't reach OmO (${e?.message ?? e}); copied instead`, at: Date.now() };
      }
      cx.notify();
    });
  }

  showUrl() {
    const tab = this.current();
    const url = this.pages[tab?.id]?.url || tab?.url || "";
    if (!this.urlFocused && url !== this.urlShown) { this.urlShown = url; this.urlInput.set_value(url.startsWith("about:") ? "" : url); }
  }

  select(id, cx) {
    this.active = id;
    this.adding = false;
    this.frame = null; this.layers = [];
    this.saveTabs();
    this.sendTabs();
    this.showUrl();
    cx.notify();
  }

  newTab(cx) {
    this.adding = true;
    this.urlInput.set_value("");
    this.urlShown = "";
    this.urlInput.focus();
    cx.notify();
  }

  closeTab(tab, cx) {
    this.send({ t: "close", id: tab.id });
    const at = this.tabs.findIndex((t) => t.id === tab.id);
    this.tabs.splice(at, 1);
    if (this.active === tab.id) { this.active = (this.tabs[at] ?? this.tabs[at - 1])?.id ?? null; this.frame = null; this.layers = []; }
    this.saveTabs();
    this.sendTabs();
    this.showUrl();
    cx.notify();
  }

  nav(id, action, url) { this.send({ t: "nav", id, action, ...(url ? { url } : {}) }); }

  togglePick() { this.send({ t: "pick", on: !this.picking }); }

  reply(accept) {
    if (!this.dialog) return;
    this.send({ t: "dialog", id: this.dialog.id, accept, ...(this.dialog.type === "prompt" && accept ? { text: this.answer.value() } : {}) });
    this.dialog = null;
    this.keys.focus();
  }

  openTab(url, cx) {
    const tab = { id: newId(), url, title: host(url) };
    this.tabs.push(tab);
    this.active = tab.id;
    this.adding = false;
    this.frame = null; this.layers = [];
    this.saveTabs();
    this.sendTabs();
    this.urlShown = null;
    this.showUrl();
    cx.notify();
  }

  go(cx) {
    const text = this.urlInput.value().trim();
    if (!text) return;
    const url = toUrl(text);
    const tab = this.adding ? null : this.current();
    if (!tab) this.openTab(url, cx);
    else { tab.url = url; this.saveTabs(); this.nav(tab.id, "load", url); }
    this.urlShown = url;
    this.keys.focus();
    cx.notify();
  }

  // Page input: positions are this area's, which is the page's viewport one to one.
  mouse(kind, e, cx) {
    const p = e.local_position ?? e.position;
    if (kind === "down") { this.keys.focus(); cx.stop_propagation(); }
    this.send({ t: "mouse", kind, x: p.x, y: p.y, button: e.button ?? e.pressed_button ?? "none", clicks: e.click_count ?? 0, mods: mods(e.modifiers) });
  }

  key(e, cx) {
    const tab = this.current();
    if (!tab) return;
    cx.stop_propagation();
    if (e.modifiers?.platform) {
      if (e.key === "v") { const text = cx.read_from_clipboard(); if (text) this.send({ t: "text", text }); return; }
      if (e.key === "c") return this.send({ t: "copy" });
      if (e.key === "l") { this.urlInput.focus(); return; }
      if (e.key === "r") return this.nav(tab.id, "reload");
      if (e.key === "[") return this.nav(tab.id, "back");
      if (e.key === "]") return this.nav(tab.id, "forward");
      if (e.key === "t") return this.newTab(cx);
      if (e.key === "w") return this.closeTab(tab, cx);
    }
    if (e.key === "escape" && this.picking) return this.togglePick();
    this.send({ t: "key", key: e.key, char: e.key_char, mods: mods(e.modifiers) });
  }

  render(cx) {
    const t = theme();
    const tab = this.current();
    const page = this.pages[tab?.id];
    const button = (id, glyph, tip, action, { on = false, enabled = true, size = 14 } = {}) => div().id(id).flex_none().size(26).flex().items_center().justify_center().rounded(6)
      .text_size(size).text_color(!enabled ? t.dim : on ? t.accent : t.muted).bg(on ? t.selected : "#00000000")
      .when(enabled, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground)).on_click(action))
      .tooltip(tip).child(glyph);
    const chip = (x) => {
      const on = x.id === this.active && !this.adding;
      const label = this.pages[x.id]?.title || x.title || host(x.url) || "New tab";
      return h_flex().id(`web-tab-${x.id}`).flex_none().max_w(180).h(28).pl(10).pr(4).gap(4).items_center().rounded(7).cursor_pointer()
        .bg(on ? t.raised : "#00000000").border_1().border_color(on ? t.border : "#00000000").text_color(on ? t.foreground : t.muted)
        .hover((s) => s.bg(on ? t.raised : t.hover))
        .on_click((_e, cx) => this.select(x.id, cx))
        .child(div().flex_1().min_w(0).text_size(12).truncate().child(label))
        .child(div().id(`web-tab-close-${x.id}`).flex_none().size(18).flex().items_center().justify_center().rounded(4).text_size(12).text_color(t.dim)
          .hover((s) => s.bg(t.hover).text_color(t.foreground)).on_click((_e, cx) => { cx.stop_propagation(); this.closeTab(x, cx); }).child("×"));
    };
    const strip = h_flex().id("web-strip").flex_none().h(40).px(8).gap(3).items_center().border_b_1().border_color(t.border)
      .child(h_flex().id("web-tabs").flex_1().min_w(0).gap(3).items_center().overflow_x_scroll()
        .children(this.tabs.map(chip))
        .when(Boolean(this.adding) || !this.tabs.length, (el) => el.child(h_flex().flex_none().h(28).px(10).items_center().rounded(7).bg(t.raised).border_1().border_color(t.border).text_size(12).child("New tab"))))
      .child(button("web-new", "+", "New tab (⌘T)", (_e, cx) => this.newTab(cx), { size: 16 }));
    const live = Boolean(tab) && !this.adding;
    const small = (id, label, primary, action) => div().id(id).h(26).px(10).flex().items_center().rounded(7).text_size(12).cursor_pointer()
      .bg(primary ? t.solid : t.raised).text_color(primary ? t.solid_foreground : t.foreground).hover((s) => s.opacity(0.88)).on_click(action).child(label);
    const toolbar = h_flex().id("web-bar").flex_none().h(40).px(6).gap(2).items_center()
      .child(button("web-back", "‹", "Back (⌘[)", () => this.nav(tab.id, "back"), { enabled: live && Boolean(page?.back), size: 17 }))
      .child(button("web-forward", "›", "Forward (⌘])", () => this.nav(tab.id, "forward"), { enabled: live && Boolean(page?.forward), size: 17 }))
      .child(page?.loading && live ? button("web-stop", "×", "Stop", () => this.nav(tab.id, "stop"))
        : button("web-reload", "↻", "Reload (⌘R)", () => this.nav(tab.id, "reload"), { enabled: live }))
      .child(h_flex().id("web-url").flex_1().min_w(0).mx(4).h(30).px(10).gap(6).items_center().rounded(8).bg(t.surface).border_1().border_color(this.urlFocused ? t.accent : t.border)
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .child(Input.new(this.urlInput).h_full().w_full().text_size(12.5).text_color(t.foreground)))
      .child(button("web-pick", svg("mods/omo-web/pick.svg").size(15), this.picking ? "Picking: click an element (Esc cancels)" : "Pick an element for OmO", () => this.togglePick(), { on: Boolean(this.picking), enabled: live }))
      .child(button("web-type", "⌨", "Type text into the page (for Korean and other IME input)", (_e, cx) => { this.typing = !this.typing; if (this.typing) this.typeInput.focus(); cx.notify(); }, { on: Boolean(this.typing), enabled: live }))
      .child(button("web-extensions", svg("mods/omo-web/extensions.svg").size(15), "Extensions", (_e, cx) => this.toggleExtensions(cx), { on: Boolean(this.showExtensions) }));
    const extRow = (x) => h_flex().id(`web-ext-${x.id}`).h(30).px(8).gap(6).items_center().rounded(7).hover((s) => s.bg(t.hover))
      .child(div().flex_1().min_w(0).truncate().text_size(12.5).text_color(x.enabled ? t.foreground : t.dim).child(`${x.name}`))
      .child(div().flex_none().text_size(11).text_color(t.dim).child(x.version))
      .when(Boolean(x.enabled && (x.popup || x.options)), (el) => el.child(small(`web-ext-open-${x.id}`, "Open", false, (_e, cx) => { this.openTab(x.popup || x.options, cx); })))
      .child(small(`web-ext-toggle-${x.id}`, x.enabled ? "On" : "Off", x.enabled, (_e, cx) => this.extensionCall("extension", { id: x.id, enabled: !x.enabled }, cx)))
      .child(small(`web-ext-remove-${x.id}`, "Remove", false, (_e, cx) => this.extensionCall("uninstall", { id: x.id }, cx)));
    const extensionsSheet = this.showExtensions ? v_flex().id("web-extensions-sheet").flex_none().mx(8).mb(6).p(8).gap(4).rounded(8).bg(t.popover).border_1().border_color(t.border)
      .child(div().id("web-ext-input").h(30).px(10).flex().items_center().rounded(7).bg(t.surface).border_1().border_color(t.border)
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation()).child(Input.new(this.extInput).h_full().w_full().text_size(12.5).text_color(t.foreground)))
      .children(this.extensions.map(extRow))
      .when(!this.extensions.length, (el) => el.child(div().px(8).py(4).text_size(12).text_color(t.dim).child("No extensions yet. Paste a Chrome Web Store link (Manifest V3 only), or a folder with your own manifest.json."))) : null;
    const typeRow = this.typing && live ? div().id("web-type-row").flex_none().mx(8).mb(6).h(30).px(10).flex().items_center().rounded(8).bg(t.surface).border_1().border_color(t.accent)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation()).child(Input.new(this.typeInput).h_full().w_full().text_size(12.5).text_color(t.foreground)) : null;
    const dialog = this.dialog && this.dialog.id === tab?.id ? this.dialog : null;
    const dialogBar = dialog ? v_flex().id("web-dialog").flex_none().mx(8).mb(6).p(10).gap(8).rounded(8).bg(t.popover).border_1().border_color(t.accent)
      .child(div().text_size(11).text_color(t.dim).child(`${host(page?.url)} says`))
      .child(div().text_size(13).text_color(t.foreground).child(dialog.message || ""))
      .when(dialog.type === "prompt", (el) => el.child(div().id("web-dialog-input").h(28).px(9).flex().items_center().rounded(7).border_1().border_color(t.border).bg(t.surface)
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation()).child(Input.new(this.answer).h_full().w_full().text_size(12.5).text_color(t.foreground))))
      .child(h_flex().gap(6).justify_end()
        .when(dialog.type !== "alert", (el) => el.child(small("web-dialog-cancel", "Cancel", false, (_e, cx) => { this.reply(false); cx.notify(); })))
        .child(small("web-dialog-ok", "OK", true, (_e, cx) => { this.reply(true); cx.notify(); }))) : null;
    const notice = this.notice && Date.now() - this.notice.at < 6000 ? this.notice.text : this.picking ? "Click an element on the page to add it to OmO. Esc cancels." : null;
    const note = this.state === "starting" ? "Starting the web engine…" : this.state !== "ready" ? this.state
      : !live ? "Type an address or a search above." : this.frame ? null : "Loading…";
    const failed = Boolean(this.socket) && this.state !== "starting" && this.state !== "ready";
    const area = div().id("web-area").flex_1().min_h(0).w_full().relative().overflow_hidden().bg(t.background)
      .track_focus(this.keys).on_key_down((e, cx) => this.key(e, cx))
      .on_size_change((size, cx) => { this.area = size; cx.notify(); })
      .on_mouse_down("left", (e, cx) => this.mouse("down", e, cx)).on_mouse_up("left", (e, cx) => this.mouse("up", e, cx))
      .on_mouse_down("right", (e, cx) => this.mouse("down", e, cx)).on_mouse_up("right", (e, cx) => this.mouse("up", e, cx))
      .on_mouse_move((e, cx) => this.mouse("move", e, cx))
      .on_scroll_wheel((e) => { const p = e.local_position ?? e.position; this.send({ t: "wheel", x: p.x, y: p.y, dx: -e.delta.x, dy: -e.delta.y, mods: mods(e.modifiers) }); })
      .when(Boolean(this.frame) && live, (el) => el.children((this.layers ?? []).map((path) => image(path).absolute().top_0().left_0().size_full())))
      .when(Boolean(note), (el) => el.child(v_flex().p(16).gap(10).items_start()
        .child(div().text_size(12).text_color(t.dim).child(note))
        .when(failed, (el) => el.child(small("web-retry", "Try again", true, (_e, cx) => { this.state = "starting"; this.send({ t: "retry" }); cx.notify(); })))));
    return v_flex().id("web").size_full().bg(t.background).text_color(t.foreground)
      .child(strip)
      .child(toolbar)
      .when(Boolean(extensionsSheet), (el) => el.child(extensionsSheet))
      .when(Boolean(typeRow), (el) => el.child(typeRow))
      .when(Boolean(dialogBar), (el) => el.child(dialogBar))
      .when(Boolean(notice), (el) => el.child(div().flex_none().mx(8).mb(4).px(10).py(5).rounded(7).bg(t.selected).text_size(11.5).text_color(t.foreground).child(notice)))
      .child(area);
  }
}
