// Agents: everything the focused OmO session has running for it: the session itself, its subagents (nested ones
// indented under their parent), and its background work (monitors, background commands, eval cells, DAG runs);
// click a subagent or DAG node for its details and to open, message or stop it. Runners: the session's omo-runner
// hosts (reachable or not, with their session counts) and the sessions running there; click one for its details and
// to open, message, stop, pull from or resume it. Automations: the session's timed stops and pauses. Reads what omo-mods publishes per OmO terminal under <data>/dashboard (roster/,
// jobs/, hud/, automations/) and asks the session for changes through <data>/dashboard/requests/<terminal>/; the
// session answers each request in <terminal>.result.json {id, ok, error?, at} (only its latest answer is kept).

import { View, div, image, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, TextView } from "gpui-base";
import { appHome, home, nextCommand, panes, props, readTextFile, run, settings, theme, window } from "herdr";
import { remoteText, sendPanelRequest, liveSession, panelFocus, remoteNotice } from "./remote.js";
import { keepWatching } from "./watch.js";
import { aiIn, ClaudeControls, ClaudeFeed, claudeFocus, claudeLaunch, claudeNotice, openClaudeMonitor, panelShown } from "./claude.js";

// A host read Herdr dropped (a mod reload can strand one) never settles; after this long the file is read again.
const LOAD_MS = 10_000;

// Polling stops while macOS hides the window (another Space, minimized, covered); the next tick after it shows again catches up.
const windowHidden = () => window()?.visible === false;

const STALE_MS = 24 * 3600_000;
const ANSWER_MS = 20_000;
const OPEN_MS = 4000;
const KIND = { monitor: ["monitor", "◉"], background: ["command", "▶"], eval: ["eval", "⌁"], dag: ["DAG", "◇"] };
const VIEWS = [["agents", "Agents"], ["runners", "Handoffs"], ["automations", "Timers"]];
const AUTO_PRESETS = [10, 30, 60, 120];
const SPINNER = "mods/workspace-chrome/spinner.svg";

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
const scopeOf = (found) => `${found?.address ?? ""}|${found?.roster?.sessionId ?? ""}`;
const slotOf = (found, key) => `${scopeOf(found)}|${key}`;
const sameSessionRef = (a, b) => Boolean(a?.roster && b?.roster && a.address === b.address && (!a.roster.sessionId || !b.roster.sessionId || a.roster.sessionId === b.roster.sessionId));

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

const CLAUDE_LAUNCH = [
  ["agent", "Agent", "One background subagent in this session"],
  ["team", "Team", "Splits the task into parts for a team of small agents and checks each one (claude-mods swarm)"],
  ["orchestrate", "Orchestrate", "Plans the task, runs isolated Claude jobs in their own worktrees and merges what passes (claude-mods orchestrations)"],
  ["runner", "Runner", "Hands the task to Claude Code on a runner (claude-mods orchestrations)"],
];
function claudeWork(focus, { session, work }, timers) {
  const waiting = focus.status === "blocked" || /wait|block/i.test(session.status ?? "");
  return {
    claude: focus, commands: work.commands, model: work.model, address: focus.address, on: focus.on, id: session.sessionId, automations: { sessionId: session.sessionId, items: timers },
    hud: { sessionId: session.sessionId, sessionName: session.name || "Claude Code session", now: waiting ? "waiting for your answer" : session.status === "idle" ? "idle" : "working" },
    roster: { sessionId: session.sessionId, subagents: work.agents, dags: work.dags, runners: work.runners.map((r) => ({ ...r, canPull: !r.live && !r.released })) },
    jobs: { sessionId: session.sessionId, jobs: work.jobs.map(({ state, kind, ...job }) => ({ ...job, kind: kind === "monitor" ? "monitor" : "background",
      ...(state === "running" ? {} : { ended: state, endedAt: job.endedAt ?? job.startedAt }) })) },
  };
}

export default class OmoAgents extends View {
  init(_props, cx) {
    this.claude = new ClaudeFeed("agents");
    this.controls = new ClaudeControls();
    const launch = localStorage.getItem("claudeLaunch");
    this.launchKind = CLAUDE_LAUNCH.some(([id]) => id === launch) ? launch : "agent";
    cx.timer.every(1000, (cx) => { const focus = !windowHidden() && (this.pin || panelShown("omo-agents")) && claudeFocus(this.pin); if (focus) this.claude.read(focus, cx); });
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
    this.filter = "all";
    this.copied = null;
    this.draft = { scope: null, input: InputState.new({ placeholder: "Task for a new subagent…" }) };
    this.draft.input.on("submit", (_e, cx) => this.launchDraft(cx));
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
        const value = parseJson(raw);
        const same = this.cache.has(key) && JSON.stringify(this.cache.get(key)) === JSON.stringify(value);
        if (!same) { this.cache.set(key, value); cx.notify(); }
      });
    }
    return this.cache.get(key);
  }

  pick(cx) {
    if (!this.dir) return null;
    const { all, own, monitorTab } = panelFocus(this.pin);
    const owners = () => (monitorTab ? monitorOwners(monitorTab, all, (address) => this.read(`dashboard/agents/${safe(address)}.json`, null, cx)) : []);
    for (const list of [() => own, owners]) for (const address of list()) {
      if (aiIn(address, all).ai === "claude") continue;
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

  /** The session the panel shows: the OmO one, or the Claude Code one with its focus and why it cannot be read. */
  shown(cx) {
    const focus = claudeFocus(this.pin);
    const omo = focus?.focused ? null : this.pick(cx);
    if (!focus || omo) return { found: omo, focus: null, notice: null };
    const { data, error } = this.claude.read(focus, cx);
    const notice = claudeNotice(focus, data, error);
    return { found: notice ? null : claudeWork(focus, data, this.controls.timers(focus)), focus, notice };
  }

  async claudeAction(found, body) {
    const { claude: focus, roster } = found, { controls } = this;
    const named = (id) => { const a = roster.subagents.find((s) => s.id === id); return a?.name ? `${id} ("${a.name}")` : id; };
    if (body.action === "automation") {
      if (body.op === "cancel") await controls.cancelTimer(body.automationId);
      else await controls.addTimer(focus, body.kind, body.minutes);
      return null;
    }
    if (body.action === "runner") {
      const r = roster.runners.find((x) => x.id === body.runnerId);
      if (!r || !found.commands.orchestrate) throw new Error("needs claude-mods and the job's run folder");
      const what = body.op === "pull" ? "Collect this finished job, review its patch against the brief and show me the result before applying anything" : "Give this job a corrected brief and launch it again under a new id";
      await controls.say(focus, `${found.commands.orchestrate} ${what}: job ${r.job} of run .claude/mods/orchestrations/${r.run}`);
      return "Asked Claude; it answers in its terminal";
    }
    if (body.op === "spawn") { await controls.say(focus, claudeLaunch(found.commands, this.launchKind, body.text, found.model)); return this.launchKind === "agent" ? "Asked Claude to start it" : "Sent; Claude plans it first, then its parts show below"; }
    if (body.op === "message") { await controls.say(focus, `Pass this message to the background agent ${named(body.taskId)} with SendMessage, word for word: ${body.text}`); return "Claude is passing it on"; }
    await controls.say(focus, `Stop the background agent ${named(body.taskId)} now with TaskStop.`);
    return "Asked Claude to stop it";
  }

  askClaude(found, key, body, labels, cx, done) {
    const okey = slotOf(found, key);
    if (this.outcomes.get(okey)?.state === "pending") return;
    this.controls.act(found.claude, okey, labels, cx, async () => (await this.claudeAction(found, body)) ?? labels.ok, done);
  }

  // Sends one request and keeps its outcome under `key` (the place that asked): pending, then the session's answer.
  ask(found, key, body, labels, cx, done) {
    if (found.claude) return this.askClaude(found, key, body, labels, cx, done);
    if (!sameSessionRef(found, this.pick(cx))) return;
    const okey = slotOf(found, key);
    this.outcomes.set(okey, { state: "pending", text: labels.pending });
    cx.spawn(async (cx) => {
      let result;
      try {
        const rid = await request(this.dir, found.on, found.id, body);
        result = await new Promise((resolve) => this.pending.set(rid, { on: found.on, id: found.id, resolve, at: Date.now() }));
      } catch (e) { result = { ok: false, error: e?.message ?? String(e) }; }
      this.outcomes.set(okey, result.ok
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

  openMessage(key, id, cx, kind = "agent") {
    if (!this.openRows.has(key)) this.toggleRow(key, id, cx, kind);
    else cx.notify();
    this.inputs.get(key)?.focus?.();
  }

  launchDraft(cx) {
    const { found } = this.shown(cx);
    const roster = found?.roster;
    if (!found || !roster?.sessionId) return;
    const scope = `${found.address}:${roster.sessionId}`;
    const launchKey = `spawn:${scope}`;
    const draft = this.draft.input;
    const text = draft.value().trim();
    if (this.draft.resetting || this.draft.scope !== scope || this.outcomes.get(slotOf(found, launchKey))?.state === "pending") return;
    if (!text || text.length > 20000) {
      this.outcomes.set(slotOf(found, launchKey), { state: "bad", text: "Enter a task of 1–20,000 characters." });
      cx.notify();
      return;
    }
    this.ask(found, launchKey, { action: "agent", op: "spawn", sessionId: roster.sessionId, text },
      { pending: "Starting…", ok: "Subagent started", fail: "Could not start subagent" }, cx, () => {
        if (this.draft.scope === scope && draft.value().trim() === text) draft.set_value("");
        this.folded.delete("sub");
      });
  }

  copyText(id, value, cx) {
    cx.write_to_clipboard(String(value));
    this.copied = `${id}\n${value}`;
    cx.notify();
  }

  message(key, taskId, cx) {
    const { found } = this.shown(cx);
    const state = this.inputs.get(key);
    const text = state?.value().trim() ?? "";
    if (!found || !text) return;
    this.ask(found, `agent:${key}`, { action: "agent", op: "message", taskId, text }, { pending: "Sending…", ok: "Message delivered", fail: "Could not send" }, cx, () => state.set_value(""));
  }

  runnerMessage(key, id, cx) {
    const { found } = this.shown(cx);
    const state = this.inputs.get(key);
    const text = state?.value().trim() ?? "";
    if (!found || !text) return;
    this.ask(found, `runner:${key}`, { action: "runner", op: "message", runnerId: id, text }, { pending: "Sending…", ok: "Message delivered", fail: "Could not send" }, cx, () => state.set_value(""));
  }

  // Opens the task's monitor tab: through the session (agent open) when it answers within a few seconds, else from here
  // (an older omo-mods build has no such action, or the session is busy).
  openMonitor(found, key, name, taskId, cx) {
    if (found.claude) {
      cx.spawn((cx) => openClaudeMonitor(found.claude, taskId, name || taskId, cx));
      return;
    }
    if (!taskId || !sameSessionRef(found, this.pick(cx))) return;
    const okey = slotOf(found, `agent:${key}`);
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
    const { found } = this.shown(cx);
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
    const { found, focus, notice } = this.shown(cx);
    const claude = Boolean(focus);
    const view = this.view;
    const card = v_flex().id("omo-agents").size_full().min_h(0).rounded(10).overflow_hidden().bg(t.background).border_1().border_color(t.border).text_color(t.foreground).text_size(14);
    const header = (badges = {}) => h_flex().h(46).flex_none().px(10).gap(6).items_center().border_b(1).border_color(t.border)
      .child(h_flex().h(28).flex_none().rounded(7).border_1().border_color(t.border).overflow_hidden().text_size(12)
        .children(VIEWS.map(([id, label]) => {
          const n = badges[id] ?? 0;
          const active = view === id;
          return h_flex().id(`view-${id}`).px(7).gap(4).h_full().items_center().cursor_pointer()
            .bg(active ? t.raised : t.background).text_color(active ? t.foreground : t.dim).font_semibold()
            .hover((st) => st.text_color(t.foreground))
            .on_click((_e, cx) => { this.view = id; localStorage.setItem("view", id); cx.notify(); })
            .child(label)
            .when(n > 0, (el) => el.child(div().px(4).h(15).flex().items_center().rounded(4)
              .bg(active ? t.working + "28" : t.raised).text_size(10.5).text_color(active ? t.working : t.muted).child(String(n))));
        })));
    if (notice) {
      return card.child(header()).child(v_flex().p(14).gap(8)
        .child(div().text_size(13).text_color(t.accent).child(`${focus.address} · ${focus.status ?? "connected"}`))
        .child(div().text_size(12.5).text_color(t.dim).child(notice)));
    }
    if (!found) {
      return card.child(header()).child(v_flex().flex_1().items_center().justify_center().gap(10).p(24)
        .child(svg("mods/omo-tabs/bot.svg").size(32).text_color(t.dim))
        .child(div().text_size(14.5).font_medium().text_color(t.muted).child("No OmO or Claude session in this tab"))
        .child(div().text_size(12.5).text_color(t.dim).text_center().child("Focus an OmO or Claude Code pane to see its subagents and background jobs.")));
    }
    const { address, hud, roster, report, job } = found;
    if (!roster) {
      const todo = job?.todo;
      const message = job?.last || report.message || hud?.now;
      return card.child(v_flex().id("agents-summary").flex_1().min_h(0).p(14).gap(8).overflow_y_scrollbar()
        .child(div().text_size(15).font_semibold().child("Agents · Read-only"))
        .child(div().font_semibold().child(job?.title || hud?.sessionName || address))
        .child(div().text_size(13).text_color(t.accent).child(`${job?.runner || address} · ${job?.state || report.status || "Status unavailable"}`))
        .when(Boolean(todo), el => el.child(div().text_size(13).child(`${todo.done}/${todo.total} tasks${todo.current ? ` · ${todo.current}` : ""}`)))
        .when(Boolean(message), el => el.child(div().text_size(13).text_color(t.muted).child(message)))
        .child(div().text_size(12.5).text_color(t.dim).child(report.ssh
          ? "SSH provides status only. The launcher cannot list or control the remote session’s agents or automations."
          : found.on ? remoteNotice(address, "agent roster")
          : "No agent roster is available. Agent controls require an OmO session publishing its roster through omo-mods.")));
    }
    const sameSession = (doc) => doc && (!doc.sessionId || !roster?.sessionId || doc.sessionId === roster.sessionId);
    const button = (id, label, onClick, look) => div().id(id).h(26).px(9).flex().flex_none().items_center().rounded(6).text_size(12).font_medium().cursor_pointer()
      .bg(look === "primary" ? t.accent : look === "danger" ? t.ansi1 : t.raised)
      .text_color(look === "primary" ? t.accent_foreground ?? t.background : look === "danger" ? t.background : t.foreground)
      .hover((s) => s.bg(look === "primary" ? t.accent : look === "danger" ? t.ansi1 : t.hover)).on_click(onClick).child(label);
    const miniBtn = (id, label, onClick, look) => div().id(id).h(22).px(7).flex().flex_none().items_center().rounded(5).text_size(11.5).font_medium().cursor_pointer()
      .bg(look === "primary" ? t.accent : look === "danger" ? t.ansi1 + "24" : t.raised)
      .text_color(look === "primary" ? t.accent_foreground ?? t.background : look === "danger" ? t.ansi1 : t.muted)
      .hover((s) => s.bg(look === "primary" ? t.accent : look === "danger" ? t.ansi1 + "36" : t.hover).text_color(look === "primary" ? t.accent_foreground ?? t.background : look === "danger" ? t.ansi1 : t.foreground))
      .on_click((e, cx) => { cx?.stop_propagation?.(); onClick(e, cx); }).child(label);
    const said = (key) => (claude ? this.controls.note(focus, slotOf(found, key)) : this.outcomes.get(slotOf(found, key)));
    const hasOutcome = (key) => Boolean(said(key));
    const outcome = (key) => {
      const o = said(key);
      if (!o) return null;
      const color = o.state === "bad" ? t.ansi1 : o.state === "ok" ? t.ansi2 : o.state === "queued" ? t.accent : t.dim;
      return h_flex().gap(6).items_start().text_size(12).text_color(color)
        .child(o.state === "pending" ? svg(SPINNER).size(12).mt(2).flex_none().text_color(color).spin(900) : div().flex_none().child(o.state === "ok" ? "✓" : o.state === "queued" ? "·" : "✗"))
        .child(div().flex_1().min_w(0).child(o.text));
    };
    const chip = (text, color, maxW) => div().flex_none().px(6).h(18).flex().items_center().rounded(5).bg(color + "22").text_size(11).text_color(color)
      .child(maxW ? div().max_w(maxW).min_w(0).truncate().child(text) : text);
    const stateLook = (state) => ({
      running: [null, t.working], done: ["✓", t.ansi2], failed: ["✗", t.ansi1], queued: ["◌", t.dim], cancelled: ["⊘", t.dim], interrupted: ["⏸", t.ansi3],
    })[state] ?? ["·", t.dim];
    const stateIcon = (state) => {
      const [glyph, color] = stateLook(state);
      return glyph === null ? svg(SPINNER).size(13).flex_none().text_color(color).spin(900)
        : div().w(13).flex_none().text_size(13).text_color(color).child(glyph);
    };
    const fraction = (x) => (typeof x?.progress === "number" ? Math.min(1, Math.max(0, x.progress)) : x?.todo?.total > 0 ? x.todo.done / x.todo.total : null);
    const pct = (frac) => `${Math.round(frac * 100)}%`;
    // A thin meter: a known fraction fills it; unknown but running slides a segment; nothing when idle and unknown.
    const meter = (frac, label, live, w = 48) => (frac === null && !live ? null : h_flex().flex_none().gap(5).items_center()
      .child(div().relative().overflow_hidden().w(w).h(4).rounded(2).bg(t.raised)
        .when(frac !== null, (el) => el.child(div().h_full().rounded(2).bg(frac >= 1 ? t.ansi2 : t.working).w(`${(frac * 100).toFixed(1)}%`)))
        .when(frac === null, (el) => el.child(div().absolute().top_0().h_full().w(Math.round(w / 3)).rounded(2).bg(t.working).loop("left", { from: 0, to: w - Math.round(w / 3), period: 1100 }))))
      .when(Boolean(label) || frac !== null, (el) => el.child(div().flex_none().text_size(11.5).text_color(frac !== null && frac >= 1 ? t.ansi2 : t.dim).child(label ? String(label) : pct(frac)))));
    const flexMeter = (frac, label, live) => (frac === null && !live ? null : h_flex().flex_1().min_w(0).gap(6).items_center()
      .child(div().relative().overflow_hidden().flex_1().min_w(40).h(5).rounded(3).bg(t.raised)
        .when(frac !== null, (el) => el.child(div().h_full().rounded(3).bg(frac >= 1 ? t.ansi2 : t.working).w(`${(frac * 100).toFixed(1)}%`)))
        .when(frac === null, (el) => el.child(div().absolute().top_0().h_full().w(24).rounded(3).bg(t.working).loop("opacity", { from: 0.25, to: 0.85, period: 1100 }))))
      .when(Boolean(label) || frac !== null, (el) => el.child(div().flex_none().text_size(12).text_color(frac !== null && frac >= 1 ? t.ansi2 : t.muted).child(label ? String(label) : pct(frac)))));
    const chevron = (id, open, onClick, mt = 1) => div().id(id).size(20).mt(mt).flex_none().flex().items_center().justify_center().rounded(5).cursor_pointer().hover((st) => st.bg(t.hover))
      .tooltip(open ? "Hide details" : "Show details & actions")
      .on_click((e, cx) => { cx.stop_propagation(); onClick(e, cx); })
      .child(svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`).size(12).text_color(t.dim));
    const section = (label, count, id) => h_flex().id(`sec-${id}`).pt(14).pb(6).gap(6).items_center().cursor_pointer()
      .on_click((_e, cx) => { this.folded.has(id) ? this.folded.delete(id) : this.folded.add(id); cx.notify(); })
      .child(svg(`mods/workspace-chrome/chevron-${this.folded.has(id) ? "right" : "down"}.svg`).size(11).flex_none().text_color(t.dim))
      .child(div().flex_none().text_size(11.5).font_semibold().text_color(t.dim).child(label))
      .child(div().flex_none().text_size(11.5).text_color(t.muted).child(count))
      .child(div().flex_1().h(1).bg(t.border));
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
    const dagLive = (d) => !d.endedAt && !/done|complete|failed|cancel|planned/i.test(d.state ?? "");
    const dagFraction = (d) => (typeof d.progress === "number" ? Math.min(1, Math.max(0, d.progress)) : (d.nodes ?? []).length ? d.nodes.filter((n) => nodeState(n.state) === "done").length / d.nodes.length : null);
    const running = allSubagents.filter((s) => s.state === "running").length;
    const subRunning = subagents.filter((s) => s.state === "running").length;
    const subActive = subagents.filter((s) => s.state === "running" || s.state === "queued").length;
    const subFailed = subagents.filter((s) => s.state === "failed").length;
    const liveDags = dags.filter(dagLive).length;
    const liveJobs = jobs.filter((j) => j.endedAt === undefined).length;
    const liveRunners = runners.filter((r) => r.live).length;
    const autoDoc = sameSession(found.automations) ? found.automations : null;
    const waitingAutos = (autoDoc?.items ?? []).filter((a) => a.state === "waiting").length;
    const tabBadges = { agents: running + liveDags + liveJobs, runners: liveRunners, automations: waitingAutos };

    const work = [
      ...allSubagents.filter((s) => s.state === "running").map((s, i) => ({ id: `sa-${s.id ?? i}`, glyph: "◆", label: s.name || s.id, frac: fraction(s), text: s.progressLabel, open: s.id ? (_e, cx) => this.openMonitor(found, s.id, s.name, s.id, cx) : showView("agents") })),
      ...dags.filter(dagLive).map((d) => ({ id: `dag-${d.id}`, glyph: "◇", label: d.name ?? d.id, frac: dagFraction(d), text: d.progressLabel, open: showView("agents") })),
      ...jobs.filter((j) => j.endedAt === undefined).map((j, i) => ({ id: `job-${i}`, glyph: KIND[j.kind]?.[1] ?? "·", label: j.description, frac: fraction(j), text: j.progressLabel, open: showJobs(j) })),
      ...runners.filter((r) => r.live).map((r, i) => ({ id: `rn-${r.id ?? i}`, glyph: "⇅", label: r.name || r.id, frac: fraction(r), text: r.progressLabel, open: showView("runners") })),
    ];
    const known = work.filter((w) => w.frac !== null);
    const aggregate = known.length ? known.reduce((a, w) => a + w.frac, 0) / known.length : null;
    const breakdown = [[running, "agent"], [liveDags, "DAG"], [liveJobs, "job"], [liveRunners, "handoff"]].filter(([n]) => n > 0).map(([n, w]) => `${n} ${w}${n === 1 ? "" : "s"}`).join(" · ");
    const strip = v_flex().id("background-strip").mt(10).p(10).gap(7).rounded(9).border_1()
      .border_color(work.length ? t.working + "55" : t.border).bg(work.length ? t.working + "0d" : t.surface)
      .child(h_flex().gap(8).items_center()
        .child(work.length ? svg(SPINNER).size(13).flex_none().text_color(t.working).spin(900) : div().size(7).m(2).flex_none().rounded(4).bg(t.dim))
        .child(div().flex_none().text_size(12.5).font_semibold().text_color(work.length ? t.foreground : t.muted).child(work.length ? `${work.length} active` : "Idle"))
        .child(div().relative().overflow_hidden().flex_1().min_w(36).h(5).rounded(3).bg(t.raised)
          .when(aggregate !== null, (el) => el.child(div().h_full().rounded(3).bg(t.working).w(`${(aggregate * 100).toFixed(1)}%`)))
          .when(aggregate === null && work.length > 0, (el) => el.child(div().h_full().rounded(3).bg(t.working).loop("opacity", { from: 0.2, to: 0.85, period: 1300 }))))
        .child(div().flex_none().text_size(12).font_medium().text_color(aggregate === null ? t.dim : t.foreground)
          .tooltip(known.length ? `average of ${known.length} of ${work.length} with known progress` : "no item reports progress yet")
          .child(aggregate === null ? (work.length ? "…" : "—") : pct(aggregate))))
      .when(Boolean(breakdown), (el) => el.child(div().text_size(11.5).text_color(t.dim).truncate().child(breakdown)))
      .when(work.length > 0, (el) => el.child(h_flex().gap(5).flex_wrap().children(work.map((w) => h_flex().id(`bg-${w.id}`).max_w_full().h(22).px(6).gap(4).items_center().rounded(5).bg(t.raised).text_size(11.5).cursor_pointer()
        .hover((st) => st.bg(t.hover)).on_click(w.open)
        .child(div().flex_none().text_color(t.dim).child(w.glyph))
        .child(div().max_w(136).min_w(0).truncate().text_color(t.foreground).child(String(w.label ?? "")))
        .when(w.frac !== null || Boolean(w.text), (el) => el.child(div().flex_none().text_size(10.5).text_color(t.working).child(w.text ? String(w.text) : pct(w.frac))))))));

    const detail = (key, taskId, s, state, indent) => {
      const [glyph, color] = stateLook(state);
      const field = (label, value, valColor) => h_flex().gap(8).items_start()
        .child(div().w(58).flex_none().pt(1).text_size(11.5).text_color(t.dim).child(label))
        .child(div().flex_1().min_w(0).text_size(12.5).text_color(valColor ?? t.muted).child(value));
      const okey = `agent:${key}`;
      const confirmKey = slotOf(found, key);
      const confirming = this.confirm === confirmKey;
      const live = state === "running" || state === "queued";
      const idCopied = taskId && this.copied === `tid:${key}\n${taskId}`;
      return v_flex().id(`detail-${key}`).ml(Math.min(indent, 14)).mb(6).p(10).gap(6).rounded(9).border_1().border_color(t.accent + "55").bg(t.surface)
        .child(h_flex().gap(6).items_center().pb(2)
          .child(stateIcon(state))
          .child(div().flex_none().text_size(12.5).font_semibold().text_color(glyph === null ? t.working : color).child(state ?? "?"))
          .when(Boolean(s?.agent), (el) => el.child(chip(s.agent, t.ansi5, 120)))
          .when(Boolean(taskId), (el) => el.child(div().id(`copy-id-${key}`).flex_1().min_w(0).truncate().text_right().text_size(11.5)
            .text_color(idCopied ? t.ansi2 : t.dim).cursor_pointer().tooltip("Click to copy task ID")
            .on_click((_e, cx) => this.copyText(`tid:${key}`, taskId, cx))
            .child(idCopied ? "copied ✓" : taskId))))
        .child(field("Model", s?.model ?? "?"))
        .when(Boolean(s?.activity), (el) => el.child(field("Activity", s.activity, state === "failed" ? t.ansi1 : undefined)))
        .when(Boolean(s?.todo?.total), (el) => el.child(h_flex().gap(8).items_center()
          .child(div().w(58).flex_none().text_size(11.5).text_color(t.dim).child("Todo"))
          .child(div().flex_1().min_w(40).h(5).rounded(3).bg(t.raised).child(div().h_full().rounded(3).bg(s.todo.done === s.todo.total ? t.ansi2 : t.working).w(`${(s.todo.done / s.todo.total * 100).toFixed(1)}%`)))
          .child(div().flex_none().text_size(12).text_color(t.muted).child(`${s.todo.done}/${s.todo.total}`))))
        .when(typeof s?.progress === "number", (el) => el.child(h_flex().gap(8).items_center()
          .child(div().w(58).flex_none().text_size(11.5).text_color(t.dim).child("Progress"))
          .child(flexMeter(fraction(s), s.progressLabel, state === "running"))))
        .child(field("Usage", [typeof s?.tokens === "number" ? `${compact(s.tokens)} tokens` : null, typeof s?.cost === "number" ? `$${s.cost.toFixed(2)}` : null].filter(Boolean).join(" · ") || "?"))
        .child(field("Time", s?.startedAt ? `${clock(s.startedAt)} · ${s.endedAt ? `ran ${span(s.endedAt - s.startedAt)}, ${span(now - s.endedAt)} ago` : `${span(now - s.startedAt)} elapsed`}` : "?"))
        .when(Boolean(claude && s?.file), (el) => el.child(field("Transcript", String(s.file).replace(home(), "~"))))
        .when(Boolean(taskId), (el) => el
          .when(this.inputs.has(key), (el) => el.child(h_flex().pt(4).gap(6).items_center()
            .child(div().id(`msg-${key}`).flex_1().min_w(0).h(30).px(9).flex().items_center().rounded(7).border_1().border_color(t.border).bg(t.background).cursor_text()
              .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
              .child(Input.new(this.inputs.get(key)).h_full().w_full().text_size(12.5).text_color(t.foreground)))
            .child(button(`send-${key}`, "Send", (_e, cx) => this.message(key, taskId, cx), "primary"))))
          .child(h_flex().pt(2).gap(6).items_center().flex_wrap()
            .child(button(`open-${key}`, "Open monitor", (_e, cx) => this.openMonitor(found, key, s?.name, taskId, cx)))
            .child(div().flex_1())
            .when(live && !confirming, (el) => el.child(button(`stop-${key}`, "Stop", (_e, cx) => { this.confirm = confirmKey; cx.notify(); })))
            .when(live && confirming, (el) => el
              .child(div().text_size(12).text_color(t.ansi1).child("Stop?"))
              .child(button(`stop-yes-${key}`, "Stop", (_e, cx) => { this.confirm = null; this.ask(found, okey, { action: "agent", op: "cancel", taskId }, { pending: "Stopping…", ok: "Stop requested", fail: "Could not stop" }, cx); }, "danger"))
              .child(button(`stop-no-${key}`, "Keep", (_e, cx) => { this.confirm = null; cx.notify(); })))))
        .when(hasOutcome(okey), (el) => el.child(outcome(okey)));
    };

    if (view === "automations") {
      const doc = autoDoc;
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
        return v_flex().id(`auto-${a.id ?? i}`).mt(6).p(10).gap(5).rounded(9).border_1().border_color(gone ? t.border : color + "55").bg(gone ? t.background : t.surface)
          .when(gone, (el) => el.opacity(0.7))
          .child(h_flex().gap(8).items_center()
            .child(div().w(16).flex_none().text_size(14).text_color(gone ? t.dim : color).child(glyph))
            .child(div().flex_1().min_w(0).truncate().text_size(13.5).font_medium().text_color(gone ? t.muted : t.foreground).child(a.label || `${a.kind ?? "automation"}`))
            .when(a.state === "waiting", (el) => el.child(button(`auto-cancel-${a.id ?? i}`, "Cancel", (_e, cx) =>
              this.ask(found, okey, { action: "automation", op: "cancel", automationId: a.id }, { pending: "Cancelling…", ok: "Cancelled", fail: "Could not cancel" }, cx)))))
          .child(h_flex().pl(24).gap(6).items_center().flex_wrap()
            .child(stateChip(a))
            .when(Boolean(a.source), (el) => el.child(chip(a.source, t.ansi6)))
            .child(div().min_w(0).truncate().text_size(11.5).text_color(t.dim).child([
              typeof a.dueAt === "number" ? `due ${clock(a.dueAt)}` : null,
              typeof a.createdAt === "number" ? `added ${span(now - a.createdAt)} ago` : null,
            ].filter(Boolean).join(" · "))))
          .when(Boolean(a.detail), (el) => el.child(div().pl(24).text_size(12).text_color(t.muted).child(String(a.detail))))
          .when(hasOutcome(okey), (el) => el.child(outcome(okey).pl(24)));
      });
      const kindToggle = h_flex().id("auto-kind").h(28).flex_none().rounded(7).border_1().border_color(t.border).overflow_hidden().text_size(12.5)
        .children([["stop", "Stop"], ["pause", "Pause"]].map(([kind, label]) => div().id(`auto-kind-${kind}`).px(10).h_full().flex().items_center().cursor_pointer()
          .bg(this.addKind === kind ? t.raised : t.background).text_color(this.addKind === kind ? t.foreground : t.dim).font_medium()
          .hover((st) => st.text_color(t.foreground))
          .on_click((_e, cx) => { this.addKind = kind; cx.notify(); })
          .child(label)));
      const presetLabel = (m) => (m >= 60 ? `${m / 60}h` : `${m}m`);
      const addRow = v_flex().mt(10).p(10).gap(8).rounded(9).border_1().border_color(t.border).bg(t.surface)
        .child(h_flex().gap(6).items_center().flex_wrap()
          .child(kindToggle)
          .child(div().flex_none().text_size(12.5).text_color(t.muted).child("in"))
          .child(div().id("auto-minutes").w(62).h(28).px(8).flex().items_center().rounded(7).border_1().border_color(t.border).bg(t.background).cursor_text()
            .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
            .child(Input.new(this.addMinutes).h_full().w_full().text_size(12.5).text_color(t.foreground)))
          .child(div().flex_none().text_size(12.5).text_color(t.muted).child("min"))
          .child(div().flex_1())
          .child(button("auto-add", "Schedule", (_e, cx) => this.submitAutomation(cx), "primary")))
        .child(h_flex().gap(5).items_center().flex_wrap()
          .child(div().text_size(11.5).text_color(t.dim).child("Quick:"))
          .children(AUTO_PRESETS.map((m) => miniBtn(`auto-preset-${m}`, presetLabel(m), (_e, cx) => { this.addMinutes.set_value(String(m)); this.addError = null; cx.notify(); }))))
        .when(Boolean(this.addError), (el) => el.child(div().text_size(12).text_color(t.ansi1).child(this.addError)))
        .when(hasOutcome("auto:add"), (el) => el.child(outcome("auto:add")));
      const body = v_flex().id("automations-body").flex_1().min_h(0).px(12).pb(16).overflow_y_scrollbar()
        .child(addRow)
        .child(section("TIMED ACTIONS", `${waiting.length} waiting · ${items.length - waiting.length} done`, "auto"))
        .when(!this.folded.has("auto"), (el) => el
          .when(!doc, (el) => el.child(div().px(6).text_size(12.5).text_color(t.dim).child(found.automations ? "This session's automations belong to another session id." : "This session runs an omo-mods build that does not publish automations yet; they show here after a restart.")))
          .when(Boolean(doc) && items.length === 0, (el) => el.child(div().px(6).text_size(12.5).text_color(t.dim).child("No timed stops or pauses scheduled yet.")))
          .children(rows));
      return card.child(header(tabBadges)).child(body);
    }
    this.ticking = false;

    if (view === "runners") {
      // Hosts come from the roster when the session publishes them; older sessions only name a host on each runner.
      const hosts = Array.isArray(roster.runnerHosts) ? roster.runnerHosts
        : [...new Set(runners.map((r) => r.host).filter(Boolean))].map((host) => ({ host, reachable: null, sessions: runners.filter((r) => r.host === host).length }));
      const live = runners.filter((r) => r.live).length;
      const reachable = hosts.filter((h) => h.reachable === true).length;
      const sorted = runners.slice().sort((a, b) => Number(Boolean(b.live)) - Number(Boolean(a.live)) || (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
      const hostColor = (h) => (h.reachable === true ? t.ansi2 : h.reachable === false ? t.ansi1 : t.dim);
      const hostChips = hosts.map((h, i) => h_flex().id(`host-${h.host ?? i}`).h(25).px(8).gap(6).flex_none().items_center().rounded(7).border_1().border_color(hostColor(h) + "55").bg(hostColor(h) + "12").text_size(12)
        .tooltip(h.detail ?? (h.reachable === true ? "reachable" : h.reachable === false ? "unreachable" : "reachability unknown"))
        .child(div().size(6).flex_none().rounded(3).bg(hostColor(h)))
        .child(div().font_medium().text_color(h.reachable === false ? t.muted : t.foreground).child(h.host ?? "?"))
        .child(div().text_size(11).text_color(h.reachable === false ? t.ansi1 : t.dim).child(h.reachable === false ? "down" : String(h.sessions ?? 0))));
      const mono = settings().font_family ?? "JetBrains Mono";
      const bad = (r) => r.failed === true || /fail|stall/i.test(String(r.state ?? ""));
      const stalled = (r) => /stall/i.test(String(r.state ?? ""));
      const runnerColor = (r) => (bad(r) ? t.ansi1 : r.live ? t.working : t.muted);
      const runnerMark = (r) => (bad(r) ? div().w(13).flex_none().text_size(13).text_color(t.ansi1).child(stalled(r) ? "⚠" : "✗")
        : r.live ? svg(SPINNER).size(13).flex_none().text_color(t.working).spin(900) : div().size(8).m(2).flex_none().rounded(4).border(1.5).border_color(t.dim));
      const heartbeat = (r) => (typeof r.lastHeartbeatAt === "number" ? `hb ${span(now - r.lastHeartbeatAt)} ago` : null);
      const runnerDetail = (key, r) => {
        const okey = `runner:${key}`;
        const field = (label, value, color) => h_flex().gap(8).items_start()
          .child(div().w(62).flex_none().pt(1).text_size(11.5).text_color(t.dim).child(label))
          .child(div().flex_1().min_w(0).text_size(12.5).text_color(color ?? t.muted).child(value));
        const send = (op, labels) => (_e, cx) => this.ask(found, okey, { action: "runner", op, runnerId: r.id }, labels, cx);
        const isBad = bad(r);
        const logLines = r.logTail ? String(r.logTail).replace(/\n$/, "").split("\n").length : 0;
        const logOpen = this.logs.has(key);
        const time = [
          typeof r.startedAt === "number" ? `started ${clock(r.startedAt)}` : null,
          typeof r.startedAt === "number" && r.live ? `${span(now - r.startedAt)} elapsed` : null,
          typeof r.updatedAt === "number" ? `updated ${span(now - r.updatedAt)} ago` : null,
        ].filter(Boolean).join(" · ");
        return v_flex().id(`detail-${key}`).ml(6).mb(6).p(10).gap(6).rounded(9).border_1().border_color(t.accent + "55").bg(t.surface)
          .child(h_flex().gap(6).items_center().pb(2)
            .child(runnerMark(r))
            .child(div().flex_none().text_size(12.5).font_semibold().text_color(runnerColor(r)).child(r.state ?? (r.live ? "live" : "idle")))
            .child(chip(r.host ?? "?", t.ansi6))
            .when(Boolean(r.id), (el) => el.child(div().flex_1().min_w(0).truncate().text_right().text_size(11.5).text_color(t.dim).child(String(r.id)))))
          .when(Boolean(r.error), (el) => el.child(field("Error", String(r.error), t.ansi1)))
          .when(Boolean(heartbeat(r)), (el) => el.child(field("Heartbeat", heartbeat(r), stalled(r) ? t.ansi1 : undefined)))
          .when(Boolean(r.sessionId), (el) => el.child(field("Session", String(r.sessionId))))
          .when(Boolean(r.cwd), (el) => el.child(field("Folder", String(r.cwd).replace(home(), "~"))))
          .when(Boolean(r.branch), (el) => el.child(field("Branch", String(r.branch))))
          .child(field("Model", r.model ?? "?"))
          .when(Boolean(r.terminal), (el) => el.child(field("Terminal", String(r.terminal))))
          .when(Boolean(r.activity), (el) => el.child(field("Activity", String(r.activity))))
          .when(Boolean(r.todo?.total), (el) => el.child(h_flex().gap(8).items_center()
            .child(div().w(62).flex_none().text_size(11.5).text_color(t.dim).child("Todo"))
            .child(div().flex_1().min_w(40).h(5).rounded(3).bg(t.raised).child(div().h_full().rounded(3).bg(r.todo.done === r.todo.total ? t.ansi2 : t.working).w(`${(r.todo.done / r.todo.total * 100).toFixed(1)}%`)))
            .child(div().flex_none().text_size(12).text_color(t.muted).child(`${r.todo.done}/${r.todo.total}`))))
          .when(typeof r.progress === "number", (el) => el.child(h_flex().gap(8).items_center()
            .child(div().w(62).flex_none().text_size(11.5).text_color(t.dim).child("Progress"))
            .child(flexMeter(fraction(r), r.progressLabel, Boolean(r.live) && !isBad))))
          .child(field("Time", time || "?"))
          .child(v_flex().pt(2).gap(5)
            .child(h_flex().id(`log-head-${key}`).h(24).gap(6).items_center().cursor_pointer().rounded(6).hover((st) => st.bg(t.hover))
              .on_click((_e, cx) => { logOpen ? this.logs.delete(key) : this.logs.add(key); cx.notify(); })
              .child(svg(`mods/workspace-chrome/chevron-${logOpen ? "down" : "right"}.svg`).size(11).flex_none().text_color(t.dim))
              .child(div().flex_none().text_size(11.5).font_semibold().text_color(t.dim).child("LOG TAIL"))
              .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.muted).child(logLines ? `${logLines} line${logLines === 1 ? "" : "s"}` : "empty · Refresh log")))
            .when(logOpen && logLines > 0, (el) => el.child(div().h(Math.min(240, logLines * 19 + 20)).rounded(7).border_1().border_color(t.border).bg(t.background).px(9).py(4).font_family(mono).text_size(12)
              .child(TextView.markdown(`log-${key}`, code(String(r.logTail).replace(/\n$/, ""))).selectable(true).scrollable(true)))))
          .when(Boolean(r.id), (el) => el
            .when(Boolean(r.live) && this.inputs.has(key) && !claude, (el) => el.child(h_flex().pt(4).gap(6).items_center()
              .child(div().id(`msg-${key}`).flex_1().min_w(0).h(30).px(9).flex().items_center().rounded(7).border_1().border_color(t.border).bg(t.background).cursor_text()
                .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
                .child(Input.new(this.inputs.get(key)).h_full().w_full().text_size(12.5).text_color(t.foreground)))
              .child(button(`send-${key}`, "Send", (_e, cx) => this.runnerMessage(key, r.id, cx), "primary"))))
            .child(h_flex().pt(2).gap(6).items_center().flex_wrap()
              .when(!claude, (el) => el.child(button(`open-${key}`, "Open", send("open", { pending: "Opening…", ok: "Opened", fail: "Could not open" }))))
              .when(r.canPull === true, (el) => el.child(button(`pull-${key}`, "Pull", send("pull", { pending: "Pulling…", ok: "Pulled", fail: "Could not pull" }))))
              .when(r.canResume === true, (el) => el.child(button(`resume-${key}`, "Resume", send("resume", { pending: "Resuming…", ok: "Resume requested", fail: "Could not resume" }))))
              .when(!r.live, (el) => el.child(button(`retry-${key}`, "Retry", send("retry", { pending: "Retrying…", ok: "Retry requested", fail: "Could not retry" }), isBad ? "primary" : undefined)))
              .when(!claude, (el) => el.child(button(`log-${key}`, "Refresh log", (_e, cx) => { this.logs.add(key); send("log", { pending: "Fetching the log tail…", ok: "Log tail refreshed", fail: "Could not fetch the log" })(_e, cx); })))))
          .when(hasOutcome(okey), (el) => el.child(outcome(okey)));
      };
      const rows = sorted.map((r, i) => {
        const key = `rn-${r.id ?? i}`;
        const open = this.openRows.has(key);
        const isBad = bad(r);
        const okey = `runner:${key}`;
        const send = (op, labels) => (_e, cx) => this.ask(found, okey, { action: "runner", op, runnerId: r.id }, labels, cx);
        const sub = [r.branch, r.model, r.cwd ? String(r.cwd).replace(home(), "~") : null, heartbeat(r)].filter(Boolean);
        const quickActions = !open && Boolean(r.id) ? [
          isBad && !r.live ? miniBtn(`rn-qretry-${key}`, "Retry", send("retry", { pending: "Retrying…", ok: "Retry requested", fail: "Could not retry" }), "primary") : null,
          r.live && !claude ? miniBtn(`rn-qopen-${key}`, "Open", send("open", { pending: "Opening…", ok: "Opened", fail: "Could not open" })) : null,
          r.canPull === true ? miniBtn(`rn-qpull-${key}`, "Pull", send("pull", { pending: "Pulling…", ok: "Pulled", fail: "Could not pull" })) : null,
          r.canResume === true ? miniBtn(`rn-qresume-${key}`, "Resume", send("resume", { pending: "Resuming…", ok: "Resume requested", fail: "Could not resume" })) : null,
          r.live && !isBad && !claude ? miniBtn(`rn-qmsg-${key}`, "Message", (_e, cx) => this.openMessage(key, r.id, cx, "runner")) : null,
        ].filter(Boolean) : [];
        return v_flex().id(`${key}-wrap`).mt(6)
          .child(v_flex().id(key).px(10).py(8).gap(4).rounded(9).border_1()
            .border_color(open ? t.accent + "66" : isBad ? t.ansi1 + "55" : r.live ? t.working + "44" : t.border)
            .bg(open ? t.accent + "12" : isBad ? t.ansi1 + "0e" : r.live ? t.working + "0c" : t.surface)
            .cursor_pointer().hover((st) => st.bg(t.hover))
            .on_click((_e, cx) => this.toggleRow(key, r.id ?? null, cx, "runner"))
            .child(h_flex().gap(7).items_center()
              .child(runnerMark(r))
              .child(div().flex_1().min_w(0).truncate().text_size(13.5).font_semibold().text_color(isBad ? t.ansi1 : r.live ? t.foreground : t.muted).child(r.name || r.id || "runner"))
              .when(Boolean(r.state), (el) => el.child(chip(String(r.state), isBad ? t.ansi1 : r.live ? t.working : t.dim)))
              .child(div().flex_none().text_size(11.5).text_color(t.dim).child(r.live && typeof r.startedAt === "number" ? span(now - r.startedAt) : typeof r.updatedAt === "number" ? `${span(now - r.updatedAt)} ago` : ""))
              .child(svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`).size(11).flex_none().text_color(t.dim)))
            .child(h_flex().pl(20).gap(6).items_center()
              .child(chip(r.host ?? "?", t.ansi6))
              .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.dim).child(sub.join(" · ")))
              .children([meter(fraction(r), r.progressLabel, Boolean(r.live) && !isBad, 42)].filter(Boolean)))
            .when(isBad && Boolean(r.error), (el) => el.child(div().pl(20).text_size(12).text_color(t.ansi1).truncate().child(String(r.error))))
            .when(!isBad && Boolean(r.activity), (el) => el.child(div().pl(20).text_size(12).text_color(t.muted).truncate().child(String(r.activity))))
            .when(quickActions.length > 0, (el) => el.child(h_flex().pl(20).pt(2).gap(5).items_center().flex_wrap()
              .on_click((_e, cx) => cx?.stop_propagation?.())
              .children(quickActions))))
          .when(!open && hasOutcome(okey), (el) => el.child(outcome(okey).pl(10).pt(4)))
          .when(open, (el) => el.child(runnerDetail(key, r)));
      });
      const body = v_flex().id("runners-body").flex_1().min_h(0).px(12).pb(16).overflow_y_scrollbar()
        .child(h_flex().pt(10).gap(8).items_center()
          .child(div().flex_1().min_w(0).truncate().text_size(12.5).text_color(t.muted)
            .child(hosts.length ? `${reachable}/${hosts.length} hosts reachable · ${live} live` : "No runner hosts in this session"))
          .child(button("all-runner-hosts", "All runners →",
            () => run("layout.select", { stack: "panel-body", child: "runners" }))))
        .child(section("SESSION HOSTS", hosts.length ? `${reachable} up · ${hosts.length - reachable} ${hosts.some((h) => h.reachable === null || h.reachable === undefined) ? "other" : "down"}` : "none", "hosts"))
        .when(!this.folded.has("hosts"), (el) => el
          .when(hosts.length === 0, (el) => el.child(div().px(6).text_size(12.5).text_color(t.dim).child("No omo-runner hosts for this session")))
          .when(hosts.length > 0, (el) => el.child(h_flex().gap(5).flex_wrap().children(hostChips))))
        .child(section("HANDOFF SESSIONS", `${live} live · ${runners.length - live} idle`, "runners"))
        .when(!this.folded.has("runners"), (el) => el
          .when(runners.length === 0, (el) => el.child(div().px(6).text_size(12.5).text_color(t.dim).child(claude ? "No runner jobs yet. In Agents, choose Runner and describe the task." : "No runner handoffs yet. Delegated runner sessions appear here with host, branch and progress.")))
          .children(rows));
      return card.child(header(tabBadges)).child(body);
    }

    const pane = panes().find((p) => p.terminal === address);

    const sessionRow = h_flex().id("omo-row").mt(8).px(10).py(8).gap(9).items_center().rounded(9).border_1().border_color(t.accent + "44").bg(t.accent + "0e").cursor_pointer()
      .hover((s) => s.bg(t.accent + "1a"))
      .tooltip(`Click to focus this ${claude ? "Claude Code" : "OmO"} terminal`)
      .on_click(() => pane && run("pane.focus", { pane: pane.pane }))
      .child(div().size(28).flex_none().rounded(7).bg(pane?.program?.tile ?? t.raised).flex().items_center().justify_center()
        .child(pane?.program?.icon ? (pane.program.tint ? svg(pane.program.icon).size(15).text_color(t.foreground) : image(pane.program.icon).size(15)) : svg("mods/omo-tabs/bot.svg").size(15)))
      .child(v_flex().flex_1().min_w(0).gap(1)
        .child(div().text_size(13.5).font_semibold().truncate().child(hud?.sessionName || "OmO session"))
        .when(Boolean(hud?.now), (el) => el.child(div().text_size(12).text_color(t.muted).truncate().child(hud.now))))
      .child(chip(claude ? "Claude" : "OmO", t.accent));

    const matchFilter = (state) => this.filter === "all" || (this.filter === "running" && (state === "running" || state === "queued")) || (this.filter === "failed" && state === "failed");
    const visibleSubagents = subagents.filter((s) => matchFilter(s.state));
    const top = visibleSubagents.length ? Math.min(...visibleSubagents.map((s) => s.depth ?? 1)) : 1;
    const agentRows = visibleSubagents.map((s) => [s, Math.max(0, (s.depth ?? top) - top)]).map(([s, nest], i) => {
      const key = s.id ?? `sa-${i}`;
      const open = this.openRows.has(key);
      const live = s.state === "running" || s.state === "queued";
      const failed = s.state === "failed";
      const confirmKey = slotOf(found, key);
      const confirming = this.confirm === confirmKey;
      const okey = `agent:${key}`;
      const meta = [s.model, typeof s.tokens === "number" ? `${compact(s.tokens)} tok` : null, typeof s.cost === "number" ? `$${s.cost.toFixed(2)}` : null].filter(Boolean).join(" · ");
      const elapsed = s.startedAt ? (s.endedAt ? `${span(s.endedAt - s.startedAt)} · ${span(now - s.endedAt)} ago` : span(now - s.startedAt)) : "";
      return v_flex().id(`sa-wrap-${key}`).mt(5)
        .child(v_flex().id(`sa-${key}`).ml(Math.min(nest, 2) * 12).px(9).py(7).gap(3).rounded(8).border_1()
          .border_color(open ? t.accent + "66" : failed ? t.ansi1 + "55" : live ? t.working + "44" : t.border)
          .bg(open ? t.accent + "12" : failed ? t.ansi1 + "0d" : live ? t.working + "0c" : t.surface)
          .cursor_pointer().hover((st) => st.bg(t.hover))
          .tooltip(s.id ? "Open live monitor tab" : "Toggle details")
          .on_click((_e, cx) => (s.id ? this.openMonitor(found, key, s.name, s.id, cx) : this.toggleRow(key, s.id, cx)))
          .child(h_flex().gap(7).items_center()
            .when(nest > 0, (el) => el.child(div().flex_none().text_size(12).text_color(t.dim).child("└")))
            .child(stateIcon(s.state))
            .child(div().flex_1().min_w(0).truncate().text_size(13.5).font_semibold().text_color(failed ? t.ansi1 : live ? t.foreground : t.muted).child(s.name || s.id))
            .when(Boolean(elapsed), (el) => el.child(div().flex_none().text_size(11.5).text_color(t.dim).child(elapsed)))
            .child(chevron(`sa-chev-${key}`, open, (_e, cx) => this.toggleRow(key, s.id, cx), 0)))
          .child(h_flex().pl(nest > 0 ? 30 : 20).gap(6).items_center()
            .when(Boolean(s.agent), (el) => el.child(chip(s.agent, t.ansi5, 130)))
            .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.dim).child(meta))
            .children([meter(fraction(s), s.progressLabel, s.state === "running", 40)].filter(Boolean)))
          .when(Boolean(s.activity), (el) => el.child(div().pl(nest > 0 ? 30 : 20).text_size(12).text_color(failed ? t.ansi1 : t.muted).truncate().child(s.activity)))
          .when(!open && live && Boolean(s.id), (el) => el.child(h_flex().pl(nest > 0 ? 30 : 20).pt(2).gap(5).items_center().flex_wrap()
            .on_click((_e, cx) => cx?.stop_propagation?.())
            .child(miniBtn(`sa-qopen-${key}`, "Monitor", (_e, cx) => this.openMonitor(found, key, s.name, s.id, cx)))
            .child(miniBtn(`sa-qmsg-${key}`, "Message", (_e, cx) => this.openMessage(key, s.id, cx, "agent")))
            .when(!confirming, (el) => el.child(miniBtn(`sa-qstop-${key}`, "Stop", (_e, cx) => { this.confirm = confirmKey; cx.notify(); }, "danger")))
            .when(confirming, (el) => el
              .child(div().text_size(11.5).text_color(t.ansi1).child("Stop?"))
              .child(miniBtn(`sa-qstop-yes-${key}`, "Confirm", (_e, cx) => { this.confirm = null; this.ask(found, okey, { action: "agent", op: "cancel", taskId: s.id }, { pending: "Stopping…", ok: "Stop requested", fail: "Could not stop" }, cx); }, "danger"))
              .child(miniBtn(`sa-qstop-no-${key}`, "Keep", (_e, cx) => { this.confirm = null; cx.notify(); }))))))
        .when(!open && hasOutcome(okey), (el) => el.child(outcome(okey).pl(10).pt(4)))
        .when(open, (el) => el.child(detail(key, s.id, s, s.state, Math.min(nest, 2) * 12 + 6)));
    });

    const dagCards = dags.map((d) => {
      const nodes = d.nodes ?? [];
      const doneCount = nodes.filter((n) => nodeState(n.state) === "done").length;
      const live = dagLive(d);
      const failed = /fail/i.test(d.state ?? "") || nodes.some((n) => nodeState(n.state) === "failed");
      return v_flex().id(`dag-${d.id}`).mt(6).p(10).gap(6).rounded(9).border_1().border_color(live ? t.working + "55" : t.border).bg(live ? t.working + "0c" : t.surface)
        .child(h_flex().gap(7).items_center()
          .child(live ? svg(SPINNER).size(13).flex_none().text_color(t.working).spin(900) : div().w(13).flex_none().text_size(13).text_color(failed ? t.ansi1 : d.state === "planned" ? t.dim : t.ansi2).child(failed ? "✗" : d.state === "planned" ? "◌" : "✓"))
          .child(chip(d.kind ?? "⋈ DAG", t.ansi5))
          .child(div().flex_1().min_w(0).truncate().text_size(13.5).font_semibold().child(d.name ?? d.id))
          .child(div().flex_none().text_size(11.5).text_color(t.dim).child(d.startedAt ? (d.endedAt ? `${span(d.endedAt - d.startedAt)} · ${span(now - d.endedAt)} ago` : span(now - d.startedAt)) : d.state ?? "")))
        .when(nodes.length > 0, (el) => el
          .child(h_flex().gap(3).children(nodes.map((n) => div().flex_1().h(5).rounded(2).bg(stateLook(nodeState(n.state))[1] === t.dim ? t.raised : stateLook(nodeState(n.state))[1]))))
          .child(h_flex().gap(8).items_center()
            .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.dim).child(`${doneCount}/${nodes.length} nodes done · ${d.state ?? ""}`))
            .children([meter(dagFraction(d), d.progressLabel, live, 52)].filter(Boolean)))
          .children(nodes.map((n, ni) => {
            const sa = allSubagents.find((x) => (n.taskId && x.id === n.taskId) || (x.dagRunId === d.id && x.dagNodeId === n.id));
            const taskId = n.taskId ?? sa?.id ?? null;
            const key = `dag-${d.id}-${n.id ?? ni}`;
            const open = this.openRows.has(key);
            const state = sa?.state ?? nodeState(n.state);
            const nmeta = [sa?.model, typeof sa?.tokens === "number" ? `${compact(sa.tokens)} tok` : null].filter(Boolean).join(" · ");
            return v_flex().id(`${key}-wrap`)
              .child(v_flex().id(`${key}-row`).px(7).py(5).gap(2).rounded(7).cursor_pointer()
                .when(nodeState(n.state) === "running", (el) => el.bg(t.working + "12"))
                .when(open, (el) => el.bg(t.accent + "14"))
                .hover((st) => st.bg(t.hover))
                .on_click((_e, cx) => (taskId ? this.openMonitor(found, key, n.name ?? sa?.name, taskId, cx) : this.toggleRow(key, taskId, cx)))
                .child(h_flex().gap(7).items_center()
                  .child(stateIcon(nodeState(n.state)))
                  .child(div().flex_1().min_w(0).truncate().text_size(13).font_medium().child(n.name ?? n.id))
                  .when(Boolean(n.agent ?? sa?.agent), (el) => el.child(chip(n.agent ?? sa.agent, t.ansi5, 110)))
                  .child(chevron(`${key}-chev`, open, (_e, cx) => this.toggleRow(key, taskId, cx), 0)))
                .when(Boolean(sa?.activity) || Boolean(nmeta) || fraction(sa) !== null, (el) => el.child(h_flex().pl(20).gap(6).items_center()
                  .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.dim).child(sa?.activity || nmeta))
                  .children([meter(fraction(sa), sa?.progressLabel, nodeState(n.state) === "running", 40)].filter(Boolean)))))
              .when(!open && hasOutcome(`agent:${key}`), (el) => el.child(outcome(`agent:${key}`).pl(20).pb(3)))
              .when(open, (el) => el.child(detail(key, taskId, sa ?? { model: n.model, agent: n.agent }, state, 6)));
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
    const launch = (_e, cx) => this.launchDraft(cx);
    const jobRows = jobs.map((j, i) => {
      const [label, glyph] = KIND[j.kind] ?? [j.kind, "·"];
      const live = j.endedAt === undefined;
      const failed = j.ended && j.ended !== "done" && j.ended !== "exit" || (typeof j.exitCode === "number" && j.exitCode !== 0);
      const key = jobKey(j);
      const open = this.openRows.has(key);
      const toggle = (_e, cx) => this.toggleRow(key, null, cx);
      return v_flex().id(`job-wrap-${key}`).mt(4)
        .child(v_flex().id(`job-${i}`).px(9).py(7).gap(3).rounded(8).border_1()
          .border_color(open ? t.accent + "55" : failed ? t.ansi1 + "44" : t.border)
          .bg(open ? t.surface : t.background)
          .cursor_pointer().hover(st => st.bg(t.hover)).on_click(toggle)
          .child(h_flex().gap(7).items_center()
            .child(live ? svg(SPINNER).size(13).flex_none().text_color(t.working).spin(900)
              : div().w(13).flex_none().text_size(13).text_color(failed ? t.ansi1 : t.ansi2).child(failed ? "✗" : "✓"))
            .child(div().flex_1().min_w(0).truncate().text_size(13).font_medium().text_color(live ? t.foreground : t.muted).child(j.description))
            .child(div().flex_none().text_size(11.5).text_color(t.dim).child(live ? span(now - j.startedAt) : `${span(now - j.endedAt)} ago`))
            .child(chevron(`job-chevron-${i}`, open, toggle, 0)))
          .child(h_flex().pl(20).gap(6).items_center()
            .child(chip(`${glyph} ${label}`, live ? t.ansi4 : t.dim))
            .when(j.kind === "monitor" && typeof j.fires === "number", (el) => el.child(div().flex_none().text_size(11.5).text_color(t.dim).child(`${j.fires} events`)))
            .when(typeof j.exitCode === "number" && j.exitCode !== 0, (el) => el.child(chip(`exit ${j.exitCode}`, t.ansi1)))
            .child(div().flex_1())
            .children([meter(fraction(j), j.progressLabel, live, 44)].filter(Boolean))))
        .when(open, el => el.child(v_flex().mt(3).p(10).gap(4).rounded(8).border_1().border_color(t.border).bg(t.surface).text_size(12.5)
          .child(div().text_color(t.foreground).child(j.description))
          .child(div().text_color(t.muted).child(`${j.id} · ${live ? j.paused ? "paused" : "running" : j.ended ?? "ended"}${typeof j.exitCode === "number" ? ` · exit ${j.exitCode}` : ""}`))
          .child(div().text_color(t.dim).child(`Started ${clock(j.startedAt)} · ${span((j.endedAt ?? now) - j.startedAt)}${live && j.deadlineAt ? ` · deadline ${clock(j.deadlineAt)}` : ""}`))
          .when(Boolean(j.lastFiredAt), row => row.child(div().text_color(t.dim).child(`Last event ${clock(j.lastFiredAt)}`)))));
    });
    const background = v_flex()
      .child(section("BACKGROUND", hasJobs ? `${liveJobs} live · ${jobs.length - liveJobs} ended` : "Unavailable", "bg"))
      .when(!this.folded.has("bg"), el => el
        .when(!jobs.length, row => row.child(div().px(6).text_size(12.5).text_color(t.dim).child(hasJobs
          ? claude ? "No monitors or background commands" : "No monitors, commands, eval cells or DAG runs" : "Waiting for this session’s job feed. In OmO, use /tasks for subagents.")))
        .children(jobRows));

    const filterPill = (id, label, count, color) => {
      const active = this.filter === id;
      return h_flex().id(`agent-filter-${id}`).h(24).px(8).gap(4).items_center().rounded(6).cursor_pointer().text_size(12)
        .bg(active ? (color ? color + "24" : t.raised) : t.background)
        .border_1().border_color(active ? (color ? color + "66" : t.border) : t.border)
        .text_color(active ? (color ?? t.foreground) : t.dim).font_medium()
        .hover((st) => st.text_color(color ?? t.foreground))
        .on_click((_e, cx) => { this.filter = id; cx.notify(); })
        .child(label)
        .when(count !== undefined, (el) => el.child(div().text_size(11).text_color(active ? (color ?? t.muted) : t.dim).child(String(count))));
    };

    const body = v_flex().id("agents-body").flex_1().min_h(0).px(12).pb(16).overflow_y_scrollbar()
      .child(strip)
      .child(sessionRow)
      .when(Boolean(roster.sessionId) && !this.draft.resetting, el => el
        .when(claude, (el) => el.child(h_flex().mt(8).gap(5).items_center().flex_wrap().children(CLAUDE_LAUNCH.map(([id, label, about]) => {
          const active = this.launchKind === id, missing = id !== "agent" && !(id === "team" ? found.commands.team : found.commands.orchestrate);
          return div().id(`launch-${id}`).h(24).px(8).flex().items_center().rounded(6).cursor_pointer().text_size(12).font_medium()
            .border_1().border_color(active ? t.accent + "88" : t.border).bg(active ? t.accent + "20" : t.background).text_color(active ? t.accent : missing ? t.dim : t.muted)
            .tooltip(missing ? `${about}. Needs claude-mods: run its install.sh, then start Claude again.` : about)
            .on_click((_e, cx) => { this.launchKind = id; localStorage.setItem("claudeLaunch", id); cx.notify(); }).child(label);
        }))))
        .child(h_flex().mt(8).gap(6).items_center()
          .child(div().id(`new-task-${scope}`).flex_1().min_w(0).h(32).px(9).flex().items_center().rounded(8).border_1().border_color(t.border).bg(t.surface).cursor_text()
            .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
            .child(Input.new(draft).h_full().w_full().text_size(12.5).text_color(t.foreground)))
          .child(button("spawn-agent", "Spawn", launch, "primary")))
        .when(hasOutcome(launchKey), row => row.child(outcome(launchKey).pt(4))))
      .when(subagents.length > 0 || liveJobs > 0 || liveRunners > 0, (el) => el.child(h_flex().mt(10).gap(5).items_center().flex_wrap()
        .when(subagents.length > 0, (row) => row
          .child(filterPill("all", "All", subagents.length))
          .child(filterPill("running", "Running", subActive, t.working))
          .when(subFailed > 0 || this.filter === "failed", (el) => el.child(filterPill("failed", "Failed", subFailed, t.ansi1))))
        .when(liveJobs > 0, (el) => el.child(miniBtn("jump-bg", `${liveJobs} bg`, showJobs(null))))
        .when(liveRunners > 0, (el) => el.child(miniBtn("jump-rn", `${liveRunners} handoff${liveRunners === 1 ? "" : "s"}`, showView("runners"))))))
      .when(this.jobsFirst === scope, el => el.child(background))
      .child(section("SUBAGENTS", `${subRunning} running · ${subagents.length - subRunning} done`, "sub"))
      .when(!this.folded.has("sub"), (el) => el
        .when(subagents.length === 0, (el) => el.child(div().px(6).text_size(12.5).text_color(t.dim).child("No subagents yet. Type a task above and press Spawn.")))
        .when(subagents.length > 0 && visibleSubagents.length === 0, (el) => el.child(div().px(6).text_size(12.5).text_color(t.dim).child(`No ${this.filter} subagents.`)))
        .children(agentRows))
      .when(dags.length > 0, (el) => el.child(section(claude ? "TEAMS AND ORCHESTRATIONS" : "DAG RUNS", `${liveDags} running · ${dags.length - liveDags} ${claude ? "not running" : "finished"}`, "dag"))
        .when(!this.folded.has("dag"), (el) => el.children(dagCards)))
      .when(this.jobsFirst !== scope, el => el.child(background));

    return card.child(header(tabBadges)).child(body);
  }
}
