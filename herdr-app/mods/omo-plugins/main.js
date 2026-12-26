// Plugins: the skills (with the prompt templates, marked and shown as /name) and MCP servers the focused OmO session
// has. Click a skill to read its SKILL.md below it and add it to OmO's prompt (a real skill invocation, never sent; a
// prompt pastes its "/name "); reconnect, remove or add MCP
// servers (the + at the right of the view strip opens the add form; × or Cancel closes it, as does a successful add). Reads what omo-mods publishes per OmO terminal (<data>/dashboard/plugins/<terminal>.json) and asks the
// session for changes through <data>/dashboard/requests/<terminal>/; the session answers each request in
// <terminal>.result.json {id, ok, error?, at} (only its latest answer is kept) and the answer shows where it was asked.
// "All machines" (and any tab without an OmO session) browses every machine Herdr reaches instead: the snapshots of
// each machine's OmO sessions merged and grouped by source, read-only except for asking the focused session itself.

import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, TextareaState, Textarea, TextView } from "gpui-base";
import { appHome, home, machines, nextCommand, panes, readTextFile, settings, terminals, theme, window } from "herdr";
import { remoteText, sendPanelRequest, liveSession, panelFocus, remoteNotice } from "./remote.js";
import { keepWatching } from "./watch.js";
import { aiIn, ClaudeControls, ClaudeFeed, claudeFocus, claudeNotice, panelShown, runClaudeProbe } from "./claude.js";

// A host read Herdr dropped (a mod reload can strand one) never settles; after this long the file is read again.
const LOAD_MS = 10_000;

// Polling stops while macOS hides the window (another Space, minimized, covered); the next tick after it shows again catches up.
const windowHidden = () => window()?.visible === false;

const STALE_MS = 24 * 3600_000;
const ANSWER_MS = 20_000;
// How long a change queued during a turn waits for its final answer before the panel stops watching.
const QUEUED_MS = 60 * 60_000;
const INVENTORY_MS = 30_000;
const VIEWS = [["skills", "Skills"], ["mcp", "MCP"]];
const CLAUDE_VIEWS = [...VIEWS, ["plugins", "Plugins"], ["agents", "Agents"]];
// The Prompts view folded into Skills: a remembered or key-bound "prompts" lands there.
const viewOf = (name) => (name === "prompts" ? "skills" : name);
const SPINNER = "mods/workspace-chrome/spinner.svg";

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

// Where a request's answer, a pending removal or an open add form belongs: one OmO session in one terminal, so none of
// them follows the focus to another session (a same-named server there must never get this session's Remove).
const slotOf = (found, key) => `${found?.address ?? ""}|${found?.plugins?.sessionId ?? ""}|${key}`;

// This computer (null) first, then every machine Herdr has added, by name: layout "ready", "loading" or "unavailable".
function hostList() {
  const named = new Map();
  for (const m of (typeof machines === "function" ? machines() : null) ?? []) if (m?.name && !named.has(m.name)) named.set(m.name, m);
  return [{ name: null, layout: "ready" }, ...[...named.values()].sort((a, b) => a.name.localeCompare(b.name))];
}

// Every OmO terminal on every machine (remote addresses are machine/terminal). An SSH client showing a session that
// runs elsewhere publishes nothing where it runs, so it is left out.
const SSH = /(^|[\\/])ssh(?:\.exe)?$/i;
function omoSessions(terms, all) {
  const byAddress = new Map(terms.filter((t) => t?.address).map((t) => [t.address, t]));
  const out = [];
  for (const address of new Set([...byAddress.keys(), ...all.map((p) => p.terminal).filter(Boolean)])) {
    const term = byAddress.get(address), pane = all.find((p) => p.terminal === address);
    const app = term?.report?.app ?? pane?.app ?? term?.program?.key ?? pane?.program?.key ?? (typeof term?.agent === "string" ? term.agent : null);
    const argv = term?.foreground?.argv?.length ? term.foreground.argv : term?.argv;
    if (app !== "omo" || (Array.isArray(argv) && SSH.test(argv[0] ?? ""))) continue;
    const cut = address.indexOf("/");
    out.push({ address, on: cut < 0 ? null : address.slice(0, cut), id: cut < 0 ? address : address.slice(cut + 1) });
  }
  return out;
}

// A home folder (macOS, Linux or Windows) shows as ~; a skill's source is the folder holding its own folder.
const shortPath = (path) => path.replace(/^(?:\/Users\/[^/]+|\/home\/[^/]+|\/root|[A-Za-z]:[\\/]Users[\\/][^\\/]+)(?=[\\/]|$)/, "~");
const skillSource = (path) => (/[\\/][^\\/]+[\\/]SKILL\.md$/i.test(path) ? path.replace(/[\\/][^\\/]+[\\/]SKILL\.md$/i, "") : path.replace(/[\\/][^\\/]*$/, ""));
const PROMPTS = "Prompt templates";

function put(groups, label, key, entry, address, status) {
  let group = groups.get(label);
  if (!group) groups.set(label, group = new Map());
  let e = group.get(key);
  if (!e) group.set(key, e = { ...entry, key, sessions: [], statuses: [] });
  if (!e.sessions.includes(address)) e.sessions.push(address);
  if (status !== undefined && !e.statuses.includes(status)) e.statuses.push(status);
}

// Why a machine lists nothing: never an empty list that looks like a machine without skills.
function hostNotice(h) {
  const where = h.on ?? "this computer";
  const n = `${h.sessions} OmO session${h.sessions === 1 ? "" : "s"}`;
  if (h.layout === "unavailable") return `${h.on} is not connected, so its skills and MCP servers cannot be read.`;
  if (h.layout === "loading") return `Connecting to ${h.on}…`;
  if (h.published) return null;
  if (h.waiting) return `Reading plugin snapshots from ${where}…`;
  if (!h.sessions) return `No OmO session is running on ${where}, so nothing there has published its skills and MCP servers.`;
  return h.on ? `No plugin snapshot from ${h.on} (${n}). Check that omo-mods is installed and enabled on ${h.on}, then start a new OmO session there.`
    : `No plugin snapshot from the ${n} here. Restart them on the current omo-mods.`;
}

// Every machine's skills, prompt templates and MCP servers, merged from what its OmO sessions publish and grouped by
// source: a skill by the folder it was found in, an MCP server by the config defining it (or the engine). `read(on, id)`
// answers a session's snapshot, undefined while it is still being read; an unreachable machine is never read.
function inventoryOf(hosts, sessions, read, now) {
  const list = [];
  const hostOf = (on, layout = "ready") => {
    let h = list.find((x) => x.on === on);
    if (!h) list.push(h = { on, layout, sessions: 0, published: 0, waiting: 0, skills: new Map(), mcp: new Map() });
    return h;
  };
  for (const m of hosts) hostOf(m.name ?? null, m.name ? m.layout : "ready");
  for (const s of sessions) {
    const h = hostOf(s.on);
    h.sessions++;
    if (h.layout !== "ready") continue;
    const snap = read(s.on, s.id);
    if (snap === undefined) { h.waiting++; continue; }
    if (!snap || !(now - (snap.updatedAt ?? 0) < STALE_MS)) continue;
    h.published++;
    for (const skill of snap.skills ?? []) if (skill?.name) put(h.skills, skill.path ? shortPath(skillSource(skill.path)) : "Path not published",
      `skill|${skill.path ?? skill.name}`, { kind: "skill", name: skill.name.replace(/^skill:/, ""), item: skill }, s.address);
    for (const prompt of snap.prompts ?? []) if (prompt?.name) put(h.skills, PROMPTS, `prompt|${prompt.name}`, { kind: "prompt", name: prompt.name, item: prompt }, s.address);
    for (const m of snap.mcp ?? []) if (m?.name) put(h.mcp, m.source === "engine" ? "OmO engine" : m.source ? shortPath(m.source) : "Source not published",
      `mcp|${m.name}`, { kind: "mcp", name: m.name, item: m }, s.address, m.enabled === false ? "disabled" : String(m.status ?? ""));
  }
  const groups = (map) => [...map].map(([label, items]) => ({ label, items: [...items.values()].sort((a, b) => a.name.localeCompare(b.name)) }))
    .sort((a, b) => Number(a.label === PROMPTS) - Number(b.label === PROMPTS) || a.label.localeCompare(b.label));
  const hosts_ = list.map((h) => ({ on: h.on, layout: h.layout, sessions: h.sessions, published: h.published, waiting: h.waiting,
    skills: groups(h.skills), mcp: groups(h.mcp), notice: hostNotice(h) }));
  const count = (kind, view) => hosts_.reduce((n, h) => n + h[view].reduce((m, g) => m + g.items.filter((e) => e.kind === kind).length, 0), 0);
  return { hosts: hosts_, counts: { skills: count("skill", "skills"), prompts: count("prompt", "skills"), mcp: count("mcp", "mcp") } };
}

// Whether a session lists this very skill (same name and SKILL.md) or prompt itself: only then may it be asked.
const lists = (plugins, e) => (e.kind === "prompt"
  ? (plugins?.prompts ?? []).some((x) => x.name === e.item.name)
  : e.kind === "skill" && (plugins?.skills ?? []).some((s) => s.name === e.item.name && (s.path ?? null) === (e.item.path ?? null)));

export default class OmoPlugins extends View {
  init(_props, cx) {
    this.claude = new ClaudeFeed("plugins");
    this.controls = new ClaudeControls();
    this.claudeHosts = new Map();
    this.claudeScope = localStorage.getItem("claudeScope") === "all" ? "all" : "session";
    const claudeView = localStorage.getItem("claudeView");
    this.claudeView = CLAUDE_VIEWS.some(([id]) => id === claudeView) ? claudeView : "skills";
    cx.timer.every(1000, (cx) => { const focus = panelShown("plugins") && claudeFocus(); if (focus) this.claude.read(focus, cx); });
    this.view = viewOf(localStorage.getItem("view") ?? "skills");
    // "session": the focused OmO session (all machines while none is focused); "all": every machine.
    this.scope = localStorage.getItem("scope") === "session" ? "session" : "all";
    this.folded = new Set();
    this.addingFor = null;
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
    this.skillFilter = "all";
    this.mcpFilter = "all";
    this.query = "";
    this.search = InputState.new({ placeholder: "Search skills, prompts, MCP…" });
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
        else if (command === "all" || command === "session") { this.scope = command; localStorage.setItem("scope", command); }
        else if (command === "add") {
          this.view = "mcp"; this.scope = "session"; localStorage.setItem("scope", "session");
          this.adding = true; this.addingFor = slotOf(this.pick(cx), ""); this.addError = null;
        }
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
        // The shown object stays, so a click drawn from it still finds its session.
        const same = this.cache.has(key) && JSON.stringify(this.cache.get(key)) === JSON.stringify(value);
        if (!same) { this.cache.set(key, value); cx.notify(); }
      });
    }
    return this.cache.get(key);
  }

  pick(cx) {
    if (!this.dir) return null;
    const { all, own, monitorTab } = panelFocus();
    const owners = () => (monitorTab ? monitorOwners(monitorTab, all, (address) => this.read(`dashboard/agents/${safe(address)}.json`, null, cx)) : []);
    for (const list of [() => own, owners]) for (const address of list()) {
      if (aiIn(address, all).ai === "claude") continue;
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

  claudeInventory(cx) {
    const hosts = hostList();
    for (const { name: on, layout } of hosts) {
      const h = this.claudeHosts.get(on) ?? { at: 0, reading: 0 };
      this.claudeHosts.set(on, h);
      if (layout !== "ready" || Date.now() - h.at < INVENTORY_MS || Date.now() - h.reading < LOAD_MS * 2) continue;
      h.reading = Date.now();
      cx.spawn(async (cx) => {
        try {
          const next = await runClaudeProbe(on, { pids: [], view: "inventory", previous: h.stamp });
          if (next.plugins) { h.data = next; h.stamp = next.stamp; }
          h.error = null;
        } catch (e) { h.error = e?.message ?? String(e); }
        h.at = Date.now();
        h.reading = 0;
        cx.notify();
      });
    }
    const sessions = hosts.map(({ name: on }) => ({ address: `claude@${on ?? "local"}`, on, id: "claude" }));
    const inv = inventoryOf(hosts, sessions, (on) => {
      const p = this.claudeHosts.get(on)?.data?.plugins;
      return p && { updatedAt: Date.now(), skills: p.skills.map((s) => ({ ...s, claude: true })), prompts: [], mcp: p.mcp };
    }, Date.now());
    for (const h of inv.hosts) {
      const { data, error } = this.claudeHosts.get(h.on) ?? {};
      if (h.layout === "ready") h.notice = data ? data.installed ? null : "Claude Code has not been used here." : error ? `Could not read Claude Code here: ${error}` : "Reading Claude Code…";
    }
    return inv;
  }

  async claudeAction(found, body, cx) {
    const { controls } = this, focus = found.claude;
    if (body.action === "skill" || body.action === "paste") { controls.insert(focus, body.action === "paste" ? body.text : `/${body.name} `, cx); return "In Claude's prompt, not sent (also on the clipboard)"; }
    if (body.action === "plugin") {
      await controls.cli(focus, found.cwd, ["plugin", body.on ? "enable" : "disable", body.id]);
      return "Saved. Run /reload-plugins in Claude or start it again to use the change.";
    }
    if (body.op === "add") {
      const { url, ...rest } = body.config;
      await controls.cli(focus, found.cwd, ["mcp", "add-json", "-s", "user", body.name, JSON.stringify(url ? { type: "http", url, ...rest } : { type: "stdio", ...rest })]);
      return `${body.name} added. It connects when Claude next starts.`;
    }
    if (body.op === "remove") {
      await controls.cli(focus, found.cwd, ["mcp", "remove", "-s", { User: "user", Project: "project", "This folder": "local" }[body.source], body.name]);
      return `${body.name} removed. This session keeps it until Claude starts again.`;
    }
    const said = await controls.command(focus, "/mcp", `${body.op} ${body.name}`, cx);
    if (!/^(Reconnected|Turned)/.test(said)) throw new Error(said);
    return said;
  }

  inventory(cx) {
    const read = (on, id) => this.read(`dashboard/plugins/${safe(id)}.json`, on, cx);
    return inventoryOf(hostList(), omoSessions(typeof terminals === "function" ? terminals() ?? [] : [], panes() ?? []), read, Date.now());
  }

  preview(skill, on, cx) {
    if (!skill.path) return skill.claude ? "This skill comes with Claude Code or your claude.ai account, so there is no file here to show." : "No SKILL.md path was published for this skill.";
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
  // Only the session that is still focused (the same terminal and the same OmO session) is asked.
  ask(found, key, body, labels, cx, done) {
    if (found?.claude) {
      this.controls.act(found.claude, slotOf(found, key), labels, cx, () => this.claudeAction(found, body, cx), done);
      return;
    }
    const now = this.pick(cx);
    if (!found?.plugins?.sessionId || now?.address !== found.address || now?.plugins?.sessionId !== found.plugins.sessionId) return;
    key = slotOf(found, key);
    this.outcomes.set(key, { state: "pending", text: labels.pending });
    cx.spawn(async (cx) => {
      let result, rid;
      try {
        rid = await request(this.dir, found.on, found.id, { ...body, sessionId: found.plugins.sessionId });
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
    const found = this.claudeFound ?? this.pick(cx);
    if (!found?.plugins) return;
    // A form opened for another session is closed, never sent to the one focused now.
    if (!this.adding || this.addingFor !== slotOf(found, "")) { this.adding = false; cx.notify(); return; }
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
    const focus = claudeFocus();
    const omo = focus?.focused ? null : this.pick(cx);
    const claude = focus && !omo ? this.claude.read(focus, cx) : null;
    const notice = claude && claudeNotice(focus, claude.data, claude.error);
    const loaded = claude && !notice ? claude.data.plugins : null;
    const found = loaded ? { claude: focus, cwd: claude.data.session.cwd, address: focus.address, on: focus.on, plugins: { sessionId: claude.data.session.sessionId, prompts: [], mcp: loaded.mcp,
      skills: loaded.skills.map((s) => ({ ...s, scope: s.source, claude: true })) } } : omo;
    const view = claude && (this.claudeScope !== "all" || this.claudeView === "skills" || this.claudeView === "mcp") ? this.claudeView : claude ? "skills" : this.view;
    const setScope = (id) => { claude ? this.claudeScope = id : this.scope = id; localStorage.setItem(claude ? "claudeScope" : "scope", id); };
    const show = (id) => { claude ? this.claudeView = id : this.view = id; localStorage.setItem(claude ? "claudeView" : "view", id); };
    this.claudeFound = loaded ? found : null;
    const inv = claude ? this.claudeScope === "all" ? this.claudeInventory(cx) : null : this.scope === "all" || !found ? this.inventory(cx) : null;
    const adding = this.adding && this.addingFor === slotOf(found, "");
    const card = v_flex().id("omo-plugins").size_full().min_h(0).rounded(10).overflow_hidden().bg(t.background).border_1().border_color(t.border).text_color(t.foreground).text_size(14);
    const p = inv ? null : found?.plugins;
    const counts = inv ? inv.counts : { skills: p?.skills?.length ?? 0, mcp: p?.mcp?.length ?? 0, prompts: p?.prompts?.length ?? 0 };
    const listed = { skills: counts.skills + counts.prompts, mcp: counts.mcp, plugins: loaded?.plugins.length ?? 0, agents: loaded?.agents.length ?? 0 };
    const mcpLook = (m) => {
      const status = String(m.status ?? "").toLowerCase();
      if (status === "disabled" || m.enabled === false) return { text: "disabled", color: t.dim, busy: false, state: "disabled" };
      if (status === "failed") return { text: "failed", color: t.ansi1, busy: false, state: "failed" };
      if (status === "connecting") return { text: "connecting", color: t.ansi3, busy: true, state: "connecting" };
      if (status === "connected") return { text: "connected", color: t.ansi2, busy: false, state: "connected" };
      if (status === "idle") return { text: "on demand", color: t.dim, busy: false, state: "idle" };
      if (!status) return { text: "unchecked", color: t.dim, busy: false, state: "unchecked" };
      return { text: m.status, color: t.dim, busy: false, state: status };
    };
    const invMcpStates = (e) => (e.statuses.length ? e.statuses : [""]).map((status) => mcpLook({ status }).state);
    const failedMcpCount = inv
      ? inv.hosts.reduce((n, h) => n + h.mcp.reduce((m, g) => m + g.items.filter((e) => invMcpStates(e).includes("failed")).length, 0), 0)
      : (p?.mcp ?? []).filter((m) => mcpLook(m).state === "failed").length;
    const activeMcpCount = inv
      ? inv.hosts.reduce((n, h) => n + h.mcp.reduce((m, g) => m + g.items.filter((e) => invMcpStates(e).some((st) => st === "connected" || st === "connecting")).length, 0), 0)
      : (p?.mcp ?? []).filter((m) => { const st = mcpLook(m).state; return st === "connected" || st === "connecting"; }).length;
    const offlineHosts = inv ? inv.hosts.filter((h) => h.layout === "unavailable").length : 0;
    const scopes = h_flex().id("plugins-scope").h(26).flex_none().rounded(7).border_1().border_color(t.border).overflow_hidden().text_size(12)
      .children([["session", "Session"], ["all", "All machines"]].map(([id, label]) => {
        const chosen = (id === "all") === Boolean(inv);
        const off = id === "session" && !found;
        return div().id(`scope-${id}`).px(8).h_full().flex().items_center().font_medium()
          .bg(chosen ? t.raised : t.background).text_color(chosen ? t.foreground : t.dim)
          .when(off, (el) => el.tooltip("Focus a pane running the agent to see its session"))
          .when(!off, (el) => el.cursor_pointer().hover((s) => s.text_color(t.foreground))
            .on_click((_e, cx) => { setScope(id); cx.notify(); }))
          .child(label);
      }));
    const failedJump = failedMcpCount > 0
      ? div().id("plugins-failed-jump").flex_none().px(7).h(22).flex().items_center().rounded(5).bg(t.ansi1 + "22").text_size(11.5).font_medium().text_color(t.ansi1).cursor_pointer()
        .on_click((_e, cx) => { show("mcp"); this.mcpFilter = "issues"; cx.notify(); })
        .child(`${failedMcpCount} failed`)
      : null;
    const header = h_flex().h(46).flex_none().px(12).gap(8).items_center().border_b(1).border_color(t.border)
      .child(div().text_size(15).font_semibold().child("Plugins"))
      .child(div().flex_1().min_w(0))
      .when(claude, (el) => el.child(div().flex_none().text_size(12).text_color(t.dim).child("Claude Code")))
      .child(scopes);
    if (notice && !inv) {
      return card.child(header).child(v_flex().p(14).gap(8)
        .child(div().text_size(13).text_color(t.accent).child(`${focus.address} · ${focus.status ?? "connected"}`))
        .child(div().text_size(12.5).text_color(t.dim).child(notice)));
    }
    if (!p && !inv) {
      const { address, report, job } = found;
      const todo = job?.todo;
      const message = job?.last || report.message;
      return card.child(header).child(v_flex().id("plugins-summary").flex_1().min_h(0).p(14).gap(8).overflow_y_scrollbar()
        .child(div().font_semibold().child(`Read-only · ${job?.title || address}`))
        .child(div().text_size(13).text_color(t.accent).child(`${job?.runner || address} · ${job?.state || report.status || "Status unavailable"}`))
        .when(Boolean(todo), el => el.child(div().text_size(13).child(`${todo.done}/${todo.total} tasks${todo.current ? ` · ${todo.current}` : ""}`)))
        .when(Boolean(message), el => el.child(div().text_size(13).text_color(t.muted).child(message)))
        .child(div().text_size(12.5).text_color(t.dim).child(report.ssh
          ? "SSH provides status only. The launcher cannot list remote skills or manage the remote session’s MCP servers."
          : found.on ? remoteNotice(address, "plugin snapshot")
          : "No plugin snapshot is available. Skills and MCP controls require an OmO session publishing its plugins through omo-mods.")));
    }
    const addToggle = h_flex().id("mcp-add-toggle").h(26).px(9).gap(4).flex_none().items_center().justify_center().rounded(7).cursor_pointer().text_size(12).font_medium()
      .bg(adding ? t.raised : t.accent).text_color(adding ? t.foreground : t.accent_foreground ?? t.background)
      .when(adding, (el) => el.border_1().border_color(t.border).hover((s) => s.bg(t.hover)))
      .tooltip(adding ? "Close the add form" : "Add MCP server")
      .on_click((_e, cx) => { this.adding = !adding; this.addingFor = slotOf(found, ""); this.addError = null; cx.notify(); })
      .child(svg(`mods/workspace-chrome/${adding ? "x" : "plus"}.svg`).size(12))
      .child(adding ? "Close" : "Add");
    const manageSessionBtn = div().id("mcp-manage-session").h(26).px(8).flex().flex_none().items_center().rounded(7).cursor_pointer().text_size(11.5).font_medium()
      .bg(t.raised).text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground))
      .tooltip("Switch to Session view to add, reconnect, or remove MCP servers")
      .on_click((_e, cx) => { setScope("session"); cx.notify(); })
      .child("Manage →");
    const tabs = h_flex().h(40).flex_none().px(12).gap(6).items_center().border_b(1).border_color(t.border)
      .children((claude && !inv ? CLAUDE_VIEWS : VIEWS).map(([id, label]) => h_flex().id(`view-${id}`).h(28).px(claude ? 7 : 10).gap(claude ? 4 : 6).items_center().rounded(7).cursor_pointer()
        .bg(view === id ? t.raised : t.background).text_size(claude ? 12.5 : 13).font_medium().text_color(view === id ? t.foreground : t.dim)
        .when(view === id, (el) => el.border_1().border_color(t.border))
        .hover((s) => s.text_color(t.foreground))
        .on_click((_e, cx) => { show(id); cx.notify(); })
        .child(label)
        .child(div().px(5).h(16).flex().items_center().rounded(4).bg(t.background).text_size(11).text_color(id === "mcp" && failedMcpCount > 0 ? t.ansi1 : t.dim).child(String(listed[id])))))
      .child(div().flex_1())
      .when(view === "skills" && Boolean(failedJump) && !claude, (el) => el.child(failedJump))
      .when(view === "skills" && !failedJump && Boolean(inv) && offlineHosts > 0, (el) => el.child(div().flex_none().text_size(11.5).text_color(t.ansi3).child(`${offlineHosts} offline`)))
      .when(view === "mcp" && Boolean(inv) && Boolean(found?.plugins), (el) => el.child(manageSessionBtn))
      .when(view === "mcp" && !inv, (el) => el.child(addToggle));
    const q = this.query.trim().toLowerCase();
    const match = (...texts) => !q || texts.some((x) => (x ?? "").toLowerCase().includes(q));
    const button = (id, label, onClick, look) => div().id(id).h(26).px(9).flex().flex_none().items_center().rounded(6).text_size(12).font_medium().cursor_pointer()
      .bg(look === "primary" ? t.accent : look === "danger" ? t.ansi1 : t.raised)
      .text_color(look === "primary" ? t.accent_foreground ?? t.background : look === "danger" ? t.background : t.foreground)
      .hover((s) => s.bg(look === "primary" ? t.accent : look === "danger" ? t.ansi1 : t.hover)).on_click(onClick).child(label);
    const miniBtn = (id, label, onClick, look) => div().id(id).h(22).px(7).flex().flex_none().items_center().rounded(5).text_size(11.5).font_medium().cursor_pointer()
      .bg(look === "primary" ? t.accent : t.raised)
      .text_color(look === "primary" ? t.accent_foreground ?? t.background : t.muted)
      .hover((s) => s.bg(look === "primary" ? t.accent : t.hover).text_color(look === "primary" ? t.accent_foreground ?? t.background : t.foreground))
      .on_click((e, cx) => { cx?.stop_propagation?.(); onClick(e, cx); }).child(label);
    const filterPill = (id, label, count, active, onClick, color) => h_flex().id(id).h(24).px(8).gap(4).items_center().rounded(6).cursor_pointer().text_size(11.5).font_medium()
      .bg(active ? (color ? color + "24" : t.raised) : t.background)
      .border_1().border_color(active ? (color ? color + "66" : t.border) : t.border)
      .text_color(active ? (color ?? t.foreground) : t.dim)
      .hover((st) => st.text_color(color ?? t.foreground))
      .on_click(onClick)
      .child(label)
      .when(count !== undefined, (el) => el.child(div().text_size(10.5).text_color(active ? (color ?? t.muted) : t.dim).child(String(count))));
    // The answer to the last request made from a place, if any: a spinner while the session works, then ✓ or ✗ with why.
    const outcome = (key) => {
      const o = found?.claude ? this.controls.note(found.claude, slotOf(found, key)) ?? this.outcomes.get(slotOf(found, key)) : this.outcomes.get(slotOf(found, key));
      if (!o) return null;
      const color = o.state === "bad" ? t.ansi1 : o.state === "ok" ? t.ansi2 : o.state === "queued" ? t.accent : t.dim;
      return h_flex().gap(6).items_start().text_size(12).text_color(color)
        .child(o.state === "pending" ? svg(SPINNER).size(12).mt(2).flex_none().text_color(color).spin(900) : div().flex_none().child(o.state === "ok" ? "✓" : o.state === "queued" ? "·" : "✗"))
        .child(div().flex_1().min_w(0).child(o.text));
    };
    const withOutcome = (el, key, pad) => { const o = outcome(key); return o ? el.child(pad ? pad(o) : o) : el; };
    const inputBox = (id, state, tall) => div().id(id).flex_1().min_w(0).h(tall ? 72 : 30).px(10).py(tall ? 6 : 0).flex().items_center().rounded(7).border_1().border_color(t.border).bg(t.background).cursor_text()
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .child((tall ? Textarea.new(state) : Input.new(state)).size_full().text_size(12.5).text_color(t.foreground));
    const formRow = (label, id, state, tall) => h_flex().gap(8).items_start()
      .child(div().w(62).flex_none().pt(6).text_size(12).text_color(t.dim).child(label))
      .child(inputBox(id, state, tall));

    const search = h_flex().id("plugin-search").mt(10).h(32).px(9).gap(7).items_center().rounded(8).border_1().border_color(t.border).bg(t.surface).cursor_text()
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .child(svg("mods/workspace-chrome/search.svg").size(13).flex_none().text_color(t.dim))
      .child(div().flex_1().min_w(0).h_full().flex().items_center().child(Input.new(this.search).h_full().w_full().text_size(12.5).text_color(t.foreground)))
      .when(Boolean(q), (el) => el.child(div().id("plugin-search-clear").size(20).flex().flex_none().items_center().justify_center().rounded(5).cursor_pointer()
        .hover((st) => st.bg(t.hover))
        .on_click((_e, cx) => { this.query = ""; this.search.set_value(""); cx.notify(); })
        .child(svg("mods/workspace-chrome/x.svg").size(11).text_color(t.dim))));
    if (inv) return card.child(header).child(tabs)
      .when(found && !found.plugins, el => el.child(div().px(12).py(6).text_size(12).text_color(t.dim)
        .child(`${found.address}: no plugin snapshot from omo-mods. Showing available machines.`)))
      .child(this.inventoryBody(inv, found, { view, t, mono, q, match, button, miniBtn, filterPill, withOutcome, mcpLook, invMcpStates, activeMcpCount, failedMcpCount, search }, cx));

    const skillName = (s) => s.name.replace(/^skill:/, "");
    const allEntries = [
      ...(p.skills ?? []).map((s) => ({ kind: "skill", key: `skill:${s.name}`, name: skillName(s), item: s })),
      ...(p.prompts ?? []).map((x) => ({ kind: "prompt", key: `prompt:${x.name}`, name: x.name, item: x })),
    ].sort((a, b) => a.name.localeCompare(b.name));
    const effectiveSkillFilter = counts.prompts > 0 ? this.skillFilter : "all";
    const entries = allEntries
      .filter((e) => effectiveSkillFilter === "all" || e.kind === effectiveSkillFilter)
      .filter((e) => match(e.item.name, e.item.description, e.item.scope));
    const skillFilterBar = counts.prompts > 0
      ? h_flex().mt(8).gap(5).items_center().flex_wrap()
        .child(filterPill("sf-all", "All", allEntries.length, effectiveSkillFilter === "all", (_e, cx) => { this.skillFilter = "all"; cx.notify(); }))
        .child(filterPill("sf-skill", "Skills", counts.skills, effectiveSkillFilter === "skill", (_e, cx) => { this.skillFilter = "skill"; cx.notify(); }))
        .child(filterPill("sf-prompt", "Prompts", counts.prompts, effectiveSkillFilter === "prompt", (_e, cx) => { this.skillFilter = "prompt"; cx.notify(); }, t.ansi5))
      : null;
    const skills = () => entries.map((e, i) => {
      const open = this.open === e.key;
      const prompt = e.kind === "prompt";
      const text = open && !prompt ? this.preview(e.item, found.on, cx) : null;
      const label = prompt ? `/${e.name}` : e.name;
      const labels = { pending: `Adding ${label} to the prompt…`, ok: `${label} added to the prompt (not sent)`, fail: `Could not add ${label}` };
      const body = prompt ? { action: "paste", text: `/${e.name} ` } : { action: "skill", name: e.name };
      const cardEl = v_flex().id(`skill-${i}`).mt(6).rounded(9).border_1().border_color(open ? t.accent + "66" : t.border).bg(open ? t.surface : t.background)
        .child(v_flex().id(`skill-head-${i}`).px(10).py(8).gap(3).cursor_pointer().rounded(9).hover((st) => st.bg(t.hover))
          .on_click((_e, cx) => { this.open = open ? null : e.key; cx.notify(); })
          .child(h_flex().gap(7).items_center()
            .child(svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`).size(11).flex_none().text_color(t.dim))
            .child(div().flex_1().min_w(0).text_size(13.5).font_semibold().font_family(mono).truncate().child(label))
            .when(prompt, (el) => el.child(div().flex_none().px(5).h(17).flex().items_center().rounded(4).bg(t.ansi5 + "22").text_size(10.5).text_color(t.ansi5).child("prompt")))
            .when(!open, (el) => el.child(miniBtn(`skill-use-${i}`, "Use", (_e, cx) => this.ask(found, e.key, body, labels, cx)).tooltip(prompt ? `Paste /${e.name} into the prompt (not sent)` : `Add ${e.name} to the prompt (not sent)`))))
          .when(Boolean(e.item.description) || Boolean(e.item.scope), (el) => el.child(h_flex().pl(18).gap(6).items_center()
            .when(Boolean(e.item.description), (el) => el.child(div().flex_1().min_w(0).text_size(12).text_color(t.muted).when(!open, (el) => el.truncate()).child(e.item.description)))
            .when(Boolean(e.item.scope) && !open, (el) => el.child(div().flex_none().px(5).h(16).flex().items_center().rounded(4).bg(t.raised).text_size(10.5).text_color(t.dim).child(e.item.scope))))));
      const withClosedOutcome = !open ? withOutcome(cardEl, e.key, (o) => o.px(10).pl(28).pb(8)) : cardEl;
      return withClosedOutcome
        .when(open, (el) => withOutcome(el
          .when(Boolean(e.item.path), (el) => el.child(div().px(10).pl(28).pb(4).font_family(mono).text_size(11).text_color(t.dim).truncate().child(shortPath(e.item.path))))
          .child(h_flex().px(10).pb(8).gap(6).items_center().flex_wrap()
            .child(button(`skill-add-${i}`, "Add to prompt", (_e, cx) => this.ask(found, e.key, body, labels, cx), "primary"))
            .when(Boolean(e.item.path), (el) => el.child(button(`skill-copy-${i}`, "Copy path", (_e, cx) => { cx.write_to_clipboard(e.item.path); this.outcomes.set(slotOf(found, e.key), { state: "ok", text: "Path copied" }); cx.notify(); })))
            .when(Boolean(e.item.scope), (el) => el.child(div().flex_none().px(6).h(18).flex().items_center().rounded(4).bg(t.raised).text_size(11).text_color(t.dim).child(e.item.scope)))),
          e.key, (o) => o.px(10).pb(8))
          .when(!prompt, (el) => el.child(div().id(`skill-preview-${i}`).mx(10).mb(10).p(10).max_h(360).rounded(7).bg(t.background).border_1().border_color(t.border).overflow_y_scrollbar()
            .child(text === null ? div().text_size(12).text_color(t.dim).child("Loading SKILL.md…")
              : TextView.markdown(`skill-md-${e.key}`, text.replace(/^---\n[\s\S]*?\n---\n/, "")).selectable(true).text_size(12.5)))));
    });

    const typeToggle = h_flex().id("mcp-add-type").h(26).flex_none().rounded(7).border_1().border_color(t.border).overflow_hidden().text_size(12)
      .children(["stdio", "http"].map((kind) => div().id(`mcp-add-type-${kind}`).px(9).h_full().flex().items_center().cursor_pointer().font_medium()
        .bg(this.addType === kind ? t.raised : t.background).text_color(this.addType === kind ? t.foreground : t.dim)
        .hover((st) => st.text_color(t.foreground))
        .on_click((_e, cx) => { this.addType = kind; this.addError = null; cx.notify(); })
        .child(kind)));
    const addForm = v_flex().id("mcp-add").mt(8).p(10).gap(7).rounded(9).border_1().border_color(t.accent + "66").bg(t.surface)
      .child(h_flex().gap(8).items_center()
        .child(div().flex_1().text_size(13.5).font_semibold().child("Add MCP server"))
        .child(typeToggle))
      .child(div().text_size(11.5).text_color(t.dim).child(this.addType === "stdio" ? "Runs a local command over stdio." : "Connects to a remote HTTP/SSE MCP endpoint."))
      .child(formRow("Name", "mcp-add-name", this.form.name))
      .when(this.addType === "stdio", (el) => el
        .child(formRow("Command", "mcp-add-command", this.form.command))
        .child(formRow("Args", "mcp-add-args", this.form.args))
        .child(formRow("Env", "mcp-add-env", this.form.env, true)))
      .when(this.addType === "http", (el) => el
        .child(formRow("URL", "mcp-add-url", this.form.url))
        .child(formRow("Headers", "mcp-add-headers", this.form.headers, true)))
      .when(Boolean(this.addError), (el) => el.child(div().pl(70).text_size(12).text_color(t.ansi1).child(this.addError)))
      .child(h_flex().pt(2).gap(6).items_center()
        .child(div().w(62).flex_none())
        .child(button("mcp-add-submit", "Add server", (_e, cx) => this.submitAdd(cx), "primary"))
        .child(button("mcp-add-cancel", "Cancel", (_e, cx) => { this.adding = false; this.addError = null; cx.notify(); })));
    const allMcp = (p.mcp ?? []).map((m, idx) => ({ m, idx, look: mcpLook(m) }));
    const filteredMcp = allMcp
      .filter(({ look }) => this.mcpFilter === "all"
        || (this.mcpFilter === "connected" && (look.state === "connected" || look.state === "connecting"))
        || (this.mcpFilter === "issues" && look.state === "failed"))
      .filter(({ m }) => match(m.name, m.target, m.source));
    const mcpFilterBar = allMcp.length > 0
      ? withOutcome(v_flex().mt(8).gap(6)
        .child(h_flex().gap(5).items_center().flex_wrap()
          .child(filterPill("mf-all", "All", allMcp.length, this.mcpFilter === "all", (_e, cx) => { this.mcpFilter = "all"; cx.notify(); }))
          .when(activeMcpCount > 0 || this.mcpFilter === "connected", (el) => el.child(filterPill("mf-connected", "Active", activeMcpCount, this.mcpFilter === "connected", (_e, cx) => { this.mcpFilter = "connected"; cx.notify(); }, t.ansi2)))
          .when(failedMcpCount > 0 || this.mcpFilter === "issues", (el) => el.child(filterPill("mf-issues", "Issues", failedMcpCount, this.mcpFilter === "issues", (_e, cx) => { this.mcpFilter = "issues"; cx.notify(); }, t.ansi1)))),
        "mcp-add")
      : (outcome("mcp-add") ? v_flex().mt(8).child(outcome("mcp-add")) : null);
    const mcpRows = () => filteredMcp.map(({ m, idx: i, look }) => {
      const key = `mcp:${m.name}`;
      const confirming = this.confirm === slotOf(found, key);
      const isFailed = look.state === "failed";
      const send = (op, labels, cx) => this.ask(found, key, { action: "mcp", op, name: m.name, source: m.source }, labels, cx);
      const off = look.state === "disabled";
      const sourceLabel = m.source === "engine" ? "OmO engine" : m.source ? shortPath(m.source) : "";
      return v_flex().id(`mcp-${i}`).mt(6).p(10).gap(6).rounded(9).border_1()
        .border_color(confirming || isFailed ? t.ansi1 + "66" : t.border)
        .bg(isFailed ? t.ansi1 + "0c" : t.surface)
        .child(h_flex().gap(7).items_center()
          .child(look.busy ? svg(SPINNER).size(12).flex_none().text_color(look.color).spin(900) : div().size(8).flex_none().rounded(4).bg(look.color))
          .child(div().flex_1().min_w(0).text_size(13.5).font_semibold().truncate().text_color(look.state === "disabled" ? t.muted : t.foreground).child(m.name))
          .child(div().flex_none().px(5).h(17).flex().items_center().rounded(4).bg(t.ansi4 + "22").text_size(10.5).text_color(t.ansi4).child(m.kind ?? "mcp"))
          .child(div().flex_none().px(6).h(17).flex().items_center().rounded(4).bg(look.color + "22").text_size(10.5).font_medium().text_color(look.color).child(look.text)))
        .when(Boolean(m.target), (el) => el.child(div().pl(15).text_size(12).font_family(mono).text_color(t.muted).truncate().child(m.target)))
        .when(Boolean(sourceLabel), (el) => el.child(div().pl(15).text_size(11).text_color(t.dim).truncate().child(sourceLabel)))
        .when(isFailed && Boolean(m.error), (el) => el.child(div().pl(15).text_size(12).text_color(t.ansi1).child(String(m.error))))
        .child(h_flex().pl(15).pt(2).gap(6).items_center().flex_wrap()
          .when(!confirming && claude, (el) => el.child(button(`mcp-switch-${i}`, off ? "Turn on" : "Turn off", (_e, cx) => send(off ? "enable" : "disable", { pending: "Asking Claude Code…", ok: "", fail: "Could not change it" }, cx))))
          .when(!confirming, (el) => el
            .child(button(`mcp-reconnect-${i}`, isFailed ? "Retry connect" : "Reconnect", (_e, cx) => send("reconnect", { pending: `Reconnecting ${m.name}…`, ok: `${m.name} reconnected`, fail: `Could not reconnect ${m.name}` }, cx), isFailed ? "primary" : undefined))
            .when(m.removable !== false, (el) => el.child(button(`mcp-remove-${i}`, "Remove", (_e, cx) => { this.confirm = slotOf(found, key); cx.notify(); }))))
          .when(confirming, (el) => el
            .child(div().text_size(12).text_color(t.ansi1).child("Remove?"))
            .child(button(`mcp-remove-yes-${i}`, "Remove", (_e, cx) => { this.confirm = null; send("remove", { pending: `Removing ${m.name}…`, ok: `${m.name} removed`, fail: `Could not remove ${m.name}` }, cx); }, "danger"))
            .child(button(`mcp-remove-no-${i}`, "Keep", (_e, cx) => { this.confirm = null; cx.notify(); }))))
        .when(Boolean(outcome(key)), (el) => el.child(outcome(key).pl(15)));
    });
    const mcp = () => [...(mcpFilterBar ? [mcpFilterBar] : []), ...(adding ? [addForm] : []), ...mcpRows()];

    const infoRow = (id, name, chips, text, on = true, action = null) => v_flex().id(id).mt(6).p(10).gap(4).rounded(9).border_1().border_color(t.border).bg(t.surface)
      .child(h_flex().gap(7).items_center()
        .child(div().flex_1().min_w(0).truncate().text_size(13.5).font_semibold().text_color(on ? t.foreground : t.muted).child(name))
        .children(chips.map(([label, color]) => div().flex_none().px(6).h(17).flex().items_center().rounded(4).bg(color + "22").text_size(10.5).text_color(color).child(label))))
      .when(Boolean(text), (el) => el.child(div().text_size(12).text_color(t.muted).child(text)))
      .when(Boolean(action), (el) => el.child(h_flex().pt(2).child(action)))
      .when(Boolean(outcome(id)), (el) => el.child(outcome(id)));
    const claudeRows = view === "plugins"
      ? (loaded?.plugins ?? []).filter((x) => match(x.name, x.source, x.description)).map((x) => infoRow(`plugin:${x.id}`, x.name,
        [...(x.version ? [[String(x.version).split("+")[0], t.dim]] : []), [x.enabled ? "on" : "off", x.enabled ? t.ansi2 : t.dim]], [x.description, x.source].filter(Boolean).join(" · "), x.enabled,
        button(`plugin-switch-${x.id}`, x.enabled ? "Turn off" : "Turn on", (_e, cx) => this.ask(found, `plugin:${x.id}`, { action: "plugin", id: x.id, on: !x.enabled }, { pending: "Saving…", ok: "", fail: "Could not change it" }, cx))))
      : view === "agents" ? (loaded?.agents ?? []).filter((x) => match(x.name, x.description)).map((x, i) => infoRow(`agent-type-${i}`, x.name, [], x.description)) : null;
    const list = claudeRows ?? (view === "mcp" ? mcp() : [...(skillFilterBar ? [skillFilterBar] : []), ...skills()]);
    const empty = claudeRows ? claudeRows.length === 0 : view === "mcp" ? filteredMcp.length === 0 && !adding : entries.length === 0;
    const emptyMessage = q
      ? `Nothing matches "${this.query.trim()}"`
      : claudeRows ? (view === "plugins" ? "No plugins installed" : "Claude lists its agent types after the first message")
      : view === "mcp"
        ? (allMcp.length === 0 ? "No MCP servers configured yet" : "No MCP servers match this filter")
        : (allEntries.length === 0 ? "Nothing here in this session" : "No items match this filter");
    const body = v_flex().id("plugins-body").flex_1().min_h(0).px(12).pb(16).overflow_y_scrollbar()
      .child(search)
      .children(list)
      .when(empty, (el) => el.child(div().pt(12).px(4).text_size(12.5).text_color(t.dim).child(emptyMessage)));
    return card.child(header).child(tabs).child(body);
  }

  // Every machine, then each source on it, each folding on a click. Skills open to their SKILL.md (read on their own
  // machine) and Copy path; Add to prompt shows only where the focused session lists that very skill itself.
  inventoryBody(inv, found, ui, cx) {
    const { t, mono, q, match, button, miniBtn, filterPill, withOutcome, mcpLook, invMcpStates, activeMcpCount, failedMcpCount, search } = ui;
    const view = ui.view;
    const toggle = (id) => (_e, cx) => { if (!this.folded.delete(id)) this.folded.add(id); cx.notify(); };
    const chevron = (open) => svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`).size(11).flex_none().text_color(t.dim);
    const chip = (text, color) => div().flex_none().px(5).h(17).flex().items_center().rounded(4).bg(color + "22").text_size(10.5).text_color(color).child(text);
    const effectiveSkillFilter = inv.counts.prompts > 0 ? this.skillFilter : "all";
    const invFilterBar = view === "mcp"
      ? (inv.counts.mcp > 0
        ? h_flex().mt(8).gap(5).items_center().flex_wrap()
          .child(filterPill("inv-mf-all", "All", inv.counts.mcp, this.mcpFilter === "all", (_e, cx) => { this.mcpFilter = "all"; cx.notify(); }))
          .when(activeMcpCount > 0 || this.mcpFilter === "connected", (el) => el.child(filterPill("inv-mf-connected", "Active", activeMcpCount, this.mcpFilter === "connected", (_e, cx) => { this.mcpFilter = "connected"; cx.notify(); }, t.ansi2)))
          .when(failedMcpCount > 0 || this.mcpFilter === "issues", (el) => el.child(filterPill("inv-mf-issues", "Issues", failedMcpCount, this.mcpFilter === "issues", (_e, cx) => { this.mcpFilter = "issues"; cx.notify(); }, t.ansi1)))
        : null)
      : (inv.counts.prompts > 0
        ? h_flex().mt(8).gap(5).items_center().flex_wrap()
          .child(filterPill("inv-sf-all", "All", inv.counts.skills + inv.counts.prompts, effectiveSkillFilter === "all", (_e, cx) => { this.skillFilter = "all"; cx.notify(); }))
          .child(filterPill("inv-sf-skill", "Skills", inv.counts.skills, effectiveSkillFilter === "skill", (_e, cx) => { this.skillFilter = "skill"; cx.notify(); }))
          .child(filterPill("inv-sf-prompt", "Prompts", inv.counts.prompts, effectiveSkillFilter === "prompt", (_e, cx) => { this.skillFilter = "prompt"; cx.notify(); }, t.ansi5))
        : null);
    const matchesInvFilter = (e) => {
      if (view === "mcp") {
        if (this.mcpFilter === "all") return true;
        const states = invMcpStates(e);
        if (this.mcpFilter === "connected") return states.some((st) => st === "connected" || st === "connecting");
        if (this.mcpFilter === "issues") return states.includes("failed");
        return true;
      }
      return effectiveSkillFilter === "all" || e.kind === effectiveSkillFilter;
    };

    const skillRow = (h, e, n) => {
      const key = `inv|${h.on ?? ""}|${e.key}`;
      const open = this.open === key;
      const prompt = e.kind === "prompt";
      const label = prompt ? `/${e.name}` : e.name;
      const target = found?.plugins && (found.on ?? null) === h.on && lists(found.plugins, e) ? found : null;
      const text = open && !prompt ? this.preview(e.item, h.on, cx) : null;
      const body = prompt ? { action: "paste", text: `/${e.name} ` } : { action: "skill", name: e.name };
      const labels = { pending: `Adding ${label} to ${found?.address}'s prompt…`, ok: `${label} added to ${found?.address}'s prompt (not sent)`, fail: `Could not add ${label}` };
      const cardEl = v_flex().id(`inv-skill-${n}`).mt(5).rounded(9).border_1().border_color(open ? t.accent + "66" : t.border).bg(open ? t.surface : t.background)
        .child(v_flex().id(`inv-skill-head-${n}`).px(10).py(8).gap(3).cursor_pointer().rounded(9).hover((st) => st.bg(t.hover))
          .on_click((_e, cx) => { this.open = open ? null : key; cx.notify(); })
          .child(h_flex().gap(6).items_center()
            .child(chevron(open))
            .child(div().flex_1().min_w(0).text_size(13.5).font_semibold().font_family(mono).truncate().child(label))
            .when(prompt, (el) => el.child(chip("prompt", t.ansi5)))
            .when(!open && Boolean(target), (el) => el.child(miniBtn(`inv-skill-use-${n}`, "Use", (_e, cx) => this.ask(target, key, body, labels, cx)).tooltip(prompt ? `Paste /${e.name} into ${found?.address}'s prompt (not sent)` : `Add ${e.name} to ${found?.address}'s prompt (not sent)`)))
            .child(div().flex_none().text_size(11).text_color(t.dim).child(`${e.sessions.length}s`)))
          .when(Boolean(e.item.description), (el) => el.child(div().pl(17).text_size(12).text_color(t.muted).when(!open, (el) => el.truncate()).child(e.item.description))));
      const withClosedOutcome = !open ? withOutcome(cardEl, key, (o) => o.px(10).pl(27).pb(8)) : cardEl;
      return withClosedOutcome
        .when(open, (el) => withOutcome(el
          .child(h_flex().px(10).pb(8).gap(6).items_center().flex_wrap()
            .when(Boolean(target), (el) => el.child(button(`inv-skill-add-${n}`, "Add to prompt", (_e, cx) => this.ask(target, key, body, labels, cx), "primary")))
            .when(Boolean(e.item.path), (el) => el.child(button(`inv-skill-copy-${n}`, "Copy path", (_e, cx) => { cx.write_to_clipboard(e.item.path); this.outcomes.set(slotOf(found, key), { state: "ok", text: "Path copied" }); cx.notify(); })))
            .when(!target, (el) => el.child(div().flex_1().min_w(0).text_size(11.5).text_color(t.dim)
              .child(`To add ${label} to a prompt, focus an OmO session on ${h.on ?? "this computer"} that lists it.`)))),
          key, (o) => o.px(10).pb(8))
          .when(!prompt, (el) => el.child(div().id(`inv-skill-preview-${n}`).mx(10).mb(10).p(10).max_h(360).rounded(7).bg(t.background).border_1().border_color(t.border).overflow_y_scrollbar()
            .child(text === null ? div().text_size(12).text_color(t.dim).child("Loading SKILL.md…")
              : TextView.markdown(`inv-md-${key}`, text.replace(/^---\n[\s\S]*?\n---\n/, "")).selectable(true).text_size(12.5)))));
    };

    // Read-only: a server's state differs per session, so each state seen is listed; changes go through Session.
    const mcpRow = (h, e, n) => {
      const looks = (e.statuses.length ? e.statuses : [""]).map((status) => mcpLook({ status }));
      const statuses = [...new Set(looks.map((l) => l.text))].join(" · ");
      const hasFail = looks.some((l) => l.state === "failed");
      const color = hasFail ? t.ansi1 : looks[0].color;
      return v_flex().id(`inv-mcp-${n}`).mt(5).p(10).gap(4).rounded(9).border_1().border_color(hasFail ? t.ansi1 + "55" : t.border).bg(hasFail ? t.ansi1 + "0c" : t.surface)
        .child(h_flex().gap(6).items_center()
          .child(div().size(8).flex_none().rounded(4).bg(color))
          .child(div().flex_1().min_w(0).text_size(13.5).font_semibold().truncate().child(e.name))
          .child(chip(e.item.kind ?? "mcp", t.ansi4))
          .child(div().flex_none().text_size(11).text_color(t.dim).child(`${e.sessions.length}s`)))
        .child(h_flex().pl(14).gap(6).items_center()
          .child(div().flex_none().text_size(11.5).text_color(color).child(statuses))
          .when(Boolean(e.item.target), (el) => el.child(div().flex_1().min_w(0).text_size(11.5).font_family(mono).text_color(t.muted).truncate().child(e.item.target))));
    };

    const filtering = Boolean(q) || (view === "mcp" ? this.mcpFilter !== "all" : effectiveSkillFilter !== "all");
    const sections = inv.hosts.map((h, hi) => {
      const hostKey = `host|${h.on ?? ""}`;
      const shown = !this.folded.has(hostKey);
      const groups = (view === "mcp" ? h.mcp : h.skills)
        .map((g) => ({ ...g, items: g.items.filter((e) => matchesInvFilter(e) && match(e.name, e.item.description, e.item.target, g.label)) }))
        .filter((g) => g.items.length);
      const dotColor = h.layout === "unavailable" ? t.ansi1 : h.layout === "loading" ? t.ansi3 : h.published > 0 ? t.ansi2 : t.dim;
      const state = h.layout === "unavailable" ? "offline" : h.layout === "loading" ? "connecting"
        : `${h.published}/${h.sessions} published`;
      return v_flex().id(`inv-host-${hi}`).mt(10)
        .child(h_flex().id(`inv-host-head-${hi}`).h(28).gap(6).items_center().cursor_pointer().on_click(toggle(hostKey))
          .child(chevron(shown))
          .child(div().size(7).flex_none().rounded(4).bg(dotColor))
          .child(div().min_w(0).truncate().text_size(13.5).font_semibold().child(h.on ?? "This computer"))
          .child(div().flex_1())
          .child(div().flex_none().text_size(11.5).text_color(h.layout === "ready" ? t.dim : t.ansi3).child(state)))
        .when(shown && Boolean(h.notice), (el) => el.child(div().pl(18).pt(2).text_size(12).text_color(t.dim).child(h.notice)))
        .when(shown && !h.notice && !groups.length, (el) => el.child(div().pl(18).pt(2).text_size(12).text_color(t.dim)
          .child(filtering ? "Nothing matches" : view === "mcp" ? "No MCP servers published" : "No skills or prompts published")))
        .when(shown, (el) => el.children(groups.map((g, gi) => {
          const id = `group|${h.on ?? ""}|${view}|${g.label}`;
          const open = !this.folded.has(id);
          return v_flex().id(`inv-group-${hi}-${gi}`).mt(5).pl(14)
            .child(h_flex().id(`inv-group-head-${hi}-${gi}`).h(22).gap(6).items_center().cursor_pointer().on_click(toggle(id))
              .child(chevron(open))
              .child(div().flex_1().min_w(0).truncate().text_size(11.5).font_family(mono).text_color(t.muted).child(g.label))
              .child(div().flex_none().text_size(11).text_color(t.dim).child(String(g.items.length))))
            .when(open, (el) => el.children(g.items.map((e, i) => (view === "mcp" ? mcpRow : skillRow)(h, e, `${hi}-${gi}-${i}`))));
        })));
    });
    return v_flex().id("plugins-body").flex_1().min_h(0).px(12).pb(16).overflow_y_scrollbar()
      .child(search)
      .when(Boolean(invFilterBar), (el) => el.child(invFilterBar))
      .when(!found, (el) => el.child(div().pt(8).text_size(12).text_color(t.dim)
        .child("No OmO session in this tab: showing what every machine's OmO sessions publish. Focus one to change its skills or MCP servers.")))
      .children(sections);
  }
}
