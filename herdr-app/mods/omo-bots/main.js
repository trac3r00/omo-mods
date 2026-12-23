// Bots: personal agents outside OmO (Bop, Hermes Agent, OpenClaw, Grok Bot, a Herdr terminal or any
// OpenAI-compatible endpoint). Redesigned as surface cards with status pills and an inline one-click quick-send box.
import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, TextView } from "gpui-base";
import { agents, closeOverlay, exec, layout, nextCommand, openOverlay, props, run, theme, window } from "herdr";
import { ADAPTER_LABEL, BOTS_FILE, Bots, canSend } from "./bots.js";
import { LIVE, Session } from "./session.js";

const HANDOFF = "Pick up this task from the OmO session context below.";
const SPINNER = "mods/workspace-chrome/spinner.svg";
const LATEST = 3;
const SNAP_STATE = { ready: "ready", idle: "ready", busy: "busy", working: "busy", unavailable: "unavailable", offline: "unavailable", error: "unavailable", unknown: "unknown" };

function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

const narrow = () => (find(layout(), "sidebar")?.size?.px ?? Infinity) < 160;
const stop = (_e, cx) => cx.stop_propagation();
const name = (bot) => bot.label ?? bot.id;
const roleLabel = (m, bot) => (m.role === "you" ? "you" : m.role === "pending" ? "waiting for reply" : m.role === "error" ? "error" : name(bot));
const ago = (at) => {
  const s = Math.max(0, Math.round((Date.now() - at) / 1000));
  return s < 60 ? "now" : s < 3600 ? `${Math.floor(s / 60)}m` : s < 86400 ? `${Math.floor(s / 3600)}h` : `${Math.floor(s / 86400)}d`;
};
const sessionTitle = (found) => agents().find((a) => a.address === found.address)?.title ?? "";
const sessionTip = (found) =>
  found
    ? `Sends go through OmO ${found.address}${sessionTitle(found) ? ` · ${sessionTitle(found)}` : ""}, with its context when asked`
    : "No OmO session on the current omo-mods build in this tab: sends go straight to the bot, without context";

const BOT_AVATAR = {
  bop: "#5b8def",
  hermes: "#22a99a",
  openclaw: "#e3814f",
  "grok-bot": "#8b7cf6",
};

/** @param {string} file */
function editFile(file) {
  const platform = window()?.platform;
  if (platform !== "windows") return platform === "linux" ? exec("xdg-open", [file]) : exec("open", ["-t", file]);
  return exec("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command",
    `$f=[Uri]::UnescapeDataString('${encodeURIComponent(file).replaceAll("'", "%27")}'); Start-Process -ErrorAction Stop -FilePath notepad.exe -ArgumentList ([char]34 + $f + [char]34)`]);
}

export default class OmoBots extends View {
  init(_props, cx) {
    this.chat = props()?.chat ?? null;
    this.bots = new Bots(cx, { watch: !this.chat, only: this.chat });
    this.session = new Session(cx);
    this.open = null;
    this.hovered = null;
    this.lastDesiredPx = null;
    this.inputs = new Map();
    this.withContext = new Map();
    this.expanded = new Set();

    // Seed inputs for default bot IDs so inline quick-send is ready immediately without calling InputState.new in render
    for (const id of ["bop", "hermes", "openclaw", "grok-bot"]) {
      this.ensureInput(id, id === "bop" ? "Bop" : id === "hermes" ? "Hermes Agent" : id === "openclaw" ? "OpenClaw" : "Grok Bot");
    }

    if (this.chat) {
      this.ensureInput(this.chat);
      cx.spawn(async () => {
        for (;;) if ((await nextCommand()) === "close") closeOverlay(props().overlay);
      });
    } else {
      cx.spawn(async (cx) => {
        await this.bots.load(cx);
        for (const b of this.bots.bots()) this.ensureInput(b.id, name(b));
        cx.notify();
      });
      cx.spawn(async (cx) => {
        for (;;) {
          const [verb, id] = (await nextCommand()).split(":");
          const bot = id
            ? this.bots.bot(id)
            : verb === "launch"
              ? this.bots.bots().find((b) => b.adapter === "app")
              : this.bots.bots().find((b) => canSend(b)) ?? this.bots.bots()[0];
          if (verb === "close") this.open = null;
          else if (bot && verb === "chat") this.openChat(bot);
          else if (bot && verb === "launch" && bot.adapter === "app") {
            this.open = bot.id;
            this.ensureInput(bot.id, name(bot));
            this.openApp(bot, cx);
          } else if (bot && (verb === "open" || verb === "compose")) {
            this.open = bot.id;
            const input = this.ensureInput(bot.id, name(bot));
            if (verb === "compose") input.focus();
          }
          cx.notify();
        }
      });
    }
    this.bots.start(cx);
  }

  ensureInput(id, labelHint) {
    let state = this.inputs.get(id);
    if (!state) {
      const bot = this.bots.bot(id);
      const label = labelHint ?? (bot ? name(bot) : id);
      state = InputState.new({ placeholder: `Quick send to ${label}…` });
      state.on("submit", (_e, cx) => this.compose(id, cx));
      this.inputs.set(id, state);
    }
    return state;
  }

  input(id) {
    return this.ensureInput(id);
  }

  compose(id, cx) {
    const bot = this.bots.bot(id);
    const text = this.inputs.get(id)?.value().trim();
    if (!bot || !text) return;
    this.inputs.get(id).set_value("");
    this.deliver(bot, text, this.withContext.get(id) ?? true, cx);
  }

  deliver(bot, text, withContext, cx) {
    const key = `send:${bot.id}`;
    const found = this.session.pick(cx);
    if (found) {
      this.session.ask(
        found,
        key,
        { action: "bot", op: "send", botId: bot.id, text, withContext },
        {
          pending: `Sending to ${name(bot)} through OmO ${found.address}…`,
          ok: `Sent to ${name(bot)} through OmO ${found.address}`,
          fail: `Could not send to ${name(bot)}`,
        },
        cx,
      );
      return;
    }
    if (canSend(bot)) {
      this.bots.send(cx, bot, text);
      this.session.tell(key, "ok", "Sent straight to the bot: no OmO session in this tab, so without its context");
    } else this.session.tell(key, "bad", `No OmO session in this tab, and ${name(bot)} has no direct interface`);
    cx.notify();
  }

  handoff(bot, cx) {
    if (this.session.pick(cx)) this.deliver(bot, HANDOFF, true, cx);
    else {
      this.session.tell(`send:${bot.id}`, "bad", "Handing off needs an OmO session in this tab on the current omo-mods build");
      cx.notify();
    }
  }

  insert(found, delivery, cx) {
    this.session.ask(
      found,
      `insert:${delivery.id}`,
      { action: "bot", op: "insert", deliveryId: delivery.id },
      { pending: "Inserting into OmO…", ok: "Inserted into OmO's prompt (not sent)", fail: "Could not insert" },
      cx,
    );
  }

  openApp(bot, cx) {
    const key = `app:${bot.id}`;
    const where = bot.machine ?? "this computer";
    this.session.tell(key, "pending", `Opening ${bot.app} on ${where}…`);
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        await this.bots.openApp(bot);
        this.session.tell(key, "ok", `${bot.app} opened on ${where}`);
      } catch (e) {
        this.session.tell(key, "bad", `Could not open ${bot.app} on ${where}: ${String(e?.message ?? e).split("\n")[0]}`);
      }
      this.bots.refresh(cx);
      cx.notify();
    });
  }

  status(bot, found) {
    const own = this.bots.statusOf(bot.id);
    const snap = found?.snap?.bots?.find((b) => b.id === bot.id);
    return snap?.state ? { state: SNAP_STATE[String(snap.state).toLowerCase()] ?? "unknown", detail: snap.detail ?? own.detail } : own;
  }

  deliveries(bot, found) {
    return (found?.snap?.deliveries ?? []).filter((d) => d.botId === bot.id).sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0));
  }

  mark(t, state) {
    if (state === "busy") return svg(SPINNER).size(12).mx(1).flex_none().text_color(t.working).spin(900);
    if (state === "ready" || state === "unknown") return div().size(8).mx(2).flex_none().rounded(4).bg(state === "ready" ? t.done : t.unknown);
    return div().size(8).mx(2).flex_none().rounded(4).border(1.5).border_color(t.dim);
  }

  statusPill(t, state, adapter) {
    if (state === "busy") {
      return h_flex()
        .h(20)
        .px(7)
        .gap(5)
        .flex_none()
        .items_center()
        .rounded(5)
        .bg(t.working + "22")
        .text_size(11)
        .font_semibold()
        .text_color(t.working)
        .child(svg(SPINNER).size(10).flex_none().text_color(t.working).spin(900))
        .child("Busy");
    }
    if (state === "ready") {
      return h_flex()
        .h(20)
        .px(7)
        .gap(5)
        .flex_none()
        .items_center()
        .rounded(5)
        .bg(t.done + "24")
        .text_size(11)
        .font_semibold()
        .text_color(t.done)
        .child(div().size(6).rounded(3).bg(t.done))
        .child("Ready");
    }
    if (state === "unknown") {
      return h_flex()
        .h(20)
        .px(7)
        .gap(5)
        .flex_none()
        .items_center()
        .rounded(5)
        .bg(t.accent + "22")
        .text_size(11)
        .font_semibold()
        .text_color(t.accent)
        .child(div().size(6).rounded(3).bg(t.accent))
        .child(adapter === "app" ? "App open" : "Active");
    }
    return h_flex()
      .h(20)
      .px(7)
      .gap(5)
      .flex_none()
      .items_center()
      .rounded(5)
      .bg(t.raised)
      .text_size(11)
      .font_medium()
      .text_color(t.dim)
      .child(state === "checking" ? "Checking…" : "Offline");
  }

  button(id, child, action, tip) {
    const t = theme();
    return div()
      .id(id)
      .size(24)
      .flex_none()
      .flex()
      .items_center()
      .justify_center()
      .rounded(6)
      .text_color(t.muted)
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .cursor_pointer()
      .tooltip(tip)
      .on_mouse_down("left", stop)
      .on_click((e, cx) => {
        cx.stop_propagation();
        action(e, cx);
      })
      .child(child);
  }

  action(id, label, on, primary = false) {
    const t = theme();
    return div()
      .id(id)
      .h(28)
      .px(10)
      .flex()
      .flex_none()
      .items_center()
      .rounded(6)
      .text_size(12)
      .font_semibold()
      .cursor_pointer()
      .bg(primary ? t.accent : t.raised)
      .text_color(primary ? t.accent_foreground : t.foreground)
      .when(!primary, (el) => el.hover((s) => s.bg(t.hover)))
      .on_mouse_down("left", stop)
      .on_click((_e, cx) => {
        cx.stop_propagation();
        on(cx);
      })
      .child(label);
  }

  toggle(id, on, label, action) {
    const t = theme();
    return h_flex()
      .id(id)
      .gap(6)
      .items_center()
      .flex_none()
      .cursor_pointer()
      .text_size(12)
      .text_color(on ? t.foreground : t.muted)
      .on_mouse_down("left", stop)
      .on_click((_e, cx) => {
        cx.stop_propagation();
        action(cx);
      })
      .child(
        div()
          .size(15)
          .flex_none()
          .flex()
          .items_center()
          .justify_center()
          .rounded(4)
          .border_1()
          .border_color(on ? t.accent : t.input)
          .bg(on ? t.accent : t.background)
          .when(on, (el) => el.child(svg("mods/workspace-chrome/check.svg").size(10).text_color(t.accent_foreground))),
      )
      .child(label);
  }

  chip(t, state) {
    const live = LIVE.has(state);
    const color = state === "done" ? t.done : state === "failed" ? t.blocked : live ? t.working : t.dim;
    return h_flex()
      .h(18)
      .px(6)
      .gap(4)
      .flex_none()
      .items_center()
      .rounded(5)
      .bg(color + "22")
      .text_size(11)
      .font_medium()
      .text_color(color)
      .child(live ? svg(SPINNER).size(10).flex_none().text_color(color).spin(900) : div().flex_none().child(state === "done" ? "✓" : state === "failed" ? "✗" : "·"))
      .child(state);
  }

  sessionChip(t, id, found) {
    const chip = div().id(id).flex_none().px(6).h(18).flex().items_center().rounded(5).text_size(11).font_medium().tooltip(sessionTip(found));
    return found ? chip.bg(t.done + "22").text_color(t.done).child(`OmO ${found.address}`) : chip.bg(t.raised).text_color(t.dim).child("direct");
  }

  outcome(t, key) {
    const o = this.session.outcomes.get(key);
    if (!o) return null;
    const color = o.state === "bad" ? t.blocked : o.state === "ok" ? t.done : t.dim;
    return h_flex()
      .gap(5)
      .items_start()
      .text_size(12)
      .text_color(color)
      .child(o.state === "pending" ? svg(SPINNER).size(11).mt(2).flex_none().text_color(color).spin(900) : div().flex_none().child(o.state === "ok" ? "✓" : "✗"))
      .child(div().flex_1().min_w(0).child(o.text));
  }

  sendOutcome(t, bot, deliveries) {
    const o = this.session.outcomes.get(`send:${bot.id}`);
    if (!o || (o.state === "ok" && o.via === "session" && deliveries.some((d) => (d.createdAt ?? 0) >= o.at - 2000))) return null;
    return this.outcome(t, `send:${bot.id}`);
  }

  // Inline quick-send bar shown directly inside each sendable bot card
  quickSendBar(t, bot, found, open) {
    const state = this.inputs.get(bot.id);
    if (!state) return null;
    const sending = this.session.outcomes.get(`send:${bot.id}`)?.state === "pending" || this.bots.busy.has(bot.id);
    const ctx = this.withContext.get(bot.id) ?? true;
    return v_flex()
      .gap(5)
      .pt(1)
      .flex_none()
      .child(
        h_flex()
          .gap(5)
          .items_center()
          .child(
            div()
              .id(`bot-compose-${bot.id}`)
              .flex_1()
              .min_w(0)
              .h(26)
              .px(8)
              .flex()
              .items_center()
              .rounded(6)
              .border_1()
              .border_color(t.input)
              .bg(t.background)
              .cursor_text()
              .on_mouse_down("left", stop)
              .on_click((_e, cx) => cx.stop_propagation())
              .child(Input.new(state).h_full().w_full().text_size(12.5).text_color(t.foreground)),
          )
          .child(this.action(`bot-send-${bot.id}`, sending ? "…" : "Send", (cx) => this.compose(bot.id, cx), !sending)),
      )
      .when(open, (el) =>
        el
          .child(
            h_flex()
              .gap(8)
              .items_center()
              .child(this.toggle(`bot-ctx-${bot.id}`, ctx, "With session context", (cx) => { this.withContext.set(bot.id, !ctx); cx.notify(); }).when(!found, (e) => e.opacity(0.55)))
              .child(div().flex_1())
              .child(this.sessionChip(t, `bot-session-${bot.id}`, found)),
          )
          .child(
            h_flex()
              .gap(6)
              .items_center()
              .child(
                this.action(`bot-handoff-${bot.id}`, "Hand off session", (cx) => this.handoff(bot, cx))
                  .when(!found, (e) => e.opacity(0.55))
                  .tooltip(found ? `Sends "${HANDOFF}" to ${name(bot)} with this session's context` : "Needs an OmO session in this tab"),
              )
              .child(this.action(`bot-open-${bot.id}`, "Chat window", () => this.openChat(bot))),
          ),
      );
  }

  delivery(t, d, found) {
    const live = LIVE.has(d.state);
    const key = `insert:${d.id}`;
    return v_flex()
      .id(`dl-${d.id}`)
      .p(8)
      .gap(4)
      .flex_none()
      .rounded(7)
      .bg(t.background)
      .border_1()
      .border_color(d.state === "failed" ? t.blocked + "55" : live ? t.working + "55" : t.border)
      .child(
        h_flex()
          .gap(6)
          .items_center()
          .child(this.chip(t, d.state))
          .when(Boolean(d.withContext), (el) => el.child(div().flex_none().text_size(10.5).text_color(t.dim).child("+ session")))
          .child(div().flex_1())
          .child(div().flex_none().text_size(10.5).text_color(t.dim).child(ago(d.updatedAt ?? d.createdAt ?? Date.now()))),
      )
      .child(div().text_size(12.5).text_color(t.muted).child(String(d.text ?? "")))
      .when(Boolean(d.reply), (el) =>
        el.child(
          div()
            .id(`dl-reply-${d.id}`)
            .max_h(200)
            .overflow_y_scrollbar()
            .child(TextView.markdown(`dl-md-${d.id}`, String(d.reply)).selectable(true).text_size(12.5)),
        ),
      )
      .when(Boolean(d.error), (el) => el.child(div().text_size(12).text_color(t.blocked).child(String(d.error))))
      .when(d.state === "done" && Boolean(d.reply) && Boolean(found), (el) =>
        el.child(
          h_flex()
            .gap(6)
            .items_center()
            .pt(2)
            .child(this.action(`dl-insert-${d.id}`, "Insert into OmO", (cx) => this.insert(found, d, cx)))
            .when(Boolean(this.session.outcomes.get(key)), (el) => el.child(this.outcome(t, key))),
        ),
      );
  }

  openChat(bot) {
    openOverlay({ mod: "omo-bots", kind: "window", key: `omo-bots:${bot.id}`, width: 440, height: 540, props: { chat: bot.id } });
  }

  syncHeight(contentPx, cx) {
    const desired = Math.max(112, Math.min(400, Math.round((40 + contentPx + 10) / 16) * 16));
    if (this.lastDesiredPx !== desired) {
      this.lastDesiredPx = desired;
      cx.timer.after(16, () => {
        run("layout.resize", { id: "bots", weight: desired });
      });
    }
  }

  render(cx) {
    const t = theme();
    if (this.chat) return this.window(t, cx);
    return narrow() ? this.rail(t, cx) : this.list(t, cx);
  }

  rail(t, cx) {
    const found = this.session.pick(cx);
    return v_flex()
      .size_full()
      .min_h(0)
      .bg(t.chrome)
      .border_t(1)
      .border_color(t.border)
      .pt(6)
      .px(4)
      .gap(2)
      .children(
        this.bots.bots().map((bot) => {
          const s = this.status(bot, found);
          const avatarBg = BOT_AVATAR[bot.id] ?? t.raised;
          return h_flex()
            .id(`bot-${bot.id}`)
            .h(32)
            .px(6)
            .flex_none()
            .items_center()
            .justify_center()
            .gap(4)
            .rounded(7)
            .cursor_pointer()
            .hover((st) => st.bg(t.hover))
            .tooltip(s.detail ? `${name(bot)} · ${s.detail}` : name(bot))
            .when(canSend(bot) || Boolean(found), (el) => el.on_click(() => this.openChat(bot)))
            .child(
              h_flex()
                .size(22)
                .flex_none()
                .rounded(6)
                .bg(avatarBg)
                .items_center()
                .justify_center()
                .text_size(11.5)
                .font_bold()
                .text_color("#ffffff")
                .child(name(bot).slice(0, 1).toUpperCase()),
            )
            .child(this.mark(t, s.state));
        }),
      );
  }

  list(t, cx) {
    const bots = this.bots.bots();
    const found = this.session.pick(cx);
    let readyCount = 0, busyCount = 0;
    for (const b of bots) {
      const st = this.status(b, found).state;
      if (st === "busy") busyCount += 1;
      else if (st === "ready" || st === "unknown") readyCount += 1;
    }

    const header = h_flex()
      .pl(14)
      .pr(10)
      .h(38)
      .gap(6)
      .flex_none()
      .items_center()
      .justify_between()
      .child(
        h_flex()
          .gap(6)
          .items_center()
          .min_w(0)
          .flex_1()
          .child(div().text_size(12.5).font_semibold().text_color(t.muted).child("Bots"))
          .child(
            div()
              .px(6)
              .h(18)
              .rounded(5)
              .bg(t.raised)
              .text_size(11)
              .font_medium()
              .text_color(t.dim)
              .flex()
              .items_center()
              .child(String(bots.length)),
          )
          .when(busyCount > 0, (h) =>
            h.child(
              h_flex()
                .h(20)
                .px(6)
                .gap(4)
                .items_center()
                .rounded(5)
                .bg(t.working + "22")
                .text_size(11)
                .font_semibold()
                .text_color(t.working)
                .child(svg(SPINNER).size(10).flex_none().text_color(t.working).spin(900))
                .child(`${busyCount} busy`),
            ),
          )
          .when(readyCount > 0 && busyCount === 0, (h) =>
            h.child(
              h_flex()
                .h(20)
                .px(6)
                .gap(4)
                .items_center()
                .rounded(5)
                .bg(t.done + "24")
                .text_size(11)
                .font_semibold()
                .text_color(t.done)
                .child(`${readyCount} online`),
            ),
          ),
      )
      .child(
        h_flex()
          .gap(2)
          .items_center()
          .child(
            this.button(
              "bots-edit",
              svg("mods/workspace-chrome/square-pen.svg").size(13),
              () => editFile(BOTS_FILE()),
              `Edit ${BOTS_FILE()}`,
            ),
          )
          .child(
            this.button(
              "bots-reload",
              svg("mods/omo-bots/refresh.svg").size(13),
              (_e, cx) =>
                cx.spawn(async (cx) => {
                  await this.bots.load(cx);
                  for (const b of this.bots.bots()) this.ensureInput(b.id, name(b));
                  this.bots.refresh(cx);
                }),
              "Reload omo-bots.json",
            ),
          ),
      );

    let contentPx = 0;

    const cards = bots.map((bot) => {
      const s = this.status(bot, found);
      const open = this.open === bot.id;
      const chat = this.bots.chat(bot.id);
      const sendable = bot.adapter !== "app" && (canSend(bot) || Boolean(found));
      const hasInput = this.inputs.has(bot.id);
      const last = chat.at(-1);
      const deliveries = this.deliveries(bot, found);
      const expanded = this.expanded.has(bot.id);
      const sendOutcome = this.sendOutcome(t, bot, deliveries);
      const appOutcome = this.session.outcomes.get(`app:${bot.id}`);
      const avatarBg = BOT_AVATAR[bot.id] ?? t.raised;
      const meta = [ADAPTER_LABEL[bot.adapter] ?? bot.adapter, bot.machine ?? null].filter(Boolean).join(" · ");

      contentPx += open ? 136 : sendable && hasInput ? 68 : 44;

      return v_flex()
        .id(`bot-${bot.id}`)
        .my(2)
        .px(9)
        .py(7)
        .gap(5)
        .flex_none()
        .rounded(9)
        .bg(t.surface)
        .border_1()
        .border_color(open ? t.accent + "77" : s.state === "busy" ? t.working + "55" : t.border)
        .on_hover((on, cx) => {
          if (on) this.hovered = bot.id;
          else if (this.hovered === bot.id) this.hovered = null;
          cx.notify();
        })
        .child(
          h_flex()
            .gap(9)
            .items_center()
            .cursor_pointer()
            .on_click((_e, cx) => {
              this.open = open ? null : bot.id;
              this.ensureInput(bot.id, name(bot));
              cx.notify();
            })
            .child(
              h_flex()
                .size(26)
                .flex_none()
                .rounded(7)
                .bg(avatarBg)
                .items_center()
                .justify_center()
                .text_size(12.5)
                .font_bold()
                .text_color("#ffffff")
                .child(name(bot).slice(0, 1).toUpperCase()),
            )
            .child(
              v_flex()
                .flex_1()
                .min_w(0)
                .gap(1)
                .child(
                  div()
                    .text_size(14)
                    .font_semibold()
                    .truncate()
                    .text_color(s.state === "unavailable" ? t.muted : t.foreground)
                    .child(name(bot)),
                )
                .child(div().text_size(11.5).text_color(t.dim).truncate().child(meta)),
            )
            .child(this.statusPill(t, s.state, bot.adapter))
            .when(sendable, (el) =>
              el.child(
                this.button(`bot-chat-${bot.id}`, svg("mods/omo-bots/chat.svg").size(13), () => this.openChat(bot), "Open chat window"),
              ),
            )
            .when(bot.adapter === "app" && !open, (el) =>
              el.child(this.action(`bot-app-inline-${bot.id}`, "Open", (cx) => this.openApp(bot, cx))),
            ),
        )
        .when(sendable && hasInput, (el) => el.child(this.quickSendBar(t, bot, found, open)))
        .when(Boolean(sendOutcome), (el) => el.child(sendOutcome))
        .when(Boolean(appOutcome), (el) => el.child(this.outcome(t, `app:${bot.id}`)))
        .when(open, (el) =>
          el
            .when(Boolean(s.detail), (d) => d.child(div().text_size(12).text_color(t.muted).child(s.detail)))
            .children((expanded ? deliveries : deliveries.slice(0, LATEST)).map((d) => this.delivery(t, d, found)))
            .when(deliveries.length > LATEST, (d) =>
              d.child(
                div()
                  .id(`dl-more-${bot.id}`)
                  .text_size(11.5)
                  .text_color(t.dim)
                  .cursor_pointer()
                  .hover((st) => st.text_color(t.foreground))
                  .on_mouse_down("left", stop)
                  .on_click((_e, cx) => {
                    cx.stop_propagation();
                    if (expanded) this.expanded.delete(bot.id);
                    else this.expanded.add(bot.id);
                    cx.notify();
                  })
                  .child(expanded ? `Latest ${LATEST} only` : `${deliveries.length - LATEST} more`),
              ),
            )
            .when(Boolean(last), (d) =>
              d.child(
                h_flex()
                  .gap(5)
                  .min_w(0)
                  .text_size(12)
                  .child(div().flex_none().text_color(t.dim).child(`${roleLabel(last, bot)}:`))
                  .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(String(last.text ?? "").replace(/\s+/g, " "))),
              ),
            )
            .when(bot.adapter === "app", (d) =>
              d.child(
                h_flex()
                  .gap(6)
                  .items_center()
                  .pt(2)
                  .child(this.action(`bot-app-${bot.id}`, `Open ${bot.app}`, (cx) => this.openApp(bot, cx))),
              ),
            ),
        );
    });

    this.syncHeight(contentPx, cx);

    return v_flex()
      .size_full()
      .min_h(0)
      .bg(t.chrome)
      .border_t(1)
      .border_color(t.border)
      .text_size(13.5)
      .child(header)
      .when(bots.length === 0, (el) =>
        el.child(div().px(14).py(8).text_size(12.5).text_color(t.dim).child(this.bots.config ? "No bots in omo-bots.json." : "Loading bots…")),
      )
      .child(v_flex().id("bots-list").flex_1().min_h(0).px(8).pb(8).overflow_y_scrollbar().mode("scrolling").children(cards));
  }

  window(t, cx) {
    const bot = this.bots.bot(this.chat);
    const close = () => closeOverlay(props().overlay);
    if (!bot) {
      return v_flex()
        .size_full()
        .p(14)
        .gap(10)
        .bg(t.popover)
        .text_size(13.5)
        .child(div().text_color(t.muted).child(this.bots.config ? `No bot "${this.chat}" in omo-bots.json.` : "Loading…"))
        .child(this.action("bot-close", "Close", close));
    }
    const found = this.session.pick(cx);
    const s = this.status(bot, found);
    const chat = this.bots.chat(bot.id);
    const deliveries = this.deliveries(bot, found);
    const sendable = bot.adapter !== "app" && (canSend(bot) || Boolean(found));
    const ctx = this.withContext.get(bot.id) ?? true;
    const busy = this.bots.busy.has(bot.id) || this.session.outcomes.get(`send:${bot.id}`)?.state === "pending";
    const entries = [
      ...chat,
      ...deliveries.flatMap((d) => [
        { role: "you", text: d.text, at: d.createdAt ?? 0, ctx: Boolean(d.withContext) },
        LIVE.has(d.state)
          ? { role: "pending", text: `${d.state}…`, at: d.updatedAt ?? d.createdAt ?? 0 }
          : d.state === "failed"
            ? { role: "error", text: d.error ?? "failed", at: d.updatedAt ?? d.createdAt ?? 0 }
            : { role: "bot", text: d.reply ?? "", at: d.updatedAt ?? d.createdAt ?? 0, delivery: d.reply ? d : null },
      ]),
    ]
      .sort((a, b) => (a.at ?? 0) - (b.at ?? 0))
      .slice(-30);
    const sendOutcome = this.sendOutcome(t, bot, deliveries);
    const chip = (text) => div().px(6).h(18).flex().flex_none().items_center().rounded(5).bg(t.raised).text_size(11).text_color(t.dim).child(text);
    const empty = sendable
      ? found
        ? `No messages yet. What you send goes to ${name(bot)} through OmO ${found.address}, with its context when asked.`
        : "No messages yet. What you send goes to this bot through its own interface."
      : "This bot has no programmable chat interface; open it in its app.";
    return v_flex()
      .size_full()
      .min_h(0)
      .bg(t.popover)
      .text_size(13.5)
      .child(
        h_flex()
          .h(42)
          .px(12)
          .gap(8)
          .flex_none()
          .items_center()
          .border_b(1)
          .border_color(t.border)
          .child(this.mark(t, s.state))
          .child(div().min_w(0).font_semibold().text_size(14).truncate().child(name(bot)))
          .child(chip(ADAPTER_LABEL[bot.adapter] ?? bot.adapter))
          .when(Boolean(bot.machine), (el) => el.child(chip(bot.machine)))
          .child(div().flex_1())
          .child(this.button("bot-close", svg("mods/pane/close.svg").size(13), close, "Close")),
      )
      .child(div().px(12).py(6).flex_none().text_size(12).text_color(t.muted).truncate().child(s.detail ?? ""))
      .child(
        v_flex()
          .id(`bot-chat-${bot.id}`)
          .flex_1()
          .min_h(0)
          .px(12)
          .py(4)
          .gap(6)
          .overflow_y_scrollbar()
          .when(entries.length === 0, (el) => el.child(div().text_size(12.5).text_color(t.dim).child(empty)))
          .children(
            entries.map((m, i) =>
              v_flex()
                .id(`bm-${bot.id}-${i}`)
                .p(9)
                .gap(3)
                .flex_none()
                .rounded(8)
                .bg(m.role === "you" ? t.accent + "1c" : m.role === "error" ? t.blocked + "1c" : t.surface)
                .border_1()
                .border_color(m.role === "pending" ? t.working + "55" : t.border)
                .child(
                  h_flex()
                    .gap(6)
                    .items_center()
                    .child(div().text_size(11).text_color(t.dim).child(roleLabel(m, bot)))
                    .when(Boolean(m.ctx), (el) => el.child(div().text_size(10).text_color(t.dim).child("+ session"))),
                )
                .child(TextView.markdown(`bmt-${bot.id}-${i}`, String(m.text ?? "")).selectable(true).text_size(13))
                .when(Boolean(m.delivery) && Boolean(found), (el) =>
                  el.child(
                    h_flex()
                      .gap(6)
                      .items_center()
                      .pt(3)
                      .child(this.action(`bm-insert-${m.delivery.id}`, "Insert into OmO", (cx) => this.insert(found, m.delivery, cx)))
                      .when(Boolean(this.session.outcomes.get(`insert:${m.delivery.id}`)), (el) => el.child(this.outcome(t, `insert:${m.delivery.id}`))),
                  ),
                ),
            ),
          ),
      )
      .child(
        v_flex()
          .p(12)
          .gap(8)
          .flex_none()
          .border_t(1)
          .border_color(t.border)
          .when(sendable, (el) =>
            el.child(
              h_flex()
                .gap(8)
                .items_center()
                .child(this.toggle("bot-ctx", ctx, "Include this session", (cx) => { this.withContext.set(bot.id, !ctx); cx.notify(); }).when(!found, (el) => el.opacity(0.55)))
                .child(div().flex_1())
                .child(
                  this.action("bot-handoff", "Hand off this session", (cx) => this.handoff(bot, cx))
                    .when(!found, (el) => el.opacity(0.55))
                    .tooltip(found ? `Sends "${HANDOFF}" to ${name(bot)} with this session's context` : "Needs an OmO session in this tab"),
                )
                .child(this.sessionChip(t, "bot-session", found)),
            ),
          )
          .when(Boolean(sendOutcome), (el) => el.child(sendOutcome))
          .when(Boolean(this.session.outcomes.get(`app:${bot.id}`)), (el) => el.child(this.outcome(t, `app:${bot.id}`)))
          .child(
            h_flex()
              .gap(8)
              .items_center()
              .when(sendable && this.inputs.has(bot.id), (el) =>
                el
                  .child(
                    div()
                      .id("bot-input")
                      .flex_1()
                      .min_w(0)
                      .h(32)
                      .px(10)
                      .flex()
                      .items_center()
                      .rounded(8)
                      .border_1()
                      .border_color(t.input)
                      .bg(t.background)
                      .cursor_text()
                      .on_mouse_down("left", stop)
                      .child(Input.new(this.inputs.get(bot.id)).h_full().w_full().text_size(13).text_color(t.foreground)),
                  )
                  .child(this.action("bot-send", busy ? "Sending…" : "Send", (cx) => this.compose(bot.id, cx), !busy)),
              )
              .when(bot.adapter === "app", (el) => el.child(this.action("bot-app", `Open ${bot.app}`, (cx) => this.openApp(bot, cx))))
              .when(chat.length > 0, (el) =>
                el.child(
                  this.action("bot-clear", "Clear", (cx) => {
                    this.bots.clear(bot.id);
                    cx.notify();
                  }),
                ),
              ),
          ),
      );
  }
}
