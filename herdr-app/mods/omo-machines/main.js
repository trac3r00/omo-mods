import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, TextView } from "gpui-base";
import { exec, theme, props, closeOverlay, run, updates } from "herdr";
import {
  buildAddCommand,
  candidateDisplayName,
  formatConnectTarget,
  hostSubtitle,
  isRebuilt,
  machineDisplayName,
  machineStatus,
  olderCore,
  shellArg,
  splitMachines,
} from "./machines.js";
import { MachineStore } from "./store.js";

const I = (name) => `mods/workspace-chrome/${name}.svg`;
const escapeHtml = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export default class OmoMachines extends View {
  init(_props, cx) {
    this.store = new MachineStore({
      clearTyped: (target) => {
        if (this.typed.trim() === target) {
          this.typedInput.set_value("");
          this.typed = "";
        }
      },
    });
    this.netFilter = "all";
    this.showAll = false;
    this.edit = null;
    this.customOpen = false;
    this.customSpec = {
      sourceLabel: null,
      stateKey: "__custom__",
      useAlias: null,
      origHost: "",
      origUser: "",
      origPort: "22",
      user: "",
      host: "",
      port: "22",
      name: "",
      session: "",
      via: "",
      install: false,
    };
    this.openedMac = {};
    this.copied = null;
    this.filter = "";
    this.typed = "";
    this.focusedInput = "filter";
    this.handle = cx.focus_handle();

    this.filterInput = InputState.new({ placeholder: "Filter connected or detected machines…" });
    this.filterInput.on("change", (_e, cx) => {
      this.filter = this.filterInput.value();
      cx.notify();
    });
    this.filterInput.on("focus", (_e, cx) => { this.focusedInput = "filter"; cx.notify(); });
    this.filterInput.on("blur", (_e, cx) => { if (this.focusedInput === "filter") this.focusedInput = null; cx.notify(); });

    this.typedInput = InputState.new({ placeholder: "Quick connect: user@host[:port] or ssh alias" });
    this.typedInput.on("change", (_e, cx) => {
      this.typed = this.typedInput.value();
      cx.notify();
    });
    this.typedInput.on("submit", (_e, cx) => this.store.add(this.typed, cx));
    this.typedInput.on("focus", (_e, cx) => { this.focusedInput = "typed"; cx.notify(); });
    this.typedInput.on("blur", (_e, cx) => { if (this.focusedInput === "typed") this.focusedInput = null; cx.notify(); });

    this.renameInput = InputState.new({ placeholder: "Machine name" });
    this.renameInput.on("change", (_e, cx) => {
      if (this.edit?.action === "rename") this.edit.name = this.renameInput.value();
      cx.notify();
    });
    this.renameInput.on("submit", (_e, cx) => {
      if (this.edit?.action === "rename") this.machineAction(this.edit.machine, "rename", cx, this.edit.name);
    });
    this.renameInput.on("focus", (_e, cx) => { this.focusedInput = "rename"; cx.notify(); });
    this.renameInput.on("blur", (_e, cx) => { if (this.focusedInput === "rename") this.focusedInput = null; cx.notify(); });

    const bindCustom = (field, placeholder, key) => {
      const inp = InputState.new({ placeholder });
      inp.on("change", (_e, cx) => {
        this.customSpec[field] = inp.value();
        cx.notify();
      });
      inp.on("submit", (_e, cx) => this.submitCustom(cx));
      inp.on("focus", (_e, cx) => { this.focusedInput = key; cx.notify(); });
      inp.on("blur", (_e, cx) => { if (this.focusedInput === key) this.focusedInput = null; cx.notify(); });
      return inp;
    };
    this.cUserInput = bindCustom("user", "User (blank = ssh default)", "c-user");
    this.cHostInput = bindCustom("host", "Host, IP or SSH alias", "c-host");
    this.cPortInput = bindCustom("port", "22", "c-port");
    this.cNameInput = bindCustom("name", "Display label (--name, optional)", "c-name");
    this.cSessionInput = bindCustom("session", "Session (--session, optional)", "c-session");

    this.filterInput.focus();

    cx.spawn(async (cx) => {
      await this.store.loadAll(cx);
      cx.notify();
    });

    cx.timer.every(3000, (cx) => this.store.poll(cx));
  }

  openCustomComposer(candidate, cx) {
    const isCand = Boolean(candidate);
    const isNearby = Boolean(isCand && candidate.networkKind === "local" && candidate.hostKeys);
    const user = isCand ? String(candidate.user ?? "") : "";
    const host = isCand ? String(candidate.host || candidate.alias || "") : this.typed.trim();
    const port = isCand ? String(candidate.port || "22") : "22";
    const useAlias = isNearby
      ? (candidate.useAlias ?? null)
      : isCand && candidate.source === "ssh-config"
        ? candidate.alias
        : null;
    const suggestedName = isNearby
      ? String(candidate.name ?? "")
      : isCand && candidate.source === "ssh-config"
        ? candidate.alias
        : "";
    const session = isNearby ? String(candidate.session ?? "") : "";
    const install = isNearby ? Boolean(candidate.install) : false;
    this.customOpen = true;
    this.customSpec = {
      sourceLabel: isNearby ? (candidate.hostname || candidate.name || candidate.host) : isCand ? candidate.alias : null,
      stateKey: "__custom__",
      useAlias,
      origHost: host,
      origUser: user,
      origPort: port,
      user,
      host,
      port,
      name: suggestedName,
      session,
      via: "",
      install,
    };
    delete this.store.addState.__custom__;
    this.cUserInput.set_value(user);
    this.cHostInput.set_value(host);
    this.cPortInput.set_value(port);
    this.cNameInput.set_value(suggestedName);
    this.cSessionInput.set_value(session);
    if (isCand && !user) this.cUserInput.focus();
    else if (!host) this.cHostInput.focus();
    else this.cNameInput.focus();
    cx.notify();
  }

  closeCustomComposer(cx) {
    this.customOpen = false;
    delete this.store.addState.__custom__;
    this.handle.focus();
    cx.notify();
  }

  startCandidateConnect(candidate, cx) {
    if (candidate.hasExplicitUser) {
      this.store.add(formatConnectTarget(candidate), cx, candidate.id, {
        useAlias: candidate.source === "ssh-config" ? candidate.alias : null,
        host: candidate.host,
        user: candidate.user,
        port: candidate.port,
        proxyJump: candidate.proxyJump,
      });
      return;
    }
    this.openCustomComposer(candidate, cx);
  }

  submitCustom(cx) {
    const built = buildAddCommand(this.customSpec);
    if (!built.ok) {
      this.store.addState.__custom__ = built.error;
      cx.notify();
      return;
    }
    const spec = { ...this.customSpec };
    this.store.runAddCommand(built.args, built.target, built.command, "__custom__", cx, {
      name: () => spec.name?.trim(),
      close: () => { this.customOpen = false; },
      meta: {
        useAlias: spec.useAlias && built.target === spec.useAlias ? spec.useAlias : null,
        host: spec.host?.trim(),
        user: spec.user?.trim(),
        port: spec.port?.trim() || "22",
        name: spec.name?.trim(),
        session: spec.session?.trim(),
        via: spec.via?.trim(),
        install: Boolean(spec.install),
      },
    });
  }

  machineAction(machine, action, cx, name) {
    if (!this.store.beginAction(machine, action, name)) return;
    this.edit = null;
    this.handle.focus();
    cx.notify();
    this.store.runAction(machine, action, cx, name);
  }

  copy(text, cx) {
    cx.write_to_clipboard(text);
    this.copied = text;
    cx.notify();
  }

  close() {
    closeOverlay(props().overlay);
  }

  key(e, cx) {
    if (e.key !== "escape") return;
    cx.stop_propagation();
    if (this.customOpen) {
      this.closeCustomComposer(cx);
      return;
    }
    if (this.edit) {
      this.edit = null;
      this.handle.focus();
      cx.notify();
      return;
    }
    if (this.filter) {
      this.filter = "";
      this.filterInput.set_value("");
      cx.notify();
      return;
    }
    this.close();
  }

  chipBtn(t, id, label, onClick, opts = {}) {
    const tone = opts.tone ?? "neutral";
    const bg = tone === "accent" ? t.accent + "22" : tone === "danger" ? t.blocked + "1f" : t.raised;
    const fg = tone === "accent" ? t.accent : tone === "danger" ? t.blocked : t.muted;
    const border = tone === "accent" ? t.accent + "45" : tone === "danger" ? t.blocked + "45" : t.border;
    return div()
      .id(id)
      .h(22)
      .px(7)
      .flex()
      .items_center()
      .flex_none()
      .rounded(5)
      .border_1()
      .border_color(border)
      .bg(bg)
      .text_size(11)
      .font_medium()
      .text_color(fg)
      .cursor_pointer()
      .hover((s) =>
        tone === "danger"
          ? s.bg(t.blocked).text_color("#ffffff")
          : tone === "accent"
            ? s.bg(t.accent).text_color(t.accent_foreground)
            : s.bg(t.hover).text_color(t.foreground),
      )
      .when(Boolean(opts.tip), (el) => el.tooltip(opts.tip))
      .on_click((e, cx) => {
        cx.stop_propagation();
        onClick(e, cx);
      })
      .child(label);
  }

  netBadge(t, net) {
    if (!net) return null;
    const short = net.kind === "local" ? "LAN" : net.kind === "vpn" ? "VPN" : net.kind === "jump" ? "Jump" : "Remote";
    const fg = net.kind === "vpn" ? t.accent : net.kind === "local" ? t.done : t.muted;
    const bg = net.kind === "vpn" ? t.accent + "1e" : net.kind === "local" ? t.done + "1c" : t.raised;
    return div()
      .px(5)
      .h(16)
      .flex()
      .items_center()
      .rounded(4)
      .bg(bg)
      .text_size(10)
      .font_medium()
      .text_color(fg)
      .flex_none()
      .tooltip(net.resolvedIp ? `${net.label} (${net.resolvedIp})` : net.label)
      .child(short);
  }

  commandStrip(t, id, label, command) {
    return h_flex()
      .gap(6)
      .px(8)
      .py(5)
      .rounded(6)
      .bg(t.blocked + "12")
      .border_1()
      .border_color(t.blocked + "35")
      .items_center()
      .child(
        v_flex()
          .flex_1()
          .min_w(0)
          .gap(1)
          .child(div().text_size(11).text_color(t.blocked).child(label))
          .child(div().text_size(11.5).text_color(t.foreground).truncate().child(command)),
      )
      .child(this.chipBtn(t, id, this.copied === command ? "Copied" : "Copy", (_e, cx) => this.copy(command, cx)));
  }

  macCard(t, mac) {
    return v_flex()
      .p(8)
      .gap(5)
      .rounded(7)
      .bg(t.working + "14")
      .border_1()
      .border_color(t.working + "40")
      .child(div().text_size(11.5).font_semibold().text_color(t.foreground).child(`${mac.name} is a Mac: grant Full Disk Access once`))
      .child(div().text_size(11).text_color(t.muted).truncate().child(mac.core))
      .child(
        h_flex()
          .gap(6)
          .items_center()
          .child(
            this.chipBtn(
              t,
              `om-mac-${mac.name}`,
              `Open Settings on ${mac.name}`,
              (_e, cx) => {
                cx.spawn(async (cx) => {
                  const r = await exec("open", ["x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles"], { on: mac.name }).catch(() => null);
                  this.openedMac[mac.name] = r?.code === 0 ? "ok" : "error";
                  cx.notify();
                });
              },
              { tone: "accent" },
            ),
          )
          .when(this.openedMac[mac.name] === "ok", (el) => el.child(div().text_size(11).text_color(t.dim).child("Opened on remote screen.")))
          .when(this.openedMac[mac.name] === "error", (el) => el.child(div().text_size(11).text_color(t.blocked).child("Could not open Settings on remote Mac."))),
      );
  }

  failedReconnectCard(t, f) {
    const busy = Boolean(this.store.busy[f.name]);
    return v_flex()
      .id(`om-failed-reconnect-${f.name}`)
      .flex_none()
      .p(8)
      .gap(6)
      .rounded(7)
      .bg(t.blocked + "12")
      .border_1()
      .border_color(t.blocked + "40")
      .child(
        h_flex()
          .gap(6)
          .items_center()
          .child(div().size(7).rounded(4).flex_none().bg(t.blocked))
          .child(div().flex_1().min_w(0).text_size(12).font_semibold().text_color(t.foreground).truncate().child(`${f.name} — reconnect failed`))
          .when(busy, (el) => el.child(svg(I("spinner")).size(11).text_color(t.working).spin(900))),
      )
      .child(div().text_size(11.5).text_color(t.blocked).child(`${f.name} was removed, but reconnect failed: ${f.error}`))
      .child(div().px(6).py(4).rounded(5).bg(t.background).text_size(11).text_color(t.foreground).truncate().child(f.command))
      .child(
        h_flex()
          .gap(6)
          .items_center()
          .child(
            this.chipBtn(t, `om-reconnect-retry-${f.name}`, busy ? "Retrying…" : "Retry", (_e, cx) => {
              if (!busy) this.store.reconnect(f.machine, cx, { skipRemove: f.removed });
            }, { tone: "accent" }),
          )
          .when(f.interactive && !f.machine.via, (el) => el.child(this.authButton(t, `reconnect:${f.name}`, f.argv, f.name)))
          .child(
            this.chipBtn(t, `om-reconnect-copy-${f.name}`, this.copied === f.command ? "Copied" : "Copy cmd", (_e, cx) => this.copy(f.command, cx)),
          )
          .child(
            this.chipBtn(t, `om-reconnect-dismiss-${f.name}`, "Dismiss", (_e, cx) => {
              delete this.store.failedReconnects[f.name];
              cx.notify();
            }),
          ),
      );
  }

  localRow(t, localVersion) {
    return h_flex()
      .id("om-local")
      .h(38)
      .px(8)
      .gap(8)
      .items_center()
      .rounded(7)
      .bg(t.background + "80")
      .border_1()
      .border_color(t.border)
      .flex_none()
      .child(div().size(7).rounded(4).flex_none().bg(t.done))
      .child(svg(I("monitor")).size(13).flex_none().text_color(t.muted))
      .child(
        v_flex()
          .flex_1()
          .min_w(0)
          .gap(1)
          .child(div().text_size(12.5).font_medium().text_color(t.foreground).truncate().child("This computer"))
          .child(div().text_size(11).text_color(t.dim).truncate().child(`Local · ${localVersion ? `hc ${localVersion}` : "hc ready"}`)),
      )
      .child(
        this.chipBtn(
          t,
          "om-space-local",
          "+ Space",
          () => {
            run("space.new", { machine: "" });
            this.close();
          },
          { tone: "accent", tip: "Open new space on this computer" },
        ),
      );
  }

  sshSetupButton(t, machine, launch) {
    const open = () => {
      run("space.new", launch);
      this.close();
    };
    return this.chipBtn(t, `om-ssh-${machine.name}`, "Set up SSH", open, {
      tip: "Save an alias or set up key login in a local terminal",
    }).h(24).role("button").tab_index(0).accessibility_label(`Set up SSH for ${machine.name}`)
      .on_key_down((e, cx) => {
        if (e.key !== "enter" && e.key !== "space") return;
        cx.stop_propagation();
        open();
      });
  }

  configuredRow(t, m, localVersion) {
    const status = machineStatus(m);
    const dotColor = status.tone === "done" ? t.done : status.tone === "working" ? t.working : t.blocked;
    const busy = this.store.busy[m.name];
    const edit = this.edit?.machine === m.name ? this.edit : null;
    const result = this.store.results[m.name];
    const rebuilt = isRebuilt(m);
    const needsUpdate = olderCore(m.version, localVersion);
    const sub = [m.target, m.version ? `hc ${m.version}` : null].filter(Boolean).join(" · ");
    const net = this.store.connectedNetworks[m.name] ?? null;
    const displayName = machineDisplayName(m, net);

    const controls = h_flex().gap(4).items_center().flex_none();
    if (busy) {
      controls
        .child(svg(I("spinner")).size(11).text_color(t.working).spin(900))
        .child(
          div()
            .text_size(11)
            .text_color(t.muted)
            .child(busy === "update" ? "Updating…" : busy === "rename" ? "Renaming…" : busy === "reconnect" ? "Reconnecting…" : "Removing…"),
        );
    } else {
      if (status.connected) {
        controls.child(
          this.chipBtn(
            t,
            `om-space-${m.name}`,
            "+ Space",
            () => {
              run("space.new", { machine: m.name });
              this.close();
            },
            { tone: "accent", tip: `New space on ${m.name}` },
          ),
        );
      }
      if (rebuilt) {
        controls.child(
          this.chipBtn(t, `om-reconnect-${m.name}`, "Reconnect", (_e, cx) => this.store.reconnect(m, cx), {
            tone: "accent",
            tip: "Core was replaced; remove stale entry and reconnect",
          }),
        );
      }
      if (needsUpdate) {
        controls.child(
          this.chipBtn(t, `om-update-${m.name}`, "Update", (_e, cx) => this.machineAction(m.name, "update", cx), {
            tone: "accent",
            tip: `Update remote hc from ${m.version} to ${localVersion}`,
          }),
        );
      }
      const launch = this.store.sshSetup(m);
      if (launch) controls.child(this.sshSetupButton(t, m, launch));
      controls.child(
        this.chipBtn(
          t,
          `om-rename-${m.name}`,
          "Rename",
          (_e, cx) => {
            this.edit = { machine: m.name, action: "rename", name: m.name };
            this.renameInput.set_value(m.name);
            this.renameInput.focus();
            cx.notify();
          },
          { tip: "Rename machine label" },
        ),
      );
      controls.child(
        this.chipBtn(
          t,
          `om-rm-${m.name}`,
          "Remove",
          (_e, cx) => {
            this.edit = { machine: m.name, action: "rm" };
            cx.notify();
          },
          { tone: "danger", tip: "Forget this machine (its terminals stay alive)" },
        ),
      );
    }

    const row = v_flex()
      .id(`om-cfg-${m.name}`)
      .flex_none()
      .rounded(7)
      .border_1()
      .border_color(edit ? t.accent + "60" : t.border)
      .bg(t.background + "66")
      .px(8)
      .py(6)
      .gap(6)
      .child(
        h_flex()
          .gap(8)
          .items_center()
          .child(div().size(7).rounded(4).flex_none().bg(dotColor))
          .child(
            v_flex()
              .flex_1()
              .min_w(0)
              .gap(1)
              .child(
                h_flex()
                  .gap(6)
                  .items_center()
                  .min_w(0)
                  .child(div().text_size(12.5).font_medium().text_color(t.foreground).truncate().tooltip(displayName).child(displayName))
                  .when(Boolean(net), (el) => el.child(this.netBadge(t, net)))
                  .when(!status.connected, (el) =>
                    el.child(
                      div()
                        .px(5)
                        .h(16)
                        .flex()
                        .items_center()
                        .rounded(4)
                        .bg(dotColor + "20")
                        .text_size(10)
                        .font_medium()
                        .text_color(dotColor)
                        .flex_none()
                        .child(status.label),
                    ),
                  ),
              )
              .child(div().text_size(11).text_color(t.dim).truncate().child(sub || "ssh machine")),
          )
          .child(controls),
      );

    if (edit?.action === "rename") {
      row.child(
        h_flex()
          .gap(6)
          .items_center()
          .child(
            Input.new(this.renameInput)
              .flex_1()
              .h(26)
              .px(8)
              .rounded(6)
              .border_1()
              .border_color(this.focusedInput === "rename" ? t.accent : t.input)
              .bg(t.background)
              .text_size(12)
              .text_color(t.foreground),
          )
          .child(this.chipBtn(t, `om-save-${m.name}`, "Save", (_e, cx) => this.machineAction(m.name, "rename", cx, edit.name), { tone: "accent" }))
          .child(this.chipBtn(t, `om-cancel-${m.name}`, "Cancel", (_e, cx) => { this.edit = null; this.handle.focus(); cx.notify(); })),
      );
    } else if (edit?.action === "rm") {
      row.child(
        h_flex()
          .gap(6)
          .items_center()
          .px(6)
          .py(4)
          .rounded(6)
          .bg(t.blocked + "12")
          .child(div().flex_1().min_w(0).text_size(11.5).text_color(t.muted).child(`Remove ${m.name}? Terminals keep running there.`))
          .child(this.chipBtn(t, `om-cancel-${m.name}`, "Cancel", (_e, cx) => { this.edit = null; this.handle.focus(); cx.notify(); }))
          .child(this.chipBtn(t, `om-confirm-${m.name}`, "Remove", (_e, cx) => this.machineAction(m.name, "rm", cx), { tone: "danger" })),
      );
    }

    if (m.state === "needs_login") {
      const cmd = `hc machine login ${shellArg(m.name)}`;
      row.child(this.commandStrip(t, `om-login-copy-${m.name}`, "Needs login — run in terminal:", cmd));
    }
    if (m.keeps_running_after_logout === false) {
      const cmd = `sudo loginctl enable-linger -- ${shellArg(m.logout_linger_user ?? "<user>")}`;
      row.child(this.commandStrip(t, `om-linger-copy-${m.name}`, "Agents stop on disconnect — run once on host:", cmd));
    }
    if (this.store.macs[m.name]) {
      row.child(this.macCard(t, this.store.macs[m.name]));
    }
    if (result) {
      row.child(div().text_size(11.5).text_color(result.ok ? t.done : t.blocked).child(result.message));
    }

    return row;
  }

  historyRow(t, entry) {
    const key = `history:${entry.name}`;
    const state = this.store.addState[key];
    const launch = this.store.sshSetup(entry);
    return v_flex().flex_none().gap(4).px(8).py(5)
      .child(h_flex().items_center().gap(6)
        .child(v_flex().flex_1().min_w(0)
          .child(div().truncate().text_size(12).font_medium().text_color(t.foreground)
            .child(entry.session ? `${entry.name} · ${entry.session}` : entry.name))
          .child(div().truncate().text_size(11).text_color(t.muted).child(entry.target)))
        .child(this.chipBtn(t, `om-history-connect-${entry.name}`, state === "adding" ? "Connecting…" : "Connect",
          (_e, cx) => this.store.connectHistory(entry, cx)))
        .when(launch && state !== "adding", (el) => el.child(this.sshSetupButton(t, entry, launch)))
        .when(state !== "adding", (el) => el.child(this.chipBtn(t, `om-history-forget-${entry.name}`, "Forget",
          (_e, cx) => this.store.forgetHistory(entry, cx), { tip: "Remove from Quick Connect history only" }))))
      .when(Boolean(state && state !== "adding"), (el) => el.child(this.addMessage(t, key, entry.target)));
  }

  authButton(t, key, argv, label) {
    return this.chipBtn(t, `om-auth-${key}`, "Open terminal", () => {
      run("tab.new", { argv, name: `Connect ${label}` });
      this.close();
    });
  }

  addMessage(t, stateKey, fallbackTarget) {
    const raw = this.store.addState[stateKey];
    const text = typeof raw === "object" && raw !== null ? raw.text : String(raw);
    const command = typeof raw === "object" && raw !== null ? raw.command : `hc machine add ${shellArg(fallbackTarget)}`;
    const html = `<span>${escapeHtml(text)}</span>`;
    return h_flex()
      .gap(6)
      .px(8)
      .py(5)
      .rounded(6)
      .bg(t.blocked + "12")
      .border_1()
      .border_color(t.blocked + "35")
      .items_center()
      .child(
        div()
          .flex_1()
          .min_w(0)
          .text_size(11.5)
          .text_color(t.blocked)
          .child(TextView.html(`om-msg-${stateKey}`, html).selectable(true)),
      )
      .when(Boolean(raw?.argv), (el) => el.child(this.authButton(t, stateKey, raw.argv, raw.label)))
      .when(typeof raw === "object" && Boolean(raw?.command), (el) =>
        el.child(this.chipBtn(t, `om-copy-${fallbackTarget}`, this.copied === command ? "Copied" : "Copy cmd", (_e, cx) => this.copy(command, cx))),
      );
  }

  candidateRow(t, c, probe) {
    const st = this.store.addState[c.id];
    const adding = st === "adding";
    const isMismatch = probe?.status === "mismatch";
    const canConnect = probe?.connectable && !isMismatch;
    const rowKey = c.port === "22" ? c.alias : `${c.alias}:${c.port}`;
    const dotColor =
      probe?.status === "verified"
        ? t.done
        : probe?.status === "tailnet" || probe?.status === "via-jump" || probe?.status === "reachable"
          ? t.accent
          : isMismatch
            ? t.blocked
            : t.dim;
    const tag =
      probe?.status === "via-jump"
        ? `via ${c.proxyJump}`
        : probe?.status === "mismatch"
          ? "key mismatch"
          : probe?.status === "unverified"
            ? "unverified"
            : probe?.status === "unreachable"
              ? "offline"
              : c.source === "known-hosts"
                ? "history"
                : null;
    const displayName = candidateDisplayName(c, probe);
    const sub =
      c.source === "ssh-config"
        ? hostSubtitle(c)
        : [
            probe?.resolvedIp && !displayName.includes(probe.resolvedIp) ? probe.resolvedIp : null,
            c.port && c.port !== "22" ? `port ${c.port}` : null,
          ]
            .filter(Boolean)
            .join(" · ");

    const row = v_flex()
      .flex_none()
      .gap(4)
      .child(
        h_flex()
          .id(`om-avail-${rowKey}`)
          .h(sub ? 42 : 32)
          .px(8)
          .gap(6)
          .items_center()
          .rounded(6)
          .when(canConnect, (el) => el.hover((s) => s.bg(t.hover)))
          .when(!adding && canConnect, (el) => el.cursor_pointer().on_click((_e, cx) => this.startCandidateConnect(c, cx)))
          .child(div().size(6).rounded(3).flex_none().bg(dotColor).tooltip(probe?.reason ?? (c.source === "known-hosts" ? "Previously connected via SSH" : "SSH alias")))
          .child(v_flex().flex_1().min_w(0)
            .child(div().truncate().text_size(12.5).font_medium().text_color(canConnect ? t.foreground : t.muted).tooltip(displayName).child(displayName))
            .when(Boolean(sub), (el) => el.child(div().truncate().text_size(11.5).text_color(t.dim).tooltip(sub).child(sub))))
          .when(Boolean(tag), (el) =>
            el.child(
              div()
                .px(5)
                .h(16)
                .flex()
                .items_center()
                .rounded(4)
                .bg(isMismatch ? t.blocked + "20" : t.raised)
                .text_size(10)
                .text_color(isMismatch ? t.blocked : t.dim)
                .flex_none()
                .child(tag),
            ),
          )
          .when(!isMismatch && !adding, (el) =>
            el.child(
              this.chipBtn(t, `om-custom-${rowKey}`, "Custom", (_e, cx) => this.openCustomComposer(c, cx), {
                tip: `Customize user, port, label or options for ${c.alias}`,
              }),
            ),
          )
          .when(canConnect, (el) =>
            el.child(
              adding
                ? h_flex()
                    .gap(5)
                    .items_center()
                    .flex_none()
                    .text_size(11)
                    .text_color(t.muted)
                    .child(svg(I("spinner")).size(11).text_color(t.working).spin(900))
                    .child("Connecting…")
                : this.chipBtn(t, `om-add-${rowKey}`, "Connect", (_e, cx) => this.startCandidateConnect(c, cx), {
                    tone: c.hasExplicitUser ? "accent" : "neutral",
                    tip: c.hasExplicitUser ? `Connect ${c.alias}` : `Choose SSH user & connect ${c.alias}`,
                  }),
            ),
          ),
      );

    if (st && st !== "adding") {
      row.child(div().px(4).pb(2).child(this.addMessage(t, c.id, c.alias)));
    }
    return row;
  }

  quickReconnectCard(t, qr) {
    const st = this.store.addState.__quick_reconnect__;
    const busy = st === "adding" || Boolean(qr.existing && this.store.busy[qr.existing.name]);
    const sub = [qr.target, qr.record.session ? `session ${qr.record.session}` : null, qr.reason]
      .filter(Boolean)
      .join(" · ");

    return v_flex()
      .id("om-quick-reconnect-card")
      .flex_none()
      .px(10)
      .py(7)
      .gap(6)
      .rounded(8)
      .bg(t.done + "10")
      .border_1()
      .border_color(t.done + "40")
      .child(
        h_flex()
          .gap(8)
          .items_center()
          .child(div().size(7).rounded(4).flex_none().bg(t.done).tooltip(qr.reason))
          .child(
            v_flex()
              .flex_1()
              .min_w(0)
              .gap(1)
              .child(
                h_flex()
                  .gap(6)
                  .items_center()
                  .min_w(0)
                  .child(
                    div()
                      .px(5)
                      .h(16)
                      .flex()
                      .items_center()
                      .rounded(4)
                      .bg(t.done + "1c")
                      .text_size(10)
                      .font_medium()
                      .text_color(t.done)
                      .flex_none()
                      .child("Last nearby"),
                  )
                  .child(div().text_size(12.5).font_medium().text_color(t.foreground).truncate().child(qr.displayName))
                  .child(this.netBadge(t, qr.network)),
              )
              .child(div().text_size(11).text_color(t.dim).truncate().child(sub)),
          )
          .child(
            busy
              ? h_flex()
                  .gap(5)
                  .items_center()
                  .flex_none()
                  .text_size(11)
                  .text_color(t.muted)
                  .child(svg(I("spinner")).size(11).text_color(t.working).spin(900))
                  .child("Reconnecting…")
              : h_flex()
                  .gap(6)
                  .items_center()
                  .flex_none()
                  .child(
                    this.chipBtn(t, "om-quick-reconnect-custom", "Custom", (_e, cx) => this.openCustomComposer(qr.record, cx), {
                      tip: `Customize options for ${qr.displayName}`,
                    }),
                  )
                  .child(
                    this.chipBtn(t, "om-quick-reconnect", "Quick reconnect", (_e, cx) => this.store.quickReconnect(cx, qr), {
                      tone: "accent",
                      tip: qr.existing ? `Verify, remove the offline entry ${qr.existing.name}, then reconnect` : qr.command,
                    }),
                  )
                  .child(
                    this.chipBtn(t, "om-quick-reconnect-dismiss", "Dismiss", (_e, cx) => this.store.dismissQuickReconnect(cx), {
                      tip: "Hide quick reconnect for this session",
                    }),
                  ),
          ),
      )
      .when(Boolean(st && st !== "adding"), (el) => el.child(this.addMessage(t, "__quick_reconnect__", qr.target)));
  }

  customComposer(t) {
    const busy = this.store.addState.__custom__ === "adding";
    const preview = buildAddCommand(this.customSpec);
    const fieldBox = (input, key, flexProps) => {
      const box = div()
        .h(28)
        .px(8)
        .flex()
        .items_center()
        .rounded(6)
        .bg(t.background)
        .border_1()
        .border_color(this.focusedInput === key ? t.accent : t.input)
        .child(Input.new(input).w_full().h_full().text_size(12).text_color(t.foreground));
      return flexProps(box);
    };

    return v_flex()
      .id("om-custom-panel")
      .flex_none()
      .p(10)
      .gap(7)
      .rounded(9)
      .bg(t.surface)
      .border_1()
      .border_color(t.accent + "55")
      .child(
        h_flex()
          .gap(8)
          .items_center()
          .child(
            div()
              .text_size(12)
              .font_semibold()
              .text_color(t.foreground)
              .flex_none()
              .child(this.customSpec.sourceLabel ? `Custom connect · ${this.customSpec.sourceLabel}` : "Custom connect"),
          )
          .child(
            div()
              .flex_1()
              .min_w(0)
              .truncate()
              .text_size(11)
              .text_color(preview.ok ? t.dim : t.blocked)
              .child(preview.ok ? preview.command : preview.error),
          )
          .child(this.chipBtn(t, "om-custom-close", "Close", (_e, cx) => this.closeCustomComposer(cx))),
      )
      .child(
        h_flex()
          .gap(6)
          .items_center()
          .child(fieldBox(this.cUserInput, "c-user", (el) => el.w(150).flex_none()))
          .child(div().text_size(12).text_color(t.dim).flex_none().child("@"))
          .child(fieldBox(this.cHostInput, "c-host", (el) => el.flex_1().min_w(0)))
          .child(div().text_size(12).text_color(t.dim).flex_none().child(":"))
          .child(fieldBox(this.cPortInput, "c-port", (el) => el.w(68).flex_none())),
      )
      .child(
        h_flex()
          .gap(6)
          .items_center()
          .child(fieldBox(this.cNameInput, "c-name", (el) => el.flex_1().min_w(0)))
          .child(fieldBox(this.cSessionInput, "c-session", (el) => el.w(180).flex_none()))
          .child(
            div()
              .id("om-custom-install")
              .h(28)
              .px(8)
              .flex()
              .items_center()
              .gap(5)
              .flex_none()
              .rounded(6)
              .border_1()
              .border_color(this.customSpec.install ? t.accent : t.border)
              .bg(this.customSpec.install ? t.accent + "22" : t.raised)
              .text_size(11)
              .text_color(this.customSpec.install ? t.accent : t.muted)
              .cursor_pointer()
              .tooltip("Auto-install herdr-core on the remote machine if missing (--install)")
              .on_click((_e, cx) => {
                this.customSpec.install = !this.customSpec.install;
                cx.notify();
              })
              .child(this.customSpec.install ? "✓ --install" : "--install"),
          )
          .child(
            div()
              .id("om-custom-submit")
              .h(28)
              .px(12)
              .flex()
              .items_center()
              .flex_none()
              .rounded(6)
              .bg(t.solid)
              .text_color(t.solid_foreground)
              .text_size(12)
              .font_medium()
              .when(!preview.ok || busy, (el) => el.opacity(0.45))
              .cursor_pointer()
              .on_click((_e, cx) => { if (!busy) this.submitCustom(cx); })
              .child(busy ? "Connecting…" : "Connect"),
          ),
      )
      .when(Boolean(this.store.addState.__custom__ && this.store.addState.__custom__ !== "adding"), (el) =>
        el.child(this.addMessage(t, "__custom__", this.customSpec.host || "machine")),
      );
  }

  render() {
    const t = theme();
    const localVersion = updates()?.core?.version ?? null;
    const { configured, available, other, mismatched, groups, counts } = splitMachines(this.store.added ?? [], this.store.hosts ?? [], this.filter, {
      knownEntries: this.store.knownEntries,
      probeResults: this.store.probeResults,
      connectedNetworks: this.store.connectedNetworks,
      hiddenConnectedIds: this.store.hiddenConnectedIds,
      dedupedIds: this.store.dedupedIds,
      netFilter: this.netFilter,
    });
    const q = this.filter.trim().toLowerCase();
    const showLocal = !q || "this computer local".includes(q);
    const quickReconnect = this.store.getQuickReconnect();
    const showQuickReconnect =
      Boolean(quickReconnect) &&
      (this.netFilter === "all" || this.netFilter === "local") &&
      (!q ||
        [
          quickReconnect.displayName,
          quickReconnect.target,
          quickReconnect.record.name,
          quickReconnect.record.hostname,
          quickReconnect.record.host,
          quickReconnect.record.ip,
          quickReconnect.network?.resolvedIp,
          "last nearby local",
        ].some((v) => String(v ?? "").toLowerCase().includes(q)));
    const failedReconnects = Object.values(this.store.failedReconnects);
    const history = !this.store.added || this.store.loadError ? [] : this.store.history.filter((entry) =>
      !this.store.added.some((m) => m.name === entry.name || m.target === entry.target) &&
      !this.store.failedReconnects[entry.name] &&
      (!q || `${entry.name} ${entry.target} ${entry.session}`.toLowerCase().includes(q)));
    const showingOther = this.showAll || Boolean(q && available.length === 0 && other.length > 0);
    const extraCount = counts.totalOther + counts.totalMismatched;
    const matchCount = history.length + configured.length + available.length + (showingOther ? other.length : 0) +
      (this.showAll ? mismatched.length : 0) + Number(showLocal) + Number(showQuickReconnect);
    const typedTarget = this.typed.trim();

    const pill = (dotColor, text, tone = "neutral") =>
      h_flex()
        .h(20)
        .px(7)
        .gap(5)
        .items_center()
        .rounded(5)
        .bg(tone === "warn" ? t.blocked + "1c" : t.raised)
        .text_size(11)
        .text_color(tone === "warn" ? t.blocked : t.muted)
        .flex_none()
        .when(Boolean(dotColor), (el) => el.child(div().size(6).rounded(3).bg(dotColor)))
        .child(text);

    const netTab = (id, label, count) => {
      const active = this.netFilter === id;
      return div()
        .id(`om-net-${id}`)
        .h(22)
        .px(7)
        .flex()
        .items_center()
        .gap(4)
        .rounded(5)
        .bg(active ? t.accent + "24" : t.raised)
        .border_1()
        .border_color(active ? t.accent + "60" : t.border)
        .text_size(11)
        .font_medium()
        .text_color(active ? t.accent : t.muted)
        .cursor_pointer()
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        .on_click((_e, cx) => {
          this.netFilter = id;
          cx.notify();
        })
        .child(label)
        .child(div().text_size(10).text_color(active ? t.accent : t.dim).child(String(count)));
    };

    const connectedSummary = counts.offlineCount
      ? `${counts.connectedCount}/${counts.totalConfigured} connected`
      : `${counts.connectedCount} connected`;

    const groupedRows =
      this.netFilter === "all" && groups.length > 1
        ? groups.flatMap((g) => [
            h_flex()
              .flex_none()
              .px(8)
              .pt(6)
              .pb(2)
              .gap(6)
              .items_center()
              .child(
                div()
                  .size(6)
                  .rounded(3)
                  .bg(g.kind === "local" ? t.done : g.kind === "vpn" ? t.accent : t.muted),
              )
              .child(div().text_size(10.5).font_semibold().text_color(t.muted).child(g.label))
              .child(div().text_size(10).text_color(t.dim).child(String(g.items.length))),
            ...g.items.map((c) => this.candidateRow(t, c, this.store.probeResults?.[c.id])),
          ])
        : available.map((c) => this.candidateRow(t, c, this.store.probeResults?.[c.id]));

    return v_flex()
      .id("omo-machines")
      .track_focus(this.handle)
      .on_key_down((e, cx) => this.key(e, cx))
      .size_full()
      .min_h(0)
      .p(16)
      .gap(10)
      .bg(t.popover)
      .text_color(t.foreground)
      .child(
        h_flex()
          .flex_none()
          .items_center()
          .gap(8)
          .child(svg(I("server")).size(16).flex_none().text_color(t.accent))
          .child(div().text_size(15).font_semibold().text_color(t.foreground).flex_none().child("Manage machine"))
          .child(pill(counts.connectedCount > 0 ? t.done : t.dim, connectedSummary))
          .child(pill(this.store.probing ? t.working : counts.totalAvailable > 0 ? t.accent : t.dim, this.store.probing ? "Scanning…" : `${counts.totalAvailable} detected`))
          .when(counts.totalMismatched > 0, (el) =>
            el.child(
              pill(t.blocked, `${counts.totalMismatched} mismatched ${this.showAll ? "blocked" : "hidden"}`, "warn").tooltip(
                "Private/known host(s) answered with a different SSH host key (likely another network sharing the same IP range) and were blocked.",
              ),
            ),
          )
          .when(Boolean(localVersion), (el) => el.child(pill(null, `hc ${localVersion}`)))
          .child(div().flex_1())
          .child(
            div()
              .id("om-refresh")
              .h(24)
              .px(8)
              .flex()
              .items_center()
              .gap(5)
              .rounded(6)
              .border_1()
              .border_color(t.border)
              .bg(t.raised)
              .text_size(11.5)
              .text_color(t.muted)
              .cursor_pointer()
              .hover((s) => s.bg(t.hover).text_color(t.foreground))
              .on_click((_e, cx) => {
                if (this.store.refreshing || this.store.probing) return;
                cx.spawn(async (cx) => {
                  await this.store.loadAll(cx);
                  cx.notify();
                });
              })
              .when(this.store.refreshing || this.store.probing, (el) => el.child(svg(I("spinner")).size(11).text_color(t.working).spin(900)))
              .child(this.store.refreshing || this.store.probing ? "Scanning…" : "Rescan"),
          )
          .child(
            div()
              .id("om-esc")
              .h(24)
              .px(7)
              .flex()
              .items_center()
              .rounded(5)
              .text_size(11)
              .text_color(t.dim)
              .cursor_pointer()
              .hover((s) => s.bg(t.hover).text_color(t.foreground))
              .on_click(() => this.close())
              .child("Esc"),
          ),
      )
      .child(
        h_flex()
          .flex_none()
          .h(32)
          .px(10)
          .gap(8)
          .items_center()
          .rounded(8)
          .bg(t.background)
          .border_1()
          .border_color(this.focusedInput === "filter" ? t.accent : t.input)
          .child(svg(I("search")).size(13).flex_none().text_color(q ? t.accent : t.dim))
          .child(Input.new(this.filterInput).flex_1().h_full().text_size(12.5).text_color(t.foreground))
          .when(Boolean(q), (el) =>
            el
              .child(div().text_size(11).text_color(t.dim).flex_none().child(`${matchCount} ${matchCount === 1 ? "match" : "matches"}`))
              .child(
                div()
                  .id("om-filter-clear")
                  .size(18)
                  .flex()
                  .items_center()
                  .justify_center()
                  .rounded(4)
                  .text_color(t.dim)
                  .cursor_pointer()
                  .hover((s) => s.bg(t.hover).text_color(t.foreground))
                  .on_click((_e, cx) => {
                    this.filter = "";
                    this.filterInput.set_value("");
                    cx.notify();
                  })
                  .child(svg(I("x")).size(11)),
              ),
          ),
      )
      .when(showQuickReconnect, (el) => el.child(this.quickReconnectCard(t, quickReconnect)))
      .child(
        div()
          .flex()
          .flex_row()
          .flex_1()
          .min_h(0)
          .gap(12)
          .child(
            v_flex()
              .flex_1()
              .h_full()
              .min_w(0)
              .min_h(0)
              .rounded(10)
              .border_1()
              .border_color(t.border)
              .bg(t.surface)
              .child(
                h_flex()
                  .flex_none()
                  .h(32)
                  .px(10)
                  .gap(6)
                  .items_center()
                  .border_b(1)
                  .border_color(t.border)
                  .child(div().text_size(12).font_semibold().text_color(t.foreground).child("Connected & configured"))
                  .child(div().px(5).h(17).flex().items_center().rounded(4).bg(t.raised).text_size(10.5).text_color(t.muted).child(String(counts.totalConfigured)))
                  .child(div().flex_1())
                  .child(div().text_size(11).text_color(t.dim).child("Local + remote")),
              )
              .child(
                v_flex()
                  .id("om-connected")
                  .flex_1()
                  .min_h(0)
                  .p(6)
                  .gap(5)
                  .overflow_y_scroll()
                  .when(showLocal, (el) => el.child(this.localRow(t, localVersion)))
                  .when(this.store.added === null && !this.store.loadError, (el) =>
                    el.child(
                      h_flex()
                        .px(8)
                        .py(8)
                        .gap(6)
                        .items_center()
                        .child(svg(I("spinner")).size(12).text_color(t.working).spin(900))
                        .child(div().text_size(12).text_color(t.dim).child("Reading machines…")),
                    ),
                  )
                  .when(Boolean(this.store.loadError), (el) =>
                    el.child(
                      h_flex()
                        .px(8)
                        .py(6)
                        .gap(8)
                        .rounded(6)
                        .bg(t.blocked + "14")
                        .items_center()
                        .child(div().flex_1().min_w(0).text_size(11.5).text_color(t.blocked).child(this.store.loadError))
                        .child(this.chipBtn(t, "om-retry", "Retry", (_e, cx) => cx.spawn(async (cx) => { await this.store.refreshMachines(); cx.notify(); }))),
                    ),
                  )
                  .children(failedReconnects.map((f) => this.failedReconnectCard(t, f)))
                  .children(configured.map((m) => this.configuredRow(t, m, localVersion)))
                  .when(history.length > 0, (el) => el
                    .child(div().px(8).pt(6).text_size(11).font_semibold().text_color(t.muted).child("Quick Connect"))
                    .children(history.map((entry) => this.historyRow(t, entry))))
                  .when(this.store.added !== null && !history.length && configured.length === 0 && failedReconnects.length === 0 && !this.store.loadError && !(q && showLocal), (el) =>
                    el.child(
                      div()
                        .px(8)
                        .py(10)
                        .text_size(12)
                        .text_color(t.dim)
                        .child(q ? "No matching connected machines." : "No remote machines added yet. Pick a detected host on the right or connect below."),
                    ),
                  ),
              ),
          )
          .child(
            v_flex()
              .flex_1()
              .h_full()
              .min_w(0)
              .min_h(0)
              .rounded(10)
              .border_1()
              .border_color(t.border)
              .bg(t.surface)
              .child(
                h_flex()
                  .flex_none()
                  .h(32)
                  .px(10)
                  .gap(6)
                  .items_center()
                  .border_b(1)
                  .border_color(t.border)
                  .child(div().text_size(12).font_semibold().text_color(t.foreground).child("Detected & connectable"))
                  .child(div().px(5).h(17).flex().items_center().rounded(4).bg(t.raised).text_size(10.5).text_color(t.muted).child(String(counts.totalAvailable)))
                  .child(div().flex_1())
                  .when(extraCount > 0, (el) =>
                    el.child(
                      div()
                        .id("om-toggle-other")
                        .px(6)
                        .h(20)
                        .flex()
                        .items_center()
                        .rounded(5)
                        .bg(this.showAll ? t.accent + "22" : t.raised)
                        .text_size(10.5)
                        .text_color(this.showAll ? t.accent : t.muted)
                        .cursor_pointer()
                        .hover((s) => s.bg(t.hover).text_color(t.foreground))
                        .on_click((_e, cx) => {
                          this.showAll = !this.showAll;
                          cx.notify();
                        })
                        .child(this.showAll ? "Hide others" : `Offline / unverified (${extraCount})`),
                    ),
                  )
                  .when(extraCount === 0, (el) =>
                    el.child(div().text_size(11).text_color(t.dim).child(this.store.probing ? "Verifying host keys…" : "SSH aliases & history")),
                  ),
              )
              .child(
                h_flex()
                  .flex_none()
                  .px(8)
                  .py(5)
                  .gap(5)
                  .items_center()
                  .border_b(1)
                  .border_color(t.border)
                  .child(netTab("all", "All", counts.totalAvailable))
                  .child(netTab("local", "Local", counts.byNetwork.local))
                  .child(netTab("vpn", "Tailscale / VPN", counts.byNetwork.vpn))
                  .when(counts.byNetwork.jump > 0, (el) => el.child(netTab("jump", "Jump", counts.byNetwork.jump)))
                  .when(counts.byNetwork.remote > 0, (el) => el.child(netTab("remote", "Remote", counts.byNetwork.remote))),
              )
              .child(
                v_flex()
                  .id("om-available")
                  .flex_1()
                  .min_h(0)
                  .p(6)
                  .gap(2)
                  .overflow_y_scroll()
                  .when(this.store.hosts === null || (this.store.probing && this.store.probeResults === null), (el) =>
                    el.child(
                      h_flex()
                        .px(8)
                        .py(8)
                        .gap(6)
                        .items_center()
                        .child(svg(I("spinner")).size(12).text_color(t.working).spin(900))
                        .child(div().text_size(12).text_color(t.dim).child("Detecting reachable hosts & verifying SSH keys…")),
                    ),
                  )
                  .when(Boolean(this.store.probeError), (el) =>
                    el.child(div().px(8).py(4).text_size(11).text_color(t.working).child(`${this.store.probeError} Rescan or review offline entries.`)),
                  )
                  .children(groupedRows)
                  .when(this.store.hosts !== null && !this.store.probing && available.length === 0 && !showingOther, (el) =>
                    el.child(
                      div()
                        .px(8)
                        .py(10)
                        .text_size(12)
                        .text_color(t.dim)
                        .child(
                          q
                            ? "No matching detected machines on this network."
                            : this.netFilter !== "all"
                              ? "No detected machines in this network category."
                              : counts.totalOther > 0
                                ? "No verified hosts reachable on this network right now. Toggle Offline / unverified above or connect below."
                                : "No additional reachable machines detected.",
                        ),
                    ),
                  )
                  .when(showingOther && other.length > 0, (el) =>
                    el
                      .child(
                        div()
                          .px(8)
                          .pt(available.length ? 8 : 2)
                          .pb(4)
                          .text_size(10.5)
                          .font_semibold()
                          .text_color(t.dim)
                          .child(`Offline or unverified on this network (${other.length})`),
                      )
                      .children(other.map((c) => this.candidateRow(t, c, this.store.probeResults?.[c.id]))),
                  )
                  .when(this.showAll && mismatched.length > 0, (el) =>
                    el
                      .child(
                        div()
                          .px(8)
                          .pt(8)
                          .pb(4)
                          .text_size(10.5)
                          .font_semibold()
                          .text_color(t.blocked)
                          .child(`Blocked — host key mismatch (${mismatched.length})`),
                      )
                      .children(mismatched.map((c) => this.candidateRow(t, c, this.store.probeResults?.[c.id]))),
                  ),
              ),
          ),
      )
      .when(this.customOpen, (el) => el.child(this.customComposer(t)))
      .child(
        v_flex()
          .flex_none()
          .gap(6)
          .child(
            h_flex()
              .gap(8)
              .items_center()
              .child(
                Input.new(this.typedInput)
                  .flex_1()
                  .h(32)
                  .px(10)
                  .rounded(8)
                  .border_1()
                  .border_color(this.focusedInput === "typed" ? t.accent : t.input)
                  .bg(t.background)
                  .text_size(12.5)
                  .text_color(t.foreground),
              )
              .child(
                div()
                  .id("om-add-typed")
                  .h(32)
                  .px(14)
                  .flex()
                  .items_center()
                  .rounded(8)
                  .bg(t.solid)
                  .text_color(t.solid_foreground)
                  .text_size(12.5)
                  .font_medium()
                  .when(!typedTarget, (el) => el.opacity(0.4))
                  .cursor_pointer()
                  .on_click((_e, cx) => this.store.add(this.typed, cx))
                  .child(this.store.addState[typedTarget] === "adding" ? "Connecting…" : "Connect"),
              )
              .child(
                div()
                  .id("om-open-custom")
                  .h(32)
                  .px(10)
                  .flex()
                  .items_center()
                  .rounded(8)
                  .border_1()
                  .border_color(this.customOpen ? t.accent : t.border)
                  .bg(this.customOpen ? t.accent + "22" : t.raised)
                  .text_size(12)
                  .font_medium()
                  .text_color(this.customOpen ? t.accent : t.muted)
                  .cursor_pointer()
                  .hover((s) => s.bg(t.hover).text_color(t.foreground))
                  .tooltip("Connect directly with custom user, port, label, session or --install")
                  .on_click((_e, cx) => {
                    if (this.customOpen) this.closeCustomComposer(cx);
                    else this.openCustomComposer(null, cx);
                  })
                  .child("Custom…"),
              )
              .child(
                div()
                  .id("om-settings")
                  .h(32)
                  .px(10)
                  .flex()
                  .items_center()
                  .gap(5)
                  .rounded(8)
                  .border_1()
                  .border_color(t.border)
                  .bg(t.raised)
                  .text_size(12)
                  .text_color(t.muted)
                  .cursor_pointer()
                  .hover((s) => s.bg(t.hover).text_color(t.foreground))
                  .tooltip("Open Herdr Settings → Machines")
                  .on_click(() => {
                    this.close();
                    run("app.settings", { section: "machines" });
                  })
                  .child(svg(I("settings")).size(13))
                  .child("Settings"),
              ),
          )
          .when(Boolean(typedTarget && this.store.addState[typedTarget] && this.store.addState[typedTarget] !== "adding"), (el) =>
            el.child(this.addMessage(t, typedTarget, typedTarget)),
          )
          .when(Boolean(this.store.notice), (el) =>
            el.child(
              h_flex()
                .px(8)
                .py(4)
                .rounded(6)
                .bg((this.store.notice.ok ? t.done : t.blocked) + "14")
                .items_center()
                .child(div().flex_1().text_size(11.5).text_color(this.store.notice.ok ? t.done : t.blocked).child(this.store.notice.message)),
            ),
          ),
      );
  }
}
