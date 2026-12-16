// Runners: every omo-runner host configured on this machine or on a connected one (a Herdr machine), whether it
// answers, its load, memory and OmO version, and the sessions running there (click a host for them). Reads each
// machine's <data>/config-omo-runner.json and the status cache <data>/runner/status.json that `omo-mods runner status`
// and the runner handoff watch write; while the panel is shown it re-reads them and probes again (that command) once
// the cache is older than AUTO_MS, and Refresh probes at once.

import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { appHome, exec, home, layout, machines, readTextFile, theme, window } from "herdr";
import { remoteText } from "./remote.js";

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

export default class Runners extends View {
  init(_props, cx) {
    // key: machine name, "" for this one. { runners, statuses, at, readAt, readingSince, probingSince, probedAt, error }
    this.hosts = new Map();
    this.open = new Set(JSON.parse(localStorage.getItem("open") ?? "[]"));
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

  render(cx) {
    const t = theme();
    const now = Date.now();
    const groups = this.targets().map((on) => ({ on, h: this.host(on) })).filter(({ h }) => h.runners.length > 0);
    const entries = inventory(groups, this.localName, on => this.ready(on));
    const all = entries.map(row => row.status);
    const up = all.filter((s) => s?.up).length, down = all.filter((s) => s && !s.up).length;
    const probing = groups.some(({ h }) => this.busy(h.probingSince, PROBE_MS + LOAD_MS));
    const card = v_flex().id("omo-runners").size_full().min_h(0).rounded(10).overflow_hidden().bg(t.background).border_1().border_color(t.border).text_color(t.foreground).text_size(14.5);

    const refreshAll = (_e, cx) => groups.forEach(({ on }) => this.ready(on) && this.refresh(on, cx));
    const header = h_flex().h(50).flex_none().px(16).gap(10).items_center().border_b(1).border_color(t.border)
      .child(div().text_size(16).font_semibold().child("Runners"))
      .child(div().flex_1().min_w(0).truncate().text_right().text_size(12.5).text_color(t.dim)
        .child(all.length ? `${up} up${down ? ` · ${down} down` : ""}${all.length - up - down ? ` · ${all.length - up - down} unchecked` : ""}` : ""))
      .when(groups.length > 0, (el) => el.child(div().id("refresh").h(28).px(10).gap(6).flex().flex_none().items_center().rounded(7).text_size(12.5)
        .bg(t.raised).hover((s) => s.bg(t.hover)).on_click(refreshAll)
        .when(probing, (el) => el.child(svg(SPINNER).size(12).text_color(t.dim).spin(900)))
        .child(probing ? "Checking…" : "Refresh")));

    if (groups.length === 0) {
      const loading = this.targets().some((on) => this.ready(on) && !this.host(on).readAt);
      return card.child(header).child(v_flex().flex_1().items_center().justify_center().gap(10).p(24)
        .child(svg("mods/omo-tabs/server.svg").size(32).text_color(t.dim))
        .child(div().text_size(14.5).text_color(t.muted).child(loading ? "Looking for runners…" : "No omo-runner hosts"))
        .when(!loading, (el) => el.child(div().text_size(13).text_color(t.dim).text_center()
          .child("Hosts configured with omo-mods runner setup on this machine or a connected one show here."))));
    }

    const meter = (frac, color) => div().relative().overflow_hidden().w(64).h(5).flex_none().rounded(3).bg(t.raised)
      .child(div().h_full().rounded(3).bg(color).w(`${(Math.min(1, Math.max(0, frac)) * 100).toFixed(1)}%`));
    const level = (frac) => (frac >= 0.9 ? t.ansi1 : frac >= 0.7 ? t.ansi3 : t.ansi2);
    const stat = (label, frac, text) => h_flex().gap(6).items_center().flex_none()
      .child(div().text_size(11.5).text_color(t.dim).child(label))
      .child(frac === null ? null : meter(frac, level(frac)))
      .child(div().text_size(12).text_color(t.muted).child(text));

    const sessionRow = (s) => v_flex().pl(22).py(5).gap(2)
      .child(h_flex().gap(7).items_center()
        .child(s.live ? svg(SPINNER).size(12).flex_none().text_color(t.working).spin(900) : div().size(8).m(2).flex_none().rounded(4).border(1.5).border_color(t.dim))
        .child(div().flex_none().text_size(13).font_medium().text_color(s.live ? t.foreground : t.muted).child(repo(s.cwd)))
        .when(Boolean(s.workflow), (el) => el.child(div().flex_none().px(6).h(18).flex().items_center().rounded(5).bg(t.accent + "22").text_size(11).text_color(t.accent).child(s.workflow)))
        .child(div().flex_1().min_w(0).truncate().text_size(12.5).text_color(t.dim).child(s.title ?? ""))
        .when(s.todo?.total > 0, (el) => el.child(div().flex_none().text_size(11.5).text_color(t.dim).child(`${s.todo.done}/${s.todo.total}`)))
        .when(typeof s.lastAt === "number", (el) => el.child(div().flex_none().text_size(11.5).text_color(t.dim).child(ago(now - s.lastAt)))))
      .when(Boolean(s.error), (el) => el.child(div().pl(19).truncate().text_size(12).text_color(t.ansi1).child(s.error)))
      .when(!s.error && Boolean(s.last), (el) => el.child(div().pl(19).truncate().text_size(12).text_color(t.dim).child(s.last)));

    const hostCard = ({ key, r, status: s, routes }) => {
      const open = this.open.has(key);
      const color = !s ? t.dim : s.up && !s.error ? t.ansi2 : t.ansi1;
      const sessions = (s?.sessions ?? []).slice().sort((a, b) => Number(Boolean(b.live)) - Number(Boolean(a.live)) || (b.lastAt ?? 0) - (a.lastAt ?? 0));
      const live = sessions.filter((x) => x.live).length;
      const stale = s && now - s.checkedAt > STALE_MS;
      const mem = s?.up && s.totalMb ? (s.totalMb - (s.availMb ?? 0)) / s.totalMb : null;
      return v_flex().id(`host-${key}`).mt(8).rounded(10).border_1().border_color(s && !s.up ? t.ansi1 + "55" : t.border).bg(t.surface)
        .child(h_flex().id(`head-${key}`).px(12).py(10).gap(9).items_center().cursor_pointer().rounded(10).hover((st) => st.bg(t.hover))
          .on_click((_e, cx) => this.toggle(key, cx))
          .child(svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`).size(12).flex_none().text_color(t.dim))
          .child(div().size(8).flex_none().rounded(4).bg(color))
          .child(div().flex_none().text_size(14).font_medium().text_color(s?.up ? t.foreground : t.muted).child(r.name))
          .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.dim)
            .child(!s ? "not checked yet" : !s.up ? "unreachable" : `${omoVersion(s.omoVersion) ? `omo ${omoVersion(s.omoVersion)}` : "omo missing"}${s.hostname && shortName(s.hostname) !== shortName(r.name) ? ` · answers as ${s.hostname}` : ""}`))
          .when(live > 0, (el) => el.child(div().flex_none().px(7).h(20).flex().items_center().rounded(5).bg(t.working + "22").text_size(11.5).text_color(t.working).child(`${live} live`)))
          .when(Boolean(s), (el) => el.child(div().flex_none().text_size(11.5).text_color(stale ? t.ansi3 : t.dim).child(ago(now - s.checkedAt)))))
        .child(h_flex().px(12).pl(41).pb(8).gap(6).flex_wrap()
          .children(routes.map(route => div().px(6).py(2).rounded(5).bg(t.raised).text_size(11)
            .text_color(!route.online ? t.dim : route.status?.up === false ? t.ansi1 : t.muted)
            .child(`${route.on ? `via ${route.on}` : "Local"}${!route.online ? " · offline" : route.status?.up === false ? " · down" : ""}`))))
        .when(Boolean(s?.up), (el) => el.child(h_flex().px(12).pl(41).pb(10).gap(14).flex_wrap()
          .child(stat("load", s.cores ? s.load1 / s.cores : null, `${s.load1?.toFixed(1) ?? "?"}/${s.cores ?? "?"}`))
          .child(stat("mem", mem, s.availMb !== undefined ? `${(s.availMb / 1024).toFixed(0)} GB free` : "?"))))
        .when(Boolean(s?.error), (el) => el.child(div().px(12).pl(41).pb(10).text_size(12.5).text_color(t.ansi1).child(s.error)))
        .when(open && Boolean(s?.up), (el) => el.child(v_flex().px(12).pb(10).border_t(1).border_color(t.border).pt(6)
          .when(sessions.length === 0, (el) => el.child(div().pl(22).py(4).text_size(12.5).text_color(t.dim).child("No OmO sessions on this host")))
          .children(sessions.slice(0, SESSIONS_SHOWN).map(sessionRow))
          .when(sessions.length > SESSIONS_SHOWN, (el) => el.child(div().pl(22).pt(4).text_size(12).text_color(t.dim).child(`${sessions.length - SESSIONS_SHOWN} more`)))));
    };

    const body = v_flex().id("runners-body").flex_1().min_h(0).px(16).pb(18).overflow_y_scrollbar()
      .children(groups.filter(({ h }) => h.error).map(({ on, h }) => div().pt(6).text_size(12.5).text_color(t.ansi1).child(`${on ?? "Local"} check failed: ${h.error}`)))
      .children(["This computer", "Proxmox", "SSH"].map(type => entries.filter(row => row.type === type)).filter(rows => rows.length).map(rows => v_flex().pt(14)
        .child(h_flex().gap(8).items_center()
          .child(div().flex_none().text_size(12).font_medium().text_color(t.dim).child(rows[0].type.toUpperCase()))
          .child(div().flex_none().text_size(12).text_color(t.muted).child(`${rows.length} host${rows.length === 1 ? "" : "s"}`))
          .child(div().flex_1().h(1).bg(t.border)))
        .children(rows.map(hostCard))));
    return card.child(header).child(body);
  }
}
