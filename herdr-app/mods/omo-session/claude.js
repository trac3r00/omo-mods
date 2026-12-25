// Claude Code keeps <config>/sessions/<pid>.json with its session id for as long as it runs. slop-ok: undocumented format of a program we cannot change
import { exec, layout, terminals, window } from "herdr";
import { panelFocus } from "./remote.js";

const CLAUDE_EVERY_MS = 3000;
const CLAUDE_LOAD_MS = 15_000;

/** @param {string} address @param {import("herdr").PaneInfo[]} all */
export function aiIn(address, all) {
  const term = typeof terminals === "function" ? terminals()?.find((t) => t.address === address) : null;
  const pane = all.find((p) => p.terminal === address);
  const app = term?.report?.app ?? pane?.app;
  const key = pane?.program?.key ?? term?.program?.key;
  const argv = term?.foreground?.argv?.length ? term.foreground.argv : term?.argv;
  const program = Array.isArray(argv) ? String(argv[0] ?? "").split(/[\\/]/).pop().replace(/\.exe$/i, "") : "";
  if (app === "omo" || (!app && key === "omo")) return { ai: "omo", term, pane };
  const claude = /^claude(-code)?$/.test(app ?? "") || key === "claude" || program === "claude";
  if (program === "ssh") return { ai: claude ? "claude" : "ssh", ssh: true, term, pane };
  return { ai: claude ? "claude" : null, term, pane };
}

/**
 * The Claude Code terminal the panels should show: the focused one, else one beside it in a tab without OmO.
 * @param {string | null} pin
 */
export function claudeFocus(pin = null) {
  const { all, address: current, own } = panelFocus(pin);
  const rows = [...own].map((address) => ({ address, ...aiIn(address, all) }));
  const mine = rows.find((r) => r.address === current && r.ai === "claude");
  const row = mine ?? (rows.some((r) => r.ai === "omo" || r.ai === "ssh") ? null : rows.find((r) => r.ai === "claude"));
  if (!row) return null;
  const pids = [row.term?.foreground?.pid, row.term?.pid].filter((pid) => Number.isSafeInteger(pid) && pid > 0);
  return { address: row.address, on: row.address.includes("/") ? row.address.split("/")[0] : null, focused: Boolean(mine),
    ssh: Boolean(row.ssh), pids, status: row.pane?.status ?? null, cwd: row.pane?.cwd ?? null, program: row.pane?.program ?? null };
}

/** @param {string} id */
export function panelShown(id) {
  if (window()?.visible === false) return false;
  const find = (node, name) => (node?.id === name ? node : (node?.children ?? []).reduce((hit, child) => hit ?? find(child, name), null));
  const root = layout(), panel = find(root, "panel");
  return Boolean(panel && !panel.hidden && find(root, "panel-body")?.active === id);
}

// MCP arguments, headers, variables and URL paths can hold secrets: only a program or host name may leave. slop-ok: security constraint
export const claudeProbe = String.raw`
const fs = require("node:fs"), path = require("node:path"), os = require("node:os");
const { pids, view, previous } = JSON.parse(process.argv[1]);
const home = os.homedir(), root = process.env.CLAUDE_CONFIG_DIR || path.join(home, ".claude");
const json = file => { try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return null; } };
const list = dir => { try { return fs.readdirSync(dir, { withFileTypes: true }); } catch { return []; } };
const stat = file => { try { return fs.statSync(file); } catch { return null; } };
const short = (text, max) => { const s = String(text ?? "").replace(/\s+/g, " ").trim(); return s.length > max ? s.slice(0, max - 1) + "…" : s; };
const mark = file => { const s = stat(file); return s ? s.size + ":" + s.mtimeMs : "-"; };
const MAX_READ = 64 * 1024 * 1024;
function rows(file) {
  let fd;
  try {
    fd = fs.openSync(file, "r");
    const size = fs.fstatSync(fd).size, from = Math.max(0, size - MAX_READ), buffer = Buffer.alloc(size - from);
    const read = fs.readSync(fd, buffer, 0, buffer.length, from);
    const lines = buffer.toString("utf8", 0, read).split("\n");
    if (from) lines.shift();
    return lines.flatMap(line => { try { return line ? [JSON.parse(line)] : []; } catch { return []; } });
  } catch { return []; }
  finally { if (fd !== undefined) fs.closeSync(fd); }
}
const parts = row => Array.isArray(row.message?.content) ? row.message.content.filter(Boolean) : [];
const time = row => Date.parse(row.timestamp) || 0;
const tokensIn = u => (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0);

function usage(all) {
  const requests = new Map();
  let context = null, model, effort;
  for (const row of all) {
    if (row.type === "system" && row.subtype === "compact_boundary") context = null;
    if (row.type !== "assistant" || !row.message?.usage || row.message.model === "<synthetic>") continue;
    requests.set(row.message.id, row.message.usage);
    context = tokensIn(row.message.usage) + (row.message.usage.output_tokens || 0);
    model = row.message.model;
    effort = row.effort ?? effort;
  }
  const totals = { requests: requests.size, input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  let last;
  for (const u of requests.values()) {
    totals.input += u.input_tokens || 0; totals.output += u.output_tokens || 0;
    totals.cacheRead += u.cache_read_input_tokens || 0; totals.cacheWrite += u.cache_creation_input_tokens || 0;
    last = u;
  }
  if (last && tokensIn(last) > 0) totals.latestCacheHitRate = (last.cache_read_input_tokens || 0) / tokensIn(last) * 100;
  return { totals, context, model, effort };
}

const known = new Map();
function catalog(model) {
  if (!model) return {};
  if (known.has(model)) return known.get(model);
  let best;
  const dir = path.join(root, "cache", "model-catalog");
  for (const f of list(dir)) {
    if (!f.name.endsWith("-cc.json")) continue;
    const doc = json(path.join(dir, f.name));
    const hit = doc?.catalog?.config?.models?.find?.(m => m?.id === model);
    if (hit && (!best || doc.fetchedAt > best.at)) best = { at: doc.fetchedAt, hit };
  }
  const window = best?.hit.runtime?.max_input_tokens;
  known.set(model, { name: best?.hit.name, window: window > 0 ? window : undefined });
  return known.get(model);
}

function branch(cwd) {
  for (let dir = cwd; ; dir = path.dirname(dir)) {
    const dot = path.join(dir, ".git"), s = stat(dot);
    if (s) {
      let git = dot;
      if (s.isFile()) git = path.resolve(dir, /^gitdir: (.+)$/m.exec(fs.readFileSync(dot, "utf8"))?.[1] ?? "");
      try { return /^ref: refs\/heads\/(.+)$/m.exec(fs.readFileSync(path.join(git, "HEAD"), "utf8"))?.[1] ?? null; } catch { return null; }
    }
    if (path.dirname(dir) === dir) return null;
  }
}

function hudOf(session, file, all) {
  let title, custom, mode, cost, costFresh = false, lastAt = 0;
  for (const row of all) {
    if (row.type === "ai-title" && row.aiTitle) title = row.aiTitle;
    if (row.type === "custom-title" && row.customTitle) custom = row.customTitle;
    if (row.type === "permission-mode") mode = row.permissionMode;
    if (row.type === "cost-state" && typeof row.totalCostUSD === "number") { cost = row.totalCostUSD; costFresh = true; }
    if (row.type === "assistant") costFresh = false;
    if (row.type === "assistant" || row.type === "user") lastAt = Math.max(lastAt, time(row));
  }
  const used = usage(all.filter(row => !row.isSidechain));
  const about = catalog(used.model);
  const tasks = list(path.join(root, "tasks", session.sessionId)).filter(f => /^\d+\.json$/.test(f.name))
    .sort((a, b) => parseInt(a.name) - parseInt(b.name)).map(f => json(path.join(root, "tasks", session.sessionId, f.name)))
    .filter(task => task?.subject && task.status !== "deleted")
    .map(task => ({ content: short(task.status === "in_progress" && task.activeForm || task.subject, 300), status: task.status }));
  const settings = json(path.join(root, "settings.json"));
  return { title: short(custom ?? title ?? session.name, 200), sessionFile: file, mode, cost, costFresh, lastAt: lastAt || null, tasks,
    model: used.model ?? null, modelName: about.name ?? used.model ?? null, configured: used.model ? null : settings?.model ?? null, effort: used.effort ?? null,
    context: used.context === null ? null : { tokens: used.context, window: about.window ?? null }, totals: used.totals, branch: branch(session.cwd), host: os.hostname() };
}

function workOf(session, file, all) {
  const calls = new Map(), ended = new Map(), jobs = [];
  const note = (text, at) => {
    for (const block of String(text).match(/<task-notification>[\s\S]*?<\/task-notification>/g) ?? []) {
      const tag = name => new RegExp("<" + name + ">([\\s\\S]*?)</" + name + ">").exec(block)?.[1];
      const id = tag("task-id"), status = tag("status");
      if (id && status) ended.set(id, { status, at, summary: short(tag("summary"), 200) });
    }
  };
  for (const row of all) {
    const at = time(row);
    if (row.type === "queue-operation" && row.operation === "enqueue") note(row.content, at);
    if (typeof row.message?.content === "string" && row.type === "user") note(row.message.content, at);
    for (const part of parts(row)) {
      if (part.type === "tool_use") calls.set(part.id, { name: part.name, input: part.input ?? {}, at });
      if (part.type !== "tool_result" || !row.toolUseResult) continue;
      const call = calls.get(part.tool_use_id), result = row.toolUseResult;
      if (!call) continue;
      if (call.name === "TaskStop" && result.task_id) ended.set(result.task_id, { status: "stopped", at });
      const id = result.backgroundTaskId ?? (call.name === "Monitor" ? result.taskId : undefined);
      if (id) jobs.push({ id, kind: call.name === "Monitor" ? "monitor" : "command", description: short(call.input.description || call.input.command, 200), startedAt: call.at });
      if (call.name === "Agent" || call.name === "Task") call.result = part.is_error ? "failed" : result.isAsync || result.status === "async_launched" ? null : "done";
    }
  }
  const unfinished = startedAt => startedAt && startedAt < session.startedAt ? "interrupted" : "running";
  const stateOf = end => /complete|success/.test(end.status) ? "done" : /fail|error/.test(end.status) ? "failed" : "cancelled";
  for (const job of jobs) {
    const end = ended.get(job.id);
    job.state = end ? stateOf(end) : unfinished(job.startedAt);
    if (end) { job.endedAt = end.at; job.summary = end.summary; }
  }
  const agents = [];
  const scan = (dir, depth) => {
    for (const f of list(dir)) {
      if (f.isDirectory() && depth < 4) { scan(path.join(dir, f.name), depth + 1); continue; }
      const id = /^agent-(.+)\.jsonl$/.exec(f.name)?.[1];
      if (!id) continue;
      const own = rows(path.join(dir, f.name)), meta = json(path.join(dir, "agent-" + id + ".meta.json")) ?? {};
      const call = calls.get(meta.toolUseId), end = ended.get(id), used = usage(own), timed = own.filter(row => time(row));
      const startedAt = timed.length ? time(timed[0]) : call?.at ?? null;
      const state = end ? stateOf(end) : call?.result ?? (meta.finished ? "done" : unfinished(startedAt));
      let activity;
      for (const row of own) if (row.type === "assistant") for (const part of parts(row)) {
        if (part.type === "text" && part.text.trim()) activity = short(part.text, 240);
        if (part.type === "tool_use") activity = short(part.name + " · " + (part.input?.description ?? part.input?.file_path ?? part.input?.command ?? part.input?.pattern ?? ""), 240).replace(/ ·$/, "");
      }
      const totals = used.totals;
      agents.push({ id, name: short(meta.description ?? call?.input.description ?? id, 200), agent: meta.agentType ?? null, model: catalog(used.model ?? meta.model).name ?? used.model ?? meta.model ?? null,
        state, depth: Math.max(0, (meta.spawnDepth ?? 1) - 1), startedAt, endedAt: state === "running" ? null : end?.at ?? (timed.length ? time(timed.at(-1)) : null),
        tokens: totals.input + totals.output + totals.cacheRead + totals.cacheWrite, activity: activity ?? null, file: path.join(dir, f.name) });
    }
  };
  scan(file.replace(/\.jsonl$/, "") + "/subagents", 0);
  return { agents: agents.sort((a, b) => (b.startedAt ?? 0) - (a.startedAt ?? 0)), jobs: jobs.reverse() };
}

const hostOf = server => {
  if (server?.url) { try { return new URL(server.url).host; } catch { return "remote"; } }
  return server?.command ? path.basename(String(server.command).split(/\s/)[0]) : null;
};
function pluginsOf(session, all) {
  const config = json(process.env.CLAUDE_CONFIG_DIR ? path.join(root, ".claude.json") : path.join(home, ".claude.json")) ?? {};
  const project = config.projects?.[session.cwd] ?? {}, local = path.join(session.cwd, ".claude");
  const enabled = Object.assign({}, ...[path.join(root, "settings.json"), path.join(local, "settings.json"), path.join(local, "settings.local.json")].map(f => json(f)?.enabledPlugins ?? {}));
  const skills = new Map(), servers = new Map(), plugins = [];
  const addSkills = (dir, source, prefix) => {
    const found = [...list(path.join(dir, "commands")).filter(f => f.name.endsWith(".md")).map(f => [f.name.slice(0, -3), path.join(dir, "commands", f.name)]),
      ...list(path.join(dir, "skills")).map(f => [f.name, path.join(dir, "skills", f.name, "SKILL.md")])];
    for (const [name, file] of found) {
      let text; try { text = fs.readFileSync(file, "utf8").slice(0, 8000); } catch { continue; }
      const front = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1] ?? "";
      const line = /^description:[ \t]*(.*(?:\r?\n[ \t]+.*)*)/m.exec(front)?.[1] ?? "";
      skills.set(prefix + name, { name: prefix + name, path: file, source, description: short(line.replace(/^[>|][+-]?\s/, "").replace(/^(["'])([\s\S]*)\1$/, "$2"), 400) });
    }
  };
  const addServers = (map, source, prefix = "") => {
    for (const [name, server] of Object.entries(map ?? {})) servers.set(prefix + name, { name: prefix + name, kind: server?.type ?? (server?.url ? "http" : "stdio"), target: hostOf(server), source });
  };
  const addPlugin = (dir, name, source, version, on) => {
    const manifest = json(path.join(dir, ".claude-plugin", "plugin.json")) ?? {};
    plugins.push({ name, source, version: version ?? manifest.version ?? null, enabled: on, description: short(manifest.description, 300) });
    if (!on) return;
    addSkills(dir, "Plugin · " + name, name + ":");
    const own = typeof manifest.mcpServers === "string" ? json(path.resolve(dir, manifest.mcpServers)) : { mcpServers: manifest.mcpServers };
    const bundled = json(path.join(dir, ".mcp.json"));
    addServers({ ...(bundled?.mcpServers ?? bundled), ...(own?.mcpServers ?? {}) }, "Plugin · " + name, "plugin:" + name + ":");
  };
  addSkills(root, "User", "");
  addSkills(local, "Project", "");
  for (const f of list(path.join(root, "skills"))) {
    const dir = path.join(root, "skills", f.name), manifest = json(path.join(dir, ".claude-plugin", "plugin.json"));
    if (manifest) addPlugin(dir, manifest.name ?? f.name, "skills folder", manifest.version, enabled[(manifest.name ?? f.name) + "@skills-dir"] !== false);
  }
  for (const [id, installs] of Object.entries(json(path.join(root, "plugins", "installed_plugins.json"))?.plugins ?? {})) {
    const install = Array.isArray(installs) && (installs.find(i => i?.projectPath === session.cwd) ?? installs.find(i => i?.scope === "user"));
    if (install?.installPath) addPlugin(install.installPath, id.split("@")[0], id.split("@")[1] ?? "plugin", install.version, enabled[id] === true);
  }
  addServers(config.mcpServers, "User");
  addServers(json(path.join(session.cwd, ".mcp.json"))?.mcpServers, "Project");
  addServers(project.mcpServers, "This folder");

  const listed = new Map(), state = new Map(), tools = new Set(), agents = new Map();
  let reported = false;
  for (const { attachment: a } of all) {
    if (a?.type === "skill_listing") {
      if (a.isInitial) listed.clear();
      const about = new Map([...String(a.content ?? "").matchAll(/^- (.+?): (.*)$/gm)].map(m => [m[1], m[2]]));
      for (const name of a.names ?? []) listed.set(name, about.get(name));
    }
    if (a?.type === "agent_listing_delta") {
      for (const name of a.removedTypes ?? []) agents.delete(name);
      for (const [i, name] of (a.addedTypes ?? []).entries()) agents.set(name, short(String(a.addedLines?.[i] ?? "").replace(/^- .+?: /, ""), 300));
    }
    if (a?.type === "mcp_instructions_delta") {
      reported = true;
      for (const name of a.removedNames ?? []) state.delete(name);
      for (const name of a.addedNames ?? []) state.set(name, { status: "connected" });
    }
    if (a?.type === "deferred_tools_delta") {
      reported = true;
      for (const name of a.removedNames ?? []) tools.delete(name);
      for (const name of [...(a.addedNames ?? []), ...(a.readdedNames ?? []), ...(a.surfacedNames ?? [])]) tools.add(name);
      for (const name of a.pendingMcpServers ?? []) state.set(typeof name === "string" ? name : name?.name, { status: "connecting" });
      for (const s of a.failedMcpServers ?? []) if (s?.name) state.set(s.name, { status: "failed", error: short(s.error ?? s.errorCode, 240) });
    }
  }
  const key = name => "mcp__" + String(name).replace(/[^a-zA-Z0-9_-]/g, "_") + "__";
  for (const name of state.keys()) if (name && !servers.has(name)) servers.set(name, { name, kind: "mcp", target: null, source: /^claude\.ai /.test(name) ? "claude.ai connector" : name.startsWith("plugin:") ? "Plugin · " + name.split(":")[1] : "Claude Code" });
  const off = new Set([...(project.disabledMcpServers ?? []), ...(project.disabledMcpjsonServers ?? [])]);
  const mcp = [...servers.values()].map(server => {
    const has = [...tools].some(tool => tool.startsWith(key(server.name)));
    const now = off.has(server.name) ? { status: "disabled" } : has ? { status: "connected" } : state.get(server.name) ?? { status: reported ? "idle" : "" };
    return { ...server, ...now };
  });
  const shown = listed.size ? [...listed].map(([name, about]) => ({ name, source: name.includes(":") ? "Plugin · " + name.split(":")[0] : "Claude Code", path: null, ...skills.get(name), description: short(skills.get(name)?.description || about, 400) })) : [...skills.values()];
  const byName = (a, b) => a.name.localeCompare(b.name);
  return { live: listed.size > 0, skills: shown.sort(byName), mcp: mcp.sort(byName), plugins: plugins.sort((a, b) => b.enabled - a.enabled || byName(a, b)),
    agents: [...agents].map(([name, description]) => ({ name, description })).sort(byName) };
}

function probe() {
  const session = pids.map(pid => json(path.join(root, "sessions", pid + ".json"))).find(s => typeof s?.sessionId === "string" && /^[\w-]+$/.test(s.sessionId) && typeof s.cwd === "string");
  if (!session) return { session: null };
  const name = session.sessionId + ".jsonl", projects = path.join(root, "projects");
  let file = path.join(projects, session.cwd.replace(/[^a-zA-Z0-9]/g, "-"), name);
  if (!stat(file)) file = list(projects).map(d => path.join(projects, d.name, name)).find(stat) ?? file;
  const deep = dir => list(dir).map(f => f.isDirectory() ? deep(path.join(dir, f.name)) : f.name + mark(path.join(dir, f.name))).join();
  const watched = view === "hud" ? [deep(path.join(root, "tasks", session.sessionId)), branch(session.cwd)]
    : view === "agents" ? [deep(file.replace(/\.jsonl$/, "") + "/subagents")]
    : [path.join(root, "settings.json"), path.join(root, "plugins", "installed_plugins.json"), path.join(root, "skills"), path.join(session.cwd, ".mcp.json"), path.join(session.cwd, ".claude", "skills")].map(mark);
  const stamp = require("node:crypto").createHash("sha1").update(JSON.stringify([view, session, mark(file), watched])).digest("hex");
  if (stamp === previous) return { stamp };
  const { sessionId, cwd, status, version, startedAt, statusUpdatedAt } = session;
  const all = rows(file), base = { stamp, session: { sessionId, cwd, status, version, startedAt, statusUpdatedAt, name: session.name } };
  if (view === "hud") return { ...base, hud: hudOf(session, file, all) };
  if (view === "agents") return { ...base, work: workOf(session, file, all.filter(row => !row.isSidechain)) };
  return { ...base, plugins: pluginsOf(session, all) };
}
process.stdout.write(JSON.stringify(probe()));`;

/** @param {string | null} on @param {object} input */
async function runClaudeProbe(on, input) {
  const text = JSON.stringify(input);
  const r = !on && window()?.platform === "windows"
    ? await exec("bun.exe", ["-e", claudeProbe, "--", text], { on, timeout: CLAUDE_LOAD_MS })
    : await exec("sh", ["-c", 'PATH="$HOME/.bun/bin:$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"; if command -v bun >/dev/null 2>&1; then exec bun -e "$1" -- "$2"; fi; exec node -e "$1" -- "$2"',
      "sh", claudeProbe, text], { on, timeout: CLAUDE_LOAD_MS });
  if (r.code !== 0) throw new Error(r.stderr.trim().split("\n").pop() || `reading Claude Code exited ${r.code}`);
  return JSON.parse(r.stdout);
}

export class ClaudeFeed {
  /** @param {"hud" | "agents" | "plugins"} view */
  constructor(view) { this.view = view; this.key = null; }

  read(focus, cx) {
    const key = `${focus.address}|${focus.pids.join()}`;
    if (this.key !== key) { this.key = key; this.data = undefined; this.error = null; this.at = 0; this.since = null; }
    const now = Date.now();
    if (!focus.ssh && now - this.at >= CLAUDE_EVERY_MS && !(this.since && now - this.since < CLAUDE_LOAD_MS)) {
      const since = this.since = now;
      const current = () => this.key === key && this.since === since;
      cx.spawn(async (cx) => {
        let next, error = null;
        try { next = await runClaudeProbe(focus.on, { pids: focus.pids, view: this.view, previous: this.data?.stamp }); }
        catch (e) { error = e?.message ?? String(e); }
        if (!current()) return;
        this.since = null;
        this.at = Date.now();
        const same = error === this.error && (error || (next.stamp && next.stamp === this.data?.stamp) || (next.session === null && this.data?.session === null));
        if (!error && next.session !== undefined) this.data = next;
        this.error = error;
        if (!same) cx.notify();
      });
    }
    return { data: this.data, error: this.error };
  }
}

export function claudeNotice(focus, data, error) {
  if (focus.ssh) return "Claude Code runs on another host over SSH, which only reports its status here.";
  if (error && !data?.session) return `Could not read Claude Code${focus.on ? ` on ${focus.on}` : ""}: ${error}`;
  if (data === undefined) return "Reading Claude Code…";
  if (!data.session) return "Claude Code has not opened a session yet. If it asks whether to trust this folder, answer it in the terminal.";
  return null;
}
