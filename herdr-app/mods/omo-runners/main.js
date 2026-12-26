// Runners: every omo-runner host configured on this machine or on a connected one (a Herdr machine), whether it
// answers, its load, memory and OmO version, and the sessions running there (click a host for them). Reads each
// machine's <data>/config-omo-runner.json and the status cache <data>/runner/status.json that `omo-mods runner status`
// and the runner handoff watch write; while the panel is shown it re-reads them and probes again (that command) once
// the cache is older than AUTO_MS, and Refresh probes at once.

import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import { appHome, exec, hc, home, layout, machines, readTextFile, run, settings, theme, window } from "herdr";
import { remoteText } from "./remote.js";
import { claudeFocus } from "./claude.js";

const DATA_REL = ".omo/agent/omo-mods";
// A host read Herdr dropped (a mod reload can strand one) never settles; after this long it is started again.
const LOAD_MS = 10_000;
const READ_EVERY_MS = 10_000;
const AUTO_MS = 2 * 60_000;
const PROBE_MS = 120_000;
const STALE_MS = 5 * 60_000;
const SESSIONS_SHOWN = 8;
const SPINNER = "mods/workspace-chrome/spinner.svg";

const windowHidden = () => window()?.visible === false;
const parseJson = (raw) => { try { return raw ? JSON.parse(raw) : null; } catch { return null; } };

function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

async function paths() {
  const raw = await readTextFile(`${appHome()}/mods/omo-runners/paths.json`).catch(() => null);
  return { dataDir: `${home()}/.omo/agent/omo-mods`, ...parseJson(raw) };
}

// How the CLI reaches a runner (src/modules/runner/config.ts sshTarget). A runner is that name at that target: two
// machines (or two sites with the same private range) can both have an "omo-runner-01" that are different hosts.
const sshTarget = (r) => {
  const host = r?.host ?? r?.ip ?? r?.name;
  return r?.user && !r.host ? `${r.user}@${host}` : host;
};
const sameRunner = (a, b) => typeof a?.name === "string" && a.name === b?.name && sshTarget(a) === sshTarget(b);
// A status from the cache counts only for the runner it was taken from; one left by a host the config has since
// pointed elsewhere is not that runner's status.
const statusFor = (statuses, runner) => statuses.find((s) => sameRunner(s?.runner, runner));
// The CLI resolves a name to the first runner that has it, so a repeated name is one host.
function configured(config) {
  const seen = new Set();
  return (Array.isArray(config?.runners) ? config.runners : []).filter((r) => {
    if (typeof r?.name !== "string" || seen.has(r.name)) return false;
    seen.add(r.name);
    return true;
  });
}
const shortName = (name) => String(name ?? "").toLowerCase().split(".")[0];

// Routes describe how a host was reached, not what kind of machine it is.
function inventory(groups, localName, ready) {
  const rows = new Map();
  for (const { on, h } of groups) for (const r of h.runners) {
    const status = statusFor(h.statuses, r);
    const target = sshTarget(r).split("@").pop().toLowerCase().replace(/\.local$/, "");
    const local = localName && target === localName && (!status?.hostname || shortName(status.hostname) === localName);
    const type = Number.isInteger(r.vmid) ? "Proxmox" : local ? "This computer" : "SSH";
    // Never merge on an alias or a private IP alone. Unrelated clusters can reuse CT numbers.
    const key = JSON.stringify([type, r.name, sshTarget(r), r.ip, r.vmid, h.pveHost,
      local || (r.ip && Number.isInteger(r.vmid)) ? null : on]);
    if (!rows.has(key)) rows.set(key, { key, type, r, routes: [], status: null });
    const row = rows.get(key);
    const online = ready(on);
    row.routes.push({ on, online, status });
    if (online && status && (!row.status || (status.up && !row.status.up) ||
      (status.up === row.status.up && status.checkedAt > row.status.checkedAt))) row.status = status;
  }
  return [...rows.values()];
}

// `on`: a connected machine (files under its home), null: this one. Undefined: the machine could not be read (a
// dropped link), which says nothing about its files; null: read, and there is no such file.
async function readData(on, dataDir, rel) {
  try {
    const raw = on ? await remoteText(`${DATA_REL}/${rel}`, on) : await readTextFile(`${dataDir}/${rel}`).catch(() => null);
    return parseJson(raw);
  } catch {
    return undefined;
  }
}

// The CLI probes every configured runner over ssh, rewrites the status cache and prints the statuses; it exits 1 when
// any runner is down, so the printed JSON decides.
async function probe(on, p) {
  let r;
  if (on) {
    const options = { on, timeout: PROBE_MS };
    try {
      r = await exec("sh", ["-c", 'PATH="$HOME/.local/bin:$HOME/.bun/bin:$PATH"; exec omo-mods runner status --json'], options);
    } catch (error) {
      // The probe rewrites the cache. Never replay a command that may have started.
      if (!/cannot start sh\b|spawn sh ENOENT/i.test(String(error))) throw error;
      r = await exec("bun.exe", [".omo/agent/omo-mods-package/dist/bin/omo-mods.js", "runner", "status", "--json"], options);
    }
  } else {
    r = await exec(p.bunPath, [p.cliPath, "runner", "status", "--json"], { timeout: PROBE_MS });
  }
  const statuses = parseJson(r.stdout);
  if (!Array.isArray(statuses)) throw new Error(r.stderr.trim().split("\n").pop() || `omo-mods runner status exited ${r.code}`);
  return statuses;
}

function ago(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return `${s}s ago`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h}h ago` : `${Math.floor(h / 24)}d ago`;
}

const omoVersion = (text) => /omo\s+(\S+)/.exec(String(text ?? ""))?.[1] ?? text ?? null;
const repo = (cwd) => String(cwd ?? "").split("/").filter(Boolean).pop() ?? cwd;

const quoted = (text) => `'${String(text).replace(/'/g, "'\\''")}'`;
const claudeCommand = (s) => `PATH="$HOME/.local/bin:$HOME/.bun/bin:$PATH"; ${s ? `cd ${quoted(s.cwd)} && exec claude --resume ${quoted(s.id)} --fork-session` : "exec claude"}`;

export default class Runners extends View {
  init(_props, cx) {
    // key: machine name, "" for this one. { runners, statuses, at, readAt, readingSince, probingSince, probedAt, error }
    this.hosts = new Map();
    this.open = new Set(JSON.parse(localStorage.getItem("open") ?? "[]"));
    this.expandedSessions = new Set();
    this.filter = "all";
    this.query = "";
    this.copied = null;
    if (typeof InputState !== "undefined") {
      this.search = InputState.new({ placeholder: "Filter hosts or repos…" });
      this.search.on("change", (_e, cx) => { this.query = this.search.value(); cx.notify(); });
    }
    cx.spawn(async (cx) => {
      const result = await exec("hostname", window()?.platform === "windows" ? [] : ["-s"]).catch(() => null);
      if (result?.code === 0) { this.localName = shortName(result.stdout.trim()); cx.notify(); }
    });
    cx.spawn(async (cx) => {
      this.paths = await paths();
      this.tick(cx, true);
    });
    cx.timer.every(2000, (cx) => this.tick(cx, false));
  }

  shown() {
    const root = layout();
    const panel = find(root, "panel"), body = find(root, "panel-body");
    return Boolean(panel && !panel.hidden && body?.active === "runners") && !windowHidden();
  }

  // This computer and every connected machine Herdr lists, whatever its layout state: a machine reloading its layout
  // keeps what was read from it, only ready ones are read or probed.
  targets() {
    return [null, ...new Set(machines().filter((m) => m.name).map((m) => m.name))];
  }

  ready(on) {
    return on === null || machines().some((m) => m.name === on && m.layout === "ready");
  }

  host(on) {
    const key = on ?? "";
    // at: when the statuses were last fresh on this clock; cacheAt: the stamp the machine put on them (its own clock).
    if (!this.hosts.has(key)) this.hosts.set(key, { runners: [], statuses: [], at: 0, cacheAt: 0, readAt: 0, probedAt: 0 });
    return this.hosts.get(key);
  }

  tick(cx, force) {
    if (!this.paths || (!force && !this.shown())) return;
    const now = Date.now();
    const live = this.targets();
    for (const key of [...this.hosts.keys()]) if (!live.includes(key || null)) this.hosts.delete(key);
    for (const on of live) {
      if (!this.ready(on)) continue;
      const h = this.host(on);
      if (!this.busy(h.readingSince, LOAD_MS) && now - h.readAt >= READ_EVERY_MS) this.read(on, cx);
      else if (h.runners.length && !this.busy(h.probingSince, PROBE_MS + LOAD_MS) && now - h.at >= AUTO_MS && now - h.probedAt >= AUTO_MS) this.refresh(on, cx);
    }
  }

  busy(since, ms) {
    return typeof since === "number" && Date.now() - since < ms;
  }

  read(on, cx) {
    const h = this.host(on);
    const since = h.readingSince = Date.now();
    cx.spawn(async (cx) => {
      try {
        const [config, cache] = await Promise.all([readData(on, this.paths.dataDir, "config-omo-runner.json"), readData(on, this.paths.dataDir, "runner/status.json")]);
        if (config !== undefined) { h.runners = configured(config); h.pveHost = config?.pveHost; }
        // Freshness is judged on the machine's own stamps, never against this clock.
        if (Array.isArray(cache?.statuses) && typeof cache.at === "number" && cache.at >= h.cacheAt) {
          if (cache.at !== h.cacheAt || !h.at) h.at = on ? Date.now() : cache.at;
          h.statuses = cache.statuses;
          h.cacheAt = cache.at;
        }
      } finally {
        if (h.readingSince === since) h.readingSince = null;
        h.readAt = Date.now();
        cx.notify();
      }
    });
  }

  refresh(on, cx) {
    const h = this.host(on);
    if (this.busy(h.probingSince, PROBE_MS + LOAD_MS) || !this.paths) return;
    const since = h.probingSince = h.probedAt = Date.now();
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        h.statuses = await probe(on, this.paths);
        h.at = Date.now();
        h.cacheAt = Math.max(h.cacheAt, ...h.statuses.map((s) => (typeof s?.checkedAt === "number" ? s.checkedAt : 0)));
        h.error = null;
      } catch (error) {
        h.error = error?.message ?? String(error);
      } finally {
        if (h.probingSince === since) h.probingSince = null;
        cx.notify();
      }
    });
  }

  toggle(key, cx) {
    this.open.has(key) ? this.open.delete(key) : this.open.add(key);
    localStorage.setItem("open", JSON.stringify([...this.open]));
    cx.notify();
  }

  toggleAll(keys, cx) {
    const allOpen = keys.length > 0 && keys.every((k) => this.open.has(k));
    if (allOpen) for (const k of keys) this.open.delete(k);
    else for (const k of keys) this.open.add(k);
    localStorage.setItem("open", JSON.stringify([...this.open]));
    cx.notify();
  }

  copySsh(key, target, cx) {
    const cmd = `ssh ${target}`;
    cx.write_to_clipboard(cmd);
    this.copied = `${key}\n${cmd}`;
    cx.notify();
  }

  render() {
    const t = theme();
    const mono = (typeof settings === "function" ? settings()?.font_family : null) ?? "JetBrains Mono";
    const now = Date.now();
    const claude = Boolean(claudeFocus());
    const sessionsOf = (s) => (claude ? s?.claude?.sessions : s?.sessions) ?? [];
    const groups = this.targets().map((on) => ({ on, h: this.host(on) })).filter(({ h }) => h.runners.length > 0);
    const entries = inventory(groups, this.localName, on => this.ready(on));
    const all = entries.map(row => row.status);
    const up = all.filter((s) => s?.up).length, down = all.filter((s) => s && !s.up).length;
    const totalLive = entries.reduce((n, row) => n + sessionsOf(row.status).filter((s) => s.live).length, 0);
    const hasIssue = (row) => Boolean((row.status && !row.status.up) || row.status?.error || sessionsOf(row.status).some((s) => Boolean(s.error)));
    const hasLive = (row) => sessionsOf(row.status).some((s) => s.live);
    const liveHosts = entries.filter(hasLive).length;
    const issueHosts = entries.filter(hasIssue).length;
    const probing = groups.some(({ h }) => this.busy(h.probingSince, PROBE_MS + LOAD_MS));
    const card = v_flex().id("omo-runners").size_full().min_h(0).rounded(10).overflow_hidden().bg(t.background).border_1().border_color(t.border).text_color(t.foreground).text_size(14);

    const refreshAll = (_e, cx) => groups.forEach(({ on }) => this.ready(on) && this.refresh(on, cx));
    const unchecked = entries.length - up - down;
    const summaryParts = [];
    if (entries.length) {
      if (unchecked === entries.length) summaryParts.push(`${unchecked} unchecked`);
      else {
        summaryParts.push(`${up}/${entries.length} up`);
        if (down > 0) summaryParts.push(`${down} down`);
        if (unchecked > 0) summaryParts.push(`${unchecked} unchecked`);
      }
      if (totalLive > 0) summaryParts.push(`${totalLive} live`);
    }
    const header = h_flex().h(46).flex_none().px(12).gap(8).items_center().border_b(1).border_color(t.border)
      .child(div().text_size(15).font_semibold().child("Runners"))
      .when(claude, (el) => el.child(div().flex_none().text_size(12).text_color(t.dim).child("Claude Code")))
      .child(div().flex_1().min_w(0).truncate().text_right().text_size(12).text_color(down > 0 ? t.ansi1 : totalLive > 0 ? t.working : t.dim)
        .child(summaryParts.join(" · ")))
      .when(groups.length > 0, (el) => el.child(div().id("refresh").h(26).px(9).gap(5).flex().flex_none().items_center().rounded(6).text_size(12).font_medium().cursor_pointer()
        .bg(t.raised).hover((s) => s.bg(t.hover)).on_click(refreshAll)
        .when(probing, (el) => el.child(svg(SPINNER).size(12).text_color(t.dim).spin(900)))
        .child(probing ? "Checking…" : "Refresh")));

    if (groups.length === 0) {
      const loading = this.targets().some((on) => this.ready(on) && !this.host(on).readAt);
      return card.child(header).child(v_flex().flex_1().items_center().justify_center().gap(10).p(24)
        .child(svg("mods/omo-tabs/server.svg").size(32).text_color(t.dim))
        .child(div().text_size(14.5).font_medium().text_color(t.muted).child(loading ? "Looking for runners…" : "No omo-runner hosts"))
        .when(!loading, (el) => el.child(div().text_size(12.5).text_color(t.dim).text_center()
          .child("Hosts configured with omo-mods runner setup on this machine or a connected one show here."))));
    }

    const q = (this.query ?? "").trim().toLowerCase();
    const matchesQuery = (row) => {
      if (!q) return true;
      const fields = [row.r.name, row.r.host, row.r.ip, row.status?.hostname, row.type,
        ...row.routes.map((rt) => rt.on ?? "local"),
        ...sessionsOf(row.status).flatMap((s) => [repo(s.cwd), s.title, s.workflow, s.error])];
      return fields.some((v) => String(v ?? "").toLowerCase().includes(q));
    };
    const matchesFilter = (row) => this.filter === "all" || (this.filter === "live" && hasLive(row)) || (this.filter === "issues" && hasIssue(row));
    const filtered = entries.filter((row) => matchesFilter(row) && matchesQuery(row));
    const rank = (row) => (hasIssue(row) ? 0 : hasLive(row) ? 1 : row.status?.up ? 2 : 3);
    const visibleKeys = filtered.map((row) => row.key);
    const allOpen = visibleKeys.length > 0 && visibleKeys.every((k) => this.open.has(k));

    const chip = (text, color) => div().flex_none().px(6).h(18).flex().items_center().rounded(5).bg(color + "22").text_size(11).text_color(color).child(text);
    const miniBtn = (id, label, onClick, look) => div().id(id).h(22).px(7).flex().flex_none().items_center().rounded(5).text_size(11.5).font_medium().cursor_pointer()
      .bg(look === "primary" ? t.accent : t.raised)
      .text_color(look === "primary" ? t.accent_foreground ?? t.background : t.muted)
      .hover((s) => s.bg(look === "primary" ? t.accent : t.hover).text_color(look === "primary" ? t.accent_foreground ?? t.background : t.foreground))
      .on_click((e, cx) => { cx?.stop_propagation?.(); onClick(e, cx); }).child(label);
    const filterPill = (id, label, count, color) => {
      const active = this.filter === id;
      return h_flex().id(`runner-filter-${id}`).h(24).px(8).gap(4).items_center().rounded(6).cursor_pointer().text_size(12)
        .bg(active ? (color ? color + "24" : t.raised) : t.background)
        .border_1().border_color(active ? (color ? color + "66" : t.border) : t.border)
        .text_color(active ? (color ?? t.foreground) : t.dim).font_medium()
        .hover((st) => st.text_color(color ?? t.foreground))
        .on_click((_e, cx) => { this.filter = id; cx.notify(); })
        .child(label)
        .child(div().text_size(11).text_color(active ? (color ?? t.muted) : t.dim).child(String(count)));
    };

    const meter = (frac, color) => div().relative().overflow_hidden().w(42).h(4).flex_none().rounded(2).bg(t.raised)
      .child(div().h_full().rounded(2).bg(color).w(`${(Math.min(1, Math.max(0, frac)) * 100).toFixed(1)}%`));
    const level = (frac) => (frac >= 0.9 ? t.ansi1 : frac >= 0.7 ? t.ansi3 : t.ansi2);
    const stat = (label, frac, text) => h_flex().gap(5).items_center().flex_none()
      .child(div().text_size(11).text_color(t.dim).child(label))
      .when(frac !== null, (el) => el.child(meter(frac, level(frac))))
      .child(div().text_size(11.5).text_color(t.muted).child(text));

    const openClaude = (r, s, cx) => {
      const argv = ["ssh", "-t", sshTarget(r), claudeCommand(s)];
      if (!r.on) return run("tab.new", { name: s ? s.title || repo(s.cwd) : `Claude · ${r.name}`, argv });
      this.launchError = null;
      cx.notify();
      cx.spawn(async (cx) => {
        try {
          const result = await hc(["run", "--on", r.on, "--bg", "--json", "--no-parent", "--no-notify", ...argv]);
          if (result.code !== 0) throw new Error(result.stderr.trim() || "Could not open Claude");
          const id = JSON.parse(result.stdout).address;
          if (!id) throw new Error("No terminal address returned");
          run("terminal.keep", { terminal: id.includes("/") ? id : `${r.on}/${id}`, place: "tab" });
        } catch (error) {
          this.launchError = `${r.on}: ${error.message ?? error}`;
          cx.notify();
        }
      });
    };
    const sessionRow = (s, r) => v_flex().pl(8).py(5).gap(2)
      .child(h_flex().gap(6).items_center()
        .child(s.error ? div().w(12).flex_none().text_size(12).text_color(t.ansi1).child("✗")
          : s.live && s.status !== "idle" ? svg(SPINNER).size(12).flex_none().text_color(t.working).spin(900)
          : div().size(7).m(2).flex_none().rounded(4).border(1.5).border_color(t.dim))
        .child(div().flex_none().text_size(12.5).font_semibold().text_color(s.error ? t.ansi1 : s.live ? t.foreground : t.muted).child(repo(s.cwd)))
        .when(Boolean(s.workflow), (el) => el.child(chip(s.workflow, t.accent)))
        .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.dim).child(s.title ?? ""))
        .when(s.todo?.total > 0, (el) => el.child(div().flex_none().text_size(11).text_color(t.muted).child(`${s.todo.done}/${s.todo.total}`)))
        .when(typeof s.lastAt === "number", (el) => el.child(div().flex_none().text_size(11).text_color(t.dim).child(ago(now - s.lastAt))))
        .when(claude && Boolean(r), (el) => el.child(miniBtn(`claude-open-${s.id}`, "Open a copy", (_e, cx) => openClaude(r, s, cx)).tooltip("Continues this conversation in a new tab as its own session; the one running there stays as it is"))))
      .when(Boolean(s.error), (el) => el.child(div().pl(18).truncate().text_size(11.5).text_color(t.ansi1).child(s.error)))
      .when(!s.error && Boolean(s.last), (el) => el.child(div().pl(18).truncate().text_size(11.5).text_color(t.dim).child(s.last)));

    const hostCard = ({ key, r, status: s, routes }) => {
      const open = this.open.has(key);
      const route = routes.find((rt) => rt.online && rt.status === s);
      const launch = route ? { ...r, on: route.on } : null;
      const color = !s ? t.dim : s.up && !s.error ? t.ansi2 : t.ansi1;
      const matchesSession = (x) => Boolean(q) && [repo(x.cwd), x.title, x.workflow, x.error].some((v) => String(v ?? "").toLowerCase().includes(q));
      const sessions = sessionsOf(s).slice().sort((a, b) => Number(matchesSession(b)) - Number(matchesSession(a)) || Number(Boolean(b.live)) - Number(Boolean(a.live)) || (b.lastAt ?? 0) - (a.lastAt ?? 0));
      const live = sessions.filter((x) => x.live).length;
      const sessionErrs = sessions.filter((x) => Boolean(x.error)).length;
      const stale = s && now - s.checkedAt > STALE_MS;
      const mem = s?.up && s.totalMb ? (s.totalMb - (s.availMb ?? 0)) / s.totalMb : null;
      const target = sshTarget(r);
      const sshCopied = this.copied === `${key}\nssh ${target}`;
      const showRoutes = routes.length > 1 || routes.some((rt) => rt.on !== null || !rt.online || rt.status?.up === false);
      const readyRoutes = routes.filter((rt) => this.ready(rt.on));
      const checkHost = (_e, cx) => readyRoutes.forEach((rt) => this.refresh(rt.on, cx));
      const hostProbing = readyRoutes.some((rt) => this.busy(this.host(rt.on).probingSince, PROBE_MS + LOAD_MS));
      const ver = !s?.up ? null : claude ? s.claude?.version : omoVersion(s.omoVersion);
      const unknown = claude && !s?.claude;
      const showAll = this.expandedSessions.has(key);
      const shownSessions = showAll ? sessions : sessions.slice(0, SESSIONS_SHOWN);
      const routePills = routes.map((route) => div().px(5).py(1).rounded(4).bg(t.raised).text_size(10.5)
        .text_color(!route.online ? t.dim : route.status?.up === false ? t.ansi1 : t.muted)
        .child(`${route.on ? `via ${route.on}` : "Local"}${!route.online ? " · offline" : route.status?.up === false ? " · down" : ""}`));
      return v_flex().id(`host-${key}`).mt(7).rounded(9).border_1()
        .border_color(s && !s.up ? t.ansi1 + "55" : live > 0 ? t.working + "44" : t.border).bg(t.surface)
        .child(h_flex().id(`head-${key}`).px(10).py(8).gap(7).items_center().cursor_pointer().rounded(9).hover((st) => st.bg(t.hover))
          .on_click((_e, cx) => this.toggle(key, cx))
          .child(svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`).size(11).flex_none().text_color(t.dim))
          .child(div().size(8).flex_none().rounded(4).bg(color))
          .child(div().flex_1().min_w(0).truncate().text_size(13.5).font_semibold().text_color(s?.up ? t.foreground : t.muted).child(r.name))
          .when(live > 0, (el) => el.child(chip(`${live} live`, t.working)))
          .when(sessionErrs > 0, (el) => el.child(chip(`${sessionErrs} err`, t.ansi1)))
          .when(Boolean(s && !s.up), (el) => el.child(chip("down", t.ansi1)))
          .when(Boolean(s), (el) => el.child(div().flex_none().text_size(11).text_color(stale ? t.ansi3 : t.dim).child(ago(now - s.checkedAt)))))
        .when(Boolean(s?.up), (el) => el.child(v_flex().px(10).pl(33).pb(8).gap(5)
          .child(h_flex().gap(10).items_center().flex_wrap()
            .child(stat("load", s.cores ? s.load1 / s.cores : null, `${s.load1?.toFixed(1) ?? "?"}/${s.cores ?? "?"}`))
            .child(stat("mem", mem, s.availMb !== undefined ? `${(s.availMb / 1024).toFixed(0)} GB free` : "?")))
          .child(h_flex().gap(5).items_center().flex_wrap()
            .child(div().text_size(11).text_color(ver || unknown ? t.dim : t.ansi3)
              .child(ver ? `${claude ? "claude" : "omo"} ${ver}` : unknown ? "Claude Code not checked · Refresh" : claude ? "claude missing" : "omo missing"))
            .when(Boolean(s.hostname && shortName(s.hostname) !== shortName(r.name)), (el) => el.child(div().text_size(11).text_color(t.dim).child(`· ${s.hostname}`)))
            .when(showRoutes, (el) => el.children(routePills)))
          .when(Boolean(s.error), (el) => el.child(div().text_size(12).text_color(t.ansi1).child(s.error)))))
        .when(!s || !s.up, (el) => el.child(v_flex().px(10).pl(33).pb(8).gap(6)
          .when(showRoutes, (el) => el.child(h_flex().gap(5).flex_wrap().children(routePills)))
          .when(Boolean(s?.error), (el) => el.child(div().text_size(12).text_color(t.ansi1).child(s.error)))
          .when(!s, (el) => el.child(div().text_size(12).text_color(t.dim).child("Not checked yet")))
          .when(!open && readyRoutes.length > 0, (el) => el.child(h_flex().gap(6).items_center()
            .child(miniBtn(`check-${key}`, hostProbing ? "Checking…" : s && !s.up ? "Retry check" : "Check now", checkHost, s && !s.up ? "primary" : undefined))
            .when(Boolean(target), (el) => el.child(miniBtn(`copy-down-${key}`, sshCopied ? "Copied ✓" : "Copy SSH", (_e, cx) => this.copySsh(key, target, cx))))))))
        .when(open, (el) => el.child(v_flex().px(10).pb(9).pt(7).gap(4).border_t(1).border_color(t.border)
          .child(h_flex().pl(8).pb(3).gap(6).items_center().flex_wrap()
            .child(div().flex_1().min_w(0).truncate().font_family(mono).text_size(11.5).text_color(t.dim)
              .child([target, Number.isInteger(r.vmid) ? `CT ${r.vmid}` : null].filter(Boolean).join(" · ")))
            .when(Boolean(target), (el) => el.child(miniBtn(`copy-ssh-${key}`, sshCopied ? "Copied ✓" : "Copy SSH", (_e, cx) => this.copySsh(key, target, cx))))
            .when(readyRoutes.length > 0, (el) => el.child(miniBtn(s?.up ? `recheck-${key}` : `check-${key}`, hostProbing ? "Checking…" : s?.up ? "Check" : s ? "Retry check" : "Check now", checkHost, s && !s.up ? "primary" : undefined))))
          .when(!s?.up, (el) => el.child(div().pl(8).py(3).text_size(12).text_color(t.dim).child("Sessions appear once this host responds.")))
          .when(Boolean(s?.up), (el) => el
            .when(sessions.length === 0, (el) => el.child(div().pl(8).py(3).text_size(12).text_color(t.dim).child(unknown ? "Refresh to look for Claude Code here. A connected machine needs the current omo-mods for that." : `No ${claude ? "open Claude Code" : "OmO"} sessions on this host`)))
            .children(shownSessions.map((s) => sessionRow(s, launch)))
            .when(claude && Boolean(ver) && Boolean(launch), (el) => el.child(h_flex().pl(8).pt(4).child(miniBtn(`claude-new-${key}`, "New Claude here", (_e, cx) => openClaude(launch, null, cx)))))
            .when(sessions.length > SESSIONS_SHOWN, (el) => el.child(h_flex().pl(8).pt(3)
              .child(miniBtn(`more-${key}`, showAll ? "Show fewer" : `Show all ${sessions.length} sessions`, (_e, cx) => {
                showAll ? this.expandedSessions.delete(key) : this.expandedSessions.add(key);
                cx.notify();
              })))))));
    };

    const searchBar = this.search && typeof Input !== "undefined" && (entries.length >= 2 || Boolean(q))
      ? h_flex().id("runner-search").mt(10).h(32).px(9).gap(7).items_center().rounded(8).border_1().border_color(t.border).bg(t.surface).cursor_text()
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .child(svg("mods/workspace-chrome/search.svg").size(13).flex_none().text_color(t.dim))
        .child(div().flex_1().min_w(0).h_full().flex().items_center().child(Input.new(this.search).h_full().w_full().text_size(12.5).text_color(t.foreground)))
        .when(Boolean(q), (el) => el.child(div().id("runner-search-clear").size(20).flex().flex_none().items_center().justify_center().rounded(5).cursor_pointer()
          .hover((st) => st.bg(t.hover))
          .on_click((_e, cx) => { this.query = ""; this.search.set_value(""); cx.notify(); })
          .child(svg("mods/workspace-chrome/x.svg").size(11).text_color(t.dim))))
      : null;

    const toolbar = h_flex().mt(8).gap(5).items_center().flex_wrap()
      .child(filterPill("all", "All", entries.length))
      .when(liveHosts > 0 || this.filter === "live", (el) => el.child(filterPill("live", "Live", liveHosts, t.working)))
      .when(issueHosts > 0 || this.filter === "issues", (el) => el.child(filterPill("issues", "Issues", issueHosts, t.ansi1)))
      .child(div().flex_1())
      .when(visibleKeys.length > 0, (el) => el.child(miniBtn("toggle-all", allOpen ? "Collapse" : "Expand", (_e, cx) => this.toggleAll(visibleKeys, cx))));

    const grouped = ["This computer", "Proxmox", "SSH"]
      .map((type) => filtered.filter((row) => row.type === type).slice().sort((a, b) => rank(a) - rank(b) || a.r.name.localeCompare(b.r.name)))
      .filter((rows) => rows.length > 0);

    const body = v_flex().id("runners-body").flex_1().min_h(0).px(12).pb(16).overflow_y_scrollbar()
      .when(Boolean(this.launchError), (el) => el.child(div().text_size(12).text_color(t.ansi1).child(this.launchError)))
      .children(groups.filter(({ h }) => h.error).map(({ on, h }) => div().pt(8).text_size(12).text_color(t.ansi1).child(`${on ?? "Local"} check failed: ${h.error}`)))
      .when(Boolean(searchBar), (el) => el.child(searchBar))
      .child(toolbar)
      .when(grouped.length === 0, (el) => el.child(div().pt(14).px(4).text_size(12.5).text_color(t.dim).child(q ? `No runners matching "${this.query.trim()}"` : "No runners match this filter.")))
      .children(grouped.map((rows) => v_flex().pt(12)
        .child(h_flex().gap(6).items_center()
          .child(div().flex_none().text_size(11.5).font_semibold().text_color(t.dim).child(rows[0].type.toUpperCase()))
          .child(div().flex_none().text_size(11.5).text_color(t.muted).child(`${rows.length}`))
          .child(div().flex_1().h(1).bg(t.border)))
        .children(rows.map(hostCard))));
    return card.child(header).child(body);
  }
}
