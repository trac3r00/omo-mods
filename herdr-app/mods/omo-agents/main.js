// Agents: everything the focused OmO session has running for it: the session itself, its subagents (nested ones
// indented under their parent), and its background work (monitors, background commands, eval cells, DAG runs);
// click a subagent or DAG node for its details and to open, message or stop it. Runners: the session's omo-runner
// hosts (reachable or not, with their session counts) and the sessions running there; click one for its details and
// to open, message, stop, pull from or resume it. Automations: the session's timed stops and pauses. Reads what omo-mods publishes per OmO terminal under <data>/dashboard (roster/,
// jobs/, hud/, automations/) and asks the session for changes through <data>/dashboard/requests/<terminal>/; the
// session answers each request in <terminal>.result.json {id, ok, error?, at} (only its latest answer is kept).

import { View, div, image, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, TextView } from "gpui-base";
import { appHome, focused, home, nextCommand, panes, props, readTextFile, run, settings, theme, watchFolder, window } from "herdr";
import { remoteText, sendPanelRequest, liveSession } from "./remote.js";

// A host read Herdr dropped (a mod reload can strand one) never settles; after this long the file is read again.
const LOAD_MS = 10_000;

// Polling stops while macOS hides the window (another Space, minimized, covered); the next tick after it shows again catches up.
const windowHidden = () => window()?.visible === false;

const STALE_MS = 24 * 3600_000;
const ANSWER_MS = 20_000;
const OPEN_MS = 4000;
const KIND = { monitor: ["monitor", "◉"], background: ["command", "▶"], eval: ["eval", "⌁"], dag: ["DAG", "◇"] };
const VIEWS = [["agents", "Agents"], ["runners", "Handoffs"], ["automations", "Automations"]];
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
  const raw = await Promise.race([readTextFile(`${appHome()}/mods/omo-agents/paths.json`).catch(() => null), cx.sleep(LOAD_MS).then(() => null)]);
  try { return JSON.parse(raw ?? "{}").dataDir || fallback; } catch { return fallback; }
}

const safe = (address) => address.replace(/[^\w.-]/g, "_");
const parseJson = (raw) => { try { return raw ? JSON.parse(raw) : null; } catch { return null; } };
const relData = (path) => path.replaceAll("\\", "/").replace(/^.*?\/\.omo\/agent\/omo-mods(?=\/|$)/, ".omo/agent/omo-mods");
// A markdown fence longer than any backtick run inside, so a log cannot break out of its block.
const fence = (text) => "`".repeat(Math.max(3, ...Array.from(String(text).matchAll(/`+/g), (m) => m[0].length + 1)));
const code = (text) => { const f = fence(text); return `${f}\n${text}\n${f}`; };

function request(dir, on, id, body) {
  const folder = `${on ? relData(dir) : dir}/dashboard/requests/${safe(id)}`;
  return sendPanelRequest(folder, body, on);
}

const readData = (dir, on, rel) => (on
  ? remoteText(`.omo/agent/omo-mods/${rel}`, on)
  : readTextFile(`${dir}/${rel}`)).catch(() => null);

const explain = (error) => (/unknown panel action/i.test(error ?? "") ? "this session's omo-mods build has no such action yet; restart OmO on the current build" : error || "failed");

function compact(n) {
  if (typeof n !== "number") return "";
  if (n >= 1e6) return `${+(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `${+(n / 1e3).toFixed(1)}K`;
  return String(n);
}

function span(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h}h ${m % 60}m` : `${Math.floor(h / 24)}d`;
}

function countdown(ms) {
  if (ms <= 0) return "due now";
  const s = Math.ceil(ms / 1000);
  if (s < 600) return `in ${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s`;
  return `in ${span(ms)}`;
}

const pad = (n) => String(n).padStart(2, "0");
const clock = (ms) => { const d = new Date(ms); return `${d.getHours() % 12 || 12}:${pad(d.getMinutes())} ${d.getHours() < 12 ? "AM" : "PM"}`; };

// A subagent's monitor tab holds no session of its own: the local terminals in other tabs whose agent slots
// (dashboard/agents/<terminal>.json, read by `slotsOf`) name this tab, so the panel shows the session that opened it.
const monitorOwners = (tab, all, slotsOf) => [...new Set(all.filter((p) => p.terminal && p.tab !== tab && !p.terminal.includes("/")).map((p) => p.terminal))]
  .filter((address) => slotsOf(address)?.slots?.some((slot) => slot.tabId === tab));

export default class OmoAgents extends View {
  init(_props, cx) {
    this.cache = new Map();
    this.stale = new Set();
    this.loading = new Map();
    // The usual folder until paths.json is read, so the panel never waits on that read to show a session.
    this.dir = `${home()}/.omo/agent/omo-mods`;
    this.folded = new Set();
    // A copy given props {terminal, view} (a tab or split beside one session) sticks to that session and starts on that view.
    const given = props() ?? {};
    this.pin = typeof given.terminal === "string" && given.terminal ? given.terminal : null;
    const first = VIEWS.some(([id]) => id === given.view) ? given.view : localStorage.getItem("view");
    this.view = VIEWS.some(([id]) => id === first) ? first : "agents";
    this.openRows = new Set();
    this.logs = new Set();
    this.inputs = new Map();
    this.draft = { scope: null, input: InputState.new({ placeholder: "Describe a task for a subagent…" }) };
    this.confirm = null;
    this.outcomes = new Map();
    this.pending = new Map();
    this.settling = false;
    this.ticking = false;
    this.addKind = "stop";
    this.addError = null;
    this.addMinutes = InputState.new({ placeholder: "minutes", value: "30" });
    this.addMinutes.on("submit", (_e, cx) => this.submitAutomation(cx));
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
    // Elapsed times move without a file change; another machine's files are read again every few seconds.
    cx.timer.every(3000, (cx) => { if (windowHidden()) return; expire(cx, (key) => key.startsWith("runner/") || Boolean(key.split("|")[1])); cx.notify(); });
    cx.timer.every(1000, (cx) => {
      if (windowHidden()) return;
      this.settle(cx);
      this.check?.(cx);
      if (this.ticking && this.view === "automations") cx.notify();
    });
    cx.spawn(async (cx) => {
      for (;;) {
        const command = await nextCommand();
        if (VIEWS.some(([id]) => id === command)) { this.view = command; localStorage.setItem("view", command); }
        cx.notify();
      }
    });
  }

  // One async read per "file|machine" key; an expired key is read again while the last value stays shown.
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
    const inTab = this.pin ? [] : all.filter((p) => p.tab === f?.tab && p.terminal).map((p) => p.terminal);
    const own = new Set([this.pin ?? f?.terminal, ...inTab].filter(Boolean));
    const owners = () => (f && !this.pin ? monitorOwners(f.tab, all, (address) => this.read(`dashboard/agents/${safe(address)}.json`, null, cx)) : []);
    for (const list of [() => own, owners]) for (const address of list()) {
      const [on, id] = address.includes("/") ? address.split("/") : [null, address];
      const live = liveSession(address, all.find(p => p.terminal === address), rel => this.read(rel, on, cx));
      // An SSH child's terminal id belongs to the launcher, never the runner.
      if (live?.report.ssh) return { address, on, ...live };
      const hud = this.read(`dashboard/hud/${safe(id)}.json`, on, cx);
      const freshHud = typeof hud?.updatedAt === "number" && Date.now() - hud.updatedAt < STALE_MS;
      if (!freshHud && !live) continue;
      const roster = this.read(`dashboard/roster/${safe(id)}.json`, on, cx);
      if (!roster || (freshHud && hud.sessionId && roster.sessionId && hud.sessionId !== roster.sessionId)
        || (!freshHud && !(Date.now() - roster.updatedAt < STALE_MS))) {
        return { address, on, id, report: live?.report ?? { message: hud.now }, hud: freshHud ? hud : null };
      }
      return {
        address, on, id, hud: freshHud ? hud : null, roster,
        jobs: this.read(`dashboard/jobs/${safe(id)}.json`, on, cx),
        automations: this.read(`dashboard/automations/${safe(id)}.json`, on, cx),
      };
    }
    return null;
  }

  // Sends one request and keeps its outcome under `key` (the place that asked): pending, then the session's answer.
  ask(found, key, body, labels, cx, done) {
    if (!found?.roster || this.pick(cx)?.roster !== found.roster) return;
    this.outcomes.set(key, { state: "pending", text: labels.pending });
    cx.spawn(async (cx) => {
      let result;
      try {
        const rid = await request(this.dir, found.on, found.id, body);
        result = await new Promise((resolve) => this.pending.set(rid, { on: found.on, id: found.id, resolve, at: Date.now() }));
      } catch (e) { result = { ok: false, error: e?.message ?? String(e) }; }
      this.outcomes.set(key, result.ok
        ? result.data?.queued === true ? { state: "queued", text: "Queued: runs when this turn ends" } : { state: "ok", text: labels.ok }
        : { state: "bad", text: `${labels.fail}: ${explain(result.error)}` });
      if (result.ok) done?.();
      cx.notify();
    });
    cx.notify();
  }

  settle(cx) {
    if (!this.pending.size || this.settling) return;
    this.settling = true;
    cx.spawn(async (cx) => {
      try {
        const now = Date.now();
        for (const [rid, p] of [...this.pending]) {
          const res = parseJson(await readData(this.dir, p.on, `dashboard/requests/${safe(p.id)}.result.json`));
          const answer = res?.id === rid ? res : res?.recent?.findLast?.(r => r?.id === rid);
          if (answer) { this.pending.delete(rid); p.resolve(answer); }
          else if (now - p.at > (p.deadline ?? ANSWER_MS)) { this.pending.delete(rid); p.resolve({ ok: false, error: `no answer from the session in ${Math.round((p.deadline ?? ANSWER_MS) / 1000)} s (is it running on the current omo-mods?)` }); }
        }
      } finally { this.settling = false; }
      cx.notify();
    });
  }

  // Opens or closes a row's detail card; a row with an id to message gets its own input (kind: "agent" or "runner").
  toggleRow(key, id, cx, kind = "agent") {
    if (this.openRows.has(key)) this.openRows.delete(key);
    else {
      this.openRows.add(key);
      if (id && !this.inputs.has(key)) {
        const state = InputState.new({ placeholder: kind === "runner" ? "Message this runner…" : "Message this agent…" });
        state.on("submit", (_e, cx) => (kind === "runner" ? this.runnerMessage(key, id, cx) : this.message(key, id, cx)));
        this.inputs.set(key, state);
      }
    }
    cx.notify();
  }

  message(key, taskId, cx) {
    const found = this.pick(cx);
    const state = this.inputs.get(key);
    const text = state?.value().trim() ?? "";
    if (!found || !text) return;
    this.ask(found, `agent:${key}`, { action: "agent", op: "message", taskId, text }, { pending: "Sending…", ok: "Message delivered", fail: "Could not send" }, cx, () => state.set_value(""));
  }

  runnerMessage(key, id, cx) {
    const found = this.pick(cx);
    const state = this.inputs.get(key);
    const text = state?.value().trim() ?? "";
    if (!found || !text) return;
    this.ask(found, `runner:${key}`, { action: "runner", op: "message", runnerId: id, text }, { pending: "Sending…", ok: "Message delivered", fail: "Could not send" }, cx, () => state.set_value(""));
  }

  // Opens the task's monitor tab: through the session (agent open) when it answers within a few seconds, else from here
  // (an older omo-mods build has no such action, or the session is busy).
  openMonitor(found, key, name, taskId, cx) {
    if (!taskId || !found?.roster || this.pick(cx)?.roster !== found.roster) return;
    const okey = `agent:${key}`;
    const here = () => run("tab.new", { name: name || taskId, mod: "omo-agent-view", props: { taskId, owner: found.id, machine: found.on } });
    this.outcomes.set(okey, { state: "pending", text: "Opening…" });
    cx.spawn(async (cx) => {
      let result;
      try {
        const rid = await request(this.dir, found.on, found.id, { action: "agent", op: "open", taskId });
        result = await new Promise((resolve) => this.pending.set(rid, { on: found.on, id: found.id, resolve, at: Date.now(), deadline: OPEN_MS }));
      } catch (e) { result = { ok: false, error: e?.message ?? String(e) }; }
      if (!result.ok) here();
      this.outcomes.set(okey, { state: "ok", text: result.ok ? "Opened in a tab" : `Opened from here (${explain(result.error)})` });
      cx.notify();
    });
    cx.notify();
  }

  submitAutomation(cx) {
    const found = this.pick(cx);
    if (!found?.roster) return;
    const minutes = Number(this.addMinutes.value().trim());
    if (!(minutes > 0) || minutes > 7 * 24 * 60) { this.addError = "Minutes must be a number above 0 (up to a week)"; cx.notify(); return; }
    this.addError = null;
    this.ask(found, "auto:add", { action: "automation", op: "add", kind: this.addKind, minutes },
      { pending: `Scheduling ${this.addKind} in ${minutes}m…`, ok: `${this.addKind === "pause" ? "Pause" : "Stop"} scheduled in ${minutes}m`, fail: "Could not schedule" }, cx);
  }

  render(cx) {
    const t = theme();
    const now = Date.now();
    const found = this.pick(cx);
    const card = v_flex().id("omo-agents").size_full().min_h(0).rounded(10).overflow_hidden().bg(t.background).border_1().border_color(t.border).text_color(t.foreground).text_size(14.5);
    const header = (right) => h_flex().h(50).flex_none().px(16).gap(10).items_center().border_b(1).border_color(t.border)
      .child(h_flex().h(30).rounded(8).border_1().border_color(t.border).overflow_hidden().text_size(14)
        .children(VIEWS.map(([id, label]) => div().id(`view-${id}`).px(12).h_full().flex().items_center()
          .bg(this.view === id ? t.raised : t.background).text_color(this.view === id ? t.foreground : t.dim).font_semibold()
          .hover((st) => st.text_color(t.foreground))
          .on_click((_e, cx) => { this.view = id; localStorage.setItem("view", id); cx.notify(); })
          .child(label))))
      .child(div().flex_1().min_w(0).truncate().text_right().text_size(12.5).text_color(t.dim).child(right ?? ""));
    if (!found) {
      return card.child(header()).child(v_flex().flex_1().items_center().justify_center().gap(10).p(24)
        .child(svg("mods/omo-tabs/bot.svg").size(32).text_color(t.dim))
        .child(div().text_size(14.5).text_color(t.muted).child("No OmO session in this tab"))
        .child(div().text_size(13).text_color(t.dim).child("Focus a pane running OmO to see its subagents, runners, background work and automations.")));
    }
    const { address, hud, roster, report, job } = found;
    if (!roster) {
      const todo = job?.todo;
      const message = job?.last || report.message || hud?.now;
      return card.child(v_flex().id("agents-summary").flex_1().min_h(0).p(16).gap(10).overflow_y_scrollbar()
        .child(div().text_size(16).font_semibold().child("Agents · Read-only"))
        .child(div().font_semibold().child(job?.title || hud?.sessionName || address))
        .child(div().text_color(t.accent).child(`${job?.runner || address} · ${job?.state || report.status || "Status unavailable"}`))
        .when(Boolean(todo), el => el.child(div().child(`${todo.done}/${todo.total} tasks${todo.current ? ` · ${todo.current}` : ""}`)))
        .when(Boolean(message), el => el.child(div().child(message)))
        .child(div().text_size(13).text_color(t.dim).child(report.ssh
          ? "SSH provides status only. The launcher cannot list or control the remote session’s agents or automations."
          : "No agent roster is available. Agent controls require an OmO session publishing its roster through omo-mods.")));
    }
    const sameSession = (doc) => doc && (!doc.sessionId || !roster?.sessionId || doc.sessionId === roster.sessionId);
    const button = (id, label, onClick, look) => div().id(id).h(28).px(10).flex().flex_none().items_center().rounded(7).text_size(12.5)
      .bg(look === "primary" ? t.accent : look === "danger" ? t.ansi1 : t.raised)
      .text_color(look === "primary" ? t.accent_foreground ?? t.background : look === "danger" ? t.background : t.foreground)
      .hover((s) => s.bg(look === "primary" ? t.accent : look === "danger" ? t.ansi1 : t.hover)).on_click(onClick).child(label);
    const outcome = (key) => {
      const o = this.outcomes.get(key);
      if (!o) return null;
      const color = o.state === "bad" ? t.ansi1 : o.state === "ok" ? t.ansi2 : o.state === "queued" ? t.accent : t.dim;
      return h_flex().gap(6).items_start().text_size(12.5).text_color(color)
        .child(o.state === "pending" ? svg(SPINNER).size(12).mt(3).flex_none().text_color(color).spin(900) : div().flex_none().child(o.state === "ok" ? "✓" : o.state === "queued" ? "·" : "✗"))
        .child(div().flex_1().min_w(0).child(o.text));
    };
    const chip = (text, color) => div().flex_none().px(7).h(20).flex().items_center().rounded(5).bg(color + "22").text_size(11.5).text_color(color).child(text);
    const stateLook = (state) => ({
      running: [null, t.working], done: ["✓", t.ansi2], failed: ["✗", t.ansi1], queued: ["◌", t.dim], cancelled: ["⊘", t.dim], interrupted: ["⏸", t.ansi3],
    })[state] ?? ["·", t.dim];
    const stateIcon = (state) => {
      const [glyph, color] = stateLook(state);
      return glyph === null ? svg(SPINNER).size(14).flex_none().text_color(color).spin(900)
        : div().w(14).flex_none().text_size(14).text_color(color).child(glyph);
    };
    const fraction = (x) => (typeof x?.progress === "number" ? Math.min(1, Math.max(0, x.progress)) : x?.todo?.total > 0 ? x.todo.done / x.todo.total : null);
    const pct = (frac) => `${Math.round(frac * 100)}%`;
    // A thin meter: a known fraction fills it; unknown but running slides a segment; nothing when idle and unknown.
    const meter = (frac, label, live, w = 56) => (frac === null && !live ? null : h_flex().flex_none().gap(6).items_center()
      .child(div().relative().overflow_hidden().w(w).h(5).rounded(3).bg(t.raised)
        .when(frac !== null, (el) => el.child(div().h_full().rounded(3).bg(frac >= 1 ? t.ansi2 : t.working).w(`${(frac * 100).toFixed(1)}%`)))
        .when(frac === null, (el) => el.child(div().absolute().top_0().h_full().w(Math.round(w / 3)).rounded(3).bg(t.working).loop("left", { from: 0, to: w - Math.round(w / 3), period: 1100 }))))
      .child(div().flex_none().text_size(12).text_color(frac !== null && frac >= 1 ? t.ansi2 : t.dim).child(label ? String(label) : frac === null ? "" : pct(frac))));
    const chevron = (id, open, onClick, mt = 2) => div().id(id).size(20).mt(mt).flex_none().flex().items_center().justify_center().rounded(5).cursor_pointer().hover((st) => st.bg(t.hover))
      .on_click((e, cx) => { cx.stop_propagation(); onClick(e, cx); })
      .child(svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`).size(12).text_color(t.dim));
    const section = (label, count, id) => h_flex().id(`sec-${id}`).pt(18).pb(8).gap(8).items_center().cursor_pointer()
      .on_click((_e, cx) => { this.folded.has(id) ? this.folded.delete(id) : this.folded.add(id); cx.notify(); })
      .child(svg(`mods/workspace-chrome/chevron-${this.folded.has(id) ? "right" : "down"}.svg`).size(12).flex_none().text_color(t.dim))
      .child(div().flex_none().text_size(12).font_medium().text_color(t.dim).child(label))
      .child(div().flex_none().text_size(12).text_color(t.muted).child(count))
      .child(div().flex_1().h(1).bg(t.border));
    const tile = (id, label, value, color, onClick) => v_flex().id(id).flex_1().min_w(0).py(10).px(12).gap(2).rounded(10).border_1()
      .border_color(value > 0 ? color + "66" : t.border).bg(value > 0 ? color + "14" : t.surface)
      .when(Boolean(onClick), (el) => el.cursor_pointer().hover((st) => st.bg(t.hover)).on_click(onClick))
      .child(div().text_size(22).font_semibold().text_color(value > 0 ? color : t.dim).child(String(value)))
      .child(div().text_size(11.5).font_medium().text_color(t.dim).child(label));
    const showView = (id) => (_e, cx) => { this.view = id; localStorage.setItem("view", id); cx.notify(); };

    const allSubagents = roster.subagents ?? [];
    const dags = roster.dags ?? [];
    const subagents = allSubagents.filter((s) => !s.dagRunId || !dags.some((d) => d.id === s.dagRunId));
    const runners = roster.runners ?? [];
    const scope = `${address}:${roster.sessionId}`;
    const hasJobs = Boolean(roster.sessionId && found.jobs?.sessionId === roster.sessionId && Array.isArray(found.jobs.jobs));
    const jobs = (hasJobs ? found.jobs.jobs : []).slice().sort((a, b) => Number(a.endedAt !== undefined) - Number(b.endedAt !== undefined) || (b.startedAt ?? 0) - (a.startedAt ?? 0));
    const jobKey = j => `${scope}:${j.kind}:${j.id}`;
    const showJobs = j => (_e, cx) => {
      this.jobsFirst = scope;
      this.folded.delete("bg");
      if (j) this.openRows.add(jobKey(j));
      showView("agents")(_e, cx);
    };
    const nodeState = (st) => (/run|active|start/i.test(st) ? "running" : /done|complete|succe/i.test(st) ? "done" : /fail|error/i.test(st) ? "failed" : /cancel|skip/i.test(st) ? "cancelled" : "queued");
    const dagLive = (d) => !d.endedAt && !/done|complete|failed|cancel/i.test(d.state ?? "");
    const dagFraction = (d) => (typeof d.progress === "number" ? Math.min(1, Math.max(0, d.progress)) : (d.nodes ?? []).length ? d.nodes.filter((n) => nodeState(n.state) === "done").length / d.nodes.length : null);
    const running = allSubagents.filter((s) => s.state === "running").length;
    const liveDags = dags.filter(dagLive).length;
    const liveJobs = jobs.filter((j) => j.endedAt === undefined).length;
    const liveRunners = runners.filter((r) => r.live).length;

    // Everything running right now, for the strip at the top: its own meter each, and their average where known.
    const work = [
      ...allSubagents.filter((s) => s.state === "running").map((s, i) => ({ id: `sa-${s.id ?? i}`, glyph: "◆", label: s.name || s.id, frac: fraction(s), text: s.progressLabel, open: s.id ? (_e, cx) => this.openMonitor(found, s.id, s.name, s.id, cx) : showView("agents") })),
      ...dags.filter(dagLive).map((d) => ({ id: `dag-${d.id}`, glyph: "◇", label: d.name ?? d.id, frac: dagFraction(d), text: d.progressLabel, open: showView("agents") })),
      ...jobs.filter((j) => j.endedAt === undefined).map((j, i) => ({ id: `job-${i}`, glyph: KIND[j.kind]?.[1] ?? "·", label: j.description, frac: fraction(j), text: j.progressLabel, open: showJobs(j) })),
      ...runners.filter((r) => r.live).map((r, i) => ({ id: `rn-${r.id ?? i}`, glyph: "⇅", label: r.name || r.id, frac: fraction(r), text: r.progressLabel, open: showView("runners") })),
    ];
    const known = work.filter((w) => w.frac !== null);
    const aggregate = known.length ? known.reduce((a, w) => a + w.frac, 0) / known.length : null;
    const counts = [[running, "agent"], [liveDags, "DAG"], [liveJobs, "job"], [liveRunners, "runner"]].filter(([n]) => n > 0).map(([n, w]) => `${n} ${w}${n === 1 ? "" : "s"}`).join(" · ");
    const strip = v_flex().id("background-strip").mt(14).p(12).gap(8).rounded(10).border_1().border_color(work.length ? t.working + "55" : t.border).bg(work.length ? t.working + "0d" : t.surface)
      .child(h_flex().gap(10).items_center()
        .child(work.length ? svg(SPINNER).size(14).flex_none().text_color(t.working).spin(900) : div().size(8).m(3).flex_none().rounded(4).bg(t.dim))
        .child(div().flex_none().text_size(12).font_medium().text_color(t.dim).child("BACKGROUND"))
        .child(div().flex_none().text_size(13.5).font_medium().text_color(work.length ? t.foreground : t.muted).child(work.length ? `${work.length} running` : "nothing running"))
        .child(div().relative().overflow_hidden().flex_1().h(6).rounded(3).bg(t.raised)
          .when(aggregate !== null, (el) => el.child(div().h_full().rounded(3).bg(t.working).w(`${(aggregate * 100).toFixed(1)}%`)))
          .when(aggregate === null && work.length > 0, (el) => el.child(div().h_full().rounded(3).bg(t.working).loop("opacity", { from: 0.2, to: 0.85, period: 1300 }))))
        .child(div().w(44).flex_none().text_right().text_size(12.5).font_medium().text_color(aggregate === null ? t.dim : t.foreground)
          .tooltip(known.length ? `average of ${known.length} of ${work.length} with known progress` : "no item reports progress yet")
          .child(aggregate === null ? (work.length ? "…" : "—") : pct(aggregate)))
        .when(Boolean(counts), (el) => el.child(div().flex_none().text_size(12).text_color(t.dim).child(counts))))
      .when(work.length > 0, (el) => el.child(h_flex().gap(6).flex_wrap().children(work.map((w) => h_flex().id(`bg-${w.id}`).h(24).px(8).gap(6).items_center().rounded(6).bg(t.raised).text_size(12).cursor_pointer()
        .hover((st) => st.bg(t.hover)).on_click(w.open)
        .child(div().flex_none().text_color(t.dim).child(w.glyph))
        .child(div().max_w(200).min_w(0).truncate().text_color(t.foreground).child(String(w.label ?? "")))
        .child(meter(w.frac, w.text, true, 36))))));

    // The card under a clicked row: what the roster knows about that agent, and how to open, message or stop it.
    const detail = (key, taskId, s, state, indent) => {
      const [glyph, color] = stateLook(state);
      const field = (label, value) => h_flex().gap(10).items_start()
        .child(div().w(72).flex_none().pt(1).text_size(12).text_color(t.dim).child(label))
        .child(div().flex_1().min_w(0).text_size(13).text_color(t.muted).child(value));
      const okey = `agent:${key}`;
      const confirming = this.confirm === key;
      const live = state === "running" || state === "queued";
      return v_flex().id(`detail-${key}`).ml(indent).mr(10).mb(6).p(12).gap(6).rounded(10).border_1().border_color(t.accent + "55").bg(t.surface)
        .child(h_flex().gap(8).items_center().pb(2)
          .child(stateIcon(state))
          .child(div().text_size(13.5).font_medium().text_color(glyph === null ? t.working : color).child(state ?? "?"))
          .when(Boolean(s?.agent), (el) => el.child(chip(s.agent, t.ansi5)))
          .when(Boolean(taskId), (el) => el.child(div().flex_1().min_w(0).truncate().text_right().text_size(12).text_color(t.dim).child(taskId))))
        .child(field("Model", s?.model ?? "?"))
        .when(Boolean(s?.activity), (el) => el.child(field("Activity", s.activity)))
        .when(Boolean(s?.todo?.total), (el) => el.child(h_flex().gap(10).items_center()
          .child(div().w(72).flex_none().text_size(12).text_color(t.dim).child("Todo"))
          .child(div().flex_1().h(6).rounded(3).bg(t.raised).child(div().h_full().rounded(3).bg(s.todo.done === s.todo.total ? t.ansi2 : t.working).w(`${(s.todo.done / s.todo.total * 100).toFixed(1)}%`)))
          .child(div().flex_none().text_size(12.5).text_color(t.muted).child(`${s.todo.done}/${s.todo.total}`))))
        .when(typeof s?.progress === "number", (el) => el.child(h_flex().gap(10).items_center()
          .child(div().w(72).flex_none().text_size(12).text_color(t.dim).child("Progress"))
          .child(meter(fraction(s), s.progressLabel, state === "running", 160))))
        .child(field("Usage", [typeof s?.tokens === "number" ? `${compact(s.tokens)} tokens` : null, typeof s?.cost === "number" ? `$${s.cost.toFixed(2)}` : null].filter(Boolean).join(" · ") || "?"))
        .child(field("Time", s?.startedAt ? `started ${clock(s.startedAt)} · ${s.endedAt ? `ran ${span(s.endedAt - s.startedAt)}, ended ${span(now - s.endedAt)} ago` : `${span(now - s.startedAt)} elapsed`}` : "?"))
        .when(Boolean(taskId), (el) => el
          .when(this.inputs.has(key), (el) => el.child(h_flex().pt(6).gap(8).items_center()
            .child(div().id(`msg-${key}`).flex_1().min_w(0).h(32).px(10).flex().items_center().rounded(8).border_1().border_color(t.border).bg(t.background).cursor_text()
              .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
              .child(Input.new(this.inputs.get(key)).h_full().w_full().text_size(13).text_color(t.foreground)))
            .child(button(`send-${key}`, "Send", (_e, cx) => this.message(key, taskId, cx), "primary"))))
          .child(h_flex().pt(2).gap(8).items_center()
            .child(button(`open-${key}`, "Open monitor", (_e, cx) => this.openMonitor(found, key, s?.name, taskId, cx)))
            .child(div().flex_1())
            .when(live && !confirming, (el) => el.child(button(`stop-${key}`, "Stop", (_e, cx) => { this.confirm = key; cx.notify(); })))
            .when(live && confirming, (el) => el
              .child(div().text_size(12.5).text_color(t.ansi1).child("Stop this agent?"))
              .child(button(`stop-yes-${key}`, "Stop", (_e, cx) => { this.confirm = null; this.ask(found, okey, { action: "agent", op: "cancel", taskId }, { pending: "Stopping…", ok: "Stop requested", fail: "Could not stop" }, cx); }, "danger"))
              .child(button(`stop-no-${key}`, "Keep", (_e, cx) => { this.confirm = null; cx.notify(); })))))
        .when(Boolean(this.outcomes.get(okey)), (el) => el.child(outcome(okey)));
    };

    if (this.view === "automations") {
      const doc = sameSession(found.automations) ? found.automations : null;
      const items = (doc?.items ?? []).slice().sort((a, b) => {
        const wa = a.state === "waiting", wb = b.state === "waiting";
        if (wa !== wb) return wa ? -1 : 1;
        return wa ? (a.dueAt ?? 0) - (b.dueAt ?? 0) : (b.createdAt ?? 0) - (a.createdAt ?? 0);
      });
      const waiting = items.filter((a) => a.state === "waiting");
      this.ticking = waiting.some((a) => typeof a.dueAt === "number" && a.dueAt - now < 600_000);
      const kindLook = (kind) => (kind === "stop" ? ["⏹", t.ansi1] : kind === "pause" ? ["⏸", t.ansi3] : ["◷", t.ansi4]);
      const stateChip = (a) => {
        if (a.state === "waiting") return chip(typeof a.dueAt === "number" ? countdown(a.dueAt - now) : "waiting", t.working);
        if (a.state === "fired") return chip("fired", t.ansi2);
        if (a.state === "cancelled") return chip("cancelled", t.dim);
        return chip(a.state ?? "?", t.muted);
      };
      const rows = items.map((a, i) => {
        const [glyph, color] = kindLook(a.kind);
        const okey = `auto:${a.id ?? i}`;
        const gone = a.state !== "waiting";
        return v_flex().id(`auto-${a.id ?? i}`).mt(6).p(12).gap(6).rounded(10).border_1().border_color(gone ? t.border : color + "55").bg(gone ? t.background : t.surface)
          .when(gone, (el) => el.opacity(0.7))
          .child(h_flex().gap(10).items_start()
            .child(div().w(18).flex_none().pt(1).text_size(15).text_color(gone ? t.dim : color).child(glyph))
            .child(v_flex().flex_1().min_w(0).gap(2)
              .child(h_flex().gap(8).items_center()
                .child(div().min_w(0).truncate().text_size(14).font_medium().text_color(gone ? t.muted : t.foreground).child(a.label || `${a.kind ?? "automation"}`))
                .child(stateChip(a))
                .when(Boolean(a.source), (el) => el.child(chip(a.source, t.ansi6))))
              .child(div().text_size(12).text_color(t.dim).truncate().child([
                typeof a.dueAt === "number" ? `due ${clock(a.dueAt)}` : null,
                typeof a.createdAt === "number" ? `added ${span(now - a.createdAt)} ago` : null,
              ].filter(Boolean).join(" · ")))
              .when(Boolean(a.detail), (el) => el.child(div().text_size(12.5).text_color(t.muted).child(String(a.detail)))))
            .when(a.state === "waiting", (el) => el.child(button(`auto-cancel-${a.id ?? i}`, "Cancel", (_e, cx) =>
              this.ask(found, okey, { action: "automation", op: "cancel", id: a.id }, { pending: "Cancelling…", ok: "Cancelled", fail: "Could not cancel" }, cx)))))
          .when(Boolean(this.outcomes.get(okey)), (el) => el.child(outcome(okey).pl(28)));
      });
      const kindToggle = h_flex().id("auto-kind").h(32).flex_none().rounded(8).border_1().border_color(t.border).overflow_hidden().text_size(13)
        .children([["stop", "Stop"], ["pause", "Pause"]].map(([kind, label]) => div().id(`auto-kind-${kind}`).px(12).h_full().flex().items_center()
          .bg(this.addKind === kind ? t.raised : t.background).text_color(this.addKind === kind ? t.foreground : t.dim)
          .hover((st) => st.text_color(t.foreground))
          .on_click((_e, cx) => { this.addKind = kind; cx.notify(); })
          .child(label)));
      const addRow = v_flex().mt(14).p(12).gap(8).rounded(10).border_1().border_color(t.border).bg(t.surface)
        .child(h_flex().gap(8).items_center()
          .child(kindToggle)
          .child(div().flex_none().text_size(13).text_color(t.muted).child("after"))
          .child(div().id("auto-minutes").w(84).h(32).px(10).flex().items_center().rounded(8).border_1().border_color(t.border).bg(t.background).cursor_text()
            .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
            .child(Input.new(this.addMinutes).h_full().w_full().text_size(13).text_color(t.foreground)))
          .child(div().flex_none().text_size(13).text_color(t.muted).child("min"))
          .child(div().flex_1())
          .child(button("auto-add", "Add", (_e, cx) => this.submitAutomation(cx), "primary")))
        .when(Boolean(this.addError), (el) => el.child(div().text_size(12.5).text_color(t.ansi1).child(this.addError)))
        .when(Boolean(this.outcomes.get("auto:add")), (el) => el.child(outcome("auto:add")));
      const body = v_flex().id("automations-body").flex_1().min_h(0).px(16).pb(18).overflow_y_scrollbar()
        .child(strip)
        .child(addRow)
        .child(section("AUTOMATIONS", `${waiting.length} waiting · ${items.length - waiting.length} done`, "auto"))
        .when(!this.folded.has("auto"), (el) => el
          .when(!doc, (el) => el.child(div().px(10).text_size(13).text_color(t.dim).child(found.automations ? "This session's automations belong to another session id." : "This session runs an omo-mods build that does not publish automations yet; they show here after a restart.")))
          .when(Boolean(doc) && items.length === 0, (el) => el.child(div().px(10).text_size(13).text_color(t.dim).child("No timed stops or pauses")))
          .children(rows));
      return card.child(header(`${waiting.length} waiting`)).child(body);
    }
    this.ticking = false;

    if (this.view === "runners") {
      // Hosts come from the roster when the session publishes them; older sessions only name a host on each runner.
      const hosts = Array.isArray(roster.runnerHosts) ? roster.runnerHosts
        : [...new Set(runners.map((r) => r.host).filter(Boolean))].map((host) => ({ host, reachable: null, sessions: runners.filter((r) => r.host === host).length }));
      const live = runners.filter((r) => r.live).length;
      const reachable = hosts.filter((h) => h.reachable === true).length;
      const sorted = runners.slice().sort((a, b) => Number(Boolean(b.live)) - Number(Boolean(a.live)) || (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
      const hostColor = (h) => (h.reachable === true ? t.ansi2 : h.reachable === false ? t.ansi1 : t.dim);
      const hostChips = hosts.map((h, i) => h_flex().id(`host-${h.host ?? i}`).h(28).px(10).gap(7).flex_none().items_center().rounded(8).border_1().border_color(hostColor(h) + "55").bg(hostColor(h) + "12").text_size(12.5)
        .tooltip(h.detail ?? (h.reachable === true ? "reachable" : h.reachable === false ? "unreachable" : "reachability unknown"))
        .child(div().size(7).flex_none().rounded(4).bg(hostColor(h)))
        .child(div().font_medium().text_color(h.reachable === false ? t.muted : t.foreground).child(h.host ?? "?"))
        .child(div().text_size(11.5).text_color(t.dim).child(`${h.sessions ?? 0} session${h.sessions === 1 ? "" : "s"}`))
        .when(h.reachable === false, (el) => el.child(div().text_size(11.5).text_color(t.ansi1).child("unreachable"))));
      const mono = settings().font_family ?? "JetBrains Mono";
      const bad = (r) => r.failed === true || /fail|stall/i.test(String(r.state ?? ""));
      const stalled = (r) => /stall/i.test(String(r.state ?? ""));
      const runnerColor = (r) => (bad(r) ? t.ansi1 : r.live ? t.working : t.muted);
      const runnerMark = (r) => (bad(r) ? div().w(14).flex_none().text_size(14).text_color(t.ansi1).child(stalled(r) ? "⚠" : "✗")
        : r.live ? svg(SPINNER).size(14).flex_none().text_color(t.working).spin(900) : div().size(9).m(2).flex_none().rounded(5).border(1.5).border_color(t.dim));
      const heartbeat = (r) => (typeof r.lastHeartbeatAt === "number" ? `heartbeat ${span(now - r.lastHeartbeatAt)} ago` : null);
      // The card under a clicked runner: everything the roster knows about that session, and how to reach it.
      const runnerDetail = (key, r) => {
        const okey = `runner:${key}`;
        const confirming = this.confirm === key;
        const field = (label, value, color) => h_flex().gap(10).items_start()
          .child(div().w(72).flex_none().pt(1).text_size(12).text_color(t.dim).child(label))
          .child(div().flex_1().min_w(0).text_size(13).text_color(color ?? t.muted).child(value));
        const send = (op, labels) => (_e, cx) => this.ask(found, okey, { action: "runner", op, runnerId: r.id }, labels, cx);
        const isBad = bad(r);
        const logLines = r.logTail ? String(r.logTail).replace(/\n$/, "").split("\n").length : 0;
        const logOpen = this.logs.has(key);
        const time = [
          typeof r.startedAt === "number" ? `started ${clock(r.startedAt)}` : null,
          typeof r.startedAt === "number" && r.live ? `${span(now - r.startedAt)} elapsed` : null,
          typeof r.updatedAt === "number" ? `updated ${span(now - r.updatedAt)} ago` : null,
        ].filter(Boolean).join(" · ");
        return v_flex().id(`detail-${key}`).ml(34).mr(10).mb(6).p(12).gap(6).rounded(10).border_1().border_color(t.accent + "55").bg(t.surface)
          .child(h_flex().gap(8).items_center().pb(2)
            .child(runnerMark(r))
            .child(div().text_size(13.5).font_medium().text_color(runnerColor(r)).child(r.state ?? (r.live ? "live" : "idle")))
            .child(chip(r.host ?? "?", t.ansi6))
            .when(Boolean(r.id), (el) => el.child(div().flex_1().min_w(0).truncate().text_right().text_size(12).text_color(t.dim).child(String(r.id)))))
          .when(Boolean(r.error), (el) => el.child(field("Error", String(r.error), t.ansi1)))
          .when(Boolean(heartbeat(r)), (el) => el.child(field("Heartbeat", heartbeat(r), stalled(r) ? t.ansi1 : undefined)))
          .when(Boolean(r.sessionId), (el) => el.child(field("Session", String(r.sessionId))))
          .when(Boolean(r.cwd), (el) => el.child(field("Folder", String(r.cwd).replace(home(), "~"))))
          .when(Boolean(r.branch), (el) => el.child(field("Branch", String(r.branch))))
          .child(field("Model", r.model ?? "?"))
          .when(Boolean(r.terminal), (el) => el.child(field("Terminal", String(r.terminal))))
          .when(Boolean(r.activity), (el) => el.child(field("Activity", String(r.activity))))
          .when(Boolean(r.todo?.total), (el) => el.child(h_flex().gap(10).items_center()
            .child(div().w(72).flex_none().text_size(12).text_color(t.dim).child("Todo"))
            .child(div().flex_1().h(6).rounded(3).bg(t.raised).child(div().h_full().rounded(3).bg(r.todo.done === r.todo.total ? t.ansi2 : t.working).w(`${(r.todo.done / r.todo.total * 100).toFixed(1)}%`)))
            .child(div().flex_none().text_size(12.5).text_color(t.muted).child(`${r.todo.done}/${r.todo.total}`))))
          .when(typeof r.progress === "number", (el) => el.child(h_flex().gap(10).items_center()
            .child(div().w(72).flex_none().text_size(12).text_color(t.dim).child("Progress"))
            .child(meter(fraction(r), r.progressLabel, Boolean(r.live) && !isBad, 160))))
          .child(field("Time", time || "?"))
          .child(v_flex().pt(4).gap(6)
            .child(h_flex().id(`log-head-${key}`).h(24).gap(8).items_center().cursor_pointer().rounded(6).hover((st) => st.bg(t.hover))
              .on_click((_e, cx) => { logOpen ? this.logs.delete(key) : this.logs.add(key); cx.notify(); })
              .child(svg(`mods/workspace-chrome/chevron-${logOpen ? "down" : "right"}.svg`).size(12).flex_none().text_color(t.dim))
              .child(div().flex_none().text_size(12).font_medium().text_color(t.dim).child("LOG TAIL"))
              .child(div().flex_none().text_size(12).text_color(t.muted).child(logLines ? `${logLines} line${logLines === 1 ? "" : "s"}` : "nothing yet · Refresh log asks the session for it")))
            .when(logOpen && logLines > 0, (el) => el.child(div().h(Math.min(260, logLines * 19 + 24)).rounded(8).border_1().border_color(t.border).bg(t.background).px(10).py(4).font_family(mono).text_size(12.5)
              .child(TextView.markdown(`log-${key}`, code(String(r.logTail).replace(/\n$/, ""))).selectable(true).scrollable(true)))))
          .when(Boolean(r.id), (el) => el
            .when(this.inputs.has(key), (el) => el.child(h_flex().pt(6).gap(8).items_center()
              .child(div().id(`msg-${key}`).flex_1().min_w(0).h(32).px(10).flex().items_center().rounded(8).border_1().border_color(t.border).bg(t.background).cursor_text()
                .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
                .child(Input.new(this.inputs.get(key)).h_full().w_full().text_size(13).text_color(t.foreground)))
              .child(button(`send-${key}`, "Send", (_e, cx) => this.runnerMessage(key, r.id, cx), "primary"))))
            .child(h_flex().pt(2).gap(8).items_center().flex_wrap()
              .child(button(`open-${key}`, "Open", send("open", { pending: "Opening…", ok: "Opened", fail: "Could not open" })))
              .when(r.canPull === true, (el) => el.child(button(`pull-${key}`, "Pull", send("pull", { pending: "Pulling…", ok: "Pulled", fail: "Could not pull" }))))
              .when(r.canResume === true, (el) => el.child(button(`resume-${key}`, "Resume", send("resume", { pending: "Resuming…", ok: "Resume requested", fail: "Could not resume" }))))
              .when(isBad || !r.live, (el) => el.child(button(`retry-${key}`, "Retry", send("retry", { pending: "Retrying…", ok: "Retry requested", fail: "Could not retry" }), isBad ? "primary" : undefined)))
              .child(button(`log-${key}`, "Refresh log", (_e, cx) => { this.logs.add(key); send("log", { pending: "Fetching the log tail…", ok: "Log tail refreshed", fail: "Could not fetch the log" })(_e, cx); }))
              .child(div().flex_1())
              .when(!confirming, (el) => el.child(button(`stop-${key}`, "Stop", (_e, cx) => { this.confirm = key; cx.notify(); })))
              .when(confirming, (el) => el
                .child(div().text_size(12.5).text_color(t.ansi1).child("Stop this runner?"))
                .child(button(`stop-yes-${key}`, "Stop", (_e, cx) => { this.confirm = null; send("stop", { pending: "Stopping…", ok: "Stop requested", fail: "Could not stop" })(_e, cx); }, "danger"))
                .child(button(`stop-no-${key}`, "Keep", (_e, cx) => { this.confirm = null; cx.notify(); })))))
          .when(Boolean(this.outcomes.get(okey)), (el) => el.child(outcome(okey)));
      };
      const rows = sorted.map((r, i) => {
        const key = `rn-${r.id ?? i}`;
        const open = this.openRows.has(key);
        const isBad = bad(r);
        const sub = [r.model, r.branch, r.cwd ? String(r.cwd).replace(home(), "~") : null, heartbeat(r)].filter(Boolean);
        return v_flex().id(`${key}-wrap`)
          .child(h_flex().id(key).px(10).py(8).gap(10).items_start().rounded(8).cursor_pointer()
            .when(Boolean(r.live) && !isBad, (el) => el.bg(t.working + "12"))
            .when(isBad, (el) => el.bg(t.ansi1 + "12"))
            .when(open, (el) => el.bg(t.accent + "14"))
            .hover((st) => st.bg(t.hover))
            .on_click((_e, cx) => this.toggleRow(key, r.id ?? null, cx, "runner"))
            .child(div().pt(2).child(runnerMark(r)))
            .child(v_flex().flex_1().min_w(0).gap(2)
              .child(h_flex().gap(8).items_center()
                .child(chip(r.host ?? "?", t.ansi6))
                .child(div().min_w(0).truncate().text_size(14).font_medium().text_color(isBad ? t.ansi1 : r.live ? t.foreground : t.muted).child(r.name || r.id || "runner"))
                .when(Boolean(r.state), (el) => el.child(div().flex_none().text_size(12).text_color(isBad ? t.ansi1 : r.live ? t.working : t.dim).child(String(r.state)))))
              .when(isBad && Boolean(r.error), (el) => el.child(div().text_size(12.5).text_color(t.ansi1).truncate().child(String(r.error))))
              .when(Boolean(r.activity), (el) => el.child(div().text_size(12.5).text_color(t.dim).truncate().child(String(r.activity))))
              .when(sub.length > 0, (el) => el.child(div().text_size(12).text_color(t.dim).truncate().child(sub.join(" · ")))))
            .child(v_flex().flex_none().items_end().gap(4)
              .child(div().text_size(12).text_color(t.dim).child(r.live && typeof r.startedAt === "number" ? span(now - r.startedAt) : typeof r.updatedAt === "number" ? `${span(now - r.updatedAt)} ago` : ""))
              .children([meter(fraction(r), r.progressLabel, Boolean(r.live) && !isBad)].filter(Boolean)))
            .child(svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`).size(12).mt(4).flex_none().text_color(t.dim)))
          .when(!open && Boolean(this.outcomes.get(`runner:${key}`)), (el) => el.child(outcome(`runner:${key}`).pl(34).pb(4)))
          .when(open, (el) => el.child(runnerDetail(key, r)));
      });
      const body = v_flex().id("runners-body").flex_1().min_h(0).px(16).pb(18).overflow_y_scrollbar()
        .child(strip)
        .child(h_flex().pt(12).child(button("all-runner-hosts", "All machines → Runners",
          () => run("layout.select", { stack: "panel-body", child: "runners" }))))
        .child(section("SESSION HOSTS", hosts.length ? `${reachable} reachable · ${hosts.length - reachable} ${hosts.some((h) => h.reachable === null || h.reachable === undefined) ? "unknown or down" : "down"}` : "none", "hosts"))
        .when(!this.folded.has("hosts"), (el) => el
          .when(hosts.length === 0, (el) => el.child(div().px(10).text_size(13).text_color(t.dim).child("No omo-runner hosts for this session")))
          .when(hosts.length > 0, (el) => el.child(h_flex().px(2).gap(6).flex_wrap().children(hostChips))))
        .child(section("SESSIONS", `${live} live · ${runners.length - live} idle`, "runners"))
        .when(!this.folded.has("runners"), (el) => el
          .when(runners.length === 0, (el) => el.child(div().px(10).text_size(13).text_color(t.dim).child("No omo-runner sessions. Work handed to a runner host shows here with its host, folder, branch and progress.")))
          .children(rows));
      return card.child(header(`${live} live · ${hosts.length} host${hosts.length === 1 ? "" : "s"}`)).child(body);
    }

    const pane = panes().find((p) => p.terminal === address);

    const sessionRow = h_flex().id("omo-row").mt(14).p(12).gap(12).items_center().rounded(10).border_1().border_color(t.accent + "55").bg(t.accent + "10").cursor_pointer()
      .hover((s) => s.bg(t.accent + "1c"))
      .on_click(() => pane && run("pane.focus", { pane: pane.pane }))
      .child(div().size(34).flex_none().rounded(8).bg(pane?.program?.tile ?? t.raised).flex().items_center().justify_center()
        .child(pane?.program?.icon ? (pane.program.tint ? svg(pane.program.icon).size(18).text_color(t.foreground) : image(pane.program.icon).size(18)) : svg("mods/omo-tabs/bot.svg").size(18)))
      .child(v_flex().flex_1().min_w(0).gap(2)
        .child(div().text_size(14.5).font_semibold().truncate().child(hud?.sessionName || "OmO session"))
        .child(div().text_size(12.5).text_color(t.muted).truncate().child(hud?.now ?? "")))
      .child(chip("OmO", t.accent));

    const top = Math.min(...subagents.map((s) => s.depth ?? 1));
    const agentRows = subagents.map((s, i) => [s, Math.max(0, (s.depth ?? top) - top)]).map(([s, nest], i) => {
      const key = s.id ?? `sa-${i}`;
      const open = this.openRows.has(key);
      return v_flex().id(`sa-wrap-${key}`)
        .child(h_flex().id(`sa-${key}`).pl(10 + nest * 18).pr(6).py(8).gap(10).items_start().rounded(8).cursor_pointer()
          .when(s.state === "running", (el) => el.bg(t.working + "12"))
          .when(open, (el) => el.bg(t.accent + "14"))
          .hover((st) => st.bg(t.hover))
          .on_click((_e, cx) => (s.id ? this.openMonitor(found, key, s.name, s.id, cx) : this.toggleRow(key, s.id, cx)))
          .when(nest > 0, (el) => el.child(div().pt(1).text_size(13).text_color(t.dim).child("└")))
          .child(div().pt(2).child(stateIcon(s.state)))
          .child(v_flex().flex_1().min_w(0).gap(2)
            .child(h_flex().gap(8).items_center()
              .child(div().min_w(0).truncate().text_size(14).font_medium().text_color(s.state === "running" ? t.foreground : t.muted).child(s.name || s.id))
              .when(Boolean(s.agent), (el) => el.child(chip(s.agent, t.ansi5))))
            .when(Boolean(s.activity), (el) => el.child(div().text_size(12.5).text_color(t.dim).truncate().child(s.activity)))
            .child(h_flex().gap(10).text_size(12).text_color(t.dim)
              .when(Boolean(s.model), (el) => el.child(div().truncate().child(s.model)))
              .when(typeof s.tokens === "number", (el) => el.child(`${compact(s.tokens)} tok`))
              .when(typeof s.cost === "number", (el) => el.child(`$${s.cost.toFixed(2)}`))))
          .child(v_flex().flex_none().items_end().gap(4)
            .child(div().text_size(12).text_color(t.dim).child(s.startedAt ? (s.endedAt ? `${span(s.endedAt - s.startedAt)} · ${span(now - s.endedAt)} ago` : span(now - s.startedAt)) : ""))
            .children([meter(fraction(s), s.progressLabel, s.state === "running")].filter(Boolean)))
          .child(chevron(`sa-chev-${key}`, open, (_e, cx) => this.toggleRow(key, s.id, cx))))
        .when(!open && Boolean(this.outcomes.get(`agent:${key}`)), (el) => el.child(outcome(`agent:${key}`).pl(10 + nest * 18 + 24).pb(4)))
        .when(open, (el) => el.child(detail(key, s.id, s, s.state, 10 + nest * 18 + 24)));
    });

    const dagCards = dags.map((d, di) => {
      const nodes = d.nodes ?? [];
      const doneCount = nodes.filter((n) => nodeState(n.state) === "done").length;
      const live = dagLive(d);
      const failed = /fail/i.test(d.state ?? "") || nodes.some((n) => nodeState(n.state) === "failed");
      return v_flex().id(`dag-${d.id}`).mt(6).p(12).gap(6).rounded(10).border_1().border_color(live ? t.working + "66" : t.border).bg(live ? t.working + "0d" : t.surface)
        .child(h_flex().gap(10).items_center()
          .child(live ? svg(SPINNER).size(14).flex_none().text_color(t.working).spin(900) : div().w(14).flex_none().text_size(14).text_color(failed ? t.ansi1 : t.ansi2).child(failed ? "✗" : "✓"))
          .child(chip("⋈ DAG", t.ansi5))
          .child(div().flex_1().min_w(0).truncate().text_size(14).font_semibold().child(d.name ?? d.id))
          .children([meter(dagFraction(d), d.progressLabel, live, 72)].filter(Boolean))
          .child(div().flex_none().text_size(12).text_color(t.dim).child(d.startedAt ? (d.endedAt ? `${span(d.endedAt - d.startedAt)} · ${span(now - d.endedAt)} ago` : span(now - d.startedAt)) : d.state ?? "")))
        .when(nodes.length > 0, (el) => el
          .child(h_flex().gap(3).children(nodes.map((n) => div().flex_1().h(6).rounded(2).bg(stateLook(nodeState(n.state))[1] === t.dim ? t.raised : stateLook(nodeState(n.state))[1]))))
          .child(div().text_size(12).text_color(t.dim).child(`${doneCount}/${nodes.length} nodes done · ${d.state ?? ""}`))
          .children(nodes.map((n, ni) => {
            const sa = allSubagents.find((x) => (n.taskId && x.id === n.taskId) || (x.dagRunId === d.id && x.dagNodeId === n.id));
            const taskId = n.taskId ?? sa?.id ?? null;
            const key = `dag-${d.id}-${n.id ?? ni}`;
            const open = this.openRows.has(key);
            const state = sa?.state ?? nodeState(n.state);
            return v_flex().id(`${key}-wrap`)
              .child(h_flex().id(`${key}-row`).pl(8).pr(4).py(4).gap(9).items_start().rounded(7).cursor_pointer()
                .when(nodeState(n.state) === "running", (el) => el.bg(t.working + "12"))
                .when(open, (el) => el.bg(t.accent + "14"))
                .hover((st) => st.bg(t.hover))
                .on_click((_e, cx) => (taskId ? this.openMonitor(found, key, n.name ?? sa?.name, taskId, cx) : this.toggleRow(key, taskId, cx)))
                .child(div().pt(2).child(stateIcon(nodeState(n.state))))
                .child(v_flex().flex_1().min_w(0).gap(1)
                  .child(h_flex().gap(8).items_center()
                    .child(div().min_w(0).truncate().text_size(13.5).child(n.name ?? n.id))
                    .when(Boolean(n.agent ?? sa?.agent), (el) => el.child(chip(n.agent ?? sa.agent, t.ansi5))))
                  .when(Boolean(sa?.activity), (el) => el.child(div().text_size(12).text_color(t.dim).truncate().child(sa.activity)))
                  .when(Boolean(sa?.model) || typeof sa?.cost === "number", (el) => el.child(h_flex().gap(10).text_size(11.5).text_color(t.dim)
                    .when(Boolean(sa?.model), (el) => el.child(sa.model))
                    .when(typeof sa?.tokens === "number", (el) => el.child(`${compact(sa.tokens)} tok`)))))
                .children([meter(fraction(sa), sa?.progressLabel, nodeState(n.state) === "running")].filter(Boolean))
                .child(chevron(`${key}-chev`, open, (_e, cx) => this.toggleRow(key, taskId, cx), 1)))
              .when(!open && Boolean(this.outcomes.get(`agent:${key}`)), (el) => el.child(outcome(`agent:${key}`).pl(31).pb(4)))
              .when(open, (el) => el.child(detail(key, taskId, sa ?? { model: n.model, agent: n.agent }, state, 31)));
          })));
    });

    const launchKey = `spawn:${scope}`;
    // Herdr only permits state creation outside render. Hide a previous
    // parent's draft until the event loop has cleared it.
    if (this.draft.scope === null) this.draft.scope = scope;
    if (this.draft.scope !== scope && !this.draft.resetting) {
      this.draft.resetting = true;
      cx.spawn(async cx => {
        await Promise.resolve();
        this.draft.input.set_value("");
        this.draft.scope = null;
        this.draft.resetting = false;
        cx.notify();
      });
    }
    const draft = this.draft.input;
    const launch = (_e, cx) => {
      const text = draft.value().trim();
      if (this.draft.resetting || this.draft.scope !== scope || this.outcomes.get(launchKey)?.state === "pending") return;
      if (!text || text.length > 20000) {
        this.outcomes.set(launchKey, { state: "bad", text: "Enter a task of 1–20,000 characters." });
        cx.notify();
        return;
      }
      this.ask(found, launchKey, { action: "agent", op: "spawn", sessionId: roster.sessionId, text },
        { pending: "Starting…", ok: "Subagent started", fail: "Could not start subagent" }, cx, () => {
          if (this.draft.scope === scope && draft.value().trim() === text) draft.set_value("");
          this.folded.delete("sub");
        });
    };
    const jobRows = jobs.map((j, i) => {
      const [label, glyph] = KIND[j.kind] ?? [j.kind, "·"];
      const live = j.endedAt === undefined;
      const failed = j.ended && j.ended !== "done" && j.ended !== "exit" || (typeof j.exitCode === "number" && j.exitCode !== 0);
      const key = jobKey(j);
      const open = this.openRows.has(key);
      const toggle = (_e, cx) => this.toggleRow(key, null, cx);
      return v_flex().id(`job-wrap-${key}`).child(h_flex().id(`job-${i}`).px(10).py(7).gap(10).items_center().rounded(8)
        .cursor_pointer().hover(st => st.bg(t.hover)).on_click(toggle)
        .child(chevron(`job-chevron-${i}`, open, toggle, 0))
        .child(live ? svg(SPINNER).size(14).flex_none().text_color(t.working).spin(900)
          : div().w(14).flex_none().text_size(14).text_color(failed ? t.ansi1 : t.ansi2).child(failed ? "✗" : "✓"))
        .child(chip(`${glyph} ${label}`, live ? t.ansi4 : t.dim))
        .child(div().flex_1().min_w(0).truncate().text_size(13.5).text_color(live ? t.foreground : t.muted).child(j.description))
        .when(j.kind === "monitor" && typeof j.fires === "number", (el) => el.child(div().flex_none().text_size(12).text_color(t.dim).child(`${j.fires} events`)))
        .children([meter(fraction(j), j.progressLabel, live)].filter(Boolean))
        .child(div().flex_none().text_size(12).text_color(t.dim).child(live ? span(now - j.startedAt) : `${span(now - j.endedAt)} ago`)))
        .when(open, el => el.child(v_flex().p(10).gap(5).rounded(8).bg(t.surface).text_size(13)
          .child(div().child(j.description))
          .child(div().text_color(t.muted).child(`${j.id} · ${live ? j.paused ? "paused" : "running" : j.ended ?? "ended"}${typeof j.exitCode === "number" ? ` · exit ${j.exitCode}` : ""}`))
          .child(div().text_color(t.dim).child(`Started ${clock(j.startedAt)} · ${span((j.endedAt ?? now) - j.startedAt)}${live && j.deadlineAt ? ` · deadline ${clock(j.deadlineAt)}` : ""}`))
          .when(Boolean(j.lastFiredAt), row => row.child(div().child(`Last event ${clock(j.lastFiredAt)}`)))));
    });
    const background = v_flex()
      .child(section("BACKGROUND", hasJobs ? `${liveJobs} live · ${jobs.length - liveJobs} ended` : "Unavailable", "bg"))
      .when(!this.folded.has("bg"), el => el
        .when(!jobs.length, row => row.child(div().px(10).text_size(13).text_color(t.dim).child(hasJobs
          ? "No monitors, commands, eval cells or DAG runs" : "Waiting for this session’s job feed. In OmO, use /tasks for subagents.")))
        .children(jobRows));

    const body = v_flex().id("agents-body").flex_1().min_h(0).px(16).pb(18).overflow_y_scrollbar()
      .child(strip)
      .child(h_flex().pt(12).gap(8)
        .child(tile("t-run", "RUNNING", running, t.working))
        .child(tile("t-sub", "SUBAGENTS", allSubagents.length, t.ansi5))
        .child(tile("t-dag", "DAGS", liveDags, t.ansi5))
        .child(tile("t-bg", "BACKGROUND", hasJobs ? liveJobs : "–", t.ansi4, showJobs(null)))
        .child(tile("t-rn", "HANDOFFS", liveRunners, t.ansi6, showView("runners"))))
      .child(sessionRow)
      .when(Boolean(roster.sessionId) && !this.draft.resetting, el => el
        .child(h_flex().mt(12).gap(8).items_center()
          .child(div().id(`new-task-${scope}`).flex_1().min_w(0).h(34).px(10).flex().items_center().rounded(8).border_1().border_color(t.border).cursor_text()
            .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
            .child(Input.new(draft).h_full().w_full().text_size(13).text_color(t.foreground)))
          .child(button("spawn-agent", "Spawn", launch, "primary")))
        .when(this.outcomes.has(launchKey), row => row.child(outcome(launchKey))))
      .when(this.jobsFirst === scope, el => el.child(background))
      .child(section("SUBAGENTS", `${running} running · ${subagents.length - running} done`, "sub"))
      .when(!this.folded.has("sub"), (el) => el
        .when(subagents.length === 0, (el) => el.child(div().px(10).text_size(13).text_color(t.dim).child("No subagents in this session yet")))
        .children(agentRows))
      .when(dags.length > 0, (el) => el.child(section("DAG RUNS", `${liveDags} running · ${dags.length - liveDags} finished`, "dag"))
        .when(!this.folded.has("dag"), (el) => el.children(dagCards)))
      .when(this.jobsFirst !== scope, el => el.child(background));

    return card.child(header(`${running} running · ${hasJobs ? `${liveJobs} background` : "jobs unavailable"}`)).child(body);
  }
}
