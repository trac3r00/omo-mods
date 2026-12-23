// The Manage machine dialog's data and actions, with no drawing: what Herdr knows (hc machine ls), what ssh config
// and known_hosts offer, the local reachability scan, and the add / reconnect / update / rename / remove commands.
// main.js draws it and owns the inputs, focus and composer; it hands in `hooks` for the few places an action
// reaches back: clearTyped(target) when a typed target connected.
import { appHome, hc, exec, home, readTextFile, window } from "herdr";
import {
  buildAddCommand,
  buildNearbyRecord,
  evaluateLastNearby,
  isIpAddress,
  machineStatus,
  mergeCandidates,
  needsInteractiveAuth,
  parseKnownHosts,
  parseLastNearby,
  parseSshConfig,
  parseTargetParts,
  shellArg,
  validateTarget,
} from "./machines.js";

const LAST_NEARBY_KEY = "omo-machines.lastNearby";
const HISTORY_KEY = "omo-machines.recent";
const HISTORY_LIMIT = 12;

function historyEntry(m) {
  if (!m || m.temporary || m.via || typeof m.name !== "string" || !m.name ||
      typeof m.target !== "string" || !/^(?:[\w.\\+-]+@)?(?:[\w.-]+|\[[\da-f:]+\])(?::\d+)?$/i.test(m.target) ||
      (m.session != null && typeof m.session !== "string")) return null;
  const entry = { name: m.name, target: m.target, session: m.session || "" };
  return buildAddCommand({ host: entry.target, name: entry.name, session: entry.session }).ok ? entry : null;
}

function readHistory() {
  try {
    const raw = JSON.parse(localStorage.getItem(HISTORY_KEY) || "[]");
    return Array.isArray(raw) ? raw.slice(0, HISTORY_LIMIT).map(historyEntry).filter(Boolean) : [];
  } catch {
    return [];
  }
}

function readStoredLastNearby() {
  try {
    if (typeof localStorage === "undefined") return null;
    return parseLastNearby(localStorage.getItem(LAST_NEARBY_KEY));
  } catch {
    return null;
  }
}

export async function expandGlob(pattern) {
  if (window()?.platform === "windows") {
    const encoded = encodeURIComponent(pattern).replaceAll("'", "%27");
    const found = await exec("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command",
      `[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false); Get-ChildItem -Path ([Uri]::UnescapeDataString('${encoded}')) -File -ErrorAction SilentlyContinue | ForEach-Object FullName`]);
    return found.stdout.split(/\r?\n/).filter(Boolean);
  }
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

export class MachineStore {
  constructor(hooks) {
    this.hooks = hooks;
    this.bunBin = `${home()}/.bun/bin/bun${window()?.platform === "windows" ? ".exe" : ""}`;
    this.keyLogin = new Map();
    this.hosts = null;
    this.knownEntries = new Map();
    this.added = null;
    this.loadError = null;
    this.probeResults = null;
    this.connectedNetworks = {};
    this.lastNearby = readStoredLastNearby();
    this.history = readHistory();
    this.lastNearbyProbe = null;
    this.quickReconnectDismissed = false;
    this.hiddenConnectedIds = new Set();
    this.dedupedIds = new Set();
    this.probing = false;
    this.probeError = null;
    this.addState = {};
    this.pending = new Map();
    this.busy = {};
    this.results = {};
    this.failedReconnects = {};
    this.notice = null;
    this.macs = {};
    this.refreshing = false;
  }

  poll(cx) {
    if (this.refreshing) return;
    this.refreshing = true;
    cx.spawn(async (cx) => {
      try {
        await this.refreshMachines();
        if (!this.loadError) this.checkKeyLogin(cx);
        cx.notify();
      } finally {
        this.refreshing = false;
      }
    });
  }

  async loadAll(cx) {
    this.refreshing = true;
    this.keyLogin = new Map();
    this.clearScan();
    try {
      const [configText, knownText, paths] = await Promise.all([
        readTextFile(`${home()}/.ssh/config`).catch(() => null),
        readTextFile(`${home()}/.ssh/known_hosts`).catch(() => null),
        loadPaths(),
        this.refreshMachines(),
      ]);
      this.bunBin = paths.bunPath || this.bunBin;
      if (!this.loadError) this.checkKeyLogin(cx);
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

  clearScan() {
    this.probeResults = null;
    this.connectedNetworks = {};
    this.lastNearbyProbe = null;
    this.hiddenConnectedIds.clear();
    this.dedupedIds.clear();
  }

  async runProbe() {
    if (this.probing) return;
    this.clearScan();
    this.probing = true;
    this.probeError = null;
    try {
      const candidates = mergeCandidates(this.hosts ?? [], this.knownEntries, this.added ?? []);
      if (candidates.length === 0 && !(this.added ?? []).length && !this.lastNearby) {
        this.probeResults = {};
        return;
      }
      const bunBin = this.bunBin;
      const probeScript = `${appHome()}/mods/omo-machines/probe.mjs`;
      const record = this.lastNearby;
      const inventory = this.added;
      const payload = JSON.stringify({
        home: home(),
        connected: this.added ?? [],
        knownHostsPath: `${home()}/.ssh/known_hosts`,
        sshConfigPath: `${home()}/.ssh/config`,
        lastNearby: this.lastNearby
          ? {
              host: this.lastNearby.host,
              port: this.lastNearby.port,
              user: this.lastNearby.user,
              ip: this.lastNearby.ip || null,
              useAlias: this.lastNearby.useAlias || null,
              hostKeys: this.lastNearby.hostKeys ?? [],
            }
          : null,
      });
      const r = await exec(bunBin, [probeScript, payload], { timeout: 10000 }).catch(() => null);
      if (r?.code === 0 && r.stdout) {
        const parsed = JSON.parse(r.stdout);
        this.probeResults = parsed.results ?? {};
        if (inventory === this.added) this.connectedNetworks = parsed.connectedNetworks ?? {};
        if (record === this.lastNearby) this.lastNearbyProbe = parsed.lastNearbyProbe ?? null;
        this.hiddenConnectedIds = new Set(parsed.hiddenConnectedIds ?? []);
        this.dedupedIds = new Set(parsed.dedupedIds ?? []);
      } else {
        this.probeError = "Local reachability scan unavailable.";
      }
    } catch {
      this.probeError = "Local reachability scan failed.";
      this.clearScan();
    } finally {
      this.probing = false;
    }
  }

  recordSuccessfulConnect(target, composer = null) {
    const meta = composer?.meta;
    const name = composer?.name?.() || meta?.name;
    const machine = this.added?.find((m) => m.target === target && (!name || m.name === name));
    if (this.loadError || !machine || machine.via || meta?.via || !machineStatus(machine).connected) return;
    const net = this.connectedNetworks[machine.name];
    if (net?.kind !== "local" || !net.hostKeys?.length) return;
    const parsed = parseTargetParts(target);
    const sshEntry = this.hosts?.find((h) => h.alias === parsed.host || h.aliases.includes(parsed.host));
    const rec = buildNearbyRecord({
      target,
      name: name || machine.name,
      hostname: machine.host && !isIpAddress(machine.host) ? machine.host : net.resolvedHostname,
      host: sshEntry?.hostname || parsed.host,
      user: parsed.user || sshEntry?.user || "",
      port: parsed.port !== "22" ? parsed.port : sshEntry?.port || "22",
      session: meta?.session || machine.session,
      install: Boolean(meta?.install),
      useAlias: sshEntry && target === parsed.host ? target : null,
      proxyJump: sshEntry?.proxyJump || meta?.proxyJump || null,
      network: net,
      hostKeys: net.hostKeys,
    });
    if (!rec) return;
    this.lastNearby = rec;
    this.lastNearbyProbe = null;
    this.quickReconnectDismissed = false;
    try {
      localStorage.setItem(LAST_NEARBY_KEY, JSON.stringify(rec));
    } catch {
      this.notice = { ok: false, message: "Connected, but could not save this machine for quick reconnect." };
    }
  }

  getQuickReconnect() {
    if (this.quickReconnectDismissed || !this.lastNearby) return null;
    if (this.probing || this.loadError || !this.lastNearbyProbe) return null;
    const connectedLiveKeys = new Set();
    for (const m of this.added ?? []) {
      if (!machineStatus(m).connected) continue;
      for (const k of this.connectedNetworks[m.name]?.hostKeys ?? []) connectedLiveKeys.add(k);
    }
    const verdict = evaluateLastNearby(this.lastNearby, this.lastNearbyProbe, {
      added: this.added ?? [],
      knownEntries: this.knownEntries,
      connectedLiveKeys,
    });
    return verdict.eligible ? verdict : null;
  }

  /** @param {import("gpui-kit").Context} cx */
  quickReconnect(cx, shown = this.getQuickReconnect()) {
    if (this.verifying || this.probing) return;
    this.verifying = true;
    cx.spawn(async (cx) => {
      try {
        if (shown) await this.loadAll(cx);
        const qr = this.getQuickReconnect();
        if (!qr || qr.record !== shown?.record || qr.existing?.name !== shown.existing?.name) {
          this.notice = { ok: false, message: "Machine changed or could not be verified. Rescan before reconnecting." };
          return;
        }
        if (qr.existing) this.reconnect(qr.existing, cx);
        else this.runAddCommand(qr.args, qr.target, qr.command, "__quick_reconnect__", cx, {
          name: () => qr.record.name, meta: qr.record,
        });
      } finally {
        this.verifying = false;
        cx.notify();
      }
    });
  }

  dismissQuickReconnect(cx) {
    this.quickReconnectDismissed = true;
    delete this.addState.__quick_reconnect__;
    cx.notify();
  }

  checkKeyLogin(cx) {
    const checks = this.keyLogin;
    const saved = this.history.filter((entry) =>
      !this.added.some((m) => m.name === entry.name || m.target === entry.target));
    const pending = [];
    for (const machine of [...this.added, ...saved]) {
      const entry = historyEntry(machine);
      if (!entry || checks.has(entry.target)) continue;
      checks.set(entry.target, "checking");
      pending.push(entry.target);
    }
    const targets = pending.values();
    for (let i = 0; i < Math.min(3, pending.length); i++) {
      cx.spawn(async (cx) => {
        for (const target of targets) {
          if (this.keyLogin !== checks) return;
          const status = await exec(this.bunBin, [`${appHome()}/mods/omo-machines/ssh-setup.mjs`, "--check", target],
            { timeout: 9000 }).then((r) => r.code === 0 && r.stdout.trim() === "verified" ? "verified" : "unverified",
            () => "unverified");
          if (this.keyLogin !== checks) return;
          checks.set(target, status);
          cx.notify();
        }
      });
    }
  }

  sshSetup(machine) {
    const entry = historyEntry(machine);
    if (!entry || (this.keyLogin.get(entry.target) ?? "unverified") !== "unverified") return null;
    return {
      machine: "", folder: home(), name: `SSH setup: ${entry.name}`,
      argv: [this.bunBin, `${appHome()}/mods/omo-machines/ssh-setup.mjs`, entry.target],
    };
  }

  saveHistory(entries) {
    this.history = entries.slice(0, HISTORY_LIMIT);
    try {
      localStorage.setItem(HISTORY_KEY, JSON.stringify(this.history));
    } catch {
      this.notice = { ok: false, message: "Could not save Quick Connect history." };
    }
  }

  forgetHistory(entry, cx) {
    this.saveHistory(this.history.filter((item) => item.name !== entry.name));
    delete this.addState[`history:${entry.name}`];
    this.pending.delete(entry.target);
    cx.notify();
  }

  connectHistory(entry, cx) {
    const key = `history:${entry.name}`;
    if (this.addState[key] === "adding") return;
    this.addState[key] = "adding";
    cx.notify();
    cx.spawn(async (cx) => {
      await this.refreshMachines();
      delete this.addState[key];
      if (this.loadError || !this.history.includes(entry) ||
          this.added.some((m) => m.name === entry.name || m.target === entry.target)) {
        this.notice = { ok: false, message: "Machine list changed or unavailable. Check configured machines." };
        cx.notify();
        return;
      }
      const { host, port } = parseTargetParts(entry.target);
      const conflict = mergeCandidates(this.hosts ?? [], this.knownEntries, []).some((c) =>
        this.probeResults?.[c.id]?.status === "mismatch" &&
        (c.alias === host || c.aliases.includes(host) || (c.host === host && c.port === port)));
      if (conflict) {
        this.addState[key] = "Host key mismatch. Verify the destination before connecting.";
        cx.notify();
        return;
      }
      const built = buildAddCommand({ host: entry.target, name: entry.name, session: entry.session });
      if (built.ok) this.runAddCommand(built.args, built.target, built.command, key, cx, {
        name: () => entry.name, meta: entry,
      });
    });
  }

  async refreshMachines() {
    try {
      const r = await hc(["machine", "ls", "--json"]);
      if (r.code !== 0) throw new Error((r.stderr || r.stdout || "Couldn't read machines.").trim());
      const list = JSON.parse(r.stdout).machines;
      if (!Array.isArray(list)) throw new Error("Couldn't read machines.");
      const next = list.filter((m) => !m.temporary);
      const fresh = next.filter((m) => machineStatus(m).connected && !this.added?.some((entry) =>
        machineStatus(entry).connected && entry.name === m.name && entry.target === m.target && entry.session === m.session
      )).map(historyEntry).filter(Boolean);
      if (fresh.length) {
        this.saveHistory([...fresh, ...this.history.filter((entry) => !fresh.some((m) =>
          m.name === entry.name || (m.target === entry.target && m.session === entry.session)
        ))]);
      }
      for (const m of this.added ?? []) {
        if (!next.some((n) => n.name === m.name && n.target === m.target && n.via === m.via)) delete this.connectedNetworks[m.name];
      }
      this.added = next;
      this.loadError = null;
    } catch (e) {
      this.loadError = String(e?.message ?? e);
      if (this.added === null) this.added = [];
    }
    for (const [target, stateKey] of [...this.pending.entries()]) {
      const found = (this.added ?? []).find((m) => m.target === target || m.name === target || m.host === target);
      if (!found || !machineStatus(found).connected) continue;
      this.pending.delete(target);
      delete this.addState[stateKey];
      delete this.addState[target];
      this.hooks.clearTyped(target);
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

  add(rawTarget, cx, stateKey = null, meta = null) {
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
    this.runAddCommand(args, target, cmd, key, cx, meta ? { name: () => "", close: () => {}, meta } : null);
  }

  /**
   * `composer` is null for a quick add; for the custom composer it is { name(): the label typed there, close(): hide
   * the composer }, called when the machine connected.
   */
  runAddCommand(displayArgs, target, displayCommand, key, cx, composer) {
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
        this.hooks.clearTyped(target);
        composer?.close?.();
        this.notice = { ok: true, message: `Connected ${composer?.name() || target}.` };
        await this.refreshMachines();
        if (!this.loadError) this.checkKeyLogin(cx);
        await this.checkMac(target);
        cx.notify();
        await this.runProbe();
        this.recordSuccessfulConnect(target, composer);
      } else {
        if (needsInteractiveAuth(why)) {
          this.pending.set(target, key);
          this.addState[key] = {
            text: why.kind === "needs_login" ? `Sign in to ${target} in a terminal.` :
              `Needs terminal auth or herdr-core setup. Run \`${displayCommand}\` in a terminal.`,
            command: displayCommand,
            argv: ["hc", ...displayArgs],
            label: composer?.name?.() || target,
          };
        } else {
          this.addState[key] = why.message || "Connection failed.";
        }
        await this.refreshMachines();
      }
      cx.notify();
    });
  }

  /** Marks `machine` busy with `action`; false when it already is, or a rename would change nothing. */
  beginAction(machine, action, name) {
    if (this.busy[machine]) return false;
    if (action === "rename" && (!name?.trim() || name.trim() === machine)) return false;
    this.busy[machine] = action;
    delete this.results[machine];
    return true;
  }

  runAction(machine, action, cx, name) {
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
      let reconnected = false;
      try {
        await this.refreshMachines();
        const current = this.added.find((m) => m.name === name);
        if (this.loadError || (removed ? current : !current || current.target !== machine.target ||
          current.session !== machine.session || current.via !== machine.via || current.state !== machine.state)) {
          throw new Error("Machine changed or unavailable. Rescan before reconnecting.");
        }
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
        reconnected = true;
      } catch (e) {
        const why = typeof e === "object" && e !== null ? e : { message: String(e) };
        const detail = String(why.message ?? e);
        const interactive = needsInteractiveAuth(why);
        const prefix = removed ? `${name} was removed, but reconnect failed` : `Reconnect ${name} failed`;
        const message = `${prefix}: ${detail}`;
        this.results[name] = { message, ok: false };
        this.notice = { ok: false, message };
        if (removed) {
          this.failedReconnects[name] = { machine, name, command, removed, interactive, error: detail, argv: ["hc", ...displayArgs] };
        }
      } finally {
        delete this.busy[name];
      }
      await this.refreshMachines();
      cx.notify();
      if (reconnected) {
        await this.runProbe();
        this.recordSuccessfulConnect(machine.target, {
          name: () => machine.name || "",
          close: () => {},
          meta: {
            name: machine.name || "",
            session: machine.session || "",
            via: machine.via ? machine.target : "",
          },
        });
        cx.notify();
      }
    });
  }
}
