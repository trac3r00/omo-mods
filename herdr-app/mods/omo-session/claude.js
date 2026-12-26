// Claude Code keeps <config>/sessions/<pid>.json with its session id for as long as it runs. slop-ok: undocumented format of a program we cannot change
import { exec, focused, hc, layout, run, setShared, shared, terminals, window } from "herdr";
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
  const shell = /^-?(?:ba|z|da|k|fi)?sh$|^nu$|^pwsh$|^powershell$|^cmd$/.test(program) || Boolean(!program && pane?.program?.shell);
  const claude = !shell && (/^claude(-code)?$/.test(app ?? "") || key === "claude" || program === "claude");
  if (program === "ssh") return { ai: claude ? "claude" : "ssh", ssh: true, term, pane };
  return { ai: claude ? "claude" : null, shell, term, pane };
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
  if (!row) {
    const owner = pin || rows.length || typeof shared !== "function" ? null : shared("claude.monitors")?.[focused()?.tab ?? ""];
    return owner ? claudeFocus(owner) : null;
  }
  const pids = [row.term?.foreground?.pid, row.term?.pid].filter((pid) => Number.isSafeInteger(pid) && pid > 0);
  return { address: row.address, on: row.address.includes("/") ? row.address.split("/")[0] : null, focused: Boolean(mine),
    ssh: Boolean(row.ssh), pids, status: row.pane?.status ?? null, cwd: row.pane?.cwd ?? null, argv: (row.term?.foreground?.argv ?? row.term?.argv ?? []).map(String), program: row.pane?.program ?? null };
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
const { pids, view, previous, argv = [], agent } = JSON.parse(process.argv[1]);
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

const plain = text => String(text ?? "").replace(/\x1b\[[0-9;]*m/g, "").replace(/\x60/g, "").trim();
function commandsOf(all) {
  const out = [];
  let name = "", args = "";
  for (const row of all) {
    const text = row.type === "user" ? row.message?.content : row.type === "system" && row.subtype === "local_command" ? row.content : null;
    if (typeof text !== "string") continue;
    const called = /<command-name>([\s\S]*?)<\/command-name>/.exec(text)?.[1];
    if (called) { name = called.trim(); args = (/<command-args>([\s\S]*?)<\/command-args>/.exec(text)?.[1] ?? "").trim(); }
    const said = /<local-command-stdout>([\s\S]*?)<\/local-command-stdout>/.exec(text)?.[1];
    if (said !== undefined) out.push({ name, args, out: plain(said), at: time(row) });
  }
  return out;
}

function models() {
  let best;
  const dir = path.join(root, "cache", "model-catalog");
  for (const f of list(dir)) {
    const doc = f.name.endsWith("-cc.json") ? json(path.join(dir, f.name)) : null;
    if (Array.isArray(doc?.catalog?.config?.models) && (!best || doc.fetchedAt > best.fetchedAt)) best = doc;
  }
  return (best?.catalog.config.models ?? []).filter(m => m?.id).map(m => ({ id: m.id, name: m.name ?? m.id, family: m.short_name ?? "", contextWindow: m.runtime?.max_input_tokens,
    levels: (m.thinking?.effort_options ?? []).map(e => e.id).filter(Boolean) }));
}

function chosen(session, all) {
  const known = models(), local = path.join(session.cwd, ".claude");
  const settings = Object.assign({}, ...[path.join(root, "settings.json"), path.join(local, "settings.json"), path.join(local, "settings.local.json")].map(f => json(f) ?? {}));
  const flag = name => { const i = argv.indexOf("--" + name); return i >= 0 ? argv[i + 1] : argv.find(a => a.startsWith("--" + name + "="))?.slice(name.length + 3); };
  const find = name => {
    const wanted = String(name ?? "").replace(/ \(default\)$/, "").replace(/\[1m\]$/, "").toLowerCase();
    return known.find(m => m.id === wanted || m.name.toLowerCase() === wanted) ?? known.find(m => m.family.toLowerCase() === wanted);
  };
  let model, effort, started = false;
  const pick = next => { if (next && next !== model) { model = next; effort = undefined; } };
  const start = () => { started = true; pick(find(flag("model") ?? settings.model)?.id ?? flag("model") ?? settings.model); effort = flag("effort"); };
  for (const row of all) {
    if (!started && time(row) >= session.startedAt) start();
    if (row.type === "assistant" && row.message?.usage && row.message.model !== "<synthetic>") { pick(row.message.model); effort = row.effort ?? effort; }
    for (const { out } of commandsOf([row])) {
      const set = /^Set model to (.+?)(?: for this session| and saved|$)/.exec(out)?.[1];
      if (set) pick(find(set)?.id);
      effort = /^Set effort level to (\w+)/.exec(out)?.[1] ?? (/^Effort level set to auto/.test(out) ? "auto" : effort);
    }
  }
  if (!started) start();
  return { model: model ?? null, effort: effort ?? settings.modelSettings?.[model]?.effortLevel ?? settings.effortLevel ?? null, models: known };
}

function goalOf(all) {
  let goal = null;
  for (const row of all) {
    const at = time(row);
    const said = row.type === "system" && typeof row.content === "string" ? [plain(row.content)] : [];
    for (const text of [...commandsOf([row]).map(c => c.out), ...said]) {
      const set = /^Goal set: ([\s\S]+)/.exec(text)?.[1];
      if (set) goal = { objective: set, status: "active", startedAt: at, updatedAt: at };
      else if (/^Goal cleared/.test(text)) goal = null;
      else if (goal && /^Goal achieved/.test(text)) goal = { ...goal, status: "complete", updatedAt: at };
      else if (goal && /^Goal paused/.test(text)) goal = { ...goal, status: "paused", updatedAt: at };
      else if (goal && /^Goal still active/.test(text)) goal = { ...goal, status: "active", updatedAt: at };
    }
  }
  return goal;
}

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
  const used = usage(all.filter(row => !row.isSidechain)), now = chosen(session, all);
  const about = now.models.find(m => m.id === now.model) ?? catalog(now.model);
  const tasks = list(path.join(root, "tasks", session.sessionId)).filter(f => /^\d+\.json$/.test(f.name))
    .sort((a, b) => parseInt(a.name) - parseInt(b.name)).map(f => json(path.join(root, "tasks", session.sessionId, f.name)))
    .filter(task => task?.subject && task.status !== "deleted")
    .map(task => ({ content: short(task.status === "in_progress" && task.activeForm || task.subject, 300), status: task.status }));
  return { title: short(custom ?? title ?? session.name, 200), sessionFile: file, mode, cost, costFresh, lastAt: lastAt || null, tasks,
    model: now.model, modelName: about.name ?? now.model, effort: about.levels?.length === 0 ? null : now.effort, models: now.models, goal: goalOf(all), progressAt: stat(file)?.mtimeMs ?? null,
    context: used.context === null ? null : { tokens: used.context, window: about.contextWindow ?? about.window ?? null }, totals: used.totals, branch: branch(session.cwd), host: os.hostname() };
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
      const totals = used.totals, asked = own.find(row => row.type === "user")?.message?.content;
      agents.push({ prompt: typeof asked === "string" ? asked : "", id, name: short(meta.description ?? call?.input.description ?? id, 200), agent: meta.agentType ?? null, model: catalog(used.model ?? meta.model).name ?? used.model ?? meta.model ?? null,
        state, depth: Math.max(0, (meta.spawnDepth ?? 1) - 1), startedAt, endedAt: state === "running" ? null : end?.at ?? (timed.length ? time(timed.at(-1)) : null),
        tokens: totals.input + totals.output + totals.cacheRead + totals.cacheWrite, activity: activity ?? null, file: path.join(dir, f.name) });
    }
  };
  scan(file.replace(/\.jsonl$/, "") + "/subagents", 0);
  agents.sort((a, b) => (b.startedAt ?? 0) - (a.startedAt ?? 0));
  const runs = modsRuns(session, agents);
  return { agents: agents.map(({ prompt, ...a }) => a), jobs: jobs.reverse(), commands: modsCommands(session), model: chosen(session, all).model, ...runs };
}

function modsCommands(session) {
  const local = path.join(session.cwd, ".claude"), enabled = Object.assign({}, ...[path.join(root, "settings.json"), path.join(local, "settings.json"), path.join(local, "settings.local.json")].map(f => json(f)?.enabledPlugins ?? {}));
  const dirs = list(path.join(root, "skills")).map(f => [path.join(root, "skills", f.name), f.name + "@skills-dir"]);
  for (const [id, installs] of Object.entries(json(path.join(root, "plugins", "installed_plugins.json"))?.plugins ?? {})) {
    if (enabled[id] === true && Array.isArray(installs)) for (const i of installs) if (i?.installPath) dirs.push([i.installPath, id]);
  }
  const commands = { team: null, orchestrate: null };
  for (const [dir, id] of dirs) {
    const name = json(path.join(dir, ".claude-plugin", "plugin.json"))?.name;
    if (!name || enabled[id] === false || enabled[name + "@skills-dir"] === false) continue;
    const command = skill => stat(path.join(dir, "skills", skill, "SKILL.md")) ? "/" + name + ":" + skill : null;
    commands.team ??= command("swarm");
    commands.orchestrate ??= command("orchestrations");
    if (commands.team && commands.orchestrate) break;
  }
  return commands;
}

function modsRuns(session, agents) {
  const base = path.join(session.cwd, ".claude", "mods"), dags = [], runners = [];
  const born = file => stat(file)?.mtimeMs;
  const begun = f => born(path.join(base, "swarm", f.name, "start.json")) ?? 0;
  for (const f of list(path.join(base, "swarm")).sort((a, b) => begun(b) - begun(a))) {
    const dir = path.join(base, "swarm", f.name), plan = json(path.join(dir, "plan.json"));
    if (!Array.isArray(plan?.units)) continue;
    dags.push({ id: "swarm-" + f.name, name: short(plan.goal || f.name, 160), kind: "team", startedAt: born(path.join(dir, "start.json")) ?? born(path.join(dir, "plan.json")),
      nodes: plan.units.map(u => {
        const began = born(path.join(dir, "start.json")) ?? Infinity;
        const worker = agents.find(a => !a.dagRunId && a.startedAt >= began && a.prompt.startsWith("TASK: " + u.goal + "\n"));
        if (worker) { worker.dagRunId = "swarm-" + f.name; worker.dagNodeId = u.id; }
        return { id: u.id, name: short(u.goal || u.id, 160), agent: u.model ?? "haiku", state: worker?.state ?? "queued", taskId: worker?.id };
      }) });
  }
  for (const f of list(path.join(base, "orchestrations"))) {
    const dir = path.join(base, "orchestrations", f.name), nodes = [];
    for (const job of list(dir)) {
      const at = path.join(dir, job.name), launch = json(path.join(at, "launch.json"));
      if (!job.isDirectory() || !stat(path.join(at, "brief.md"))) continue;
      let report; try { report = fs.readFileSync(path.join(at, "report.md"), "utf8"); } catch { report = null; }
      const said = report === null ? null : /^STATUS:\s*(\w+)/.exec(report)?.[1]?.toLowerCase() ?? "failed";
      const state = said === "done" ? "done" : said ? "failed" : launch ? "running" : "queued";
      const ended = report === null ? null : born(path.join(at, "report.md"));
      nodes.push({ id: job.name, name: job.name, agent: launch?.model ?? null, state });
      if (launch?.where === "runner") runners.push({ id: f.name + "/" + job.name, run: f.name, job: job.name, name: job.name, host: launch.machine, cwd: launch.remoteDir, model: launch.model, state: launch.released ? "released" : said ?? "running",
        live: said === null, failed: Boolean(said && said !== "done"), startedAt: Date.parse(launch.startedAt) || born(path.join(at, "launch.json")), updatedAt: ended ?? born(path.join(at, "launch.json")), logTail: report ? report.slice(-4000) : "", collected: Boolean(stat(path.join(at, "changes.patch"))), released: Boolean(launch.released) });
    }
    if (nodes.length) dags.push({ id: "orch-" + f.name, name: f.name, kind: "orchestration", startedAt: born(path.join(dir, "plan.md")), nodes });
  }
  for (const d of dags) d.state = d.nodes.some(n => n.state === "failed") ? "failed" : d.nodes.every(n => n.state === "done") ? "done" : d.nodes.some(n => n.state !== "queued") ? "running" : "planned";
  return { dags: dags.sort((a, b) => (b.startedAt ?? 0) - (a.startedAt ?? 0)).slice(0, 12), runners };
}

function feedOf(session, file, all) {
  const entry = workOf(session, file, all).agents.find(a => a.id === agent);
  if (!entry) return null;
  const own = rows(entry.file), results = new Map(), events = [], used = usage(own);
  for (const row of own) for (const part of parts(row)) if (part.type === "tool_result") results.set(part.tool_use_id, { part, at: time(row) });
  const textOf = value => typeof value === "string" ? value : Array.isArray(value) ? value.map(p => p?.text ?? (p?.type ? "[" + p.type + "]" : "")).join("\n") : "";
  for (const row of own) {
    const at = time(row);
    if (row.type === "user" && typeof row.message?.content === "string") events.push({ id: row.uuid, at, kind: "user", text: row.message.content.slice(0, 20000) });
    for (const [i, part] of parts(row).entries()) {
      const id = row.uuid + ":" + i;
      if (row.type === "user" && part.type === "text") events.push({ id, at, kind: "user", text: part.text.slice(0, 20000) });
      if (row.type !== "assistant") continue;
      if (part.type === "text" && part.text.trim()) events.push({ id, at, kind: "text", text: part.text.slice(0, 20000) });
      if (part.type === "thinking" && part.thinking) events.push({ id, at, kind: "thinking", text: part.thinking.slice(0, 20000) });
      if (part.type === "tool_use") {
        const end = results.get(part.id);
        events.push({ id, at, kind: "tool", tool: part.name, args: part.input, ...(end ? { result: textOf(end.part.content).slice(0, 20000), durationMs: Math.max(0, end.at - at) } : {}), status: end ? end.part.is_error ? "error" : "done" : entry.state === "running" ? "running" : "cancelled" });
      }
    }
  }
  return { ...entry, usage: used.totals, events: events.slice(-600) };
}

const hostOf = server => {
  if (server?.url) { try { return new URL(server.url).host; } catch { return "remote"; } }
  return server?.command ? path.basename(String(server.command).split(/\s/)[0]) : null;
};
const configPath = path.join(process.env.CLAUDE_CONFIG_DIR ? root : home, ".claude.json");
const readConfig = () => json(configPath) ?? {};
function pluginsOf(session, all) {
  const config = readConfig();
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
      skills.set(prefix + name, { typed: /^disable-model-invocation:[ \t]*true/m.test(front), name: prefix + name, path: file, source, description: short(line.replace(/^[>|][+-]?\s/, "").replace(/^(["'])([\s\S]*)\1$/, "$2"), 400) });
    }
  };
  const addServers = (map, source, prefix = "") => {
    for (const [name, server] of Object.entries(map ?? {})) servers.set(prefix + name, { name: prefix + name, kind: server?.type ?? (server?.url ? "http" : "stdio"), target: hostOf(server), source, removable: ["User", "Project", "This folder"].includes(source) });
  };
  const addPlugin = (dir, name, source, version, on, id = name + "@" + source) => {
    const manifest = json(path.join(dir, ".claude-plugin", "plugin.json")) ?? {};
    plugins.push({ id, name, source, version: version ?? manifest.version ?? null, enabled: on, description: short(manifest.description, 300) });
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
    if (manifest) addPlugin(dir, manifest.name ?? f.name, "skills folder", manifest.version, enabled[(manifest.name ?? f.name) + "@skills-dir"] !== false, (manifest.name ?? f.name) + "@skills-dir");
  }
  for (const [id, installs] of Object.entries(json(path.join(root, "plugins", "installed_plugins.json"))?.plugins ?? {})) {
    const install = Array.isArray(installs) && (installs.find(i => i?.projectPath === session.cwd) ?? installs.find(i => i?.scope === "user"));
    if (install?.installPath) addPlugin(install.installPath, id.split("@")[0], id.split("@")[1] ?? "plugin", install.version, enabled[id] === true, id);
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
  const shown = listed.size ? [...listed].map(([name, about]) => ({ name, source: name.includes(":") ? "Plugin · " + name.split(":")[0] : "Claude Code", path: null, ...skills.get(name), description: short(skills.get(name)?.description || about, 400) })).concat([...skills.values()].filter(s => s.typed && !listed.has(s.name))) : [...skills.values()];
  const byName = (a, b) => a.name.localeCompare(b.name);
  return { live: listed.size > 0, skills: shown.sort(byName), mcp: mcp.sort(byName), plugins: plugins.sort((a, b) => b.enabled - a.enabled || byName(a, b)),
    agents: [...agents].map(([name, description]) => ({ name, description })).sort(byName) };
}

function probe() {
  if (view === "inventory") {
    const cwd = home, stamp = [path.join(root, "settings.json"), path.join(root, "plugins", "installed_plugins.json"), path.join(root, "skills"), configPath].map(mark).join("|");
    return stamp === previous ? { stamp } : { stamp, installed: Boolean(stat(root)), plugins: pluginsOf({ cwd }, []) };
  }
  const session = pids.map(pid => json(path.join(root, "sessions", pid + ".json"))).find(s => typeof s?.sessionId === "string" && /^[\w-]+$/.test(s.sessionId) && typeof s.cwd === "string");
  if (!session) return { session: null };
  const name = session.sessionId + ".jsonl", projects = path.join(root, "projects");
  let file = path.join(projects, session.cwd.replace(/[^a-zA-Z0-9]/g, "-"), name);
  if (!stat(file)) file = list(projects).map(d => path.join(projects, d.name, name)).find(stat) ?? file;
  const deep = dir => list(dir).map(f => f.isDirectory() ? deep(path.join(dir, f.name)) : f.name + mark(path.join(dir, f.name))).join();
  const watched = view === "hud" ? [deep(path.join(root, "tasks", session.sessionId)), branch(session.cwd)]
    : view === "agents" || view === "feed" ? [deep(file.replace(/\.jsonl$/, "") + "/subagents"), deep(path.join(session.cwd, ".claude", "mods")), agent]
    : [path.join(root, "settings.json"), path.join(root, "plugins", "installed_plugins.json"), path.join(root, "skills"), path.join(session.cwd, ".mcp.json"), path.join(session.cwd, ".claude", "skills")].map(mark).concat(JSON.stringify([readConfig().mcpServers, readConfig().projects?.[session.cwd]]));
  const stamp = require("node:crypto").createHash("sha1").update(JSON.stringify([view, session, argv, mark(file), mark(path.join(root, "settings.json")), watched])).digest("hex");
  if (stamp === previous) return { stamp };
  const { sessionId, cwd, status, version, startedAt, statusUpdatedAt } = session;
  const all = rows(file), base = { stamp, said: commandsOf(all).slice(-12), session: { sessionId, cwd, status, version, startedAt, statusUpdatedAt, name: session.name } };
  if (view === "hud") return { ...base, hud: hudOf(session, file, all) };
  const own = all.filter(row => !row.isSidechain);
  if (view === "agents") return { ...base, work: workOf(session, file, own) };
  if (view === "feed") return { ...base, feed: feedOf(session, file, own) };
  return { ...base, plugins: pluginsOf(session, all) };
}
process.stdout.write(JSON.stringify(probe()));`;

/** @param {string | null} on @param {object} input */
export async function runClaudeProbe(on, input) {
  const text = JSON.stringify(input);
  const r = !on && window()?.platform === "windows"
    ? await exec("bun.exe", ["-e", claudeProbe, "--", text], { on, timeout: CLAUDE_LOAD_MS })
    : await exec("sh", ["-c", 'PATH="$HOME/.bun/bin:$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"; if command -v bun >/dev/null 2>&1; then exec bun -e "$1" -- "$2"; fi; exec node -e "$1" -- "$2"',
      "sh", claudeProbe, text], { on, timeout: CLAUDE_LOAD_MS });
  if (r.code !== 0) throw new Error(r.stderr.trim().split("\n").pop() || `reading Claude Code exited ${r.code}`);
  return JSON.parse(r.stdout);
}

export class ClaudeFeed {
  /** @param {"hud" | "agents" | "plugins" | "feed"} view @param {string} [agent] */
  constructor(view, agent) { this.view = view; this.agent = agent; this.key = null; }

  read(focus, cx) {
    const key = `${focus.address}|${focus.pids.join()}`;
    if (this.key !== key) { this.key = key; this.data = undefined; this.error = null; this.at = 0; this.since = null; }
    const now = Date.now();
    if (!focus.ssh && now - this.at >= CLAUDE_EVERY_MS && !(this.since && now - this.since < CLAUDE_LOAD_MS)) {
      const since = this.since = now;
      const current = () => this.key === key && this.since === since;
      cx.spawn(async (cx) => {
        let next, error = null;
        try { next = await runClaudeProbe(focus.on, { pids: focus.pids, argv: focus.argv, view: this.view, agent: this.agent, previous: this.data?.stamp }); }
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

const CLAUDE_ANSWER_MS = 20_000;
const quoteClaude = (text) => `'${String(text).replace(/'/g, "'\\''")}'`;
const localId = (address) => address.split("/").pop();

const EMPTY_PROMPT = String.raw`(?:^|\n)[ \t]*─{3,}[ \t]*\r?\n[ \t]*❯[ \t\u00a0]*\r?\n[ \t]*─{3,}[ \t]*(?:\r?\n(?![ \t]*(?:❯|─{3,}))[^\n]*)*$`;
const draftMessage = "Claude's prompt holds text you have not sent or could not be verified empty. Send or clear it, then try again";

/** @param {string} address @param {string} text */
async function sendTo(address, text) {
  const screen = JSON.parse(await hcOk(["read", "--json", address]));
  if (!screen.complete || !new RegExp(EMPTY_PROMPT).test(screen.text)) throw new Error(draftMessage);
  try { await hcOk(["send", "--json", address, text]); }
  catch (e) {
    const why = String(e?.message ?? e);
    if (/longer than|timed? ?out/i.test(why)) throw new Error("Claude's prompt holds text you have not sent. Send or clear it, then try again");
    if (/blocked/i.test(why)) throw new Error("Claude is waiting for your answer in its terminal. Answer it, then try again");
    throw e;
  }
}

/** @param {string[]} args */
async function hcOk(args) {
  const r = await hc(args);
  if (r.code !== 0) throw new Error(r.stderr.trim().split("\n").pop()?.replace(/^error: /, "") || `hc ${args[0]} exited ${r.code}`);
  return r.stdout;
}

/** Sends the person's clicks to the Claude Code session a panel shows, and keeps how each one went under its key. */
export class ClaudeControls {
  constructor() { this.notes = new Map(); }

  slot(focus, key) { return `${focus?.address}|${focus?.pids.join()}|${key}`; }
  note(focus, key) { return this.notes.get(this.slot(focus, key)); }

  /** @param {any} focus @param {string} key @param {{ pending: string, fail: string }} labels @param {any} cx @param {() => Promise<string>} work @param {() => void} [done] */
  act(focus, key, labels, cx, work, done) {
    const slot = this.slot(focus, key);
    if (this.notes.get(slot)?.state === "pending") return;
    this.notes.set(slot, { state: "pending", text: labels.pending });
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const term = terminals().find((t) => t.address === focus.address);
        if (!focus.pids.includes(term?.foreground?.pid ?? term?.pid)) throw new Error("this terminal no longer runs that Claude session");
        this.notes.set(slot, { state: "ok", text: await work() });
        done?.();
      } catch (e) { this.notes.set(slot, { state: "bad", text: `${labels.fail}: ${e?.message ?? e}` }); }
      cx.notify();
    });
  }

  /** Submits a slash command and returns what Claude Code answered. */
  async command(focus, name, args, cx) {
    const read = async () => (await runClaudeProbe(focus.on, { pids: focus.pids, argv: focus.argv, view: "hud" })).said ?? [];
    const last = (await read()).at(-1)?.at ?? 0;
    await sendTo(focus.address, [name, args].filter(Boolean).join(" "));
    for (const until = Date.now() + CLAUDE_ANSWER_MS; Date.now() < until;) {
      const answer = (await read()).find((c) => c.name === name && c.at > last);
      if (answer) return answer.out;
      await cx.sleep(500);
    }
    throw new Error("sent, but Claude Code has not answered yet; look at its terminal");
  }

  async say(focus, text) { await sendTo(focus.address, text); }

  /** Puts text into Claude's prompt without sending it, by way of the clipboard. */
  insert(focus, text, cx) {
    cx.write_to_clipboard(text);
    run("pane.focus", { terminal: focus.address });
    run("terminal.paste");
  }

  /** @param {any} focus @param {"stop" | "pause"} kind @param {number} minutes */
  async addTimer(focus, kind, minutes) {
    const due = Date.now() + minutes * 60_000;
    const clear = `const {execFileSync:hc}=require("node:child_process");
const id=process.argv[1], screen=JSON.parse(hc("hc",["read","--json",id],{encoding:"utf8",timeout:5000}));
if(screen.complete && new RegExp(${JSON.stringify(EMPTY_PROMPT)}).test(screen.text)) hc("hc",["send","--json",id,"/goal clear"],{timeout:30000});`;
    const script = 'export PATH="$HOME/.bun/bin:$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"; while [ "$(date +%s)" -lt "$1" ]; do sleep 2; done; kill -0 "$2" 2>/dev/null || exit 0; hc interrupt --json "$3" || exit 1; [ "$4" = pause ] && exit 0; runtime=$(command -v bun || command -v node) || exit 1; exec "$runtime" -e "$5" "$3"';
    await hcOk(["run", "--bg", "--rm", "--no-parent", "--no-notify", "--json", ...(focus.on ? ["--on", focus.on] : []), "--label", `hud.timer=${kind}`, "--label", `hud.for=${localId(focus.address)}`,
      "--label", `hud.pid=${focus.pids[0]}`, "--label", `hud.due=${due}`, "--label", `hud.set=${Date.now()}`, "sh", "-c", script, "sh", String(Math.ceil(due / 1000)), String(focus.pids[0]), localId(focus.address), kind, clear]);
  }

  timers(focus) {
    return terminals().filter((t) => t.labels?.["hud.timer"] && t.state === "live" && t.labels["hud.for"] === localId(focus.address) && focus.pids.includes(Number(t.labels["hud.pid"]))
      && (t.address.includes("/") ? t.address.split("/")[0] : null) === focus.on)
      .map((t) => ({ id: t.address, kind: t.labels["hud.timer"], label: t.labels["hud.timer"] === "pause" ? "Pause Claude" : "Stop Claude; clear goal if prompt is empty", state: "waiting", dueAt: Number(t.labels["hud.due"]), createdAt: Number(t.labels["hud.set"]) }));
  }

  async cancelTimer(id) { await hcOk(["kill", "--json", id]); }

  /** Runs the `claude` command where the session runs, in its folder. */
  async cli(focus, cwd, args) {
    const r = await exec("sh", ["-c", `cd ${quoteClaude(cwd)} && PATH="$HOME/.local/bin:$HOME/.bun/bin:/opt/homebrew/bin:/usr/local/bin:$PATH" exec claude "$@"`, "sh", ...args], { on: focus.on, timeout: 60_000 });
    if (r.code !== 0) throw new Error((r.stderr || r.stdout).trim().split("\n").pop() || `claude exited ${r.code}`);
    return r.stdout.trim();
  }
}

/** @param {{ address: string }} focus @param {string} taskId @param {string} name @param {any} cx */
export async function openClaudeMonitor(focus, taskId, name, cx) {
  const before = focused()?.tab;
  run("tab.new", { name, mod: "omo-agent-view", props: { taskId, claude: focus.address } });
  for (let i = 0; i < 40 && focused()?.tab === before; i++) await cx.sleep(50);
  const tab = focused()?.tab;
  if (tab && tab !== before) setShared("claude.monitors", Object.fromEntries([...Object.entries(shared("claude.monitors") ?? {}), [tab, focus.address]].slice(-20)));
}

/** @param {{ team: string | null, orchestrate: string | null }} commands @param {"agent" | "team" | "orchestrate" | "runner"} kind @param {string} text @param {string | null} model */
export function claudeLaunch(commands, kind, text, model) {
  if (kind === "agent") return `Start one background subagent with the Agent tool for this task, then carry on with what you were doing. Task: ${text}`;
  const command = kind === "team" ? commands?.team : commands?.orchestrate;
  if (!command) throw new Error("needs claude-mods: run its install.sh, then start Claude again");
  if (kind !== "team" && !/(?:^|[-_.])(astra|fable|mythos)(?:$|[-_.])/i.test(String(model ?? "").split("/").pop().split(":")[0].trim())) throw new Error("orchestrations plans only on Astra, Fable or Mythos. Switch the model in HUD, then try again");
  return `${command} ${kind === "runner" ? "Run this as one job on a runner (--where runner). " : ""}${text}`;
}
