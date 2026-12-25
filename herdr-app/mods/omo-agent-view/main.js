// Agent: a full-tab live monitor of one OmO subagent. Reads the feed omo-mods publishes for the task
// (<data>/dashboard/feeds/<task>.json; watched here, polled on another machine): a header (agent, model, state, elapsed,
// tokens and cost, context, progress), its todo phases and a timeline of everything it did (thinking, text, tool calls,
// user messages, errors); click a row to expand it, right-click to inspect and copy it. Talks to the owning OmO session
// through <data>/dashboard/requests/<owner>/ (message, stop), answered in <owner>.result.json. Opened by the Agents panel
// (agent open) or by hand: herdr-app do tab.new '{"mod":"omo-agent-view","props":{"taskId":"st_..."}}'

import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, TextView, Scrollbar, v_virtual_list, VirtualListScrollHandle } from "gpui-base";
import { appHome, exec, focused, home, notify, panes, props, readTextFile, settings, theme, window as appWindow } from "herdr";
import { remoteText, sendPanelRequest } from "./remote.js";
import { keepWatching } from "./watch.js";
import { ClaudeControls, ClaudeFeed, claudeFocus } from "./claude.js";

// Polling stops while macOS hides the window (another Space, minimized, covered); the next tick after it shows again catches up.
const windowHidden = () => appWindow()?.visible === false;

// A host read Herdr dropped (a mod reload can strand one) never settles; after this long it is given up.
const LOAD_MS = 10_000;
const ANSWER_MS = 20_000;
const POLL_MS = 1500;
const STALE_MS = 24 * 3600_000;
const REL = ".omo/agent/omo-mods";
const SPINNER = "mods/workspace-chrome/spinner.svg";
const DOTS = ["◐", "◓", "◑", "◒"];
// Lines a row shows before "… N more lines": collapsed, then expanded.
const CAP = { text: 40, thinking: 30, user: 20, error: 20, args: 40, result: 80, more: 400 };
const TEXT = 13.5;
const MONO = 12.5;
const KINDS = ["user", "text", "thinking", "tool", "error", "status"];

// paths.json names the data folder; a read Herdr never answers gives up after LOAD_MS and keeps the usual folder.
async function dataDir(cx) {
  for (const mod of ["omo-agent-view", "omo-agents"]) {
    const raw = await Promise.race([readTextFile(`${appHome()}/mods/${mod}/paths.json`).catch(() => null), cx.sleep(LOAD_MS).then(() => null)]);
    const dir = parseJson(raw)?.dataDir;
    if (typeof dir === "string" && dir) return dir;
  }
  return `${home()}/.omo/agent/omo-mods`;
}

const safe = (id) => String(id).replace(/[^\w.-]/g, "_");
const parseJson = (raw) => { try { return raw ? JSON.parse(raw) : null; } catch { return null; } };
/** @param {string} path */
const relData = (path) => path.replaceAll("\\", "/").replace(/^.*?\/\.omo\/agent\/omo-mods(?=\/|$)/i, REL);
const explain = (error) => (/unknown panel action/i.test(error ?? "") ? "this session's omo-mods build has no such action yet; restart OmO on the current build" : error || "failed");

function request(dir, on, id, body) {
  const folder = `${on ? relData(dir) : dir}/dashboard/requests/${safe(id)}`;
  return sendPanelRequest(folder, body, on);
}

// Herdr has no directory listing and limits text reads to 1 MiB. Keep paths out of PowerShell syntax.
/** @param {string} path @param {string} script */
function windowsRead(path, script) {
  const encoded = encodeURIComponent(path).replaceAll("'", "%27");
  const setup = `$ErrorActionPreference='Stop'; [Console]::OutputEncoding=[Text.UTF8Encoding]::new($false); $p=[Uri]::UnescapeDataString('${encoded}'); `;
  return exec("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", setup + script]);
}

async function readData(dir, on, rel, big = false) {
  if (on) return remoteText(`${REL}/${rel}`, on).catch(() => null);
  const path = `${dir}/${rel}`;
  try { return await readTextFile(path); }
  catch {
    if (!big) return null;
    const r = await (appWindow()?.platform === "windows"
      ? windowsRead(path, "[Console]::Write([IO.File]::ReadAllText($p))")
      : exec("cat", [path])).catch(() => ({ code: 1, stdout: "" }));
    return r?.code === 0 ? r.stdout : null;
  }
}

async function listRoster(dir, on) {
  const path = `${on ? REL : dir}/dashboard/roster`;
  const r = await (!on && appWindow()?.platform === "windows"
    ? windowsRead(path, "Get-ChildItem -LiteralPath $p -File -Name -Filter '*.json'")
    : exec("ls", [path], { on }).catch((error) => {
      if (!on || !/cannot start ls\b|spawn ls ENOENT/i.test(String(error))) throw error;
      return exec("bun.exe", ["-e", 'console.log(require("node:fs").readdirSync(process.argv[1]).join("\\n"))', "--", path], { on });
    })).catch(() => ({ code: 1, stdout: "" }));
  return r?.code === 0 ? r.stdout.split(/\r?\n/).filter((f) => f.endsWith(".json")) : [];
}

function compact(n) {
  if (typeof n !== "number") return "";
  if (n >= 1e6) return `${+(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `${+(n / 1e3).toFixed(1)}K`;
  return String(n);
}
const pad = (n) => String(n).padStart(2, "0");
function elapsed(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, sec = s % 60;
  return h ? `${h}h ${pad(m)}m ${pad(sec)}s` : m ? `${m}m ${pad(sec)}s` : `${sec}s`;
}
const dur = (ms) => (ms < 1000 ? `${Math.round(ms)}ms` : ms < 60_000 ? `${(ms / 1000).toFixed(1)}s` : elapsed(ms));
const clock = (ms) => { const d = new Date(ms); return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`; };
const money = (n) => (n >= 10 ? `$${n.toFixed(1)}` : `$${n.toFixed(2)}`);
const clamp01 = (n) => Math.min(1, Math.max(0, n));

const str = (v) => (v === undefined || v === null ? "" : typeof v === "string" ? v : (() => { try { return JSON.stringify(v, null, 2); } catch { return String(v); } })());
function preview(args) {
  if (args === undefined || args === null) return "";
  if (typeof args !== "object") return String(args);
  if (Array.isArray(args)) return str(args);
  return Object.entries(args).map(([k, v]) => `${k}=${typeof v === "string" ? v : str(v)}`).join("  ");
}
const oneLine = (v, max = 200) => { const s = String(v ?? "").replace(/\s+/g, " ").trim(); return s.length > max ? `${s.slice(0, max - 1)}…` : s; };
// A markdown fence longer than any backtick run inside, so the block cannot be broken out of.
const fence = (text) => "`".repeat(Math.max(3, ...Array.from(String(text).matchAll(/`+/g), (m) => m[0].length + 1)));
const code = (text) => { const f = fence(text); return `${f}\n${text}\n${f}`; };

// Text width in "units": 1 per Latin character, 1.8 per East Asian wide character.
const wide = (c) => c >= 0x1100 && (c <= 0x115f || (c >= 0x2e80 && c <= 0xa4cf) || (c >= 0xac00 && c <= 0xd7a3) || (c >= 0xf900 && c <= 0xfaff) || (c >= 0xfe30 && c <= 0xfe4f) || (c >= 0xff00 && c <= 0xff60) || (c >= 0xffe0 && c <= 0xffe6) || c >= 0x1f300);
const cw = (ch) => (wide(ch.codePointAt(0)) ? 1.8 : 1);
const width = (s) => { let w = 0; for (const ch of s) w += cw(ch); return w; };

// Breaks text into lines of at most `units` width, at spaces when it can, keeping indentation; rows draw one div per line
// so their height is known before layout (a virtual list needs it stated).
function wrap(text, units) {
  const lines = [];
  for (const para of String(text ?? "").replace(/\r/g, "").replace(/\t/g, "  ").split("\n")) {
    const lead = /^ */.exec(para)[0];
    if (lead.length >= para.length) { lines.push(para); continue; }
    let line = lead, lw = lead.length;
    for (const word of para.slice(lead.length).split(" ")) {
      const ww = width(word);
      if (ww > units) {
        if (line.trim()) lines.push(line);
        let piece = "", pw = 0;
        for (const ch of word) { const c = cw(ch); if (pw + c > units) { lines.push(piece); piece = ""; pw = 0; } piece += ch; pw += c; }
        line = piece; lw = pw;
      } else if (line.trim() && lw + 1 + ww > units) { lines.push(line); line = word; lw = ww; }
      else { line = line && line !== lead ? `${line} ${word}` : `${line}${word}`; lw = line === `${lead}${word}` ? lw + ww : lw + 1 + ww; }
    }
    lines.push(line);
  }
  return lines;
}
const cut = (lines, cap) => (lines.length > cap ? [...lines.slice(0, cap - 1), { s: `… ${lines.length - cap + 1} more lines (right-click to inspect)`, k: "t" }] : lines);
const plain = (text, units, k = "t") => wrap(text, units).map((s) => ({ s, k }));

// Markdown read as lines: headings and bullets kept as text, inline marks dropped, fenced code as monospace lines;
// the inspect drawer renders the real thing.
function mdLines(text, units, monoUnits) {
  const out = [];
  let code = false;
  for (const raw of String(text ?? "").replace(/\r/g, "").split("\n")) {
    if (/^\s*(```|~~~)/.test(raw)) { code = !code; continue; }
    if (code) { out.push(...plain(raw, monoUnits, "c")); continue; }
    const heading = /^(#{1,6})\s+(.*)$/.exec(raw);
    const s = (heading ? heading[2] : raw)
      .replace(/^(\s*)[-*+]\s+/, "$1• ").replace(/^(\s*)>\s?/, "$1▎ ")
      .replace(/\*\*(.+?)\*\*/g, "$1").replace(/__(.+?)__/g, "$1").replace(/~~(.+?)~~/g, "$1").replace(/(^|[^`])`([^`]+)`/g, "$1$2");
    out.push(...plain(s, units, heading ? "h" : "t"));
  }
  return out;
}
const stack = (lines, lh, lhm) => lines.reduce((h, l) => h + (l.k === "c" ? lhm : lh), 0);

function transcript(feed, taskId) {
  const out = [`# ${feed?.name ?? taskId}`, [feed?.agent, feed?.model, feed?.state].filter(Boolean).join(" · "), ""];
  for (const ev of Array.isArray(feed?.events) ? feed.events : []) {
    const at = typeof ev?.at === "number" ? `[${clock(ev.at)}] ` : "";
    switch (ev?.kind) {
      case "user": out.push(`${at}USER`, str(ev.text), ""); break;
      case "text": out.push(`${at}ASSISTANT`, str(ev.text), ""); break;
      case "thinking": out.push(`${at}THINKING`, str(ev.text), ""); break;
      case "tool": {
        const args = ev.args === undefined ? str(ev.text) : str(ev.args);
        out.push(`${at}TOOL ${ev.tool ?? ""}${ev.status ? ` (${ev.status}${typeof ev.durationMs === "number" ? `, ${dur(ev.durationMs)}` : ""})` : ""}`);
        if (args) out.push(`args: ${args}`);
        if (ev.result !== undefined) out.push(`result:\n${str(ev.result)}`);
        out.push("");
        break;
      }
      case "error": out.push(`${at}ERROR`, str(ev.text), ""); break;
      default: out.push(`${at}STATUS ${str(ev?.text ?? ev?.status)}`, "");
    }
  }
  return out.join("\n");
}

const stateLook = (state, t) => ({
  running: [null, t.working], done: ["✓", t.ansi2], failed: ["✗", t.ansi1], queued: ["◌", t.dim], pending: ["◌", t.dim],
  cancelled: ["⊘", t.dim], interrupted: ["⏸", t.ansi3], waiting: ["◌", t.dim],
})[state] ?? ["·", t.dim];
const stateIcon = (state, t, size = 14) => {
  const [glyph, color] = stateLook(state, t);
  return glyph === null ? svg(SPINNER).size(size).flex_none().text_color(color).spin(900) : div().w(size).flex_none().text_size(size).text_color(color).child(glyph);
};
const toolState = (ev, last, live) => {
  const s = String(ev.status ?? "");
  if (/run|pend|start|progress/i.test(s)) return "running";
  if (/err|fail/i.test(s)) return "failed";
  if (/cancel|abort/i.test(s)) return "cancelled";
  if (s) return "done";
  return ev.result === undefined && last && live ? "running" : "done";
};

export default class OmoAgentView extends View {
  init(_props, cx) {
    const p = props() ?? {};
    this.taskId = p.taskId ? String(p.taskId) : "";
    this.owner = p.owner ? String(p.owner) : null;
    this.claude = p.claude ? String(p.claude) : null;
    this.claudeFeed = new ClaudeFeed("feed", this.taskId);
    this.controls = new ClaudeControls();
    this.on = p.machine ? String(p.machine) : null;
    this.dir = null;
    this.feed = null;
    this.feedRaw = null;
    this.roster = null;
    this.loading = false;
    this.missing = 0;
    this.ticks = 0;
    this.open = new Set();
    this.closed = new Set();
    this.inspect = null;
    this.follow = true;
    this.away = 0;
    this.sig = "";
    this.snapping = false;
    this.todosOpen = true;
    this.phases = new Map();
    this.confirm = false;
    this.outcome = null;
    this.pending = new Map();
    this.settling = false;
    this.size = { width: 960, height: 720 };
    this.lh = 0;
    this.lhm = 0;
    this.wraps = new Map();
    this.rowByKey = new Map();
    this.scroll = VirtualListScrollHandle.new();
    this.input = InputState.new({ placeholder: "Message this agent…" });
    this.input.on("submit", (_e, cx) => this.send(cx));
    if (this.claude) this.owner = this.claude;
    cx.spawn(async (cx) => {
      this.dir = await dataDir(cx);
      if (this.claude) { this.reload(cx); return; }
      await this.findOwner();
      cx.notify();
      this.reload(cx);
      if (this.on) return;
      // null: everything (the feed, answers, and the owner while it is unknown).
      this.check = keepWatching(cx, `${this.dir}/dashboard`, (changed, cx) => {
        if (!changed || changed.some((path) => path.endsWith(`/feeds/${this.file()}`))) this.reload(cx);
        if (!changed || changed.some((path) => path.endsWith(".result.json"))) this.settle(cx);
        if (!this.owner && (!changed || changed.some((path) => path.includes("/roster/")))) cx.spawn(async (cx) => { await this.findOwner(); cx.notify(); });
      });
    });
    cx.timer.every(1000, (cx) => { if (windowHidden()) return; this.settle(cx); this.check?.(cx); if (this.live()) cx.notify(); });
    // Another machine's folder cannot be watched: it is read every 1.5 s while the agent runs, every 4.5 s after.
    cx.timer.every(POLL_MS, (cx) => {
      if (windowHidden()) return;
      if (this.claude) { this.reload(cx); return; }
      this.ticks++;
      if (this.dir && (this.live() || (this.on && this.ticks % 3 === 0) || (!this.feed && this.ticks % 4 === 0))) this.reload(cx);
    });
  }

  close() { this.scroll?.release(); }

  file() { return `${safe(this.taskId)}.json`; }
  live() { const s = this.feed?.state ?? this.roster?.state; return s === "running" || s === "queued" || s === "pending"; }

  // Without an owner prop (a tab opened by hand), the owning session is the one whose roster lists this task, else the
  // focused OmO pane; with one, the roster still gives the task's row while its feed is missing.
  async findOwner() {
    if (!this.dir || !this.taskId) return;
    const files = this.owner ? [`${safe(this.owner)}.json`] : await listRoster(this.dir, this.on);
    for (const file of files) {
      const roster = parseJson(await readData(this.dir, this.on, `dashboard/roster/${file}`));
      const row = roster?.subagents?.find((s) => s?.id === this.taskId);
      if (row) { this.owner ??= file.replace(/\.json$/, ""); this.roster = row; return; }
    }
    if (this.owner) return;
    const f = focused();
    const inTab = panes().filter((p) => p.tab === f?.tab && p.terminal).map((p) => p.terminal);
    for (const address of [f?.terminal, ...inTab].filter(Boolean)) {
      const [on, id] = address.includes("/") ? address.split("/") : [null, address];
      if ((on ?? null) !== this.on) continue;
      const hud = parseJson(await readData(this.dir, on, `dashboard/hud/${safe(id)}.json`));
      if (hud && typeof hud.updatedAt === "number" && Date.now() - hud.updatedAt < STALE_MS) { this.owner = id; return; }
    }
  }

  reload(cx) {
    if (this.loading || !this.dir || !this.taskId) return;
    if (this.claude) {
      const focus = claudeFocus(this.claude);
      this.claudeMissing = !focus;
      if (!focus) {
        if (this.live() && this.feed) {
          this.adopt({ ...this.feed, state: "interrupted", endedAt: Date.now() });
          cx.notify();
        }
        return;
      }
      const { data } = this.claudeFeed.read(focus, cx);
      if (data?.feed && data.feed !== this.feed) { this.adopt(data.feed); cx.notify(); }
      return;
    }
    this.loading = true;
    cx.spawn(async (cx) => {
      let changed = false;
      try {
        const raw = await readData(this.dir, this.on, `dashboard/feeds/${this.file()}`, true);
        if (raw === null) {
          this.missing++;
          if (!this.feed && this.missing % 4 === 1) { await this.findOwner(); changed = true; }
        } else if (raw !== this.feedRaw) {
          const feed = parseJson(raw);
          if (feed && typeof feed === "object") {
            const prev = this.feed?.state;
            this.feedRaw = raw;
            this.feed = feed;
            this.missing = 0;
            changed = true;
            this.noteState(prev, feed.state);
          }
        }
      } finally { this.loading = false; }
      if (changed) cx.notify();
    });
  }

  adopt(feed) {
    this.noteState(this.feed?.state, feed.state);
    this.feed = feed;
  }

  // Finished or failed while this tab is not the one on screen (or the window is in the background): a toast that goes here.
  noteState(prev, next) {
    if (!prev || prev === next || (next !== "done" && next !== "failed")) return;
    const mine = panes().filter((p) => p.mod === "omo-agent-view");
    const tab = mine.length === 1 ? mine[0].tab : null;
    const shown = tab ? focused()?.tab === tab : mine.some((p) => p.tab === focused()?.tab);
    if (shown && appWindow().active) return;
    const name = this.feed?.name || this.taskId;
    const ran = typeof this.feed?.startedAt === "number" ? `ran ${elapsed((this.feed.endedAt ?? Date.now()) - this.feed.startedAt)}` : null;
    notify({
      title: next === "done" ? `${name} finished` : `${name} failed`,
      body: [this.feed?.agent, this.feed?.model, ran].filter(Boolean).join(" · "),
      level: next === "done" ? "success" : "error",
      ...(tab ? { action: { name: "tab.select", args: { id: tab } } } : {}),
    });
  }

  askClaude(body, labels, cx, done) {
    const focus = claudeFocus(this.claude), name = this.feed?.name ? `${this.taskId} ("${this.feed.name}")` : this.taskId;
    if (!focus) { this.outcome = { state: "bad", text: "That Claude Code session is not running any more" }; cx.notify(); return; }
    this.outcome = { state: "pending", text: labels.pending };
    this.controls.act(focus, "agent", labels, cx, async () => {
      await this.controls.say(focus, body.op === "message" ? `Pass this message to the background agent ${name} with SendMessage, word for word: ${body.text}` : `Stop the background agent ${name} now with TaskStop.`);
      return body.op === "message" ? "Claude is passing it on" : "Asked Claude to stop it";
    }, done);
  }

  ask(body, labels, cx, done) {
    if (this.claude) return this.askClaude(body, labels, cx, done);
    if (!this.owner) { this.outcome = { state: "bad", text: "No OmO session owns this task (no roster lists it)" }; cx.notify(); return; }
    this.outcome = { state: "pending", text: labels.pending };
    cx.spawn(async (cx) => {
      let result;
      try {
        const rid = await request(this.dir, this.on, this.owner, body);
        result = await new Promise((resolve) => this.pending.set(rid, { resolve, at: Date.now() }));
      } catch (e) { result = { ok: false, error: e?.message ?? String(e) }; }
      this.outcome = result.ok ? { state: "ok", text: labels.ok } : { state: "bad", text: `${labels.fail}: ${explain(result.error)}` };
      if (result.ok) done?.();
      cx.notify();
    });
    cx.notify();
  }

  settle(cx) {
    if (!this.pending.size || this.settling || !this.owner) return;
    this.settling = true;
    cx.spawn(async (cx) => {
      try {
        const now = Date.now();
        const res = parseJson(await readData(this.dir, this.on, `dashboard/requests/${safe(this.owner)}.result.json`));
        for (const [rid, p] of [...this.pending]) {
          if (res?.id === rid) { this.pending.delete(rid); p.resolve(res); }
          else if (now - p.at > ANSWER_MS) { this.pending.delete(rid); p.resolve({ ok: false, error: "no answer from the session in 20 s (is it running on the current omo-mods?)" }); }
        }
      } finally { this.settling = false; }
      cx.notify();
    });
  }

  send(cx) {
    const text = this.input.value().trim();
    if (!text) return;
    this.ask({ action: "agent", op: "message", taskId: this.taskId, text }, { pending: "Sending…", ok: "Message delivered", fail: "Could not send" }, cx, () => this.input.set_value(""));
  }

  stop(cx) {
    this.confirm = false;
    this.ask({ action: "agent", op: "cancel", taskId: this.taskId }, { pending: "Stopping…", ok: "Stop requested", fail: "Could not stop" }, cx);
  }

  copy(text, label, cx) {
    cx.write_to_clipboard(text);
    this.outcome = { state: "ok", text: label };
    cx.notify();
  }

  toggle(key, cx) {
    const row = this.rowByKey.get(key);
    if (!row || row.kind === "status") return;
    if (row.expanded) { this.open.delete(key); this.closed.add(key); }
    else { this.open.add(key); this.closed.delete(key); }
    cx.notify();
  }

  // Wheel up leaves the tail (the "jump" pill appears); wheeling back the same distance follows it again.
  wheel(e, cx) {
    const dy = e.delta?.y ?? 0;
    if (dy > 0) { this.away += dy; if (this.follow) { this.follow = false; cx.notify(); } }
    else if (dy < 0 && !this.follow) {
      this.away = Math.max(0, this.away + dy);
      if (this.away === 0) { this.follow = true; this.scroll.scroll_to_bottom(); cx.notify(); }
    }
  }

  jump(cx) { this.follow = true; this.away = 0; this.scroll.scroll_to_bottom(); this.snap(cx); cx.notify(); }

  // The tail exists only once the frame holding the new rows is laid out, so the snap waits for that frame.
  snap(cx) {
    if (this.snapping) return;
    this.snapping = true;
    cx.spawn(async (cx) => {
      await cx.sleep(30);
      this.snapping = false;
      if (!this.follow) return;
      this.scroll.scroll_to_bottom();
      cx.notify();
    });
  }

  // One row per event, with its lines wrapped for the current width and its height; cached per event and state.
  rows(feed, live, lh, lhm) {
    const events = Array.isArray(feed?.events) ? feed.events : [];
    const seen = new Set();
    const last = events.length - 1;
    const inner = this.size.width - 32;
    const textUnits = Math.max(16, Math.floor((inner - 28) / (TEXT * 0.6)));
    const monoUnits = Math.max(16, Math.floor((inner - 24) / (MONO * 0.62)));
    return events.map((ev, i) => {
      const e = ev && typeof ev === "object" ? ev : { kind: "status", text: String(ev) };
      let key = String(e.id ?? i);
      if (seen.has(key)) key = `${key}#${i}`;
      seen.add(key);
      const kind = KINDS.includes(e.kind) ? e.kind : "status";
      const liveThinking = kind === "thinking" && i === last && live;
      const expanded = this.open.has(key) || (liveThinking && !this.closed.has(key));
      const text = kind === "tool" ? "" : str(e.text ?? (kind === "status" ? e.status : ""));
      const args = kind === "tool" ? (e.args === undefined ? str(e.text) : str(e.args)) : "";
      const result = kind === "tool" ? str(e.result) : "";
      const tstate = kind === "tool" ? toolState(e, i === last, live) : null;
      const ck = `${key}|${expanded}|${this.size.width}|${lh}|${lhm}|${text.length}|${args.length}|${result.length}|${tstate ?? ""}`;
      let m = this.wraps.get(ck);
      if (!m) {
        let lines = [], argsLines = [], resultLines = [], total = 0;
        if (kind === "status") lines = [{ s: oneLine(text, 200), k: "t" }];
        else if (kind === "tool") {
          if (expanded) { argsLines = cut(plain(args, monoUnits, "c"), CAP.args); resultLines = cut(plain(result, monoUnits, "c"), CAP.result); }
        } else {
          const all = kind === "error" ? plain(text, textUnits) : mdLines(text, textUnits, monoUnits);
          total = all.length;
          lines = kind === "thinking" && !expanded ? [{ s: oneLine(text, 300), k: "t" }] : cut(all, expanded ? CAP.more : CAP[kind]);
        }
        const card = kind === "tool" || kind === "user" || kind === "error";
        let h = kind === "status" ? 8 + lh : 8 + lh + stack(lines, lh, lhm) + (card ? 16 : 0);
        if (kind === "tool" && expanded) h += (argsLines.length ? 6 + lh + stack(argsLines, lh, lhm) : 0) + (resultLines.length ? 6 + lh + stack(resultLines, lh, lhm) : 0);
        m = { lines, argsLines, resultLines, total, h: Math.ceil(h) };
        this.wraps.set(ck, m);
      }
      return { key, ev: e, kind, index: i, expanded, text, args, result, tstate, ...m };
    });
  }

  // Rows live in a virtual list: no handlers inside (the list reports clicks by key), every line a fixed-height div.
  row(r, t, mono, lh, lhm) {
    const time = typeof r.ev.at === "number" ? clock(r.ev.at) : "";
    const stamp = div().flex_none().text_size(11.5).text_color(t.dim).child(time);
    const line = (l, color, italic = false) => div().h(l.k === "c" ? lhm : lh).flex_none().whitespace_nowrap().truncate().text_size(l.k === "c" ? MONO : TEXT).text_color(color)
      .when(l.k === "c", (el) => el.font_family(mono)).when(l.k === "h", (el) => el.font_semibold()).when(italic, (el) => el.italic()).child(l.s || " ");
    const block = (label, lines, color) => v_flex().mt(6).flex_none()
      .child(div().h(lh).flex_none().text_size(11.5).font_medium().text_color(t.dim).child(label))
      .children(lines.map((l) => line(l, color)));
    const wrapRow = (el) => div().h(r.h).flex_none().px(16).py(4).overflow_hidden().child(el);
    if (r.kind === "status") {
      return wrapRow(h_flex().h(lh).items_center().justify_center().gap(10).text_size(12).text_color(t.dim)
        .child(div().w(28).h(1).bg(t.border)).child(div().min_w(0).truncate().child(r.lines[0]?.s || "status")).child(stamp).child(div().w(28).h(1).bg(t.border)));
    }
    if (r.kind === "tool") {
      const [glyph, color] = stateLook(r.tstate, t);
      const tint = r.tstate === "failed" ? t.ansi1 : r.tstate === "running" ? t.working : null;
      return wrapRow(v_flex().h_full().px(12).py(8).rounded(8).border_1().border_color(tint ? tint + "66" : t.border).bg(tint ? tint + "0d" : t.surface)
        .child(h_flex().h(lh).flex_none().gap(8).items_center()
          .child(glyph === null ? svg(SPINNER).size(13).flex_none().text_color(color).spin(900) : div().w(13).flex_none().text_size(13).text_color(color).child(glyph))
          .child(div().flex_none().text_size(13).font_semibold().font_family(mono).text_color(t.foreground).child(String(r.ev.tool ?? "tool")))
          .child(div().flex_1().min_w(0).truncate().text_size(12.5).text_color(t.muted).child(oneLine(r.args ? preview(r.ev.args === undefined ? r.ev.text : r.ev.args) : "", 240)))
          .when(typeof r.ev.durationMs === "number", (el) => el.child(div().flex_none().text_size(12).text_color(t.dim).child(dur(r.ev.durationMs))))
          .child(stamp)
          .child(div().flex_none().text_size(11).text_color(t.dim).child(r.expanded ? "▾" : "▸")))
        .when(r.expanded && r.argsLines.length > 0, (el) => el.child(block("ARGS", r.argsLines, t.muted)))
        .when(r.expanded && r.resultLines.length > 0, (el) => el.child(block("RESULT", r.resultLines, t.foreground))));
    }
    if (r.kind === "user" || r.kind === "error") {
      const color = r.kind === "user" ? t.accent : t.ansi1;
      return wrapRow(v_flex().h_full().px(12).py(8).rounded(8).border_1().border_color(color + "55").bg(color + "10")
        .child(h_flex().h(lh).flex_none().gap(8).items_center()
          .child(div().text_size(12.5).font_medium().text_color(color).child(r.kind === "user" ? "You" : "Error"))
          .child(div().flex_1())
          .when(r.total > r.lines.length, (el) => el.child(div().text_size(11.5).text_color(t.dim).child(`${r.total} lines`)))
          .child(stamp))
        .children(r.lines.map((l) => line(l, r.kind === "user" ? t.foreground : t.ansi1))));
    }
    const thinking = r.kind === "thinking";
    const head = h_flex().h(lh).flex_none().gap(8).items_center()
      .child(div().w(18).flex_none().flex().justify_center().child(thinking ? div().text_size(12).text_color(t.dim).child("∿") : div().size(7).rounded(4).bg(t.accent)))
      .child(div().text_size(12.5).font_medium().text_color(thinking ? t.dim : t.muted).when(thinking, (el) => el.italic()).child(thinking ? "Thinking" : "Assistant"))
      .when(thinking, (el) => el.child(div().text_size(11.5).text_color(t.dim).child(`${r.total} line${r.total === 1 ? "" : "s"} ${r.expanded ? "▾" : "▸"}`)))
      .child(div().flex_1())
      .child(stamp);
    return wrapRow(v_flex().h_full().child(head)
      .child(v_flex().pl(26).children(r.lines.map((l) => line(l, thinking ? t.dim : t.foreground, thinking)))));
  }

  render(cx) {
    const t = theme();
    const claude = this.claude && !this.claudeMissing && this.claudeFeed.data?.feed;
    if (claude && claude !== this.feed) this.adopt(claude);
    const now = Date.now();
    const mono = settings().font_family ?? "JetBrains Mono";
    const lh = this.lh || 20, lhm = this.lhm || 19;
    const feed = this.feed;
    const live = this.live();
    const name = feed?.name || this.roster?.name || this.taskId || "Agent";
    const state = feed?.state ?? this.roster?.state ?? (this.taskId ? "waiting" : "?");
    const [glyph, stateColor] = stateLook(state, t);
    const agent = feed?.agent ?? this.roster?.agent;
    const model = feed?.model ?? this.roster?.model;
    const startedAt = feed?.startedAt ?? this.roster?.startedAt;
    const endedAt = feed?.endedAt ?? this.roster?.endedAt;
    const usage = feed?.usage && typeof feed.usage === "object" ? feed.usage : null;
    const tokens = usage ? (usage.input ?? 0) + (usage.output ?? 0) + (usage.cacheRead ?? 0) : typeof this.roster?.tokens === "number" ? this.roster.tokens : null;
    const cost = typeof usage?.cost === "number" ? usage.cost : typeof this.roster?.cost === "number" ? this.roster.cost : null;
    const todos = (Array.isArray(feed?.todos) ? feed.todos : []).filter((p) => p && typeof p === "object");
    const tasks = todos.flatMap((p) => (Array.isArray(p.tasks) ? p.tasks : []));
    const doneTasks = tasks.filter((x) => x?.status === "completed").length;
    const frac = typeof feed?.progress === "number" ? clamp01(feed.progress) : tasks.length ? doneTasks / tasks.length : null;
    const ctx = typeof usage?.contextTokens === "number" && typeof usage?.contextWindow === "number" && usage.contextWindow > 0 ? clamp01(usage.contextTokens / usage.contextWindow) : null;
    const ctxColor = ctx === null ? t.dim : ctx >= 0.85 ? t.ansi1 : ctx >= 0.6 ? t.ansi3 : t.ansi2;
    const current = tasks.find((x) => x?.status === "in_progress");

    const button = (id, label, onClick, look) => div().id(id).h(28).px(10).flex().flex_none().items_center().rounded(7).text_size(12.5).cursor_pointer()
      .bg(look === "primary" ? t.accent : look === "danger" ? t.ansi1 : t.raised)
      .text_color(look === "primary" ? t.accent_foreground ?? t.background : look === "danger" ? t.background : t.foreground)
      .hover((s) => s.bg(look === "primary" ? t.accent : look === "danger" ? t.ansi1 : t.hover)).on_click(onClick).child(label);
    const chip = (text, color) => div().flex_none().px(7).h(20).flex().items_center().rounded(5).bg(color + "22").text_size(11.5).text_color(color).child(text);
    const bar = (value, pulse, fill, h = 6) => div().relative().overflow_hidden().h(h).rounded(3).bg(t.raised)
      .when(value !== null, (el) => el.child(div().h_full().rounded(3).bg(fill ?? (value >= 1 ? t.ansi2 : t.working)).w(`${(value * 100).toFixed(1)}%`)))
      .when(value === null && pulse, (el) => el.child(div().h_full().rounded(3).bg(t.working).loop("opacity", { from: 0.2, to: 0.85, period: 1300 })));
    const dot = () => div().flex_none().text_color(t.dim).child("·");
    const probe = (id, size, family, prop) => div().id(id).absolute().top_0().left_0().opacity(0).whitespace_nowrap().text_size(size)
      .when(Boolean(family), (el) => el.font_family(family)).child("Xg")
      .on_size_change((s, cx) => { const h = Math.ceil(s.height); if (h > 0 && this[prop] !== h) { this[prop] = h; this.wraps.clear(); cx.notify(); } });

    const header = v_flex().flex_none().px(20).pt(14).pb(12).gap(10).border_b(1).border_color(t.border).bg(t.surface)
      .child(h_flex().gap(10).items_center()
        .child(stateIcon(state, t, 16))
        .child(div().min_w(0).truncate().text_size(16).font_semibold().child(name))
        .when(Boolean(agent), (el) => el.child(chip(String(agent), t.ansi5)))
        .when(Boolean(model), (el) => el.child(div().flex_none().text_size(12.5).text_color(t.dim).child(String(model))))
        .child(div().flex_1())
        .child(div().flex_none().text_size(12.5).font_medium().text_color(glyph === null ? t.working : stateColor).child(state))
        .when(typeof startedAt === "number", (el) => el.child(dot()).child(div().flex_none().text_size(12.5).text_color(t.muted)
          .child(endedAt ? `ran ${elapsed(endedAt - startedAt)}` : `${elapsed(now - startedAt)} elapsed`)))
        .when(tokens !== null || cost !== null, (el) => el.child(dot()).child(div().flex_none().text_size(12.5).text_color(t.muted)
          .child([tokens !== null ? `${compact(tokens)} tok` : null, cost !== null ? money(cost) : null].filter(Boolean).join(" · "))
          .when(Boolean(usage), (el) => el.tooltip(`in ${compact(usage.input ?? 0)} · out ${compact(usage.output ?? 0)} · cache ${compact(usage.cacheRead ?? 0)}`)))))
      .child(h_flex().gap(16).items_center()
        .child(h_flex().flex_1().min_w(0).gap(8).items_center()
          .child(div().flex_none().text_size(11.5).font_medium().text_color(t.dim).child("PROGRESS"))
          .child(bar(frac, live).flex_1())
          .child(div().w(42).flex_none().text_right().text_size(12.5).font_medium().text_color(frac === null ? t.dim : frac >= 1 ? t.ansi2 : t.foreground)
            .child(frac === null ? (live ? "…" : "—") : `${Math.round(frac * 100)}%`)))
        .child(h_flex().flex_none().gap(8).items_center()
          .child(div().text_size(11.5).font_medium().text_color(t.dim).child("CONTEXT"))
          .child(bar(ctx, false, ctxColor).w(150))
          .child(div().flex_none().text_size(12).text_color(ctx === null ? t.dim : t.muted)
            .child(ctx === null ? "—" : `${compact(usage.contextTokens)} / ${compact(usage.contextWindow)} · ${Math.round(ctx * 100)}%`))));

    const phaseOpen = (p, i) => this.phases.get(`${i}:${p.name ?? ""}`) ?? (todos.length === 1 || (p.tasks ?? []).some((x) => x?.status === "in_progress"));
    const taskLook = (status) => (status === "completed" ? ["✓", t.ansi2, t.muted] : status === "in_progress" ? [null, t.working, t.foreground]
      : /cancel|abandon|drop/i.test(status ?? "") ? ["⊘", t.dim, t.dim] : ["○", t.dim, t.dim]);
    const phaseRows = todos.map((p, i) => {
      const list = Array.isArray(p.tasks) ? p.tasks : [];
      return { p, i, list, done: list.filter((x) => x?.status === "completed").length, open: phaseOpen(p, i) };
    });
    const todosHeight = Math.min(8 + phaseRows.reduce((h, r) => h + 26 + (r.open ? r.list.length * 24 : 0), 0), Math.round(this.size.height * 0.34));
    const strip = v_flex().flex_none().border_b(1).border_color(t.border)
      .child(h_flex().id("todos-head").h(30).flex_none().px(20).gap(8).items_center().cursor_pointer().hover((s) => s.bg(t.hover))
        .on_click((_e, cx) => { this.todosOpen = !this.todosOpen; cx.notify(); })
        .child(svg(`mods/workspace-chrome/chevron-${this.todosOpen ? "down" : "right"}.svg`).size(12).flex_none().text_color(t.dim))
        .child(div().flex_none().text_size(11.5).font_medium().text_color(t.dim).child("TODOS"))
        .child(div().flex_none().text_size(11.5).text_color(t.muted).child(tasks.length ? `${doneTasks}/${tasks.length}` : "none"))
        .when(tasks.length > 0, (el) => el.child(bar(doneTasks / tasks.length, false, null, 5).w(110)))
        .when(Boolean(current), (el) => el.child(div().flex_1().min_w(0).truncate().text_size(12.5).text_color(t.muted).child(`now: ${String(current.content ?? "")}`))))
      .when(this.todosOpen && todos.length > 0, (el) => el.child(v_flex().id("todos-body").h(todosHeight).flex_none().overflow_y_scrollbar().px(20).pb(8)
        .children(phaseRows.map(({ p, i, list, done, open }) => {
          return v_flex().id(`phase-${i}`)
            .child(h_flex().id(`phase-head-${i}`).h(26).flex_none().gap(8).items_center().cursor_pointer().rounded(6).px(4).hover((s) => s.bg(t.hover))
              .on_click((_e, cx) => { this.phases.set(`${i}:${p.name ?? ""}`, !open); cx.notify(); })
              .child(svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`).size(11).flex_none().text_color(t.dim))
              .child(div().min_w(0).truncate().text_size(13).font_medium().text_color(done === list.length && list.length ? t.muted : t.foreground).child(String(p.name ?? `Phase ${i + 1}`)))
              .child(div().flex_none().text_size(12).text_color(t.dim).child(`${done}/${list.length}`))
              .child(bar(list.length ? done / list.length : 0, false, null, 4).w(60)))
            .when(open, (el) => el.children(list.map((x) => {
              const [g, gc, tc] = taskLook(x?.status);
              return h_flex().h(24).flex_none().pl(26).gap(8).items_center()
                .child(g === null ? div().w(14).flex_none().text_size(12).text_color(gc).frames(DOTS, 140) : div().w(14).flex_none().text_size(12).text_color(gc).child(g))
                .child(div().min_w(0).truncate().text_size(13).text_color(tc).child(String(x?.content ?? "")))
                .when(x?.status === "in_progress", (el) => el.child(chip("now", t.working)));
            })));
        }))));

    const rows = this.rows(feed, live, lh, lhm);
    this.rowByKey = new Map(rows.map((r) => [r.key, r]));
    const sizes = rows.map((r) => r.h);
    const sig = `${rows.length}|${sizes.reduce((a, b) => a + b, 0)}`;
    if (this.follow && sig !== this.sig) this.snap(cx);
    this.sig = sig;
    const empty = !this.taskId
      ? ["No task to show", "Open this tab with props { taskId } (the Agents panel does, or herdr-app do tab.new)."]
      : !feed
        ? [`Waiting for this agent's feed…`, `${this.on ? `${this.on}:` : ""}~/${REL.replace(/^\.omo/, ".omo")}/dashboard/feeds/${this.file()}${this.roster ? ` · the session lists it as ${this.roster.state}; its omo-mods build may not publish feeds yet` : ""}`]
        : rows.length === 0 ? ["Nothing happened yet", live ? "Events show here as the agent works." : "This agent left no events."] : null;
    const timeline = v_flex().id("timeline").relative().flex_1().min_h(0).bg(t.background)
      .on_scroll_wheel((e, cx) => this.wheel(e, cx))
      .when(Boolean(empty), (el) => el.child(v_flex().flex_1().items_center().justify_center().gap(8).p(24)
        .child(feed || !this.taskId ? svg("mods/omo-tabs/bot.svg").size(28).text_color(t.dim) : svg(SPINNER).size(22).text_color(t.dim).spin(900))
        .child(div().text_size(14).text_color(t.muted).child(empty?.[0] ?? ""))
        .child(div().text_size(12.5).text_color(t.dim).text_center().child(empty?.[1] ?? ""))))
      .when(!empty, (el) => el
        .child(v_virtual_list("events", rows.length, sizes, (i) => rows[i].key, (range) => rows.slice(range.start, range.end).map((r) => this.row(r, t, mono, lh, lhm)))
          .track_scroll(this.scroll)
          .on_item_click((key, cx) => this.toggle(key, cx))
          .on_item_secondary_click((key, _e, cx) => { this.inspect = key; cx.notify(); })
          .size_full())
        .child(Scrollbar.vertical("events").viewport_from_layout().absolute().inset_0())
        .when(!this.follow, (el) => el.child(h_flex().id("jump").absolute().bottom(14).right(22).h(28).px(12).gap(6).items_center().rounded(14).shadow_md()
          .bg(t.accent).text_color(t.accent_foreground ?? t.background).text_size(12.5).font_medium().cursor_pointer()
          .on_click((_e, cx) => this.jump(cx))
          .child("↓").child(live ? "Jump to live" : "Jump to end"))));

    const inspected = this.inspect ? this.rowByKey.get(this.inspect) : null;
    const drawer = inspected ? (() => {
      const r = inspected;
      const title = { user: "You", text: "Assistant", thinking: "Thinking", tool: `Tool · ${r.ev.tool ?? "?"}`, error: "Error", status: "Status" }[r.kind];
      const raw = r.kind === "tool" ? [r.args ? `args:\n${r.args}` : null, r.result ? `result:\n${r.result}` : null].filter(Boolean).join("\n\n") : r.text;
      const body = r.kind === "tool"
        ? [`**${r.ev.tool ?? "tool"}**${r.ev.status ? ` · ${r.ev.status}` : ""}${typeof r.ev.durationMs === "number" ? ` · ${dur(r.ev.durationMs)}` : ""}`, r.args ? `Args\n\n${code(r.args)}` : "", r.result ? `Result\n\n${code(r.result)}` : ""].filter(Boolean).join("\n\n")
        : r.kind === "error" || r.kind === "status" ? code(r.text) : r.text;
      return v_flex().flex_none().h(Math.round(this.size.height * 0.4)).border_t(1).border_color(t.border).bg(t.surface)
        .child(h_flex().h(36).flex_none().px(16).gap(8).items_center().border_b(1).border_color(t.border)
          .child(div().text_size(12.5).font_medium().child(title))
          .when(typeof r.ev.at === "number", (el) => el.child(div().text_size(11.5).text_color(t.dim).child(clock(r.ev.at))))
          .child(div().flex_1())
          .child(button("inspect-copy", "Copy", (_e, cx) => this.copy(raw, "Copied to the clipboard", cx)))
          .child(button("inspect-close", "Close", (_e, cx) => { this.inspect = null; cx.notify(); })))
        .child(div().id("inspect-body").flex_1().min_h(0).px(16).py(10).overflow_y_scrollbar().text_size(TEXT)
          .child(TextView.markdown(`inspect-${r.key}`, body || "_(empty)_").selectable(true)));
    })() : null;

    const o = (this.claude && this.controls.note(claudeFocus(this.claude), "agent")) || this.outcome;
    const outcomeColor = o?.state === "bad" ? t.ansi1 : o?.state === "ok" ? t.ansi2 : t.dim;
    const composer = v_flex().flex_none().px(16).py(10).gap(8).border_t(1).border_color(t.border).bg(t.surface)
      .child(h_flex().gap(8).items_center()
        .child(div().id("composer-input").flex_1().min_w(0).h(34).px(10).flex().items_center().rounded(8).border_1().border_color(t.border).bg(t.background).cursor_text()
          .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
          .child(Input.new(this.input).h_full().w_full().text_size(TEXT).text_color(t.foreground)))
        .child(button("send", "Send", (_e, cx) => this.send(cx), "primary"))
        .when(live && !this.confirm, (el) => el.child(button("stop", "Stop", (_e, cx) => { this.confirm = true; cx.notify(); })))
        .when(live && this.confirm, (el) => el
          .child(div().flex_none().text_size(12.5).text_color(t.ansi1).child("Stop this agent?"))
          .child(button("stop-yes", "Stop", (_e, cx) => this.stop(cx), "danger"))
          .child(button("stop-no", "Keep", (_e, cx) => { this.confirm = false; cx.notify(); })))
        .child(button("copy-transcript", "Copy transcript", (_e, cx) => this.copy(transcript(feed, this.taskId), "Transcript copied", cx))))
      .child(h_flex().h(18).gap(6).items_center().text_size(12).text_color(t.dim)
        .when(Boolean(o), (el) => el.text_color(outcomeColor)
          .child(o.state === "pending" ? svg(SPINNER).size(12).flex_none().text_color(outcomeColor).spin(900) : div().flex_none().child(o.state === "ok" ? "✓" : "✗"))
          .child(div().min_w(0).truncate().child(o.text)))
        .when(!o, (el) => el.child(div().min_w(0).truncate().child(this.owner
          ? `click a row to expand it · right-click to inspect and copy · session ${this.on ? `${this.on}/` : ""}${this.owner}`
          : this.dir ? "No OmO session owns this task yet (no roster lists it): messages and Stop wait for one." : "Loading…"))));

    return v_flex().id("root").size_full().relative().overflow_hidden().bg(t.background).text_color(t.foreground).text_size(14.5)
      .on_size_change((size, cx) => { const changed = Math.abs(size.width - this.size.width) > 1; this.size = size; if (changed) this.wraps.clear(); cx.notify(); })
      .child(probe("probe-text", TEXT, null, "lh"))
      .child(probe("probe-mono", MONO, mono, "lhm"))
      .child(header)
      .child(strip)
      .child(timeline)
      .when(Boolean(drawer), (el) => el.child(drawer))
      .child(composer);
  }
}
