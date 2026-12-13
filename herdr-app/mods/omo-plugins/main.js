// Plugins: the skills (with the prompt templates, marked and shown as /name) and MCP servers the focused OmO session
// has. Click a skill to read its SKILL.md below it and add it to OmO's prompt (a real skill invocation, never sent; a
// prompt pastes its "/name "); reconnect, remove or add MCP
// servers (the + at the right of the view strip opens the add form; × or Cancel closes it, as does a successful add). Reads what omo-mods publishes per OmO terminal (<data>/dashboard/plugins/<terminal>.json) and asks the
// session for changes through <data>/dashboard/requests/<terminal>/; the session answers each request in
// <terminal>.result.json {id, ok, error?, at} (only its latest answer is kept) and the answer shows where it was asked.

import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, TextareaState, Textarea, TextView } from "gpui-base";
import { appHome, focused, home, nextCommand, panes, readTextFile, settings, theme, watchFolder, window } from "herdr";
import { remoteText, sendPanelRequest, liveSession } from "./remote.js";

// A host read Herdr dropped (a mod reload can strand one) never settles; after this long the file is read again.
const LOAD_MS = 10_000;

// Polling stops while macOS hides the window (another Space, minimized, covered); the next tick after it shows again catches up.
const windowHidden = () => window()?.visible === false;

const STALE_MS = 24 * 3600_000;
const ANSWER_MS = 20_000;
// How long a change queued during a turn waits for its final answer before the panel stops watching.
const QUEUED_MS = 60 * 60_000;
const VIEWS = [["skills", "Skills"], ["mcp", "MCP"]];
// The Prompts view folded into Skills: a remembered or key-bound "prompts" lands there.
const viewOf = (name) => (name === "prompts" ? "skills" : name);
const SPINNER = "mods/workspace-chrome/spinner.svg";

// Herdr's folder watch fails three ways (herdr.d.ts, watchFolder): it rejects while 64 folders already wait, an idle
// watch can be reclaimed and go quiet, and a batch holding the folder itself means "refresh everything". keepWatching
// holds one watch on `folder` for good and calls onChange(paths, cx) for a batch, or onChange(null, cx) to read
// everything again (a failed, root or quiet watch). Call the returned check(cx) from a timer: a watch that heard
// nothing for QUIET_MS is cancelled and armed again.
const QUIET_MS = 15_000;
const RETRY_MS = 5_000;
function keepWatching(cx, folder, onChange) {
  let watch = null;
  let heard = Date.now();
  cx.spawn(async (cx) => {
    for (;;) {
      let changed;
      try { watch = watchFolder(folder); changed = await watch; } catch { changed = null; }
      if (changed === null) { await onChange(null, cx); await cx.sleep(RETRY_MS); continue; }
      // [] is a cancelled watch (check already read everything); touching cx ends this loop in a closed copy.
      if (!changed.length) { await cx.sleep(0); continue; }
      heard = Date.now();
      const paths = changed.map(path => path.replaceAll("\\", "/").replace(/\/+$/, ""));
      await onChange(paths.includes(folder.replaceAll("\\", "/")) ? null : paths, cx);
    }
  });
  return (cx) => {
    if (Date.now() - heard < QUIET_MS) return;
    heard = Date.now();
    watch?.cancel?.();
    onChange(null, cx);
  };
}

// paths.json names the data folder; a read Herdr never answers gives up after LOAD_MS and keeps the usual folder.
async function dataDir(cx) {
  const fallback = `${home()}/.omo/agent/omo-mods`;
  const raw = await Promise.race([readTextFile(`${appHome()}/mods/omo-plugins/paths.json`).catch(() => null), cx.sleep(LOAD_MS).then(() => null)]);
  try { return JSON.parse(raw ?? "{}").dataDir || fallback; } catch { return fallback; }
}

const safe = (address) => address.replace(/[^\w.-]/g, "_");
const parseJson = (raw) => { try { return raw ? JSON.parse(raw) : null; } catch { return null; } };
const relData = (path) => path.replaceAll("\\", "/").replace(/^.*?\/\.omo\/agent\/omo-mods(?=\/|$)/, ".omo/agent/omo-mods");

function request(dir, on, id, body) {
  const folder = `${on ? relData(dir) : dir}/dashboard/requests/${safe(id)}`;
  return sendPanelRequest(folder, body, on);
}

const readData = (dir, on, rel) => (on
  ? remoteText(`.omo/agent/omo-mods/${rel}`, on)
  : readTextFile(`${dir}/${rel}`)).catch(() => null);

const explain = (error) => (/unknown panel action/i.test(error ?? "") ? "this session's omo-mods build has no such action yet; restart OmO on the current build" : error || "failed");

// "KEY=VALUE" or "Name: value" lines into an object; a line that is neither is an error.
function parsePairs(text, what) {
  const out = {};
  const lines = text.split("\n").map((l) => l.trim());
  for (const [i, line] of lines.entries()) {
    if (!line) continue;
    const m = /^([^=:]+?)\s*[=:]\s*(.*)$/.exec(line);
    if (!m) throw new Error(`${what} line ${i + 1} must be KEY=VALUE`);
    out[m[1]] = m[2];
  }
  return Object.keys(out).length ? out : null;
}

const splitArgs = (text) => (text.match(/"[^"]*"|'[^']*'|\S+/g) ?? []).map((a) => a.replace(/^(["'])(.*)\1$/, "$2"));

// A subagent's monitor tab holds no session of its own: the local terminals in other tabs whose agent slots
// (dashboard/agents/<terminal>.json, read by `slotsOf`) name this tab, so the panel shows the session that opened it.
const monitorOwners = (tab, all, slotsOf) => [...new Set(all.filter((p) => p.terminal && p.tab !== tab && !p.terminal.includes("/")).map((p) => p.terminal))]
  .filter((address) => slotsOf(address)?.slots?.some((slot) => slot.tabId === tab));

export default class OmoPlugins extends View {
  init(_props, cx) {
    this.view = viewOf(localStorage.getItem("view") ?? "skills");
    this.cache = new Map();
    this.stale = new Set();
    this.loading = new Map();
    // The usual folder until paths.json is read, so the panel never waits on that read to show a session.
    this.dir = `${home()}/.omo/agent/omo-mods`;
    this.open = null;
    this.previews = new Map();
    this.outcomes = new Map();
    this.pending = new Map();
    this.settling = false;
    this.confirm = null;
    this.adding = false;
    this.addType = "stdio";
    this.addError = null;
    this.query = "";
    this.search = InputState.new({ placeholder: "Search skills, servers and prompts" });
    this.search.on("change", (_e, cx) => { this.query = this.search.value(); cx.notify(); });
    this.form = {
      name: InputState.new({ placeholder: "server name" }),
      command: InputState.new({ placeholder: "npx" }),
      args: InputState.new({ placeholder: "-y @scope/server --flag value" }),
      url: InputState.new({ placeholder: "https://host/mcp" }),
      env: TextareaState.new({ placeholder: "KEY=VALUE, one per line (optional)", rows: 3 }),
      headers: TextareaState.new({ placeholder: "Authorization: Bearer …, one per line (optional)", rows: 3 }),
    };
    for (const key of ["name", "command", "args", "url"]) this.form[key].on("submit", (_e, cx) => this.submitAdd(cx));
    // Marks matching keys for a fresh read; the panel redraws only when one of its own files moved.
    const expire = (cx, test) => {
      let any = false;
      for (const key of this.cache.keys()) if (!this.stale.has(key) && test(key)) { this.stale.add(key); any = true; }
      if (any) cx.notify();
    };
    cx.spawn(async (cx) => {
      const dir = await dataDir(cx);
      if (dir !== this.dir) { this.dir = dir; this.cache.clear(); this.loading.clear(); }
      cx.notify();
      this.check = keepWatching(cx, `${this.dir}/dashboard`, (changed, cx) => {
        if (!changed || changed.some((path) => path.endsWith(".result.json"))) this.settle(cx);
        // Everything: every file of this machine.
        expire(cx, (key) => { const [file, on] = key.split("|"); return !on && (!changed || changed.some((path) => path.endsWith(`/${file}`))); });
      });
    });
    cx.timer.every(5000, (cx) => { if (windowHidden()) return; expire(cx, (key) => key.startsWith("runner/") || Boolean(key.split("|")[1])); });
    cx.timer.every(1000, (cx) => { if (windowHidden()) return; this.settle(cx); this.check?.(cx); });
    cx.spawn(async (cx) => {
      for (;;) {
        const command = await nextCommand();
        if (VIEWS.some(([id]) => id === viewOf(command))) { this.view = viewOf(command); localStorage.setItem("view", this.view); }
        else if (command === "add") { this.view = "mcp"; this.adding = true; this.addError = null; }
        cx.notify();
      }
    });
  }

  read(rel, on, cx) {
    const key = `${rel}|${on ?? ""}`;
    if ((!this.cache.has(key) || this.stale.has(key)) && !(this.loading.get(key) > Date.now() - LOAD_MS)) {
      this.stale.delete(key);
      const started = Date.now();
      this.loading.set(key, started);
      cx.spawn(async (cx) => {
        const raw = await readData(this.dir, on, rel);
        // Only the newest read of a key lands: an older one (another folder, or one read again) is dropped.
        if (this.loading.get(key) !== started) return;
        this.loading.delete(key);
        // A read that found what is already shown redraws nothing (each mod redraw is a whole-window redraw).
        const value = parseJson(raw);
        const same = this.cache.has(key) && JSON.stringify(this.cache.get(key)) === JSON.stringify(value);
        this.cache.set(key, value);
        if (!same) cx.notify();
      });
    }
    return this.cache.get(key);
  }

  pick(cx) {
    if (!this.dir) return null;
    const f = focused();
    const all = panes();
    const inTab = all.filter((p) => p.tab === f?.tab && p.terminal).map((p) => p.terminal);
    const own = new Set([f?.terminal, ...inTab].filter(Boolean));
    const owners = () => (f ? monitorOwners(f.tab, all, (address) => this.read(`dashboard/agents/${safe(address)}.json`, null, cx)) : []);
    for (const list of [() => own, owners]) for (const address of list()) {
      const [on, id] = address.includes("/") ? address.split("/") : [null, address];
      const live = liveSession(address, all.find(p => p.terminal === address), rel => this.read(rel, on, cx));
      if (live?.report.ssh) return { address, on, ...live };
      const plugins = this.read(`dashboard/plugins/${safe(id)}.json`, on, cx);
      if (plugins && Date.now() - (plugins.updatedAt ?? 0) < STALE_MS) return { address, on, id, plugins };
      if (live) return { address, on, ...live };
      const hud = on ? this.read(`dashboard/hud/${safe(id)}.json`, on, cx) : null;
      if (hud && Date.now() - hud.updatedAt < STALE_MS) return { address, on, report: { message: hud.now } };
    }
    return null;
  }

  preview(skill, on, cx) {
    if (!skill.path) return "No SKILL.md path was published for this skill.";
    const key = `${on ?? ""}|${skill.path}`;
    if (!this.previews.has(key)) {
      this.previews.set(key, null);
      cx.spawn(async (cx) => {
        const text = await (on ? remoteText(skill.path, on) : readTextFile(skill.path)).catch(() => null);
        this.previews.set(key, text ?? "Could not read this SKILL.md.");
        cx.notify();
      });
    }
    return this.previews.get(key);
  }

  // Sends one request and keeps its outcome under `key` (the place that asked): pending, then the session's answer.
  ask(found, key, body, labels, cx, done) {
    if (!found?.plugins || this.pick(cx)?.plugins !== found.plugins) return;
    this.outcomes.set(key, { state: "pending", text: labels.pending });
    cx.spawn(async (cx) => {
      let result, rid;
      try {
        rid = await request(this.dir, found.on, found.id, body);
        result = await new Promise((resolve) => this.pending.set(rid, { on: found.on, id: found.id, resolve, at: Date.now() }));
        // A change queued during a turn gets a second answer under the same id once it ran (or failed).
        if (result.ok && result.data?.queued === true) {
          this.outcomes.set(key, { state: "queued", text: "Queued: runs when this turn ends" });
          cx.notify();
          result = await new Promise((resolve) => this.pending.set(rid, { on: found.on, id: found.id, resolve, at: Date.now(), follow: true, deadline: QUEUED_MS }));
        }
      } catch (e) { result = { ok: false, error: e?.message ?? String(e) }; }
      this.outcomes.set(key, result.ok ? { state: "ok", text: labels.ok } : { state: "bad", text: `${labels.fail}: ${explain(result.error)}` });
      if (result.ok) done?.();
      cx.notify();
    });
    cx.notify();
  }

  // Matches the session's latest answer to the requests still waiting; one that stays unanswered gives up after ANSWER_MS.
  settle(cx) {
    if (!this.pending.size || this.settling) return;
    this.settling = true;
    cx.spawn(async (cx) => {
      try {
        const now = Date.now();
        for (const [rid, p] of [...this.pending]) {
          const res = parseJson(await readData(this.dir, p.on, `dashboard/requests/${safe(p.id)}.result.json`));
          // The latest answers ride along in `recent`, so an answer written just before another is still found.
          const answer = [res, ...(Array.isArray(res?.recent) ? res.recent : [])].find((r) => r?.id === rid && !(p.follow && r.data?.queued));
          if (answer) { this.pending.delete(rid); p.resolve(answer); }
          else if (now - p.at > (p.deadline ?? ANSWER_MS)) { this.pending.delete(rid); p.resolve({ ok: false, error: p.follow ? "the queued change has not run yet; the session is still busy" : "no answer from the session in 20 s (is it running on the current omo-mods?)" }); }
        }
      } finally { this.settling = false; }
      cx.notify();
    });
  }

  submitAdd(cx) {
    const found = this.pick(cx);
    if (!found?.plugins) return;
    const name = this.form.name.value().trim();
    try {
      if (!name) throw new Error("A server name is required");
      let config;
      if (this.addType === "http") {
        const url = this.form.url.value().trim();
        if (!/^https?:\/\/\S+$/.test(url)) throw new Error("The URL must start with http:// or https://");
        config = { url };
        const headers = parsePairs(this.form.headers.value(), "Headers");
        if (headers) config.headers = headers;
      } else {
        const command = this.form.command.value().trim();
        if (!command) throw new Error("A command is required");
        config = { command };
        const args = splitArgs(this.form.args.value());
        if (args.length) config.args = args;
        const envs = parsePairs(this.form.env.value(), "Env");
        if (envs) config.env = envs;
      }
      this.addError = null;
      this.ask(found, "mcp-add", { action: "mcp", op: "add", name, config }, { pending: `Adding ${name}…`, ok: `${name} added`, fail: `Could not add ${name}` }, cx, () => {
        this.adding = false;
        for (const state of Object.values(this.form)) state.set_value("");
      });
    } catch (e) {
      this.addError = e?.message ?? String(e);
      cx.notify();
    }
  }

  render(cx) {
    const t = theme();
    const mono = settings().font_family ?? "JetBrains Mono";
    const found = this.pick(cx);
    const card = v_flex().id("omo-plugins").size_full().min_h(0).rounded(10).overflow_hidden().bg(t.background).border_1().border_color(t.border).text_color(t.foreground).text_size(14.5);
    const p = found?.plugins;
    const counts = { skills: p?.skills?.length ?? 0, mcp: p?.mcp?.length ?? 0, prompts: p?.prompts?.length ?? 0 };
    const listed = { skills: counts.skills + counts.prompts, mcp: counts.mcp };
    const header = h_flex().h(50).flex_none().px(16).gap(10).items_center().border_b(1).border_color(t.border)
      .child(div().text_size(16).font_semibold().child("Plugins"))
      .child(div().flex_1().min_w(0).truncate().text_right().text_size(12.5).text_color(t.dim).child(p ? `${counts.skills} skills${counts.prompts ? ` · ${counts.prompts} prompts` : ""} · ${counts.mcp} MCP` : ""));
    if (!found) {
      return card.child(header).child(v_flex().flex_1().items_center().justify_center().gap(10).p(24)
        .child(svg("mods/omo-tabs/puzzle.svg").size(32).text_color(t.dim))
        .child(div().text_size(14.5).text_color(t.muted).child("No OmO session in this tab"))
        .child(div().text_size(13).text_color(t.dim).child("Focus a pane running OmO (restarted on the current omo-mods) to see its skills and MCP servers.")));
    }
    if (!p) {
      const { address, report, job } = found;
      const todo = job?.todo;
      const message = job?.last || report.message;
      return card.child(header).child(v_flex().id("plugins-summary").flex_1().min_h(0).p(16).gap(10).overflow_y_scrollbar()
        .child(div().font_semibold().child(`Read-only · ${job?.title || address}`))
        .child(div().text_color(t.accent).child(`${job?.runner || address} · ${job?.state || report.status || "Status unavailable"}`))
        .when(Boolean(todo), el => el.child(div().child(`${todo.done}/${todo.total} tasks${todo.current ? ` · ${todo.current}` : ""}`)))
        .when(Boolean(message), el => el.child(div().child(message)))
        .child(div().text_size(13).text_color(t.dim).child(report.ssh
          ? "SSH provides status only. The launcher cannot list remote skills or manage the remote session’s MCP servers."
          : "No plugin snapshot is available. Skills and MCP controls require an OmO session publishing its plugins through omo-mods.")));
    }
    // In the MCP view the strip ends with + (open the add form) or × (close it).
    const addToggle = div().id("mcp-add-toggle").size(30).flex().flex_none().items_center().justify_center().rounded(8).cursor_pointer()
      .bg(this.adding ? t.raised : t.accent).text_color(this.adding ? t.foreground : t.accent_foreground ?? t.background)
      .when(this.adding, (el) => el.border_1().border_color(t.border).hover((s) => s.bg(t.hover)))
      .tooltip(this.adding ? "Close the add form" : "Add MCP server")
      .on_click((_e, cx) => { this.adding = !this.adding; this.addError = null; cx.notify(); })
      .child(svg(`mods/workspace-chrome/${this.adding ? "x" : "plus"}.svg`).size(14));
    const tabs = h_flex().h(44).flex_none().px(12).gap(6).items_center().border_b(1).border_color(t.border)
      .children(VIEWS.map(([id, label]) => h_flex().id(`view-${id}`).h(30).px(12).gap(7).items_center().rounded(8)
        .bg(this.view === id ? t.raised : t.background).text_size(13.5).text_color(this.view === id ? t.foreground : t.dim)
        .when(this.view === id, (el) => el.border_1().border_color(t.border))
        .hover((s) => s.text_color(t.foreground))
        .on_click((_e, cx) => { this.view = id; localStorage.setItem("view", id); cx.notify(); })
        .child(label)
        .child(div().px(6).h(18).flex().items_center().rounded(5).bg(t.background).text_size(11.5).text_color(t.dim).child(String(listed[id])))))
      .child(div().flex_1())
      .when(this.view === "mcp", (el) => el.child(addToggle));
    const q = this.query.trim().toLowerCase();
    const match = (...texts) => !q || texts.some((x) => (x ?? "").toLowerCase().includes(q));
    const button = (id, label, onClick, look) => div().id(id).h(28).px(10).flex().flex_none().items_center().rounded(7).text_size(12.5)
      .bg(look === "primary" ? t.accent : look === "danger" ? t.ansi1 : t.raised)
      .text_color(look === "primary" ? t.accent_foreground ?? t.background : look === "danger" ? t.background : t.foreground)
      .hover((s) => s.bg(look === "primary" ? t.accent : look === "danger" ? t.ansi1 : t.hover)).on_click(onClick).child(label);
    // The answer to the last request made from a place, if any: a spinner while the session works, then ✓ or ✗ with why.
    const outcome = (key) => {
      const o = this.outcomes.get(key);
      if (!o) return null;
      const color = o.state === "bad" ? t.ansi1 : o.state === "ok" ? t.ansi2 : o.state === "queued" ? t.accent : t.dim;
      return h_flex().gap(6).items_start().text_size(12.5).text_color(color)
        .child(o.state === "pending" ? svg(SPINNER).size(12).mt(3).flex_none().text_color(color).spin(900) : div().flex_none().child(o.state === "ok" ? "✓" : o.state === "queued" ? "·" : "✗"))
        .child(div().flex_1().min_w(0).child(o.text));
    };
    const withOutcome = (el, key, pad) => { const o = outcome(key); return o ? el.child(pad ? pad(o) : o) : el; };
    const inputBox = (id, state, tall) => div().id(id).flex_1().min_w(0).h(tall ? 80 : 34).px(12).py(tall ? 8 : 0).flex().items_center().rounded(8).border_1().border_color(t.border).bg(t.background).cursor_text()
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .child((tall ? Textarea.new(state) : Input.new(state)).size_full().text_size(13.5).text_color(t.foreground));
    const formRow = (label, id, state, tall) => h_flex().gap(10).items_start()
      .child(div().w(80).flex_none().pt(8).text_size(12.5).text_color(t.dim).child(label))
      .child(inputBox(id, state, tall));

    const skillName = (s) => s.name.replace(/^skill:/, "");
    // Skills and prompt templates in one list, by name: a prompt is marked and shown as its /name. Opening either shows
    // its buttons; a skill also shows its SKILL.md. Add to prompt invokes a skill, and pastes "/name " for a prompt.
    const entries = [
      ...(p.skills ?? []).map((s) => ({ kind: "skill", key: `skill:${s.name}`, name: skillName(s), item: s })),
      ...(p.prompts ?? []).map((x) => ({ kind: "prompt", key: `prompt:${x.name}`, name: x.name, item: x })),
    ].filter((e) => match(e.item.name, e.item.description)).sort((a, b) => a.name.localeCompare(b.name));
    const skills = () => entries.map((e, i) => {
      const open = this.open === e.key;
      const prompt = e.kind === "prompt";
      const text = open && !prompt ? this.preview(e.item, found.on, cx) : null;
      const label = prompt ? `/${e.name}` : e.name;
      const labels = { pending: `Adding ${label} to OmO's prompt…`, ok: `${label} added to OmO's prompt (not sent)`, fail: `Could not add ${label}` };
      const body = prompt ? { action: "paste", text: `/${e.name} ` } : { action: "skill", name: e.name };
      return v_flex().id(`skill-${i}`).mt(6).rounded(10).border_1().border_color(open ? t.accent + "66" : t.border).bg(open ? t.surface : t.background)
        .child(h_flex().id(`skill-head-${i}`).p(12).gap(10).items_start().cursor_pointer().hover((st) => st.bg(t.hover))
          .on_click((_e, cx) => { this.open = open ? null : e.key; cx.notify(); })
          .child(svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`).size(13).mt(3).flex_none().text_color(t.dim))
          .child(v_flex().flex_1().min_w(0).gap(3)
            .child(h_flex().gap(8).items_center()
              .child(div().min_w(0).text_size(14).font_semibold().font_family(mono).truncate().child(label))
              .when(prompt, (el) => el.child(div().flex_none().px(6).h(18).flex().items_center().rounded(5).bg(t.ansi5 + "22").text_size(11).text_color(t.ansi5).child("prompt")))
              .when(Boolean(e.item.scope), (el) => el.child(div().flex_none().px(6).h(18).flex().items_center().rounded(5).bg(t.raised).text_size(11).text_color(t.dim).child(e.item.scope))))
            .when(Boolean(e.item.description), (el) => el.child(div().text_size(12.5).text_color(t.muted).when(!open, (el) => el.truncate()).child(e.item.description)))))
        .when(open, (el) => withOutcome(el
          .child(h_flex().px(12).pb(10).gap(8)
            .child(button(`skill-add-${i}`, "Add to prompt", (_e, cx) => this.ask(found, e.key, body, labels, cx), "primary"))
            .when(Boolean(e.item.path), (el) => el.child(button(`skill-copy-${i}`, "Copy path", (_e, cx) => { cx.write_to_clipboard(e.item.path); this.outcomes.set(e.key, { state: "ok", text: "Path copied" }); cx.notify(); })))),
          e.key, (o) => o.px(12).pb(10))
          .when(!prompt, (el) => el.child(div().id(`skill-preview-${i}`).mx(12).mb(12).p(12).max_h(420).rounded(8).bg(t.background).border_1().border_color(t.border).overflow_y_scrollbar()
            .child(text === null ? div().text_size(12.5).text_color(t.dim).child("Loading SKILL.md…")
              : TextView.markdown(`skill-md-${e.key}`, text.replace(/^---\n[\s\S]*?\n---\n/, "")).selectable(true).text_size(13)))));
    });

    // Status dot and text from the snapshot's status/error (older sessions publish neither: enabled is all we know).
    const mcpLook = (m) => {
      const status = String(m.status ?? "").toLowerCase();
      if (status === "disabled" || m.enabled === false) return { text: "disabled", color: t.dim, busy: false };
      if (status === "failed") return { text: "failed", color: t.ansi1, busy: false };
      if (status === "connecting") return { text: "connecting", color: t.ansi3, busy: true };
      if (status === "connected") return { text: "connected", color: t.ansi2, busy: false };
      if (status === "idle") return { text: "starts on first use", color: t.dim, busy: false };
      if (!status) return { text: "not checked yet", color: t.dim, busy: false };
      return { text: m.status, color: t.dim, busy: false };
    };
    const typeToggle = h_flex().id("mcp-add-type").h(28).flex_none().rounded(7).border_1().border_color(t.border).overflow_hidden().text_size(12.5)
      .children(["stdio", "http"].map((kind) => div().id(`mcp-add-type-${kind}`).px(10).h_full().flex().items_center()
        .bg(this.addType === kind ? t.raised : t.background).text_color(this.addType === kind ? t.foreground : t.dim)
        .hover((st) => st.text_color(t.foreground))
        .on_click((_e, cx) => { this.addType = kind; this.addError = null; cx.notify(); })
        .child(kind)));
    const addForm = v_flex().id("mcp-add").mt(6).p(12).gap(8).rounded(10).border_1().border_color(t.accent + "66").bg(t.surface)
      .child(h_flex().gap(10).items_center().pb(2)
        .child(div().flex_1().text_size(14).font_semibold().child("Add MCP server"))
        .child(typeToggle))
      .child(formRow("Name", "mcp-add-name", this.form.name))
      .when(this.addType === "stdio", (el) => el
        .child(formRow("Command", "mcp-add-command", this.form.command))
        .child(formRow("Args", "mcp-add-args", this.form.args))
        .child(formRow("Env", "mcp-add-env", this.form.env, true)))
      .when(this.addType === "http", (el) => el
        .child(formRow("URL", "mcp-add-url", this.form.url))
        .child(formRow("Headers", "mcp-add-headers", this.form.headers, true)))
      .when(Boolean(this.addError), (el) => el.child(div().pl(90).text_size(12.5).text_color(t.ansi1).child(this.addError)))
      .child(h_flex().pt(2).gap(8).items_center()
        .child(div().w(80).flex_none())
        .child(button("mcp-add-submit", "Add server", (_e, cx) => this.submitAdd(cx), "primary"))
        .child(button("mcp-add-cancel", "Cancel", (_e, cx) => { this.adding = false; this.addError = null; cx.notify(); })));
    const addBar = withOutcome(h_flex().mt(10).gap(10).items_center()
      .child(div().flex_1().min_w(0).text_size(12.5).text_color(t.dim).child(`${counts.mcp} server${counts.mcp === 1 ? "" : "s"} in this session`)),
      "mcp-add", (o) => o.flex_none().max_w(320));
    const mcpRows = () => (p.mcp ?? []).filter((m) => match(m.name, m.target, m.source)).map((m, i) => {
      const look = mcpLook(m);
      const key = `mcp:${m.name}`;
      const confirming = this.confirm === key;
      const send = (op, labels, cx) => this.ask(found, key, { action: "mcp", op, name: m.name }, labels, cx);
      return v_flex().id(`mcp-${i}`).mt(6).p(12).gap(8).rounded(10).border_1().border_color(confirming ? t.ansi1 + "66" : t.border)
        .child(h_flex().gap(10).items_start()
          .child(look.busy ? svg(SPINNER).size(12).mt(4).flex_none().text_color(look.color).spin(900) : div().size(9).mt(5).flex_none().rounded(5).bg(look.color))
          .child(v_flex().flex_1().min_w(0).gap(2)
            .child(h_flex().gap(8).items_center()
              .child(div().min_w(0).text_size(14).font_semibold().truncate().child(m.name))
              .child(div().flex_none().px(6).h(18).flex().items_center().rounded(5).bg(t.ansi4 + "22").text_size(11).text_color(t.ansi4).child(m.kind ?? "mcp"))
              .when(Boolean(look.text), (el) => el.child(div().flex_none().text_size(12).text_color(look.color).child(look.text))))
            .when(Boolean(m.target), (el) => el.child(div().text_size(12.5).font_family(mono).text_color(t.muted).truncate().child(m.target)))
            .child(div().text_size(11.5).text_color(t.dim).truncate().child(m.source ?? ""))
            .when(String(m.status ?? "").toLowerCase() === "failed" && Boolean(m.error), (el) => el.child(div().pt(2).text_size(12.5).text_color(t.ansi1).child(String(m.error)))))
          .child(confirming
            ? h_flex().flex_none().gap(6).items_center()
              .child(div().text_size(12.5).text_color(t.ansi1).child("Remove?"))
              .child(button(`mcp-remove-yes-${i}`, "Remove", (_e, cx) => { this.confirm = null; send("remove", { pending: `Removing ${m.name}…`, ok: `${m.name} removed`, fail: `Could not remove ${m.name}` }, cx); }, "danger"))
              .child(button(`mcp-remove-no-${i}`, "Keep", (_e, cx) => { this.confirm = null; cx.notify(); }))
            : h_flex().flex_none().gap(6).items_center()
              .child(button(`mcp-reconnect-${i}`, "Reconnect", (_e, cx) => send("reconnect", { pending: `Reconnecting ${m.name}…`, ok: `${m.name} reconnected`, fail: `Could not reconnect ${m.name}` }, cx)))
              .when(m.removable !== false, (el) => el.child(button(`mcp-remove-${i}`, "Remove", (_e, cx) => { this.confirm = key; cx.notify(); })))))
        .when(Boolean(this.outcomes.get(key)), (el) => el.child(outcome(key).pl(19)));
    });
    const mcp = () => [addBar, ...(this.adding ? [addForm] : []), ...mcpRows()];

    const list = this.view === "mcp" ? mcp() : skills();
    const empty = this.view === "mcp" ? counts.mcp === 0 : list.length === 0;
    const body = v_flex().id("plugins-body").flex_1().min_h(0).px(16).pb(18).overflow_y_scrollbar()
      .child(div().id("plugin-search").mt(12).h(34).px(12).flex().items_center().rounded(8).border_1().border_color(t.border).bg(t.surface).cursor_text()
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation()).child(Input.new(this.search).h_full().w_full().text_size(13.5).text_color(t.foreground)))
      .when(empty, (el) => el.child(div().pt(14).text_size(13).text_color(t.dim).child(q ? "Nothing matches" : "Nothing here in this session")))
      .children(list);
    return card.child(header).child(tabs).child(body);
  }
}
