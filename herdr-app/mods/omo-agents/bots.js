// Bots: personal agents outside OmO (Bop, Hermes Agent, OpenClaw, Grok Bot, a Herdr terminal or any
// OpenAI-compatible endpoint), each through its own real interface. Bots are listed in <herdr-app>/omo-bots.json,
// seeded with the defaults below on first use; edit that file to add or change bots. A bot's "machine" runs its
// commands there through herdr-core (absent means this computer).

import { div } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, TextView } from "gpui-base";
import { appHome, exec, hc, readTextFile, writeTextFile } from "herdr";

export const BOTS_FILE = () => `${appHome()}/omo-bots.json`;

const DEFAULT_BOTS = {
  version: 1,
  bots: [
    { id: "bop", label: "Bop", adapter: "bop", machine: "bob-mini", command: "/Users/bob/.local/bin/bop", thread: "local:herdr" },
    { id: "hermes", label: "Hermes Agent", adapter: "hermes", command: "hermes" },
    { id: "openclaw", label: "OpenClaw", adapter: "openclaw", machine: "bob-mini", command: "openclaw", sessionKey: "agent:main:main" },
    { id: "grok-bot", label: "Grok Bot", adapter: "app", machine: "bob-mini", app: "Grok Bot" },
  ],
};

const ADAPTER_LABEL = { bop: "Bop CLI", hermes: "Hermes CLI", openclaw: "OpenClaw CLI", app: "desktop app", terminal: "Herdr terminal", "openai-chat": "OpenAI API" };
const uuid = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
const parse = (text) => { try { return JSON.parse(text); } catch { return null; } };
const run = (bot, args) => exec(bot.command, args, { on: bot.machine ?? null, ...(bot.cwd ? { cwd: bot.cwd } : {}) });

// A pgrep -f pattern for an app's own binary, "/[G]rok Bot\.app/Contents/MacOS/": anchored to the bundle's MacOS folder
// (helpers run from Contents/Frameworks/), regex-escaped, and with the first letter bracketed so the pattern never
// matches a command line that carries the pattern itself (another check running at the same time).
const appPattern = (app) => {
  const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const head = /^[A-Za-z0-9]/.test(app) ? `[${app[0]}]` : escape(app[0]);
  return `/${head}${escape(app.slice(1))}\\.app/Contents/MacOS/`;
};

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
      const r = await exec("/usr/bin/pgrep", ["-f", appPattern(bot.app)], { on: bot.machine ?? null });
      return r.code === 0 ? { state: "unknown", detail: `app running${where} · its chats live in the app (no API)` } : { state: "unavailable", detail: `app not running${where}` };
    },
    async open(bot) {
      const r = await exec("open", ["-a", bot.app], { on: bot.machine ?? null });
      if (r.code !== 0) throw new Error((r.stderr || r.stdout).trim().split("\n")[0] || `open -a "${bot.app}" exited ${r.code}`);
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

export class Bots {
  constructor(cx) {
    this.config = null;
    this.status = new Map();
    this.open = null;
    this.busy = new Set();
    this.chats = JSON.parse(localStorage.getItem("bot-chats") ?? "{}");
    this.memo = JSON.parse(localStorage.getItem("bot-memo") ?? "{}");
    this.input = InputState.new({ placeholder: "Message this bot" });
    this.input.on("submit", (_e, cx) => this.send(cx));
    this.started = false;
    cx.timer.every(30000, (cx) => { if (this.started) this.refresh(cx); });
    cx.timer.every(3000, (cx) => { if (this.started) this.pollPending(cx); });
  }

  // Bots are only contacted once the Bots view is first shown.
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

  save() {
    localStorage.setItem("bot-chats", JSON.stringify(Object.fromEntries(Object.entries(this.chats).map(([k, v]) => [k, v.slice(-40)]))));
    localStorage.setItem("bot-memo", JSON.stringify(this.memo));
  }

  refresh(cx) {
    for (const bot of this.config?.bots ?? []) {
      const adapter = ADAPTERS[bot.adapter];
      if (!adapter) { this.status.set(bot.id, { state: "unavailable", detail: `unknown adapter "${bot.adapter}"` }); continue; }
      cx.spawn(async (cx) => {
        const s = await adapter.status(bot).catch((e) => ({ state: "unavailable", detail: String(e?.message ?? e).split("\n")[0] }));
        this.status.set(bot.id, s);
        cx.notify();
      });
    }
  }

  push(id, entry) {
    this.chats[id] = [...(this.chats[id] ?? []), { at: Date.now(), ...entry }];
    this.save();
  }

  send(cx) {
    const bot = this.config?.bots?.find((b) => b.id === this.open);
    const text = this.input.value().trim();
    const adapter = bot && ADAPTERS[bot.adapter];
    if (!bot || !text || !adapter?.send || this.busy.has(bot.id)) return;
    this.input.set_value("");
    this.push(bot.id, { role: "you", text });
    this.busy.add(bot.id);
    cx.notify();
    cx.spawn(async (cx) => {
      const memo = (this.memo[bot.id] ??= {});
      try {
        const out = await adapter.send(bot, text, memo);
        if (out.pending) this.push(bot.id, { role: "pending", job: out.pending, text: "queued…" });
        else this.push(bot.id, { role: out.failed ? "error" : "bot", text: out.text });
      } catch (e) {
        this.push(bot.id, { role: "error", text: String(e?.message ?? e) });
      }
      this.busy.delete(bot.id);
      this.save();
      cx.notify();
    });
  }

  pollPending(cx) {
    for (const bot of this.config?.bots ?? []) {
      const adapter = ADAPTERS[bot.adapter];
      const pending = (this.chats[bot.id] ?? []).filter((m) => m.role === "pending");
      if (!adapter?.poll || pending.length === 0) continue;
      for (const entry of pending) cx.spawn(async (cx) => {
        const out = await adapter.poll(bot, entry.job).catch(() => null);
        if (!out) return;
        if (out.pending) entry.text = `${out.status}…`;
        else Object.assign(entry, { role: out.failed ? "error" : "bot", text: out.text });
        this.save();
        cx.notify();
      });
    }
  }

  render(t, mono) {
    const bots = this.config?.bots ?? [];
    const dot = (state) => (state === "ready" ? t.ansi2 : state === "busy" ? t.working : state === "unknown" ? t.ansi3 : t.dim);
    return v_flex().gap(8).pt(12)
      .child(h_flex().gap(8).items_center().text_size(12.5).text_color(t.dim)
        .child(div().flex_1().child(`${bots.length} bots · ${BOTS_FILE().replace(/^.*\/\.config\//, "~/.config/")}`))
        .child(div().id("bots-edit").h(26).px(10).flex().items_center().rounded(7).bg(t.raised).text_color(t.foreground).hover((s) => s.bg(t.hover))
          .on_click(() => exec("open", ["-t", BOTS_FILE()])).child("Edit"))
        .child(div().id("bots-reload").h(26).px(10).flex().items_center().rounded(7).bg(t.raised).text_color(t.foreground).hover((s) => s.bg(t.hover))
          .on_click((_e, cx) => cx.spawn(async (cx) => { await this.load(cx); this.refresh(cx); })).child("Reload")))
      .children(bots.map((bot) => {
        const s = this.status.get(bot.id) ?? { state: "checking", detail: "checking…" };
        const open = this.open === bot.id;
        const chat = this.chats[bot.id] ?? [];
        const canSend = Boolean(ADAPTERS[bot.adapter]?.send);
        return v_flex().id(`bot-${bot.id}`).rounded(10).border_1().border_color(open ? t.accent + "66" : t.border).bg(open ? t.surface : t.background)
          .child(h_flex().id(`bot-head-${bot.id}`).p(12).gap(10).items_center().cursor_pointer().hover((st) => st.bg(t.hover))
            .on_click((_e, cx) => { this.open = open ? null : bot.id; cx.notify(); })
            .child(s.state === "busy" ? div().size(10).flex_none().rounded(5).bg(t.working) : div().size(10).flex_none().rounded(5).bg(dot(s.state)))
            .child(v_flex().flex_1().min_w(0).gap(2)
              .child(h_flex().gap(8).items_center()
                .child(div().text_size(14.5).font_semibold().truncate().child(bot.label ?? bot.id))
                .child(div().px(6).h(18).flex().items_center().rounded(5).bg(t.raised).text_size(11).text_color(t.dim).child(ADAPTER_LABEL[bot.adapter] ?? bot.adapter))
                .when(Boolean(bot.machine), (el) => el.child(div().text_size(11.5).text_color(t.dim).child(bot.machine))))
              .child(div().text_size(12.5).text_color(t.muted).truncate().child(s.detail ?? "")))
            .when(chat.length > 0, (el) => el.child(div().text_size(12).text_color(t.dim).child(`${chat.length} msgs`))))
          .when(open, (el) => el
            .child(v_flex().id(`bot-chat-${bot.id}`).mx(12).max_h(380).overflow_y_scrollbar().gap(6)
              .when(chat.length === 0, (el) => el.child(div().text_size(12.5).text_color(t.dim).child(canSend ? "No messages yet. What you send goes to this bot through its own interface." : "This bot has no programmable chat interface; open it in its app.")))
              .children(chat.slice(-30).map((m, i) => v_flex().id(`bm-${bot.id}-${i}`).p(9).rounded(8)
                .bg(m.role === "you" ? t.accent + "1c" : m.role === "error" ? t.ansi1 + "1c" : t.background)
                .border_1().border_color(m.role === "pending" ? t.working + "55" : t.border)
                .child(div().text_size(11).text_color(t.dim).child(m.role === "you" ? "you" : m.role === "pending" ? "waiting for reply" : m.role === "error" ? "error" : bot.label))
                .child(TextView.markdown(`bmt-${bot.id}-${i}`, String(m.text ?? "")).selectable(true).text_size(13)))))
            .child(h_flex().p(12).gap(8).items_center()
              .when(canSend, (el) => el
                .child(div().id(`bot-input-${bot.id}`).flex_1().min_w(0).h(34).px(12).flex().items_center().rounded(8).border_1().border_color(t.border).bg(t.background).cursor_text()
                  .on_mouse_down("left", (_e, cx) => cx.stop_propagation()).child(Input.new(this.input).h_full().w_full().text_size(13.5).text_color(t.foreground)))
                .child(div().id(`bot-send-${bot.id}`).h(34).px(14).flex().items_center().rounded(8).bg(this.busy.has(bot.id) ? t.raised : t.accent)
                  .text_size(13).text_color(this.busy.has(bot.id) ? t.dim : t.accent_foreground ?? t.background)
                  .on_click((_e, cx) => this.send(cx)).child(this.busy.has(bot.id) ? "Sending…" : "Send")))
              .when(bot.adapter === "app", (el) => el.child(div().id(`bot-app-${bot.id}`).h(30).px(12).flex().items_center().rounded(8).bg(t.raised).text_size(13)
                .hover((st) => st.bg(t.hover))
                // Opens the app on its machine; a failure shows under the row until the next check, a success is checked at once.
                .on_click((_e, cx) => cx.spawn(async (cx) => {
                  try { await ADAPTERS.app.open(bot); this.refresh(cx); }
                  catch (e) { this.status.set(bot.id, { state: "unavailable", detail: `could not open ${bot.app}: ${String(e?.message ?? e).split("\n")[0]}` }); cx.notify(); }
                }))
                .child(`Open ${bot.app}`)))
              .when(chat.length > 0, (el) => el.child(div().id(`bot-clear-${bot.id}`).h(30).px(10).flex().items_center().rounded(8).bg(t.raised).text_size(12.5).text_color(t.muted)
                .hover((st) => st.bg(t.hover)).on_click((_e, cx) => { delete this.chats[bot.id]; delete this.memo[bot.id]; this.save(); cx.notify(); }).child("Clear")))));
      }));
  }
}
