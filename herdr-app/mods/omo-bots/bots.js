// Bots: personal agents outside OmO (Bop, Hermes Agent, OpenClaw, Grok Bot, a Herdr terminal or any
// OpenAI-compatible endpoint), each through its own real interface. Bots are listed in <herdr-app>/omo-bots.json,
// seeded with the defaults below on first use; edit that file to add or change bots. A bot's "machine" runs its
// commands there through herdr-core (absent means this computer). Chats, adapter memos and the last known status
// live in shared state, so the sidebar list and a bot's chat window (another copy of this mod) see the same.

import { appHome, exec, hc, readTextFile, writeTextFile, shared, setShared, window } from "herdr";

export const BOTS_FILE = () => `${appHome()}/omo-bots.json`;
const CHATS = "omo-bots.chats";
const MEMO = "omo-bots.memo";
const STATUS = "omo-bots.status";

const DEFAULT_BOTS = {
  version: 1,
  bots: [
    { id: "bop", label: "Bop", adapter: "bop", machine: "bob-mini", command: "/Users/bob/.local/bin/bop", thread: "local:herdr" },
    { id: "hermes", label: "Hermes Agent", adapter: "hermes", command: "hermes" },
    { id: "openclaw", label: "OpenClaw", adapter: "openclaw", machine: "bob-mini", command: "openclaw", sessionKey: "agent:main:main" },
    { id: "grok-bot", label: "Grok Bot", adapter: "app", machine: "bob-mini", app: "Grok Bot" },
  ],
};

export const ADAPTER_LABEL = { bop: "Bop CLI", hermes: "Hermes CLI", openclaw: "OpenClaw CLI", app: "desktop app", terminal: "Herdr terminal", "openai-chat": "OpenAI API" };
const uuid = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
const parse = (text) => { try { return JSON.parse(text); } catch { return null; } };
const run = (bot, args) => exec(bot.command, args, { on: bot.machine ?? null, ...(bot.cwd ? { cwd: bot.cwd } : {}) });

const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// A pgrep -f pattern for an app's own binary, "/[G]rok Bot\.app/Contents/MacOS/": anchored to the bundle's MacOS folder
// (helpers run from Contents/Frameworks/), regex-escaped, and with the first letter bracketed so the pattern never
// matches a command line that carries the pattern itself (another check running at the same time).
const appPattern = (app) => {
  const head = /^[A-Za-z0-9]/.test(app) ? `[${app[0]}]` : escapeRegex(app[0]);
  return `/${head}${escapeRegex(app.slice(1))}\\.app/Contents/MacOS/`;
};

const linuxSlug = (app) => app.replace(/\.desktop$/, "").toLowerCase().replace(/\s+/g, "-");
const linuxPattern = (app) =>
  app.startsWith("/")
    ? `^${escapeRegex(app)}( |$)`
    : `^((/[^/]*[^ /])*/)?${app.replace(/\.desktop$/, "").split(/\s+/).map(escapeRegex).join("[ _-]?")}( |$)`;
const LINUX_OPEN = 'for n in "$1" "$2"; do command -v gtk-launch >/dev/null && gtk-launch "${n%.desktop}" >/dev/null 2>&1 && exit 0; done; ' +
  'for n in "$1" "$2"; do p=$(command -v "$n") && { setsid -f "$p" >/dev/null 2>&1; exit; }; done; ' +
  'printf \'No app "%s" here. Set "app" to its desktop id or command in omo-bots.json.\\n\' "$1" >&2; exit 1';

const systems = new Map();
async function systemOf(on) {
  if (!on) return window()?.platform ?? "macos";
  if (systems.has(on)) return systems.get(on);
  let name = "Windows_NT";
  try {
    name = (await exec("uname", ["-s"], { on })).stdout.split(/\r?\n/).map((line) => line.trim()).find((line) => /^(?:Darwin|Linux|(?:MINGW\d*|MSYS|CYGWIN|Windows)_NT\S*)$/.test(line)) ?? "";
  } catch (error) {
    if (!/cannot start uname: program not found/i.test(String(error))) throw error;
  }
  if (!name) throw new Error(`${on} did not say which system it runs`);
  const system = name === "Darwin" ? "macos" : name === "Linux" ? "linux" : "windows";
  systems.set(on, system);
  return system;
}

// Each adapter: status() -> { state: "ready"|"busy"|"unavailable"|"unknown", detail }, send(text, memo) -> reply text
// (or a pending job id the panel polls), optional poll(bot, id) for bots that answer later, and open() for an app.
// A status() that rejects (the machine unreachable, the program missing) reaches the list as unavailable with why.
const ADAPTERS = {
  bop: {
    async status(bot) {
      const r = await run(bot, ["status"]);
      const s = r.code === 0 ? parse(r.stdout) : null;
      if (!s) return { state: "unavailable", detail: (r.stderr || r.stdout).trim().split("\n")[0] || "bop is not running" };
      const active = Array.isArray(s.activeJobs) ? s.activeJobs.length : Number(s.activeJobs) || 0;
      const queued = typeof s.queue === "object" ? s.queue?.queued ?? 0 : Number(s.queue) || 0;
      const goals = s.goals?.open ? ` · ${s.goals.open} goals open` : "";
      return { state: s.stopping || s.autonomy?.stopped ? "unavailable" : active > 0 ? "busy" : "ready", detail: `${active} running · ${queued} queued${goals}${s.hold || s.held ? " · on hold" : ""}` };
    },
    async send(bot, text) {
      const id = uuid();
      const r = await run(bot, ["enqueue", text, "--chat", "--thread", bot.thread ?? "local:herdr", "--id", id]);
      if (r.code !== 0) throw new Error((r.stderr || r.stdout).trim() || "bop refused the message");
      return { pending: id };
    },
    async poll(bot, id) {
      const r = await run(bot, ["jobs", id]);
      const job = r.code === 0 ? parse(r.stdout) : null;
      if (!job) return null;
      if (["queued", "running", "ready", "sending"].includes(job.status)) return { pending: id, status: job.status };
      return { text: job.response ?? job.error ?? `(${job.status})`, failed: Boolean(job.error) || job.status === "failed" };
    },
  },
  hermes: {
    async status(bot) {
      const r = await run(bot, ["gateway", "status"]).catch(() => ({ code: 127, stdout: "", stderr: "hermes is not installed here" }));
      if (r.code === 127) return { state: "unavailable", detail: r.stderr.trim() };
      const line = (r.stdout || r.stderr).trim().split("\n")[0].replace(/^[✗✓•\s]+/, "") || "installed";
      return { state: "ready", detail: `CLI ready · ${line.toLowerCase()}` };
    },
    async send(bot, text, memo) {
      const r = await run(bot, ["chat", ...(memo.session ? ["--resume", memo.session] : []), "--oneshot", "-Q", "-q", text]);
      if (r.code !== 0) throw new Error((r.stderr || r.stdout).trim().split("\n").slice(-1)[0] || "hermes failed");
      const session = /session[^:]*:\s*([\w-]{6,})/i.exec(r.stdout)?.[1];
      if (session) memo.session = session;
      return { text: r.stdout.trim() };
    },
  },
  openclaw: {
    async status(bot) {
      const r = await run(bot, ["gateway", "health", "--json"]).catch(() => ({ code: 127, stdout: "", stderr: "openclaw is not installed there" }));
      const h = r.code === 0 ? parse(r.stdout) : null;
      if (!h) return { state: "unavailable", detail: (r.stderr || r.stdout).trim().split("\n")[0] || "gateway not reachable" };
      return { state: h.ok === false ? "unavailable" : "ready", detail: h.status ?? "gateway healthy" };
    },
    async send(bot, text) {
      const r = await run(bot, ["agent", "--session-key", bot.sessionKey ?? "agent:main:main", "--message", text, "--json"]);
      const out = r.code === 0 ? parse(r.stdout) : null;
      if (!out) throw new Error((r.stderr || r.stdout).trim() || "openclaw failed");
      return { text: (out.result?.payloads ?? []).map((p) => p.text).filter(Boolean).join("\n\n") || `(${out.status})`, failed: out.status !== "ok" };
    },
  },
  app: {
    async status(bot) {
      if (!bot.app) return { state: "unavailable", detail: "no app named in omo-bots.json" };
      const where = bot.machine ? ` on ${bot.machine}` : "";
      const on = bot.machine ?? null, system = await systemOf(on);
      let running;
      if (system === "windows") {
        const image = bot.app.split(/[\\/]/).at(-1).replace(/\.exe$/i, "") + ".exe";
        const r = await exec("tasklist.exe", ["/FI", `IMAGENAME eq ${image}`, "/FO", "CSV", "/NH"], { on });
        running = r.code === 0 && r.stdout.trimStart().startsWith('"');
      } else {
        const r = system === "linux"
          ? await exec("pgrep", ["-i", "-f", linuxPattern(bot.app)], { on })
          : await exec("/usr/bin/pgrep", ["-f", appPattern(bot.app)], { on });
        running = r.code === 0;
      }
      return running ? { state: "unknown", detail: `app running${where} · its chats live in the app (no API)` } : { state: "unavailable", detail: `app not running${where}` };
    },
    async open(bot) {
      const on = bot.machine ?? null, system = await systemOf(on);
      const r = system === "windows"
        ? await exec("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command",
          `Start-Process -ErrorAction Stop -FilePath ([Uri]::UnescapeDataString('${encodeURIComponent(bot.app).replaceAll("'", "%27")}'))`], { on })
        : system === "linux"
          ? await exec("sh", ["-c", LINUX_OPEN, "sh", bot.app, linuxSlug(bot.app)], { on })
          : await exec("open", ["-a", bot.app], { on });
      if (r.code !== 0) throw new Error((r.stderr || r.stdout).trim().split("\n")[0] || `Opening "${bot.app}" exited ${r.code}`);
    },
  },
  terminal: {
    async status(bot) {
      const r = await hc(["get", bot.terminal, "--json"]);
      const t = r.code === 0 ? parse(r.stdout) : null;
      const s = t?.status ?? t?.result?.status;
      return t ? { state: s === "working" ? "busy" : "ready", detail: s ?? "live" } : { state: "unavailable", detail: "terminal not found" };
    },
    async send(bot, text) {
      const r = await hc(["send", bot.terminal, text, "--if", "idle", "--wait", "--timeout", "180"]);
      if (r.code !== 0) throw new Error((r.stderr || r.stdout).trim() || "the terminal is busy");
      const read = await hc(["read", bot.terminal, "--lines", "40"]);
      return { text: read.stdout.trim() };
    },
  },
  "openai-chat": {
    async status(bot) {
      return bot.baseUrl ? { state: "ready", detail: `${bot.model ?? "model"} @ ${new URL(bot.baseUrl).host}` } : { state: "unavailable", detail: "no baseUrl" };
    },
    async send(bot, text, memo) {
      memo.messages = [...(memo.messages ?? []).slice(-20), { role: "user", content: text }];
      const r = await fetch(`${bot.baseUrl.replace(/\/$/, "")}/chat/completions`, {
        method: "POST",
        headers: { "content-type": "application/json", ...(bot.apiKey ? { authorization: `Bearer ${bot.apiKey}` } : {}) },
        body: JSON.stringify({ model: bot.model, messages: memo.messages, stream: false }),
      });
      const out = await r.json().catch(() => null);
      const reply = out?.choices?.[0]?.message?.content;
      if (!r.ok || !reply) throw new Error(out?.error?.message ?? `HTTP ${r.status}`);
      memo.messages.push({ role: "assistant", content: reply });
      return { text: reply };
    },
  },
};

export const canSend = (bot) => Boolean(ADAPTERS[bot.adapter]?.send);

export class Bots {
  // `watch`: this copy keeps every bot's status fresh and polls pending replies (the sidebar list);
  // a chat window only sends, and checks `only` its bot once.
  constructor(cx, { watch, only }) {
    this.config = null;
    this.only = only ?? null;
    this.busy = new Set();
    this.started = false;
    if (!watch) return;
    cx.timer.every(30000, (cx) => { if (this.started) this.refresh(cx); });
    cx.timer.every(3000, (cx) => { if (this.started) this.pollPending(cx); });
  }

  start(cx) {
    if (this.started) return;
    this.started = true;
    cx.spawn(async (cx) => { await this.load(cx); this.refresh(cx); });
  }

  async load(cx) {
    const raw = await readTextFile(BOTS_FILE()).catch(() => null);
    this.config = raw ? parse(raw) : null;
    if (!this.config) {
      this.config = DEFAULT_BOTS;
      if (raw === null) await writeTextFile(BOTS_FILE(), `${JSON.stringify(DEFAULT_BOTS, null, 2)}\n`, null).catch(() => null);
    }
    cx.notify();
  }

  bots() {
    return this.config?.bots ?? [];
  }

  bot(id) {
    return this.bots().find((b) => b.id === id);
  }

  statusOf(id) {
    return shared(STATUS)?.[id] ?? { state: "checking", detail: "checking…" };
  }

  // Opens an app bot's app on its machine; rejects with why when it can't.
  openApp(bot) {
    const adapter = ADAPTERS[bot.adapter];
    return adapter?.open ? adapter.open(bot) : Promise.reject(new Error(`${bot.label ?? bot.id} has no app to open`));
  }

  chat(id) {
    return shared(CHATS)?.[id] ?? [];
  }

  setChat(id, entries) {
    const all = { ...(shared(CHATS) ?? {}) };
    if (entries.length) all[id] = entries.slice(-40);
    else delete all[id];
    setShared(CHATS, all);
  }

  push(id, entry) {
    this.setChat(id, [...this.chat(id), { at: Date.now(), ...entry }]);
  }

  patch(id, job, patch) {
    this.setChat(id, this.chat(id).map((m) => (m.role === "pending" && m.job === job ? { ...m, ...patch } : m)));
  }

  clear(id) {
    this.setChat(id, []);
    const memo = { ...(shared(MEMO) ?? {}) };
    delete memo[id];
    setShared(MEMO, memo);
  }

  refresh(cx) {
    for (const bot of this.bots().filter((b) => !this.only || b.id === this.only)) {
      const adapter = ADAPTERS[bot.adapter];
      const set = (s) => setShared(STATUS, { ...(shared(STATUS) ?? {}), [bot.id]: s });
      if (!adapter) { set({ state: "unavailable", detail: `unknown adapter "${bot.adapter}"` }); continue; }
      cx.spawn(async (cx) => {
        set(await adapter.status(bot).catch((e) => ({ state: "unavailable", detail: String(e?.message ?? e).split("\n")[0] })));
        cx.notify();
      });
    }
  }

  send(cx, bot, text) {
    const adapter = ADAPTERS[bot.adapter];
    if (!text || !adapter?.send || this.busy.has(bot.id)) return;
    this.push(bot.id, { role: "you", text });
    this.busy.add(bot.id);
    cx.notify();
    cx.spawn(async (cx) => {
      const memo = { ...(shared(MEMO)?.[bot.id] ?? {}) };
      try {
        const out = await adapter.send(bot, text, memo);
        if (out.pending) this.push(bot.id, { role: "pending", job: out.pending, text: "queued…" });
        else this.push(bot.id, { role: out.failed ? "error" : "bot", text: out.text });
      } catch (e) {
        this.push(bot.id, { role: "error", text: String(e?.message ?? e) });
      }
      setShared(MEMO, { ...(shared(MEMO) ?? {}), [bot.id]: memo });
      this.busy.delete(bot.id);
      cx.notify();
    });
  }

  pollPending(cx) {
    for (const bot of this.bots()) {
      const adapter = ADAPTERS[bot.adapter];
      const pending = this.chat(bot.id).filter((m) => m.role === "pending");
      if (!adapter?.poll || pending.length === 0) continue;
      for (const entry of pending) cx.spawn(async (cx) => {
        const out = await adapter.poll(bot, entry.job).catch(() => null);
        if (!out) return;
        if (out.pending) this.patch(bot.id, entry.job, { text: `${out.status}…` });
        else this.patch(bot.id, entry.job, { role: out.failed ? "error" : "bot", text: out.text });
        cx.notify();
      });
    }
  }
}
