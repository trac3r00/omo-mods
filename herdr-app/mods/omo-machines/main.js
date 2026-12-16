import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, TextView } from "gpui-base";
import { appHome, hc, exec, home, readTextFile, theme, props, closeOverlay, run, updates } from "herdr";
import {
  buildAddCommand,
  candidateNetwork,
  formatConnectTarget,
  hostSubtitle,
  isRebuilt,
  machineStatus,
  mergeCandidates,
  needsInteractiveAuth,
  olderCore,
  parseKnownHosts,
  parseSshConfig,
  shellArg,
  splitMachines,
  validateTarget,
} from "./machines.js";

const I = (name) => `mods/workspace-chrome/${name}.svg`;
const escapeHtml = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

async function expandGlob(pattern) {
  const glob = /^[a-z]:/i.test(pattern) ? pattern.replace(/\\/g, "/") : pattern;
  const r = await exec("sh", ["-c", 'IFS=; for p in "$@"; do for f in $p; do [ -f "$f" ] && printf "%s\\n" "$f"; done; done', "sh", glob]).catch(() => null);
  return (r?.stdout ?? "").split("\n").filter(Boolean);
}

async function loadPaths() {
  const raw = await readTextFile(`${appHome()}/mods/omo-machines/paths.json`).catch(() => null);
  try {
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

export default class OmoMachines extends View {
  init(_props, cx) {
    this.hosts = null;
    this.knownEntries = new Map();
    this.added = null;
    this.loadError = null;
    this.probeResults = null;
    this.connectedNetworks = {};
    this.hiddenConnectedIds = new Set();
    this.dedupedIds = new Set();
    this.probing = false;
    this.probeError = null;
    this.netFilter = "all";
    this.showAll = false;
    this.addState = {};
    this.pending = new Map();
    this.busy = {};
    this.results = {};
    this.failedReconnects = {};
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
    this.notice = null;
    this.macs = {};
    this.openedMac = {};
    this.copied = null;
    this.refreshing = false;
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
    this.typedInput.on("submit", (_e, cx) => this.add(this.typed, cx));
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
      await this.loadAll(cx);
      cx.notify();
    });

    cx.timer.every(3000, (cx) => {
      if (this.refreshing) return;
      this.refreshing = true;
      cx.spawn(async (cx) => {
        try {
          await this.refreshMachines();
          cx.notify();
        } finally {
          this.refreshing = false;
        }
      });
    });
  }

  async loadAll(cx) {
    this.refreshing = true;
    try {
      const [configText, knownText] = await Promise.all([
        readTextFile(`${home()}/.ssh/config`).catch(() => null),
        readTextFile(`${home()}/.ssh/known_hosts`).catch(() => null),
        this.refreshMachines(),
      ]);
      this.hosts = await parseSshConfig(
        configText,
        (f) => readTextFile(f).catch(() => null),
        expandGlob,
        home(),
      );
      this.knownEntries = parseKnownHosts(knownText).entries;
      cx?.notify();
      await this.runProbe();
    } finally {
      this.refreshing = false;
    }
  }

  async runProbe() {
    if (this.probing) return;
    this.probing = true;
    this.probeError = null;
    try {
      const candidates = mergeCandidates(this.hosts ?? [], this.knownEntries, this.added ?? []);
      if (candidates.length === 0 && !(this.added ?? []).length) {
        this.probeResults = {};
        this.connectedNetworks = {};
        this.hiddenConnectedIds = new Set();
        this.dedupedIds = new Set();
        return;
      }
      const p = await loadPaths();
      const bunBin = p.bunPath || `${home()}/.bun/bin/bun`;
      const probeScript = `${appHome()}/mods/omo-machines/probe.mjs`;
      const payload = JSON.stringify({
        home: home(),
        connected: this.added ?? [],
        knownHostsPath: `${home()}/.ssh/known_hosts`,
        sshConfigPath: `${home()}/.ssh/config`,
      });
      const r = await exec(bunBin, [probeScript, payload], { timeout: 10000 }).catch(() => null);
      if (r?.code === 0 && r.stdout) {
        const parsed = JSON.parse(r.stdout);
        this.probeResults = parsed.results ?? {};
        this.connectedNetworks = parsed.connectedNetworks ?? {};
        this.hiddenConnectedIds = new Set(parsed.hiddenConnectedIds ?? []);
        this.dedupedIds = new Set(parsed.dedupedIds ?? []);
      } else {
        this.probeError = "Local reachability scan unavailable.";
        this.probeResults = null;
      }
    } catch {
      this.probeError = "Local reachability scan failed.";
      this.probeResults = null;
    } finally {
      this.probing = false;
    }
  }

  async refreshMachines() {
    try {
      const r = await hc(["machine", "ls", "--json"]);
      if (r.code !== 0) throw new Error((r.stderr || r.stdout || "Couldn't read machines.").trim());
      const list = JSON.parse(r.stdout).machines;
      if (!Array.isArray(list)) throw new Error("Couldn't read machines.");
      this.added = list.filter((m) => !m.temporary);
      this.loadError = null;
    } catch (e) {
      this.loadError = String(e?.message ?? e);
      if (this.added === null) this.added = [];
    }
    for (const [target, stateKey] of [...this.pending.entries()]) {
      const found = (this.added ?? []).find((m) => m.target === target || m.name === target || m.host === target);
      if (!found) continue;
      this.pending.delete(target);
      delete this.addState[stateKey];
      delete this.addState[target];
      if (this.typed.trim() === target) {
        this.typedInput.set_value("");
        this.typed = "";
      }
      await this.checkMac(target);
    }
    for (const name of Object.keys(this.failedReconnects)) {
      if ((this.added ?? []).some((m) => m.name === name)) delete this.failedReconnects[name];
    }
  }

  async checkMac(target) {
    const m = (this.added ?? []).find((x) => x.target === target || x.name === target || x.host === target);
    if (!m) return;
    const r = await exec("sh", ["-c", 'uname; command -v herdr-core || echo "$HOME/.local/bin/herdr-core"'], { on: m.name }).catch(() => null);
    const [os, core] = (r?.stdout ?? "").trim().split("\n");
    if (os === "Darwin") this.macs[m.name] = { name: m.name, core: core || "~/.local/bin/herdr-core" };
  }

  openCustomComposer(candidate, cx) {
    const isCand = Boolean(candidate);
    const user = isCand ? String(candidate.user ?? "") : "";
    const host = isCand ? String(candidate.host || candidate.alias || "") : this.typed.trim();
    const port = isCand ? String(candidate.port || "22") : "22";
    const suggestedName = isCand && candidate.source === "ssh-config" ? candidate.alias : "";
    this.customOpen = true;
    this.customSpec = {
      sourceLabel: isCand ? candidate.alias : null,
      stateKey: "__custom__",
      useAlias: isCand && candidate.source === "ssh-config" ? candidate.alias : null,
      origHost: host,
      origUser: user,
      origPort: port,
      user,
      host,
      port,
      name: suggestedName,
      session: "",
      via: "",
      install: false,
    };
    delete this.addState.__custom__;
    this.cUserInput.set_value(user);
    this.cHostInput.set_value(host);
    this.cPortInput.set_value(port);
    this.cNameInput.set_value(suggestedName);
    this.cSessionInput.set_value("");
    if (isCand && !user) this.cUserInput.focus();
    else if (!host) this.cHostInput.focus();
    else this.cNameInput.focus();
    cx.notify();
  }

  closeCustomComposer(cx) {
    this.customOpen = false;
    delete this.addState.__custom__;
    this.handle.focus();
    cx.notify();
  }

  startCandidateConnect(candidate, cx) {
    if (candidate.hasExplicitUser) {
      this.add(formatConnectTarget(candidate), cx, candidate.id);
      return;
    }
    this.openCustomComposer(candidate, cx);
  }

  submitCustom(cx) {
    const built = buildAddCommand(this.customSpec);
    if (!built.ok) {
      this.addState.__custom__ = built.error;
      cx.notify();
      return;
    }
    this.runAddCommand(built.args, built.target, built.command, "__custom__", cx, true);
  }

  add(rawTarget, cx, stateKey = null) {
    const checked = validateTarget(rawTarget);
    const key = stateKey ?? (checked.ok ? checked.target : String(rawTarget ?? "").trim());
    if (!checked.ok) {
      if (key) {
        this.addState[key] = checked.error;
        cx.notify();
      }
      return;
    }
    const target = checked.target;
    const args = ["machine", "add", target];
    const cmd = `hc machine add ${shellArg(target)}`;
    this.runAddCommand(args, target, cmd, key, cx, false);
  }

  runAddCommand(displayArgs, target, displayCommand, key, cx, closeComposerOnSuccess) {
    if (this.addState[key] === "adding") return;
    this.pending.delete(target);
    this.notice = null;
    this.addState[key] = "adding";
    cx.notify();
    cx.spawn(async (cx) => {
      const r = await hc([...displayArgs, "--json"]).catch((e) => ({ code: 1, stderr: String(e), stdout: "" }));
      let why = null;
      if (r.code !== 0) {
        try {
          why = JSON.parse(r.stdout || r.stderr).error ?? { message: (r.stderr || r.stdout).trim() };
        } catch {
          why = { message: (r.stderr || r.stdout || "No response from host.").trim() };
        }
      } else if (/^\s*(Add a machine|Usage:)/i.test(r.stdout ?? "")) {
        why = { message: "Invalid target." };
      }
      if (!why) {
        delete this.addState[key];
        if (this.typed.trim() === target) {
          this.typedInput.set_value("");
          this.typed = "";
        }
        if (closeComposerOnSuccess) this.customOpen = false;
        this.notice = { ok: true, message: `Connected ${this.customSpec.name?.trim() && closeComposerOnSuccess ? this.customSpec.name.trim() : target}.` };
        await this.refreshMachines();
        await this.checkMac(target);
        cx.notify();
        await this.runProbe();
      } else {
        if (needsInteractiveAuth(why)) {
          this.pending.set(target, key);
          this.addState[key] = {
            text: `Needs terminal auth or herdr-core setup. Run \`${displayCommand}\` in a terminal.`,
            command: displayCommand,
          };
        } else {
          this.addState[key] = why.message || "Connection failed.";
        }
        await this.refreshMachines();
      }
      cx.notify();
    });
  }

  machineAction(machine, action, cx, name) {
    if (this.busy[machine]) return;
    if (action === "rename" && (!name?.trim() || name.trim() === machine)) return;
    this.busy[machine] = action;
    delete this.results[machine];
    this.edit = null;
    this.handle.focus();
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const args = ["machine", action, machine];
        if (action === "rename") args.push(name.trim());
        const r = await hc(args);
        let payload = null;
        try { payload = JSON.parse(r.stdout || r.stderr); } catch {}
        if (r.code !== 0) throw new Error(payload?.error?.message || (r.stderr || r.stdout || "Command failed.").trim());
        const message =
          action === "update"
            ? `Updated ${machine}${payload?.version ? ` to hc ${payload.version}` : ""}; terminals kept running.`
            : action === "rename"
              ? `Renamed ${machine} to ${name.trim()}.`
              : `Removed ${machine}; terminals keep running there.`;
        if (action === "update") this.results[machine] = { message, ok: true };
        else this.notice = { ok: true, message };
      } catch (e) {
        this.results[machine] = { message: String(e?.message ?? e), ok: false };
      } finally {
        delete this.busy[machine];
      }
      await this.refreshMachines();
      if (action === "rm") {
        this.hiddenConnectedIds = new Set();
        cx.notify();
        await this.runProbe();
      }
      cx.notify();
    });
  }

  reconnect(machine, cx, opts = {}) {
    const name = machine.name;
    if (this.busy[name]) return;
    this.busy[name] = "reconnect";
    delete this.results[name];
    cx.notify();
    const displayArgs = ["machine", "add"];
    if (machine.via) displayArgs.push("--via", machine.target);
    else displayArgs.push(machine.target);
    if (machine.name) displayArgs.push("--name", machine.name);
    if (machine.session) displayArgs.push("--session", machine.session);
    const command = `hc ${displayArgs.map(shellArg).join(" ")}`;
    cx.spawn(async (cx) => {
      let removed = Boolean(opts.skipRemove);
      try {
        if (!removed) {
          const rm = await hc(["machine", "rm", name]);
          if (rm.code !== 0) throw { message: (rm.stderr || rm.stdout || "Could not remove stale entry.").trim() };
          removed = true;
        }
        const add = await hc([...displayArgs, "--json"]);
        if (add.code !== 0) {
          let why = null;
          try { why = JSON.parse(add.stdout || add.stderr).error; } catch {}
          throw why ?? { message: (add.stderr || add.stdout || "Reconnect failed.").trim() };
        }
        delete this.failedReconnects[name];
        this.results[name] = { message: `Reconnected ${name}.`, ok: true };
        this.notice = { ok: true, message: `Reconnected ${name}.` };
      } catch (e) {
        const why = typeof e === "object" && e !== null ? e : { message: String(e) };
        const detail = String(why.message ?? e);
        const interactive = needsInteractiveAuth(why);
        const prefix = removed ? `${name} was removed, but reconnect failed` : `Reconnect ${name} failed`;
        const message = `${prefix}: ${detail}`;
        this.results[name] = { message, ok: false };
        this.notice = { ok: false, message };
        if (removed) {
          this.failedReconnects[name] = { machine, name, command, removed, interactive, error: detail };
        }
      } finally {
        delete this.busy[name];
      }
      await this.refreshMachines();
      cx.notify();
    });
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
    const busy = Boolean(this.busy[f.name]);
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
              if (!busy) this.reconnect(f.machine, cx, { skipRemove: f.removed });
            }, { tone: "accent" }),
          )
          .child(
            this.chipBtn(t, `om-reconnect-copy-${f.name}`, this.copied === f.command ? "Copied" : "Copy cmd", (_e, cx) => this.copy(f.command, cx)),
          )
          .child(
            this.chipBtn(t, `om-reconnect-dismiss-${f.name}`, "Dismiss", (_e, cx) => {
              delete this.failedReconnects[f.name];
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

  configuredRow(t, m, localVersion) {
    const status = machineStatus(m);
    const dotColor = status.tone === "done" ? t.done : status.tone === "working" ? t.working : t.blocked;
    const busy = this.busy[m.name];
    const edit = this.edit?.machine === m.name ? this.edit : null;
    const result = this.results[m.name];
    const rebuilt = isRebuilt(m);
    const needsUpdate = olderCore(m.version, localVersion);
    const sub = [m.target, m.version ? `hc ${m.version}` : null].filter(Boolean).join(" · ");
    const net = this.connectedNetworks[m.name] ?? null;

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
          this.chipBtn(t, `om-reconnect-${m.name}`, "Reconnect", (_e, cx) => this.reconnect(m, cx), {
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
                  .child(div().text_size(12.5).font_medium().text_color(t.foreground).truncate().child(m.name))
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
    if (this.macs[m.name]) {
      row.child(this.macCard(t, this.macs[m.name]));
    }
    if (result) {
      row.child(div().text_size(11.5).text_color(result.ok ? t.done : t.blocked).child(result.message));
    }

    return row;
  }

  addMessage(t, stateKey, fallbackTarget) {
    const raw = this.addState[stateKey];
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
      .when(typeof raw === "object" && Boolean(raw?.command), (el) =>
        el.child(this.chipBtn(t, `om-copy-${fallbackTarget}`, this.copied === command ? "Copied" : "Copy cmd", (_e, cx) => this.copy(command, cx))),
      );
  }

  candidateRow(t, c, probe, muted = false) {
    const st = this.addState[c.id];
    const adding = st === "adding";
    const isMismatch = probe?.status === "mismatch";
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
    const sub =
      c.source === "ssh-config"
        ? hostSubtitle(c)
        : [probe?.resolvedIp && probe.resolvedIp !== c.alias ? probe.resolvedIp : null, c.port && c.port !== "22" ? `port ${c.port}` : null]
            .filter(Boolean)
            .join(" · ");

    const row = v_flex()
      .flex_none()
      .gap(4)
      .child(
        h_flex()
          .id(`om-avail-${c.alias}`)
          .h(32)
          .px(8)
          .gap(6)
          .items_center()
          .rounded(6)
          .when(!isMismatch, (el) => el.hover((s) => s.bg(t.hover)))
          .when(!adding && !isMismatch, (el) => el.cursor_pointer().on_click((_e, cx) => this.startCandidateConnect(c, cx)))
          .child(div().size(6).rounded(3).flex_none().bg(dotColor).tooltip(probe?.reason ?? (c.source === "known-hosts" ? "Previously connected via SSH" : "SSH alias")))
          .child(div().flex_none().text_size(12.5).font_medium().text_color(muted || isMismatch ? t.muted : t.foreground).child(c.alias))
          .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.dim).child(sub))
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
              this.chipBtn(t, `om-custom-${c.alias}`, "Custom", (_e, cx) => this.openCustomComposer(c, cx), {
                tip: `Customize user, port, label or options for ${c.alias}`,
              }),
            ),
          )
          .when(!isMismatch, (el) =>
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
                : this.chipBtn(t, `om-add-${c.alias}`, "Connect", (_e, cx) => this.startCandidateConnect(c, cx), {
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

  customComposer(t) {
    const busy = this.addState.__custom__ === "adding";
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
      .when(Boolean(this.addState.__custom__ && this.addState.__custom__ !== "adding"), (el) =>
        el.child(this.addMessage(t, "__custom__", this.customSpec.host || "machine")),
      );
  }

  render() {
    const t = theme();
    const localVersion = updates()?.core?.version ?? null;
    const { configured, available, other, mismatched, groups, counts } = splitMachines(this.added ?? [], this.hosts ?? [], this.filter, {
      knownEntries: this.knownEntries,
      probeResults: this.probeResults,
      hiddenConnectedIds: this.hiddenConnectedIds,
      dedupedIds: this.dedupedIds,
      netFilter: this.netFilter,
    });
    const q = this.filter.trim().toLowerCase();
    const showLocal = !q || "this computer local".includes(q);
    const failedReconnects = Object.values(this.failedReconnects);
    const showingOther = this.showAll || Boolean(q && available.length === 0 && other.length > 0);
    const matchCount = configured.length + available.length + (showingOther ? other.length : 0) + (showLocal ? 1 : 0);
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
            ...g.items.map((c) => this.candidateRow(t, c, this.probeResults?.[c.id], false)),
          ])
        : available.map((c) => this.candidateRow(t, c, this.probeResults?.[c.id], false));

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
          .child(pill(this.probing ? t.working : counts.totalAvailable > 0 ? t.accent : t.dim, this.probing ? "Scanning…" : `${counts.totalAvailable} detected`))
          .when(counts.totalMismatched > 0, (el) =>
            el.child(
              pill(t.blocked, `${counts.totalMismatched} mismatched hidden`, "warn").tooltip(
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
                if (this.refreshing || this.probing) return;
                cx.spawn(async (cx) => {
                  await this.loadAll(cx);
                  cx.notify();
                });
              })
              .when(this.refreshing || this.probing, (el) => el.child(svg(I("spinner")).size(11).text_color(t.working).spin(900)))
              .child(this.refreshing || this.probing ? "Scanning…" : "Rescan"),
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
                  .when(this.added === null && !this.loadError, (el) =>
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
                  .when(Boolean(this.loadError), (el) =>
                    el.child(
                      h_flex()
                        .px(8)
                        .py(6)
                        .gap(8)
                        .rounded(6)
                        .bg(t.blocked + "14")
                        .items_center()
                        .child(div().flex_1().min_w(0).text_size(11.5).text_color(t.blocked).child(this.loadError))
                        .child(this.chipBtn(t, "om-retry", "Retry", (_e, cx) => cx.spawn(async (cx) => { await this.refreshMachines(); cx.notify(); }))),
                    ),
                  )
                  .children(failedReconnects.map((f) => this.failedReconnectCard(t, f)))
                  .children(configured.map((m) => this.configuredRow(t, m, localVersion)))
                  .when(this.added !== null && configured.length === 0 && failedReconnects.length === 0 && !this.loadError && !(q && showLocal), (el) =>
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
                  .when(counts.totalOther > 0, (el) =>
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
                        .child(this.showAll ? "Hide offline" : `Offline / unverified (${counts.totalOther})`),
                    ),
                  )
                  .when(counts.totalOther === 0, (el) =>
                    el.child(div().text_size(11).text_color(t.dim).child(this.probing ? "Verifying host keys…" : "SSH aliases & history")),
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
                  .when(this.hosts === null || (this.probing && this.probeResults === null), (el) =>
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
                  .when(Boolean(this.probeError), (el) =>
                    el.child(div().px(8).py(4).text_size(11).text_color(t.working).child(`${this.probeError} Showing unprobed SSH aliases.`)),
                  )
                  .children(groupedRows)
                  .when(this.hosts !== null && !this.probing && available.length === 0 && !showingOther, (el) =>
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
                      .children(other.map((c) => this.candidateRow(t, c, this.probeResults?.[c.id], true))),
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
                      .children(mismatched.map((c) => this.candidateRow(t, c, this.probeResults?.[c.id], true))),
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
                  .on_click((_e, cx) => this.add(this.typed, cx))
                  .child(this.addState[typedTarget] === "adding" ? "Connecting…" : "Connect"),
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
          .when(Boolean(typedTarget && this.addState[typedTarget] && this.addState[typedTarget] !== "adding"), (el) =>
            el.child(this.addMessage(t, typedTarget, typedTarget)),
          )
          .when(Boolean(this.notice), (el) =>
            el.child(
              h_flex()
                .px(8)
                .py(4)
                .rounded(6)
                .bg((this.notice.ok ? t.done : t.blocked) + "14")
                .items_center()
                .child(div().flex_1().text_size(11.5).text_color(this.notice.ok ? t.done : t.blocked).child(this.notice.message)),
            ),
          ),
      );
  }
}
