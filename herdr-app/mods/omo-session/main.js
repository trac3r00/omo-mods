// OmO: the session in the focused tab: what it is doing, where (folder, branch, session id, last run, clock), its
// model and effort (click to pick another: a scrolling list of providers that fold open to their models, each
// opening its effort levels), context and spend, its todo list, goal and stuck-turn watchdog. Reads what omo-mods publishes for each OmO terminal under
// <data>/dashboard (hud/, owners/, plugins/) and <data>/control/watchdog/<session>.json; the session answers each
// request in dashboard/requests/<terminal>.result.json (latest answer plus recent receipts).

import { View, div, image, svg } from "gpui-kit";
import { v_flex, h_flex, TextView, InputState, Input } from "gpui-base";
import { appHome, exec, home, nextCommand, panes, readTextFile, run as appRun, settings, theme, window } from "herdr";
import { liveSession, panelFocus, remoteNotice, remoteText, sendPanelRequest } from "./remote.js";
import { keepWatching } from "./watch.js";
import { runnerProbe } from "./dashboard.js";
import { aiIn, ClaudeControls, ClaudeFeed, claudeFocus, claudeNotice, panelShown } from "./claude.js";

// A host read Herdr dropped (a mod reload can strand one) never settles; after this long the file is read again.
const LOAD_MS = 10_000;

// Polling stops while macOS hides the window (another Space, minimized, covered); the next tick after it shows again catches up.
const windowHidden = () => window()?.visible === false;

const STALE_MS = 24 * 3600_000;
const ANSWER_MS = 20_000;
const SPINNER = "mods/workspace-chrome/spinner.svg";
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
// Shown in their own sections or not worth a line: everything else OmO's footer says lands under Status.
const HIDDEN_STATUS = new Set(["omo-native", "omo-mods.model-blacklist", "session-lifecycle", "omo-mods.usage", "memory", "goal", "omo-mods.control"]);

// paths.json names the data folder; a read Herdr never answers gives up after LOAD_MS and keeps the usual folder.
async function dataDir(cx) {
  const fallback = `${home()}/.omo/agent/omo-mods`;
  const raw = await Promise.race([readTextFile(`${appHome()}/mods/omo-session/paths.json`).catch(() => null), cx.sleep(LOAD_MS).then(() => null)]);
  try { return JSON.parse(raw ?? "{}").dataDir || fallback; } catch { return fallback; }
}

const safe = (address) => address.replace(/[^\w.-]/g, "_");
const absolute = path => typeof path === "string" && /^(?:\/|[a-z]:[\\/]|\\\\[^\\]+\\)/i.test(path) && !/[\x00-\x1f\x7f-\x9f]/.test(path);
const pad = (n) => String(n).padStart(2, "0");
const clockText = (d) => `${d.getHours() % 12 || 12}:${pad(d.getMinutes())} ${d.getHours() < 12 ? "AM" : "PM"}`;
const dateText = (d) => `${DAYS[d.getDay()]}, ${MONTHS[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`;
function zone() {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone ?? ""; } catch { return ""; }
}

function compact(n) {
  if (typeof n !== "number") return "?";
  if (n >= 1e6) return `${+(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `${+(n / 1e3).toFixed(1)}K`;
  return String(n);
}

function ago(ms) {
  const m = Math.floor(ms / 60000);
  if (m < 1) return "just now";
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h}h ago` : `${Math.floor(h / 24)}d ago`;
}

function span(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h}h ${m % 60}m` : `${Math.floor(h / 24)}d ${h % 24}h`;
}

// Older sessions only put the goal in the footer: "objective… · Goal achieved (16m)"; the note after the dot tells its state.
function legacyGoal(text) {
  if (!text) return null;
  const [objective, ...rest] = text.split(" · ");
  const note = rest.join(" · ") || null;
  const status = /achiev|complet|done/i.test(note ?? "") ? "complete" : /block/i.test(note ?? "") ? "blocked" : /pause/i.test(note ?? "") ? "paused" : "active";
  return { objective, status, note };
}

// A goal in a line or two: its first sentence when that fits, else the first `max` characters cut at a word. `shortened`
// says the whole text (its lines included) holds more than the summary shows.
function summarize(text, max = 140) {
  const whole = String(text).trim(), flat = whole.replace(/\s+/g, " ");
  const sentence = /^.*?[.!?](?=\s|$)/.exec(flat)?.[0];
  let short;
  if (sentence && sentence.length <= max) short = sentence;
  else if (flat.length <= max) short = flat;
  else {
    const head = flat.slice(0, max), cut = head.lastIndexOf(" ");
    short = `${(cut > max / 2 ? head.slice(0, cut) : head).replace(/[\s,;:·([{-]+$/, "")}…`;
  }
  return { text: short, shortened: short !== whole };
}

const esc = (text) => String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
// Plain text the person can select and copy (gpui text is otherwise not selectable). A selection lives on the
// element id, so the id carries the text's hash: new text in the same row starts unselected.
const hash = (text) => { let h = 0; for (const c of String(text)) h = (h * 31 + c.codePointAt(0)) | 0; return (h >>> 0).toString(36); };
const selectable = (id, text) => TextView.html(`${id}-${hash(text)}`, `<span>${esc(text)}</span>`).selectable(true);

const relData = (path) => path.replaceAll("\\", "/").replace(/^.*?\/\.omo\/agent\/omo-mods(?=\/|$)/, ".omo/agent/omo-mods");

// A command on machine `on` (null: this one), or, for an omo-runner session, on the runner reached from there over
// ssh as `via` (relative paths start in the runner user's home).
const quoteSh = (text) => `'${String(text).replace(/'/g, "'\\''")}'`;
const run = (command, args, on, via) =>
  exec("ssh", ["-o", "BatchMode=yes", "-o", "ConnectTimeout=5", via, [command, ...args].map(quoteSh).join(" ")], { on });

/** @param {string | null} on @param {string} via @param {object} input */
async function runnerDashboard(on, via, input) {
  const r = await run("sh", ["-c", 'exec "$HOME/.bun/bin/bun" -e "$1" -- "$2"', "sh", runnerProbe, JSON.stringify(input)], on, via);
  if (r.code !== 0) throw new Error("Runner unavailable");
  return JSON.parse(r.stdout);
}

async function readRemote(path, on, via) {
  if (!via) return remoteText(path, on);
  const r = await run("cat", [path], on, via);
  if (r.code === 255) throw new Error("Runner connection lost");
  return r.code === 0 ? r.stdout : null;
}

/** When `file` on machine `on` last changed, in milliseconds. */
export async function modifiedAt(file, on) {
  let r;
  if (!on && window()?.platform === "windows") {
    r = await exec("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command",
      `$ErrorActionPreference='Stop'; [DateTimeOffset]::new((Get-Item -Force -LiteralPath ([Uri]::UnescapeDataString('${encodeURIComponent(file).replaceAll("'", "%27")}'))).LastWriteTimeUtc).ToUnixTimeSeconds()`]);
  } else {
    r = await exec("stat", ["-f", "%m", file], { on });
    if (r.code !== 0) r = await exec("stat", ["-c", "%Y", file], { on });
  }
  return r.code === 0 ? Number(r.stdout.trim()) * 1000 : null;
}

// Local writes use the host file API; only the remote hop needs a shell.
async function request(dir, on, id, body, via) {
  const folder = `${on || via ? relData(dir) : dir}/dashboard/requests/${safe(id)}`;
  if (!via) return sendPanelRequest(folder, body, on);
  const rid = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const script = 'mkdir -p "$1" && printf %s "$3" > "$1/.$2.tmp" && mv "$1/.$2.tmp" "$1/$2.json"';
  const r = await run("sh", ["-c", script, "sh", folder, rid, JSON.stringify({ id: rid, ...body })], on, via);
  if (r.code !== 0) throw new Error(r.stderr.trim() || "could not reach the session");
  return rid;
}

function parseJson(raw) {
  try { return raw ? JSON.parse(raw) : null; } catch { return null; }
}

async function readResult(dir, on, id, via) {
  const rel = `dashboard/requests/${safe(id)}.result.json`;
  const raw = on || via
    ? await readRemote(`.omo/agent/omo-mods/${rel}`, on, via).catch(() => null)
    : await readTextFile(`${dir}/${rel}`).catch(() => null);
  return parseJson(raw);
}

// OmO's own goal store for a session: <sessionDir>/extensions/goal/<encoded session id>.json, whose objective may end
// in a marker pointing at <encoded id>.objective-full.txt with the untruncated text (read as src/modules/dashboard/hud.ts
// does). Native times are Unix seconds. `on`: the files live on that machine.
async function readGoalStore(sessionDir, sessionId, on, via) {
  const dir = `${sessionDir}/extensions/goal`;
  const name = encodeURIComponent(sessionId);
  const text = (path) => (on || via
    ? readRemote(path, on, via).catch(() => null)
    : readTextFile(path).catch(() => null));
  const goal = parseJson(await text(`${dir}/${name}.json`))?.goal;
  if (!goal || typeof goal.objective !== "string" || typeof goal.status !== "string") return null;
  const fullName = `${name}.objective-full.txt`;
  const objective = goal.objective.endsWith(`… [truncated; full objective: ${fullName}]`) ? (await text(`${dir}/${fullName}`)) ?? goal.objective : goal.objective;
  const ms = (value) => (typeof value === "number" && Number.isFinite(value) && value >= 0 ? value * 1000 : undefined);
  return {
    objective,
    status: goal.status === "active" && typeof goal.continuationStoppedAt === "number" ? "paused" : goal.status,
    startedAt: ms(goal.createdAt),
    updatedAt: ms(goal.updatedAt),
    elapsedMs: ms(goal.timeUsedSeconds),
    tokensUsed: typeof goal.tokensUsed === "number" && goal.tokensUsed >= 0 ? goal.tokensUsed : undefined,
  };
}

const explain = (error) => (/unknown panel action/i.test(error ?? "") ? "this session's omo-mods build has no such action yet; restart OmO on the current build" : error || "failed");

// A subagent's monitor tab holds no session of its own: the local terminals in other tabs whose agent slots
// (dashboard/agents/<terminal>.json, read by `slotsOf`) name this tab, so the panel shows the session that opened it.
const monitorOwners = (tab, all, slotsOf) => [...new Set(all.filter((p) => p.terminal && p.tab !== tab && !p.terminal.includes("/")).map((p) => p.terminal))]
  .filter((address) => slotsOf(address)?.slots?.some((slot) => slot.tabId === tab));

const CLAUDE_QUIET_MIN = 15;
function claudeHud(focus, { session, hud }) {
  const waiting = focus.status === "blocked" || /wait|block/i.test(session.status ?? "");
  const busy = focus.status === "working" || (session.status && session.status !== "idle");
  const { context } = hud;
  return {
    claude: focus, address: focus.address, on: focus.on, id: session.sessionId, owner: null,
    plugins: { current: { provider: "Claude", model: hud.model, thinking: hud.effort }, thinkingLevels: hud.models.find((m) => m.levels.length)?.levels ?? [],
      models: hud.models.map((m) => ({ provider: "Claude", id: m.id, name: m.name, reasoning: m.levels.length > 0, contextWindow: m.contextWindow })) },
    watchdog: { mode: "running", busy: busy && !waiting, minutes: CLAUDE_QUIET_MIN, lastProgressAt: hud.progressAt ?? Date.now(), stalled: Boolean(busy && !waiting && hud.progressAt && Date.now() - hud.progressAt > CLAUDE_QUIET_MIN * 60_000) },
    hud: {
      ...hud, sessionId: session.sessionId, sessionName: hud.title || "Claude Code session", cwd: session.cwd, version: session.version,
      model: hud.modelName ?? "Claude's default model", thinking: hud.effort, lastRunAt: hud.lastAt, todos: hud.tasks.length ? [{ name: "Tasks", tasks: hud.tasks }] : [],
      now: waiting ? "waiting for your answer" : busy ? "working" : "idle",
      context: context && { tokens: context.tokens, window: context.window, percent: context.window ? context.tokens / context.window * 100 : null },
      statuses: { ...(hud.mode ? { permissions: hud.mode } : {}) },
    },
  };
}

export default class OmoSession extends View {
  init(_props, cx) {
    this.claude = new ClaudeFeed("hud");
    this.controls = new ClaudeControls();
    this.claudeSeen = parseJson(localStorage.getItem("claude.sessions")) ?? {};
    cx.timer.every(1000, (cx) => { const focus = panelShown("omo") && claudeFocus(); if (focus) this.claude.read(focus, cx); });
    this.picker = false;
    this.pickerQuery = "";
    this.pickerSearch = InputState.new({ placeholder: "Search models" });
    this.pickerSearch.on("change", (_e, cx) => { this.pickerQuery = this.pickerSearch.value(); this.searchOpen = new Map(); cx.notify(); });
    // Which providers the person folded open or shut (null: untouched, so the current model's provider is open);
    // a search opens every provider that matches, with its own folds that reset when the query changes.
    this.providersOpen = new Map();
    this.searchOpen = new Map();
    this.expanded = null;
    this.pickerNote = null;
    this.pending = new Map();
    this.settling = false;
    this.cache = new Map();
    this.stale = new Set();
    this.loading = new Map();
    // The usual folder until paths.json is read, so the panel never waits on that read to show a session.
    this.dir = `${home()}/.omo/agent/omo-mods`;
    // Phase cards the person folded open or shut, per session (the default: phases with work left or a task in progress open).
    this.phaseChoice = parseJson(localStorage.getItem("todos.phases")) ?? {};
    // Sessions whose whole goal text the person opened (the default: its summary).
    this.goalOpen = parseJson(localStorage.getItem("goal.open")) ?? {};
    // Marks matching keys for a fresh read; the panel redraws only when one of its own files moved.
    const expire = (cx, test) => {
      let any = false;
      for (const key of new Set([...this.cache.keys(), ...this.loading.keys()])) {
        if (!this.stale.has(key) && test(key)) { this.stale.add(key); any = true; }
      }
      if (any) cx.notify();
    };
    cx.spawn(async (cx) => {
      const dir = await dataDir(cx);
      if (dir !== this.dir) { this.dir = dir; this.cache.clear(); this.loading.clear(); }
      cx.notify();
      this.check = keepWatching(cx, `${this.dir}/dashboard`, (changed, cx) => {
        if (!changed || changed.some((path) => path.endsWith(".result.json"))) this.settle(cx);
        // Everything: this machine's files and goal stores. A session's goal store is read again whenever its HUD
        // moves (the footer's goal line changes with it).
        expire(cx, (key) => {
          const [kind, file, on] = key.split("|");
          if (on) return false;
          if (!changed) return kind === "file" || kind === "goal";
          return changed.some((path) => path.endsWith(`/${file}`)) || (kind === "goal" && changed.some((path) => path.endsWith(`/dashboard/hud/${safe(this.activeId ?? "")}.json`)));
        });
      });
    });
    cx.timer.every(1000, (cx) => { if (windowHidden()) return; this.settle(cx); this.check?.(cx); });
    cx.spawn(async (cx) => {
      for (;;) {
        const command = await nextCommand();
        if (command === "picker") this.togglePicker();
        else if (command === "goal") this.toggleGoal(cx);
        cx.notify();
      }
    });
    // The clock in the header moves without a file change.
    cx.timer.every(30000, (cx) => { if (windowHidden()) return; expire(cx, (key) => !key.startsWith("file|dashboard/")); cx.notify(); });
    // Another machine's folder can't be watched from here: its files are read again every few seconds.
    cx.timer.every(3000, (cx) => {
      if (windowHidden()) return;
      // The launcher records a space *after* opening the terminal. This directory
      // is outside the dashboard watch, including on a local launcher.
      for (const key of this.cache.keys()) {
        if (key.split("|")[2] || key.startsWith("file|runner/") || key === "file|config-omo-runner.json|") this.stale.add(key);
      }
      // Refresh the focused files in place. Only a changed answer wakes the window.
      this.pick(cx);
    });
  }

  // One async read per key ("kind|file|machine"). An expired key is read again while the last value stays shown.
  cached(kind, file, on, load, cx) {
    const key = `${kind}|${file}|${on ?? ""}`;
    if ((!this.cache.has(key) || this.stale.has(key)) && !(this.loading.get(key)?.at > Date.now() - LOAD_MS)) {
      this.stale.delete(key);
      const started = { at: Date.now() };
      this.loading.set(key, started);
      cx.spawn(async (cx) => {
        const value = (await load(this.cache.get(key)).catch(() => this.cache.get(key))) ?? null;
        // Only the newest read of a key lands: an older one (another folder, or one read again) is dropped.
        if (this.loading.get(key) !== started) return;
        this.loading.delete(key);
        // A read that found what is already shown redraws nothing (each mod redraw is a whole-window redraw).
        const same = this.cache.has(key) && JSON.stringify(this.cache.get(key)) === JSON.stringify(value);
        this.cache.set(key, value);
        if (!same || this.stale.has(key)) cx.notify();
      });
    }
    return this.cache.get(key);
  }

  // A phase card's fold for this session: the person's choice, else the default the caller computed.
  phaseOpen(session, phase, fallback) {
    const choice = this.phaseChoice[session]?.[phase];
    return typeof choice === "boolean" ? choice : fallback;
  }

  // Keeps the person's folds per session (the latest 20 sessions), so a reload or a switch away brings them back.
  setPhases(session, entries) {
    const mine = { ...(this.phaseChoice[session] ?? {}) };
    for (const [phase, open] of entries) mine[phase] = open;
    delete this.phaseChoice[session];
    this.phaseChoice[session] = mine;
    for (const key of Object.keys(this.phaseChoice).slice(0, -20)) delete this.phaseChoice[key];
    localStorage.setItem("todos.phases", JSON.stringify(this.phaseChoice));
  }

  // The key the phase folds and the goal toggle are kept under: the session's id, else its terminal's.
  sessionKey(found) { return found.hud?.sessionId ?? found.owner?.sessionId ?? found.id; }

  // The "goal" key command (keys.json: "omo-session.goal"): shows or hides the whole goal of the session in view.
  toggleGoal(cx) {
    const found = this.pick(cx);
    if (found) this.setGoalOpen(this.sessionKey(found), this.goalOpen[this.sessionKey(found)] !== true);
  }

  // Keeps whether the whole goal is shown per session (the latest 20 sessions), like the phase folds.
  setGoalOpen(session, open) {
    delete this.goalOpen[session];
    this.goalOpen[session] = open;
    for (const key of Object.keys(this.goalOpen).slice(0, -20)) delete this.goalOpen[key];
    localStorage.setItem("goal.open", JSON.stringify(this.goalOpen));
  }

  // Opening the picker starts from the default folds (the current provider open); closing forgets the opened model.
  togglePicker() {
    this.picker = !this.picker;
    if (this.picker) { this.providersOpen = new Map(); this.searchOpen = new Map(); }
    else this.expanded = null;
  }

  // Sends one request and resolves with the session's answer ({ok, error?}); an unanswered request gives up after ANSWER_MS.
  ask(found, body) {
    if (found.source) {
      const { id, on, via, source, socket } = found;
      if (!socket || via !== source.via) return Promise.resolve({ ok: false, error: "Runner session unavailable" });
      return runnerDashboard(on, via, { id, file: source.file, socket, action: body })
        .then(reply => reply?.ok ? { ok: true } : { ok: false, error: "Runner session changed or refused the request" })
        .catch(() => ({ ok: false, error: "Runner did not confirm the change" }));
    }
    return request(this.dir, found.on, found.id, body, found.via)
      .then((rid) => new Promise((resolve) => this.pending.set(rid, { on: found.on, via: found.via, id: found.id, resolve, at: Date.now() })))
      .catch((e) => ({ ok: false, error: e?.message ?? String(e) }));
  }

  settle(cx) {
    if (!this.pending.size || this.settling) return;
    this.settling = true;
    cx.spawn(async (cx) => {
      try {
        const now = Date.now();
        for (const [rid, p] of [...this.pending]) {
          const res = await readResult(this.dir, p.on, p.id, p.via);
          const answer = res?.id === rid ? res : res?.recent?.findLast?.(r => r?.id === rid);
          if (answer) { this.pending.delete(rid); p.resolve(answer); }
          else if (now - p.at > ANSWER_MS) { this.pending.delete(rid); p.resolve({ ok: false, error: "no answer from the session in 20 s (is it running on the current omo-mods?)" }); }
        }
      } finally { this.settling = false; }
      cx.notify();
    });
  }

  rememberClaude(focus, { session, hud }) {
    const known = this.claudeSeen[focus.address];
    if (!hud.lastAt || known?.sessionId === session.sessionId) return;
    delete this.claudeSeen[focus.address];
    this.claudeSeen[focus.address] = { sessionId: session.sessionId, cwd: session.cwd, title: hud.title };
    for (const key of Object.keys(this.claudeSeen).slice(0, -40)) delete this.claudeSeen[key];
    localStorage.setItem("claude.sessions", JSON.stringify(this.claudeSeen));
  }

  claudeToResume() {
    const { f, all, address } = panelFocus();
    const saved = this.claudeSeen[address];
    return saved && aiIn(address, all).shell ? { ...saved, address, space: f.space } : null;
  }

  async chooseClaude(found, m, level, cx) {
    const focus = found.claude, now = found.plugins.current;
    if (m.id !== now.model) {
      const said = await this.controls.command(focus, "/model", m.id, cx);
      if (!/^Set model to/.test(said)) throw new Error(said);
    }
    if (level && (m.id !== now.model || level !== now.thinking)) {
      const said = await this.controls.command(focus, "/effort", level, cx);
      if (!/^Set effort level to/.test(said)) throw new Error(said);
    }
  }

  // Switches the model, then (once the session confirms it) the effort; the note under the picker tells how it went.
  choose(found, m, level, cx) {
    const name = m.name ?? m.id;
    const label = level ? `${name} · ${level}` : name;
    if (found.claude) {
      if (this.pickerNote?.tone === "pending") return;
      this.pickerNote = { text: `Switching to ${label}…`, tone: "pending" };
      cx.notify();
      cx.spawn(async (cx) => {
        try {
          await this.chooseClaude(found, m, level, cx);
          this.pickerNote = { text: `Switched to ${label}. Claude Code also keeps it as the default for new sessions.`, tone: "ok" };
          this.picker = false;
          this.expanded = null;
        } catch (e) { this.pickerNote = { text: `Could not switch to ${label}: ${e?.message ?? e}`, tone: "bad" }; }
        cx.notify();
      });
      return;
    }
    this.pickerNote = { text: `Switching to ${label}…`, tone: "pending" };
    cx.notify();
    cx.spawn(async (cx) => {
      const first = await this.ask(found, { action: "model", provider: m.provider, model: m.id });
      if (!first.ok) { this.pickerNote = { text: `Could not switch to ${name}: ${explain(first.error)}`, tone: "bad" }; cx.notify(); return; }
      if (level) {
        const second = await this.ask(found, { action: "thinking", level });
        if (!second.ok) { this.pickerNote = { text: `Switched to ${name}, but effort ${level} failed: ${explain(second.error)}`, tone: "bad" }; cx.notify(); return; }
      }
      this.pickerNote = { text: `Switched to ${label}`, tone: "ok" };
      this.picker = false;
      this.expanded = null;
      cx.notify();
    });
  }

  readFile(rel, on, cx, via) {
    return this.cached("file", rel, via ? `${on ?? ""}>${via}` : on, async () => {
      if (!on && !via) return parseJson(await readTextFile(`${this.dir}/${rel}`));
      return parseJson(await readRemote(`.omo/agent/omo-mods/${rel}`, on, via));
    }, cx);
  }

  // A direct SSH launch has no handoff publisher. Only the focused terminal's
  // exact TUI can fill the same HUD and picker as a published local session.
  /** @param {string} address @param {string | null} on @param {any} live @param {any} cx */
  directSession(address, on, live, cx) {
    const { via, file } = live.source;
    const id = live.job.jobId;
    const base = { address, on, id, ...live };
    if (!/^[\w][\w.-]*(?:@[\w.-]+)?$/.test(via) || !/^[\w-]+$/.test(id)
      || typeof file !== "string" || !file.startsWith("/") || !file.endsWith(".jsonl") || /[\0\r\n|]/.test(file)) return base;
    const snapshot = this.cached("runner", `${id}:${file}`, `${on ?? ""}>${via}`, async (/** @type {any} */ previous) => {
      let data;
      try { data = await runnerDashboard(on, via, { id, file, previous: previous?.stamp }); }
      catch {
        return previous && { ...previous, hud: { ...previous.hud, now: "offline · last known state" }, plugins: null, socket: null };
      }
      if (data?.hud?.sessionId !== id || data.hud.sessionFile !== file) return null;
      if (previous?.stamp && data.stamp === previous.stamp) {
        data.hud.todos = previous.hud.todos;
        if (data.hud.totals) data.hud.totals.requests = previous.hud.totals?.requests;
      }
      return data;
    }, cx);
    if (!snapshot) return { ...base, loading: snapshot === undefined };
    const { hud, plugins, watchdog, socket } = snapshot;
    return { ...base, via, hud, plugins, watchdog, socket };
  }

  // A terminal that `omo-mods runner` opened runs OmO on a runner over ssh: the launching machine's runner/spaces.json
  // names its handoff and runner, and that session publishes its files there as handoff-<id>.
  runnerOf(on, id, workspace, cx) {
    const spaces = this.readFile("runner/spaces.json", on, cx);
    const space = Array.isArray(spaces) && [...spaces].reverse().find(s => s?.paneId === id || (on && s?.paneId === `${on}/${id}`));
    if (!space || !/^[\w-]+$/.test(space.handoffId ?? "") || typeof space.runner !== "string") return null;
    if (workspace && space.workspaceId !== "" && space.workspaceId !== workspace && (!on || `${on}/${space.workspaceId}` !== workspace)) return null;
    if (space.jobId) {
      // --no-extensions jobs have no HUD or action inbox. Use the launcher's
      // compact probe and let its collected receipt supersede the last probe.
      if (space.jobId !== space.handoffId || typeof space.remoteDir !== "string") return null;
      const rows = this.readFile("runner/panel.json", on, cx);
      const receipt = this.readFile(`runner/jobs/${space.jobId}/result/handoff.json`, on, cx);
      const row = Array.isArray(rows) && rows.find(r => r?.runner === space.runner && r.jobId === space.jobId);
      const ended = receipt?.id === space.jobId && receipt.cwd === space.remoteDir && receipt.state === "ended";
      const state = ended ? (receipt.exitCode === 0 ? "completed" : "failed")
        : row && Date.now() - row.checkedAt < 180_000 ? row.state
        : Date.now() - space.openedAt < 180_000 ? "starting" : "unknown";
      return { id: `handoff-${space.jobId}`, openedAt: space.openedAt, job: { ...row, state, runner: space.runner, cwd: space.remoteDir,
        jobId: space.jobId, exitCode: ended ? receipt.exitCode : row?.exitCode, at: ended ? receipt.updatedAt : row?.checkedAt ?? space.openedAt } };
    }
    const runners = this.readFile("config-omo-runner.json", on, cx)?.runners;
    const entry = Array.isArray(runners) && runners.find(r => r?.name === space.runner);
    if (!entry) return null;
    const host = entry.host ?? entry.ip ?? entry.name;
    const via = entry.user && !entry.host ? `${entry.user}@${host}` : host;
    if (typeof via !== "string" || !via || /^-|\s|\|/.test(via)) return null;
    return { via, runnerName: space.runner, id: `handoff-${space.handoffId}`, openedAt: space.openedAt };
  }

  pick(cx) {
    if (!this.dir) return null;
    const { f, all, address: current, own, monitorTab } = panelFocus();
    const now = Date.now();
    const owners = () => (monitorTab ? monitorOwners(monitorTab, all, (address) => this.readFile(`dashboard/agents/${safe(address)}.json`, null, cx)) : []);
    const focus = own.values().next().value;
    const switched = this.lastFocus !== focus;
    this.lastFocus = focus;
    for (const list of [() => own, owners]) for (const address of list()) {
      if (aiIn(address, all).ai === "claude") continue;
      const [on, terminal] = address.includes("/") ? address.split("/") : [null, address];
      // A collected job keeps its space record. The pane can since have been
      // reused by a local OmO, or by its restored shell after the next reboot.
      const pane = all.find(p => p.terminal === address);
      const live = list !== owners && liveSession(address, pane, rel => this.readFile(rel, on, cx));
      const local = !live?.report?.ssh && (live || pane?.app === "omo" || pane?.program?.key === "omo");
      const runner = list === owners || local ? null : this.runnerOf(on, terminal, f?.space, cx);
      // A kept terminal can return as a shell. Its cached HUD isn't proof that
      // OmO is still running; never inject input or automatically replay a command.
      if (address === current && !live && pane?.program?.shell && !pane.app && !pane.status) {
        const saved = this.readFile(`dashboard/resume/${safe(terminal)}.json`, on, cx);
        if (saved?.terminal === terminal && (!runner || saved.updatedAt > runner.openedAt)
          && typeof saved.sessionId === "string" && saved.sessionId && absolute(saved.sessionFile) && saved.sessionFile.endsWith(".jsonl")
          && absolute(saved.cwd) && (!saved.space || saved.space === f.space || (on && `${on}/${saved.space}` === f.space))
          && (!saved.tab || saved.tab === f.tab || (on && `${on}/${saved.tab}` === f.tab))
          && (saved.tab || saved.space || pane.cwd === saved.cwd)) {
          return { address, on, id: terminal, resume: saved, space: f.space };
        }
        if (!runner) continue;
      }
      // A kept terminal can also be reused by a direct SSH session. An old
      // receipt or a handoff for a different host cannot identify that TUI.
      if (live?.job && (!runner || runner.job || runner.via !== live.source.via)) return this.directSession(address, on, live, cx);
      if (runner?.job) return { address, on, ...runner, report: live?.report };
      if (!runner && live?.report?.ssh) {
        return { address, on, id: terminal, report: live.report };
      }
      const id = runner?.id ?? terminal, via = runner?.via ?? null;
      // Refocus should not wait for the remote poll. Start independent reads
      // together; cached() coalesces redraws and sameSession guards the result.
      if (on && !via && address === focus && live) {
        for (const kind of ["hud", "owners", "plugins"]) {
          const file = `dashboard/${kind}/${safe(id)}.json`;
          if (switched) this.stale.add(`file|${file}|${on}`);
          this.readFile(file, on, cx);
        }
      }
      const hud = this.readFile(`dashboard/hud/${safe(id)}.json`, on, cx, via);
      if (hud && (!live?.job || hud.sessionId === live.job.jobId) && typeof hud.updatedAt === "number" && now - hud.updatedAt < STALE_MS) {
        this.activeId = id;
        const sameSession = doc => doc?.sessionId && hud.sessionId && doc.sessionId !== hud.sessionId ? null : doc;
        return { address, on, via, runnerName: runner?.runnerName, id, hud, job: null, owner: sameSession(this.readFile(`dashboard/owners/${safe(id)}.json`, on, cx, via)), plugins: sameSession(this.readFile(`dashboard/plugins/${safe(id)}.json`, on, cx, via)) };
      }
      if (live?.job) return this.directSession(address, on, live, cx);
      if (live?.report) return { address, on, id, report: live.report, loading: hud === undefined };
    }
    return null;
  }

  render(cx) {
    const t = theme();
    const focus = claudeFocus();
    const omo = focus?.focused ? null : this.pick(cx);
    const claude = focus && !omo ? this.claude.read(focus, cx) : null;
    const notice = claude && claudeNotice(focus, claude.data, claude.error);
    const found = claude && !notice ? claudeHud(focus, claude.data) : omo;
    if (found?.claude) this.rememberClaude(focus, claude.data);
    const lost = found || notice ? null : this.claudeToResume();
    const mono = settings().font_family ?? "JetBrains Mono";
    const card = v_flex().id("omo-session").size_full().min_h(0).rounded(10).overflow_hidden().bg(t.background).border_1().border_color(t.border).text_color(t.foreground).text_size(14.5);
    const nowDate = new Date();
    const clock = v_flex().items_end().flex_none()
      .child(div().text_size(20).font_semibold().child(clockText(nowDate)))
      .child(div().text_size(12).text_color(t.dim).child(dateText(nowDate)));
    if (notice) {
      return card.child(h_flex().h(50).flex_none().px(16).items_center().border_b(1).border_color(t.border).child(div().text_size(16).font_semibold().child("Claude Code")).child(div().flex_1()).child(clock))
        .child(v_flex().p(16).gap(8)
          .child(div().text_color(t.accent).child(`${focus.address} · ${focus.status ?? "connected"}`))
          .child(div().text_size(13).text_color(t.dim).child(notice)));
    }
    if (lost) {
      const opened = this.reopened === lost.sessionId;
      return card.child(v_flex().p(16).gap(12)
        .child(div().text_size(16).font_semibold().child("Previous Claude Code session"))
        .when(Boolean(lost.title), (el) => el.child(selectable("resume-title", lost.title)))
        .child(selectable("resume-cwd", lost.cwd))
        .child(div().text_size(12).text_color(t.dim).child(selectable("resume-id", lost.sessionId)))
        .child(div().id("resume-session").rounded(8).p(10).bg(t.raised)
          .when(!opened, (el) => el.cursor_pointer().hover((st) => st.bg(t.hover)).on_click((_e, cx) => {
            if (this.reopened === lost.sessionId || this.claudeToResume()?.sessionId !== lost.sessionId) return;
            appRun("tab.new", { space: lost.space, folder: lost.cwd, argv: ["claude", "--resume", lost.sessionId] });
            this.reopened = lost.sessionId;
            cx.notify();
          }))
          .child(opened ? "Opened in a new tab" : "Resume in a new tab")));
    }
    if (found?.report && !found.hud && (!found.job || found.source)) {
      const { report, address } = found;
      return card.child(v_flex().p(16).gap(12)
        .child(div().text_size(16).font_semibold().child("OmO"))
        .child(div().text_color(t.accent).child(`${address} · ${report.status || "Connected"}`))
        .when(Boolean(report.message), el => el.child(selectable("live-status", report.message)))
        .when(Boolean(report.cwd) && !report.ssh, el => el.child(selectable("live-cwd", report.cwd)))
        .child(div().text_color(t.dim).text_size(13).child(found.source
          ? found.loading ? "Connecting to OmO…" : "Could not verify the active OmO session on the runner."
          : report.ssh
          ? "SSH session · No matching runner snapshot. Refresh Runners on the launching machine."
          : found.loading ? "Reading the OmO dashboard…"
          : found.on ? remoteNotice(address, "dashboard")
          : "Live terminal status only. This session has not published its OmO dashboard.")));
    }
    if (found?.resume) {
      const { sessionId, sessionFile, cwd } = found.resume;
      const opened = this.reopened === sessionFile;
      return card.child(v_flex().p(16).gap(12)
        .child(div().text_size(16).font_semibold().child("Previous OmO session"))
        .child(selectable("resume-cwd", cwd))
        .child(div().text_size(12).text_color(t.dim).child(selectable("resume-id", sessionId)))
        .child(div().id("resume-session").rounded(8).p(10).bg(t.raised)
          .when(!opened, el => el.cursor_pointer().hover(st => st.bg(t.hover)).on_click((_event, cx) => {
            const current = this.pick(cx);
            if (this.reopened === sessionFile || current?.resume?.sessionFile !== sessionFile || current.space !== found.space) return;
            appRun("tab.new", { space: found.space, folder: cwd, argv: ["omo", "--session", sessionFile] });
            this.reopened = sessionFile;
            cx.notify();
          }))
          .child(opened ? "Opened in a new tab" : "Resume in a new tab")));
    }
    if (!found) {
      return card.child(h_flex().h(50).flex_none().px(16).items_center().border_b(1).border_color(t.border).child(div().text_size(16).font_semibold().child("HUD")).child(div().flex_1()).child(clock))
        .child(v_flex().flex_1().items_center().justify_center().gap(10).p(24)
          .child(svg("mods/omo-tabs/list-checks.svg").size(32).text_color(t.dim))
          .child(div().text_size(14.5).text_color(t.muted).child("No OmO or Claude session in this tab"))
          .child(div().text_size(13).text_color(t.dim).child("Focus a pane running OmO or Claude Code and its session shows here.")));
    }
    const { address, on, via, owner, plugins } = found;
    // Isolated --no-extensions jobs only have a launcher receipt, not a TUI.
    const receipt = !found.hud && found.job;
    const hud = found.hud ?? {
      cwd: receipt.cwd, host: receipt.runner, sessionName: receipt.runner, lastRunAt: receipt.at,
      now: receipt.state.charAt(0).toUpperCase() + receipt.state.slice(1),
      statuses: {
        Task: receipt.title, Progress: receipt.todo?.total ? `${receipt.todo.done}/${receipt.todo.total}` : null,
        Current: receipt.todo?.current, Reply: receipt.last,
      },
    };
    const now = Date.now();
    const pill = (text, color, icon, spin) => h_flex().h(24).px(9).gap(6).flex_none().items_center().rounded(7).bg(color + "22").text_size(12.5).text_color(color)
      .when(Boolean(icon), (el) => el.child(spin ? svg(icon).size(12).flex_none().spin(900) : svg(icon).size(12).flex_none()))
      .child(div().truncate().max_w(280).child(text));
    const meter = (id, pct, color, cells = 24) => h_flex().id(id).w_full().gap(2).children(Array.from({ length: cells }, (_, i) =>
      div().flex_1().h(10).rounded(2).bg((i + 0.5) / cells * 100 <= pct ? color : t.raised)));
    const section = (icon, label, right) => h_flex().pt(20).pb(10).gap(8).items_center()
      .child(svg(icon).size(14).flex_none().text_color(t.dim))
      .child(div().flex_none().text_size(12).font_medium().text_color(t.dim).child(label))
      .child(div().flex_1().h(1).bg(t.border))
      .when(Boolean(right), (el) => el.child(div().flex_none().text_size(12.5).text_color(t.muted).child(right)));
    // The copied mark belongs to the value copied: once the field shows another value (a new session), its label is back.
    const field = (label, value, opts = {}) => { const copied = this.copied === `${label}\n${value}`; return h_flex().id(`field-${label}`).py(4).px(6).mx(-6).gap(12).items_start().rounded(6).cursor_pointer()
      .hover((st) => st.bg(t.hover))
      .tooltip(copied ? "Copied" : "Click to copy")
      .on_click((_e, cx) => { cx.write_to_clipboard(String(value)); this.copied = `${label}\n${value}`; cx.notify(); })
      .child(div().w(92).flex_none().pt(1).text_size(12.5).text_color(copied ? t.ansi2 : t.dim).child(copied ? "copied ✓" : label))
      .child(div().flex_1().min_w(0).text_size(13.5).text_color(opts.color ?? t.foreground).when(Boolean(opts.mono), (el) => el.font_family(mono))
        .child(selectable(`fv-${label}`, value))); };

    const header = (right) => h_flex().h(50).flex_none().px(16).gap(10).items_center().border_b(1).border_color(t.border)
      .child(div().text_size(16).font_semibold().child(found.claude ? "Claude Code" : "OmO"))
      .child(div().flex_1().min_w(0).truncate().text_right().text_size(12.5).text_color(t.dim).child(right));
    const pane = panes().find((p) => p.terminal === address);
    const cwd = hud.cwd ?? owner?.cwd ?? pane?.cwd ?? null;
    const sessionId = hud.sessionId ?? owner?.sessionId ?? null;
    const sessionFile = hud.sessionFile ?? owner?.sessionFile ?? null;
    const branch = hud.branch ?? (cwd && !via && !receipt ? this.cached("branch", cwd, on, async () => {
      const r = await exec("git", ["branch", "--show-current"], { cwd, on });
      return r.code === 0 ? r.stdout.trim() || null : null;
    }, cx) : null);
    const lastRunAt = hud.lastRunAt ?? (sessionFile && !via ? this.cached("lastrun", sessionFile, on, () => modifiedAt(sessionFile, on), cx) : null);
    const localHost = () => this.cached("host", "hostname", null, async () => {
      const r = await exec("hostname", window()?.platform === "windows" ? [] : ["-s"]);
      return r.code === 0 ? r.stdout.trim() : null;
    }, cx);
    const host = hud.host ?? via ?? on ?? localHost();
    // Route through the launcher and its runner alias, never the SSH login or a reusable terminal number.
    const runnerName = found.runnerName ?? found.job?.runner;
    const launcher = on ?? (runnerName ? localHost() : host?.replace(/\.local$/i, ""));
    const refId = receipt ? receipt.jobId : sessionId;
    const ref = !found.claude && launcher && refId && (!via || runnerName)
      ? `omo://${encodeURIComponent(launcher)}${runnerName ? `/${encodeURIComponent(runnerName)}` : ""}/${receipt ? "job" : "session"}/${encodeURIComponent(refId)}`
      : null;
    const watchdog = found.source || found.claude ? found.watchdog : sessionId ? this.readFile(`control/watchdog/${safe(sessionId)}.json`, on, cx, via) : null;
    const statuses = Object.fromEntries(Object.entries(hud.statuses ?? {}).map(([k, v]) => [k.trim(), String(v ?? "").replace(/\s+/g, " ").trim()]).filter(([k, v]) => k && v));
    const extra = Object.entries(statuses).filter(([k]) => !HIDDEN_STATUS.has(k) && !(k === "omo-mods.guard" && !/⚠|error|fail/i.test(statuses[k])));

    const nowText = hud.now || "idle";
    const control = statuses["omo-mods.control"];
    const state = found.source && !found.socket ? "offline" : receipt ? receipt.state === "running" ? "working" : receipt.state
      : /waiting for your answer|question/i.test(nowText) ? "blocked" : /paused/i.test(nowText + (control ?? "")) ? "paused" : /^idle\b/.test(nowText) ? "idle" : "working";
    const stateColor = state === "blocked" ? t.blocked : state === "working" ? t.working : state === "paused" ? t.ansi3 : state === "offline" || state === "failed" ? t.ansi1 : (t.idle ?? t.dim);
    const level = (pct) => (pct >= 80 ? t.ansi1 : pct >= 50 ? t.ansi3 : t.ansi2);

    const tile = (id, label, value, sub, color) => v_flex().id(id).flex_1().min_w(0).p(12).gap(3).rounded(10).border_1().border_color(t.border).bg(t.surface)
      .child(div().text_size(11.5).font_medium().text_color(t.dim).child(label))
      .child(div().text_size(22).font_semibold().text_color(color ?? t.foreground).truncate().child(value))
      .child(div().text_size(12).text_color(t.dim).truncate().child(sub ?? ""));

    const sessionLevel = plugins?.current?.thinking ?? hud.thinking ?? null;
    const heroLevel = sessionLevel && !String(hud.model ?? "").endsWith(`:${sessionLevel}`) ? sessionLevel : null;
    const pic = pane?.program?.icon ? (pane.program.tint ? svg(pane.program.icon).size(22).text_color(t.foreground) : image(pane.program.icon).size(22)) : svg("mods/omo-tabs/list-checks.svg").size(22).text_color(t.foreground);
    const hero = v_flex().gap(12).pt(16)
      .child(h_flex().gap(12).items_center()
        .child(div().size(44).flex_none().rounded(10).bg(pane?.program?.tile ?? t.raised).flex().items_center().justify_center().child(pic))
        .child(v_flex().flex_1().min_w(0).gap(3)
          .child(div().text_size(17).font_semibold().truncate().child(hud.sessionName || "OmO session"))
          .when(!receipt, row => row.child(h_flex().id("model-toggle").gap(6).items_center().text_size(12.5).text_color(this.picker ? t.foreground : t.dim).cursor_pointer()
            .hover((st) => st.text_color(t.foreground))
            .on_click((_e, cx) => { this.togglePicker(); cx.notify(); })
            .child(div().truncate().child(hud.model ?? "?"))
            .when(Boolean(heroLevel), (el) => el.child(div().flex_none().text_color(t.dim).child(`· ${heroLevel}`)))
            .child(svg(`mods/workspace-chrome/chevron-${this.picker ? "down" : "right"}.svg`).size(11).flex_none())
            .when(Boolean(hud.fastMode), (el) => el.child(pill("fast", t.ansi3))))))
        .child(clock))
      .child(h_flex().gap(6).items_center().flex_wrap()
        .child(pill(nowText, stateColor, state === "working" ? "mods/workspace-chrome/spinner.svg" : null, state === "working"))
        .when(Number.isInteger(receipt?.exitCode), el => el.child(pill(`Exit ${receipt.exitCode}`, receipt.exitCode ? t.ansi1 : t.ansi2)))
        .when(Boolean(branch), (el) => el.child(pill(branch, t.accent, "mods/workspace-chrome/git-branch.svg")))
        .when(Boolean(control) && state !== "paused", (el) => el.child(pill(control, t.ansi3)))
        .when(Boolean(statuses.aside), (el) => el.child(pill(statuses.aside, t.ansi6))));

    const models = this.picker ? plugins?.models ?? [] : [];
    const current = plugins?.current ?? {};
    const currentLevel = current.thinking ?? hud.thinking ?? null;
    const levels = Array.isArray(plugins?.thinkingLevels) ? plugins.thinkingLevels : [];
    const isCurrent = (m) => current.provider === m.provider && current.model === m.id;
    // Under an opened model: its effort levels (reasoning models), else one Use button; the current pair is marked.
    const efforts = (m) => {
      const mkey = `${m.provider}/${m.id}`;
      const withLevels = Boolean(m.reasoning) && levels.length > 0;
      return h_flex().px(10).pt(2).pb(10).gap(6).flex_wrap().items_center()
        .when(withLevels, (el) => el
          .child(div().flex_none().text_size(12).text_color(t.dim).mr(2).child("Effort"))
          .children(levels.map((lv) => {
            const on_ = isCurrent(m) && currentLevel === lv;
            return div().id(`lv-${mkey}-${lv}`).h(26).px(10).flex().items_center().rounded(6).text_size(12.5)
              .bg(on_ ? t.accent + "33" : t.raised).text_color(on_ ? t.accent : t.foreground).hover((st) => st.bg(t.hover))
              .on_click((_e, cx) => this.choose(found, m, lv, cx)).child(on_ ? `${lv} ✓` : lv);
          })))
        .when(!withLevels, (el) => el.child(div().id(`use-${mkey}`).h(26).px(12).flex().items_center().rounded(6).text_size(12.5)
          .bg(t.accent).text_color(t.accent_foreground ?? t.background).on_click((_e, cx) => this.choose(found, m, null, cx))
          .child(isCurrent(m) ? "Use (current)" : "Use")));
    };
    const q = this.pickerQuery.trim().toLowerCase();
    const matches = models.filter((m) => !q || `${m.provider}/${m.id} ${m.name ?? ""}`.toLowerCase().includes(q));
    const byProvider = new Map();
    for (const m of matches) (byProvider.get(m.provider) ?? byProvider.set(m.provider, []).get(m.provider)).push(m);
    const providerOpen = (prov) => (q ? this.searchOpen.get(prov) ?? true : this.providersOpen.get(prov) ?? prov === current.provider);
    const modelRow = (m, i) => {
      const mkey = `${m.provider}/${m.id}`;
      const on_ = isCurrent(m);
      const open = this.expanded === mkey;
      return v_flex().id(`mw-${m.provider}-${i}`).ml(14).rounded(7).when(open, (el) => el.bg(t.background).border_1().border_color(t.accent + "44"))
        .child(h_flex().id(`m-${m.provider}-${i}`).h(32).px(8).gap(8).items_center().rounded(7).cursor_pointer()
          .bg(on_ ? t.accent + "22" : open ? t.background : t.surface).hover((st) => st.bg(t.hover))
          .on_click((_e, cx) => { this.expanded = open ? null : mkey; cx.notify(); })
          .child(svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`).size(11).flex_none().text_color(t.dim))
          .child(div().flex_1().min_w(0).truncate().text_size(13.5).text_color(on_ ? t.accent : t.foreground).child(m.name ?? m.id))
          .when(on_, (el) => el.child(div().flex_none().text_size(11.5).text_color(t.accent).child(currentLevel ? `current · ${currentLevel}` : "current")))
          .when(Boolean(m.reasoning), (el) => el.child(div().flex_none().text_size(11).text_color(t.dim).child("reasoning")))
          .when(typeof m.contextWindow === "number", (el) => el.child(div().flex_none().text_size(11.5).text_color(t.dim).child(compact(m.contextWindow)))))
        .when(open, (el) => el.child(efforts(m)));
    };
    // One row per provider: chevron, name, a dot when it holds the current model, and how many models it has.
    const providerRow = (prov, list, open) => {
      const holdsCurrent = list.some(isCurrent);
      return h_flex().id(`prov-${prov}`).h(32).px(8).gap(8).items_center().rounded(7).cursor_pointer().hover((st) => st.bg(t.hover))
        .on_click((_e, cx) => { (q ? this.searchOpen : this.providersOpen).set(prov, !open); cx.notify(); })
        .child(svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`).size(11).flex_none().text_color(t.dim))
        .child(div().flex_1().min_w(0).truncate().text_size(13).font_medium().text_color(open || holdsCurrent ? t.foreground : t.muted).child(prov))
        .when(holdsCurrent, (el) => el.child(div().size(6).flex_none().rounded(3).bg(t.accent)))
        .child(div().flex_none().px(6).h(18).flex().items_center().rounded(5).bg(t.raised).text_size(11.5).text_color(t.dim).child(`${list.length}`));
    };
    // A wide search stays cheap: at most this many model rows are built; the rest is counted.
    let budget = 150;
    let hidden = 0;
    const groups = [...byProvider].flatMap(([prov, list]) => {
      const open = providerOpen(prov);
      const rows = [providerRow(prov, list, open)];
      if (!open) return rows;
      const shown = list.slice(0, budget);
      budget -= shown.length;
      hidden += list.length - shown.length;
      return rows.concat(shown.map(modelRow));
    });
    // The list scrolls on its own inside the card. A scroll container's automatic minimum height is 0 in a flex
    // column, so the panel body would squeeze it away: it gets a definite height (its rows, at most 380) and neither
    // it nor the card may shrink; the wheel stops here so the body behind it never takes the scroll.
    const note = models.length === 0 || matches.length === 0 || hidden > 0;
    const listHeight = Math.min(380, 8 + groups.length * 32 + (this.expanded ? 76 : 0) + (note ? 44 : 0));
    const picker = this.picker && v_flex().id("model-picker").flex_none().mt(10).rounded(10).border_1().border_color(t.accent + "55").bg(t.surface).overflow_hidden()
      .child(div().id("picker-search").m(10).h(34).px(12).flex().items_center().rounded(8).border_1().border_color(t.border).bg(t.background).cursor_text()
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation()).child(Input.new(this.pickerSearch).h_full().w_full().text_size(13.5).text_color(t.foreground)))
      .child(v_flex().id("picker-list").h(listHeight).min_h(0).flex_none().overflow_y_scrollbar().mode("always").px(6).pb(8)
        .on_scroll_wheel((_e, cx) => cx.stop_propagation())
        .when(models.length === 0, (el) => el.child(div().p(10).text_size(12.5).text_color(t.dim).child(found.claude ? "Claude Code has not saved its model list yet. Open /model in Claude once." : "This session has not published its models yet (restart it on the current omo-mods).")))
        .when(models.length > 0 && matches.length === 0, (el) => el.child(div().p(10).text_size(12.5).text_color(t.dim).child(`No model matches “${this.pickerQuery.trim()}”`)))
        .children(groups)
        .when(hidden > 0, (el) => el.child(div().px(8).pt(8).pb(2).text_size(12).text_color(t.dim).child(`${hidden} more match · narrow the search to see them`))));

    const where = v_flex().pt(14)
      .child(field("Directory", cwd ? cwd.replace(home(), "~") : "?", { mono: true }))
      .child(field(receipt ? "Job ID" : "Session ID", receipt ? receipt.jobId : sessionId ?? "?", { mono: true, color: t.muted }))
      .when(Boolean(ref), el => el.child(field(receipt ? "Job Ref" : "Session Ref", ref, { mono: true, color: t.muted })))
      .child(field("Last run", typeof lastRunAt === "number" ? `${ago(now - lastRunAt)} · ${clockText(new Date(lastRunAt))}` : state === "working" ? "running now" : "?"))
      .child(field("Machine", `${host ?? "?"} · ${address}${zone() ? ` · ${zone()}` : ""}`, { color: t.muted }))
      .when(Boolean(found.claude), el => el.child(field("Resume", `claude --resume ${sessionId}`, { mono: true, color: t.muted })).child(field("Claude Code", hud.version ?? "?", { color: t.muted })))
      .when(!receipt && !found.claude, el => el.child(field("OmO", `${hud.omoVersion ?? "?"}${hud.omoUpdateVersion ? `  →  ${hud.omoUpdateVersion} available` : ""}`, { color: hud.omoUpdateVersion ? t.ansi3 : t.muted })));

    const ctxPct = typeof hud.context?.percent === "number" ? hud.context.percent : null;
    const totals = hud.totals;
    const prompt = totals ? totals.input + totals.cacheRead + totals.cacheWrite : 0;
    const sessionHit = prompt > 0 ? (totals.cacheRead / prompt) * 100 : null;
    const usage = receipt ? null : v_flex()
      .child(section("mods/workspace-chrome/monitor.svg", "CONTEXT", ctxPct === null ? found.claude && hud.context ? `${compact(hud.context.tokens)} tokens` : "" : `${compact(hud.context.tokens)} / ${compact(hud.context.window)}`))
      .when(ctxPct !== null, (el) => el.child(h_flex().gap(14).items_center()
        .child(div().flex_none().w(76).text_size(28).font_semibold().text_color(level(ctxPct)).child(`${ctxPct.toFixed(0)}%`))
        .child(div().flex_1().min_w(0).child(meter("ctx-meter", ctxPct, level(ctxPct))))))
      .when(Boolean(totals), (el) => el.child(h_flex().pt(14).gap(10)
        .child(tile("req", "REQUESTS", typeof totals.requests === "number" ? String(totals.requests) : "–", "this session"))
        .child(tile("hit", "CACHE HIT", typeof totals.latestCacheHitRate === "number" ? `${totals.latestCacheHitRate.toFixed(1)}%` : "–", sessionHit === null ? "last request" : `last · ${sessionHit.toFixed(1)}% session`, typeof totals.latestCacheHitRate === "number" ? level(100 - totals.latestCacheHitRate) : t.dim))
        .child(tile("tok", "TOKENS", compact(totals.input + totals.output + totals.cacheRead + totals.cacheWrite), `in ${compact(totals.input)} · out ${compact(totals.output)}`))))
      .when(Boolean(found.claude) && typeof hud.cost === "number", (el) => el.child(h_flex().pt(10).child(tile("cost", "API PRICE", `$${hud.cost.toFixed(2)}${hud.costFresh ? "" : "+"}`, hud.costFresh ? "what this session costs at API prices" : "last recorded; the newest replies are not in it yet"))));

    const todos = (Array.isArray(hud.todos) ? hud.todos : []).filter((p) => (p.tasks ?? []).length);
    const tasks = todos.flatMap((p) => p.tasks);
    const done = tasks.filter((x) => x.status === "completed").length;
    const taskColor = (s) => (s === "completed" ? t.ansi2 : s === "in_progress" ? t.working : s === "abandoned" ? t.dim : t.raised);
    const taskIcon = (s) => {
      if (s === "in_progress") return svg("mods/workspace-chrome/spinner.svg").size(14).flex_none().text_color(t.working).spin(900);
      if (s === "completed") return svg("mods/workspace-chrome/circle-check.svg").size(14).flex_none().text_color(t.ansi2);
      return div().size(12).m(1).flex_none().rounded(6).border(1.5).border_color(s === "abandoned" ? t.dim + "80" : t.dim);
    };
    // Each phase card folds from its header: open by default while it has work left or a task in progress, shut once
    // complete; the person's own folds are kept per session, and the links by the count fold every card at once.
    const sessionKey = this.sessionKey(found);
    const phases = todos.map((p, i) => {
      const pd = p.tasks.filter((x) => x.status === "completed").length;
      const active = p.tasks.some((x) => x.status === "in_progress");
      const complete = pd === p.tasks.length;
      return { p, i, pd, active, complete, open: this.phaseOpen(sessionKey, p.name, !complete || active) };
    });
    const foldAll = (open) => (_e, cx) => { this.setPhases(sessionKey, phases.map((x) => [x.p.name, open])); cx.notify(); };
    const foldLink = (id, label, enabled, action) => div().id(id).flex_none().text_size(12).text_color(enabled ? t.dim : t.dim + "66")
      .when(enabled, (el) => el.cursor_pointer().hover((st) => st.text_color(t.foreground)).on_click(action)).child(label);
    const todoView = receipt ? null : v_flex()
      .child(section("mods/omo-tabs/list-checks.svg", "TODOS", tasks.length ? `${done}/${tasks.length} · ${Math.round(done / tasks.length * 100)}%` : "")
        .when(phases.length > 1, (el) => el
          .child(foldLink("todos-expand", "Expand all", phases.some((x) => !x.open), foldAll(true)))
          .child(foldLink("todos-collapse", "Collapse all", phases.some((x) => x.open), foldAll(false)))))
      .when(tasks.length === 0, (el) => el.child(div().text_size(13.5).text_color(t.dim).child(found.claude ? "No task list. Newer Claude models work without one." : Array.isArray(hud.todos) ? "No todo list yet" : "This session runs an omo-mods build that does not publish todos yet; it shows them after a restart.")))
      .when(tasks.length > 0, (el) => el.child(h_flex().gap(3).pb(12).children(tasks.map((x) => div().flex_1().h(8).rounded(2).bg(taskColor(x.status))))))
      .children(phases.map(({ p, i, pd, active, complete, open }) => v_flex().id(`phase-${i}`).mb(10).rounded(10).overflow_hidden().border_1().border_color(active ? t.working + "66" : t.border).bg(t.surface)
        .child(h_flex().id(`phase-head-${i}`).px(12).py(10).gap(10).items_center().cursor_pointer().hover((st) => st.bg(t.hover))
          .on_click((_e, cx) => { this.setPhases(sessionKey, [[p.name, !open]]); cx.notify(); })
          .child(svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`).size(11).flex_none().text_color(t.dim))
          .child(div().flex_1().min_w(0).truncate().text_size(14).font_semibold().text_color(complete ? t.muted : t.foreground).child(p.name))
          .child(div().flex_none().text_size(12.5).text_color(complete ? t.ansi2 : t.dim).child(`${pd}/${p.tasks.length}`))
          .child(div().w(64).flex_none().h(5).rounded(3).bg(t.raised).child(div().h_full().rounded(3).bg(complete ? t.ansi2 : t.working).w(`${(pd / p.tasks.length * 100).toFixed(1)}%`))))
        .when(open, (el) => el.child(v_flex().px(4).pb(6).children(p.tasks.map((task, j) => h_flex().id(`todo-${i}-${j}`).px(8).py(5).gap(10).items_start().rounded(7)
          .when(task.status === "in_progress", (el) => el.bg(t.working + "1a"))
          .child(div().pt(2).child(taskIcon(task.status)))
          .child(div().flex_1().min_w(0).text_size(13.5)
            .text_color(task.status === "completed" || task.status === "abandoned" ? t.dim : task.status === "in_progress" ? t.foreground : t.muted)
            .child(selectable(`todo-text-${i}-${j}`, task.content)))))))));

    // The HUD's goal carries the whole objective (current builds). Older sessions only put a shortened line in the
    // footer, so their goal comes from OmO's own store under the session folder; the footer line is the last resort.
    const hudGoal = hud.goal && typeof hud.goal === "object" && hud.goal.objective ? hud.goal : null;
    const sessionDir = owner?.sessionDir ?? null;
    const storeGoal = !hudGoal && sessionDir && sessionId
      ? this.cached("goal", `${sessionDir}/extensions/goal/${encodeURIComponent(sessionId)}.json`, via ? `${on ?? ""}>${via}` : on, () => readGoalStore(sessionDir, sessionId, on, via), cx)
      : null;
    const goalDoc = hudGoal ?? (storeGoal?.objective ? storeGoal : null);
    const goal = goalDoc
      ? { objective: String(goalDoc.objective), status: String(goalDoc.status ?? "active").toLowerCase(), note: null }
      : legacyGoal(statuses.goal);
    const goalColor = goal && ({ active: t.working, running: t.working, complete: t.ansi2, completed: t.ansi2, done: t.ansi2, blocked: t.blocked, failed: t.ansi1, paused: t.ansi3 }[goal.status] ?? t.muted);
    const goalLive = goal?.status === "active" || goal?.status === "running";
    const goalElapsedMs = goalDoc
      ? typeof goalDoc.elapsedMs === "number" ? goalDoc.elapsedMs
        : typeof goalDoc.startedAt === "number" ? (goalLive ? now : typeof goalDoc.updatedAt === "number" ? goalDoc.updatedAt : now) - goalDoc.startedAt : null
      : null;
    const goalMeta = goalDoc ? [
      typeof goalDoc.startedAt === "number" ? `started ${clockText(new Date(goalDoc.startedAt))}` : null,
      typeof goalDoc.updatedAt === "number" ? `updated ${ago(now - goalDoc.updatedAt)}` : null,
      typeof goalDoc.tokensUsed === "number" ? `${compact(goalDoc.tokensUsed)} tokens` : null,
    ].filter(Boolean).join(" · ") : goal?.note ?? "";
    // The card keeps to the goal's gist: the status chip with its progress, then a summary; "Show full goal" opens the
    // whole objective (selectable), and that choice is kept per session.
    const summary = goal ? summarize(goal.objective) : null;
    const goalOpen = this.goalOpen[sessionKey] === true;
    const goalView = v_flex().when(Boolean(goal), (el) => el
      .child(section("mods/workspace-chrome/circle-check.svg", "GOAL", goalElapsedMs === null ? "" : `${span(goalElapsedMs)} elapsed`))
      .child(v_flex().p(12).gap(8).rounded(10).border_1().border_color(goalColor + "55").bg(goalColor + "10")
        .child(h_flex().gap(8).items_center()
          .child(pill(goal.status, goalColor, goalLive ? SPINNER : null, goalLive))
          .when(Boolean(goalMeta), (el) => el.child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.dim).child(goalMeta))))
        .when(!goalOpen || !summary.shortened, (el) => el.child(div().w_full().min_w(0).text_size(13.5).child(selectable("goal-summary", summary.text))))
        .when(goalOpen && summary.shortened, (el) => el.child(v_flex().w_full().min_w(0).gap(2).text_size(13.5)
          .children(String(goal.objective).split("\n").map((line, i) => (line.trim() ? selectable(`goal-text-${i}`, line) : div().h(6))))))
        .when(summary.shortened, (el) => el.child(h_flex().id("goal-toggle").gap(5).items_center().cursor_pointer().text_size(12.5).text_color(t.dim)
          .hover((st) => st.text_color(t.foreground))
          .on_click((_e, cx) => { this.setGoalOpen(sessionKey, !goalOpen); cx.notify(); })
          .child(svg(`mods/workspace-chrome/chevron-${goalOpen ? "down" : "right"}.svg`).size(11).flex_none())
          .child(goalOpen ? "Hide full goal" : "Show full goal")))));

    const wd = watchdog && (watchdog.busy || watchdog.stalled || watchdog.mode !== "running" || watchdog.timer) ? watchdog : null;
    const quietMin = wd ? Math.max(0, (now - wd.lastProgressAt) / 60000) : 0;
    const watchdogView = v_flex().when(Boolean(wd), (el) => el
      .child(section("mods/workspace-chrome/clock.svg", "WATCHDOG", wd.stalled ? "stalled" : wd.mode))
      .child(h_flex().gap(12).items_center()
        .child(div().flex_none().w(128).text_size(13.5).text_color(wd.stalled ? t.ansi1 : t.muted).child(`quiet ${Math.floor(quietMin)}m / ${wd.minutes}m`))
        .child(div().flex_1().min_w(0).child(meter("wd-meter", Math.min(100, quietMin / wd.minutes * 100), wd.stalled ? t.ansi1 : quietMin / wd.minutes > 0.6 ? t.ansi3 : t.ansi2, 20))))
      .when(Boolean(wd.timer), (el) => el.child(div().pt(6).text_size(12.5).text_color(t.dim).child(`timer: ${wd.timer.action} in ${Math.max(0, Math.ceil((wd.timer.deadline - now) / 60000))}m`))));

    const statusView = v_flex().when(extra.length > 0, (el) => el
      .child(section("mods/workspace-chrome/settings.svg", "STATUS"))
      .children(extra.map(([k, v]) => h_flex().py(4).gap(10).items_start()
        .child(div().flex_none().px(7).h(22).flex().items_center().rounded(5).bg(t.raised).text_size(12).text_color(t.muted).child(k.replace(/^omo-mods\./, "")))
        .child(div().flex_1().min_w(0).pt(2).text_size(13).text_color(t.muted).child(selectable(`status-${k}`, v))))));

    return card
      .child(header(hud.provider ?? ""))
      .child(v_flex().id("omo-session-body").flex_1().min_h(0).px(16).pb(18).overflow_y_scrollbar()
        .child(hero)
        .when(this.picker && !receipt, (el) => el.child(picker))
        .when(Boolean(this.pickerNote) && !receipt, (el) => el.child(h_flex().pt(6).gap(6).items_start().text_size(12.5).text_color(this.pickerNote.tone === "bad" ? t.ansi1 : this.pickerNote.tone === "ok" ? t.ansi2 : t.dim)
          .child(this.pickerNote.tone === "pending" ? svg(SPINNER).size(12).mt(3).flex_none().spin(900) : div().flex_none().child(this.pickerNote.tone === "ok" ? "✓" : "✗"))
          .child(div().flex_1().min_w(0).child(this.pickerNote.text))))
        .child(where).when(!receipt, el => el.child(usage).child(todoView)).child(goalView).child(watchdogView).child(statusView));
  }
}
