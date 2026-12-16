// Agents in priority, by-space or by-host views; parents take their most urgent sub-agent's place.
// Richer rows: program icon tile, name, space/host meta, status pill (Needs you / Working / Done / Idle), elapsed;
// reads <dataDir>/dashboard/roster/<safe(terminal)>.json (relative to home on remote machines) to show
// a thin progress bar + "N subagents" chip; attention strip at top when any agent is blocked/done-unseen;
// hover actions: focus, peek (terminal.peek), pin.

import { View, div, image, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import {
  agents,
  terminals,
  panes,
  focused,
  spaces,
  run,
  theme,
  shared,
  setShared,
  setAgentOrder,
  openOverlay,
  closeOverlay,
  props,
  window,
  layout,
  layoutOptions,
  exec,
  appHome,
  home,
  readTextFile,
  watchFolder,
  setBadge,
  checking,
} from "herdr";
import { remoteText } from "./remote.js";

// Polling stops while macOS hides the window (another Space, minimized, covered); the next tick after it shows again catches up.
const windowHidden = () => window()?.visible === false;

const FILTER_KEY = "omo-sidebar.filter";
const STALE_MS = 24 * 3600_000;
// A host read Herdr dropped (a mod reload can strand one) never settles; after this long the file is read again.
const LOAD_MS = 10_000;

// Herdr's folder watch fails three ways (herdr.d.ts, watchFolder): it rejects while 64 folders already wait, an idle
// watch can be reclaimed and go quiet, and a batch holding the folder itself means "refresh everything". keepWatching
// holds one watch on `folder` for good and calls onChange(paths, cx) for a batch, or onChange(null, cx) to read
// everything again (a failed, root or quiet watch). Call the returned check(cx) from a timer: a watch that heard
// nothing for QUIET_MS is cancelled and armed again.
const QUIET_MS = 15_000;
const RETRY_MS = 5_000;
function keepWatching(cx, folder, onChange) {
  let watch = null;
  let heard = Date.now();
  cx.spawn(async (cx) => {
    for (;;) {
      let changed;
      try { watch = watchFolder(folder); changed = await watch; } catch { changed = null; }
      if (changed === null) { await onChange(null, cx); await cx.sleep(RETRY_MS); continue; }
      // [] is a cancelled watch (check already read everything); touching cx ends this loop in a closed copy.
      if (!changed.length) { await cx.sleep(0); continue; }
      heard = Date.now();
      const paths = changed.map(path => path.replaceAll("\\", "/").replace(/\/+$/, ""));
      await onChange(paths.includes(folder.replaceAll("\\", "/")) ? null : paths, cx);
    }
  });
  return (cx) => {
    if (Date.now() - heard < QUIET_MS) return;
    heard = Date.now();
    watch?.cancel?.();
    onChange(null, cx);
  };
}

// paths.json names the data folder; a read Herdr never answers gives up after LOAD_MS and keeps the usual folder.
async function dataDir(cx) {
  const fallback = `${home()}/.omo/agent/omo-mods`;
  const raw = await Promise.race([readTextFile(`${appHome()}/mods/omo-sidebar-agents/paths.json`).catch(() => null), cx.sleep(LOAD_MS).then(() => null)]);
  try {
    return JSON.parse(raw ?? "{}").dataDir || fallback;
  } catch {
    return fallback;
  }
}

// One read of a "terminal|machine" key into `cache` (newest read wins; `loading` holds its start): a read never answered
// is tried again after LOAD_MS, and one that found what is already shown redraws nothing.
function readKey(cache, stale, loading, key, load, cx) {
  if ((!cache.has(key) || stale.has(key)) && !(loading.get(key) > Date.now() - LOAD_MS)) {
    stale.delete(key);
    const started = Date.now();
    loading.set(key, started);
    cx.spawn(async (cx) => {
      const doc = parseJson(await load());
      if (loading.get(key) !== started) return;
      loading.delete(key);
      const same = cache.has(key) && JSON.stringify(cache.get(key)) === JSON.stringify(doc);
      cache.set(key, doc);
      if (!same) cx.notify();
    });
  }
  return cache.get(key);
}

const safe = (address) => address.replace(/[^\w.-]/g, "_");
const parseJson = (raw) => {
  try {
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
};

function helperChoices() {
  const choices = parseJson(localStorage.getItem("helpers.folded"));
  return choices && typeof choices === "object" && !Array.isArray(choices) ? choices : {};
}

function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

// The sidebar's rail goes by its width, not a flag: dragging its edge narrows it too.
const narrow = () => (find(layout(), "sidebar")?.size?.px ?? Infinity) < 160;

// To the rail (on macOS wide enough for the traffic lights), or back to the width it had.
function toggleSidebar() {
  const width = find(layout(), "sidebar")?.size?.px;
  if (!narrow()) setShared("sidebar.width", width);
  setShared("sidebar.collapsed", !narrow());
  run("layout.resize", { id: "sidebar", px: narrow() ? (shared("sidebar.width") ?? 330) : window()?.platform === "macos" ? 76 : 44 });
}

const clean = (s) => (s ?? "").replace(/^[^\p{L}\p{N}]+/u, "").trim();

function lead(tab, all = panes()) {
  const mine = all.filter((p) => p.tab === tab.id && p.terminal);
  return mine.find((p) => p.program?.agent) ?? mine.find((p) => p.focused) ?? mine[0];
}

function title(tab, l) {
  const prog = l?.program?.name;
  const live = clean(l?.title);
  const telling = live && live !== prog && !/^[~/]|^[A-Za-z]:\\/.test(live) && !live.includes("@") && live.toLowerCase() !== l?.program?.key;
  return tab.name === prog && telling ? live : tab.name;
}

const RANK = { blocked: 4, done: 3, working: 2, idle: 1 };
const kidStatus = (k, listed) => {
  const s = listed.get(k.address) ?? k.status;
  return s === "error" ? "blocked" : s === "done" ? "idle" : s;
};
const SORTS = [
  { id: "priority", label: "Priority", icon: "clock" },
  { id: "grouped", label: "Grouped by space", icon: "layers" },
  { id: "host", label: "Grouped by host", icon: "server" },
];
const hostOf = (a) => (a.address.includes("/") ? a.address.split("/")[0] : null);
const sortOf = () => SORTS.find((s) => s.id === shared("agents.sort")) ?? SORTS[0];
const SECTION = { 4: "Needs you", 3: "Done", 2: "Working", 1: "Idle" };
const SECTION_STATUS = { 4: "blocked", 3: "done", 2: "working" };

function duration(ms) {
  const m = Math.floor(ms / 60000);
  if (m < 1) return "<1m";
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h}h` : `${Math.floor(h / 24)}d`;
}

function icon(p, size, color) {
  if (!p?.icon) return null;
  return p.tint ? svg(p.icon).size(size).flex_none().text_color(color) : image(p.icon).w(size).h(size).flex_none();
}

const fractionOf = (x) =>
  typeof x?.progress === "number"
    ? Math.min(1, Math.max(0, x.progress))
    : x?.todo?.total > 0
      ? Math.min(1, Math.max(0, x.todo.done / x.todo.total))
      : null;

// [label, command, args] for an agent's (or a sub-agent terminal's) right-click menu.
function menuItems(address) {
  const a = agents().find((x) => x.address === address);
  const term = terminals().find((x) => x.address === address);
  const pane = panes().find((p) => p.terminal === address);
  const parent = term?.parent && terminals().find((x) => x.address === term.parent);
  return [
    pane && ["Focus", "pane.focus", { pane: pane.pane }],
    ["Peek terminal", "terminal.peek", { terminal: address }],
    a && ["Rename space", "space.rename", { id: a.space }],
    a && ["Rename tab", "tab.rename", { id: a.tab }],
    pane && ["Split right", "pane.split", { direction: "right", pane: pane.pane }],
    parent && pane && [`Send back to ${parent.name || parent.address}`, "terminal.park", { terminal: address }],
    a && ["Close tab", "tab.close", { id: a.tab }],
  ].filter(Boolean);
}

export default class Agents extends View {
  init(_props, cx) {
    if (props()?.sortMenu || props()?.agentMenu) return;
    this.folded = new Set();
    this.changed = JSON.parse(localStorage.getItem("changed") ?? "{}");
    this.pins = JSON.parse(localStorage.getItem("pins") ?? "[]");
    this.host = null;
    this.hovered = null;
    this.lastDesiredPx = null;
    // The usual folder until paths.json is read, so the list never waits on that read.
    this.dir = `${home()}/.omo/agent/omo-mods`;
    this.rosterCache = new Map();
    this.rosterStale = new Set();
    this.rosterLoading = new Map();
    this.hudCache = new Map();
    this.hudStale = new Set();
    this.hudLoading = new Map();

    if (!checking()) {
      cx.spawn(async (cx) => {
        const r = await exec("hostname", ["-s"]).catch(() => null);
        this.host = r?.code === 0 && r.stdout.trim() ? r.stdout.trim() : null;
        cx.notify();
      });
    }

    cx.spawn(async (cx) => {
      const dir = await dataDir(cx);
      if (dir !== this.dir) {
        this.dir = dir;
        for (const store of [this.rosterCache, this.rosterLoading, this.hudCache, this.hudLoading]) store.clear();
      }
      cx.notify();
      // Each session's roster (its subagents) and hud (whether its turn runs or waits for the person); null: all of them.
      const expire = (cache, stale) => (changed, cx) => {
        let any = false;
        for (const k of cache.keys()) {
          const [id, on] = k.split("|");
          if (!on && !stale.has(k) && (!changed || changed.some((p) => p.endsWith(`/${safe(id)}.json`)))) {
            stale.add(k);
            any = true;
          }
        }
        if (any) cx.notify();
      };
      this.checkRoster = keepWatching(cx, `${this.dir}/dashboard/roster`, expire(this.rosterCache, this.rosterStale));
      this.checkHud = keepWatching(cx, `${this.dir}/dashboard/hud`, expire(this.hudCache, this.hudStale));
    });
    cx.timer.every(3000, (cx) => {
      if (windowHidden()) return;
      this.checkRoster?.(cx);
      this.checkHud?.(cx);
    });

    // Refresh remote dashboards every 12 seconds and elapsed labels every 30 seconds
    cx.timer.every(12000, (cx) => {
      if (windowHidden()) return;
      let dirty = false;
      for (const k of [...this.rosterCache.keys(), ...this.hudCache.keys()]) {
        if (k.split("|")[1]) {
          if (this.rosterCache.has(k)) this.rosterStale.add(k);
          if (this.hudCache.has(k)) this.hudStale.add(k);
          dirty = true;
        }
      }
      if (dirty) cx.notify();
    });
    cx.timer.every(30000, (cx) => windowHidden() || cx.notify());
    // The Dock badge counts agents that need you; it keeps running while the window is hidden, which is when it helps.
    if (!checking()) {
      this.updateBadge();
      cx.timer.every(2000, () => this.updateBadge());
    }
  }

  updateBadge() {
    const waiting = agents().filter((a) => a.status === "blocked").length;
    const text = waiting > 0 ? String(waiting) : null;
    if (text === this.badge) return;
    this.badge = text;
    setBadge(text);
  }

  close() {
    if (this.badge) setBadge(null);
  }

  readRoster(address, cx) {
    if (!this.dir) return null;
    const [on, id] = address.includes("/") ? address.split("/") : [null, address];
    const rel = `dashboard/roster/${safe(id)}.json`;
    const doc = readKey(this.rosterCache, this.rosterStale, this.rosterLoading, `${id}|${on ?? ""}`, () => this.readData(rel, on), cx);
    if (!doc || (typeof doc.updatedAt === "number" && Date.now() - doc.updatedAt > STALE_MS)) return null;
    const subs = Array.isArray(doc.subagents) ? doc.subagents : [];
    if (!subs.length) return null;
    const running = subs.filter((s) => s.state === "running" || s.state === "queued").length;
    const done = subs.filter((s) => s.state === "done" || s.state === "completed").length;
    const fracs = subs.map(fractionOf).filter((f) => f !== null);
    const progress = fracs.length ? fracs.reduce((a, b) => a + b, 0) / fracs.length : subs.length > 0 ? done / subs.length : 0;
    return { total: subs.length, running, done, progress: Math.min(1, Math.max(0, progress)) };
  }

  // A file under the data folder: here, or on that machine (relative to its home) through herdr-core; null when absent.
  readData(rel, on) {
    return on
      ? remoteText(`.omo/agent/omo-mods/${rel}`, on).catch(() => null)
      : readTextFile(`${this.dir}/${rel}`).catch(() => null);
  }

  // Herdr says "working" while background work runs after the turn ended; the hud tells the two apart.
  // An active goal resumes the session on its own (waiting on CI, subagents, cache keep-warm), so it is not your turn.
  yourTurn(a) {
    const hud = this.readHud(a.address, this.cx);
    const now = hud?.now;
    return typeof now === "string" && now.startsWith("idle") && hud.goal?.status !== "active" ? now : null;
  }

  // "idle - your turn · 4 subagents · 5 background jobs" -> "4 subagents · 5 bg"
  background(a) {
    const now = this.yourTurn(a);
    const rest = now ? now.split(" · ").slice(1).join(" · ") : "";
    return rest ? rest.replace(/ background jobs?/g, " bg") : null;
  }

  // Right-click on an agent or sub-agent row: what the Spaces list offers for its space, plus the agent's own actions.
  menu(address) {
    const items = menuItems(address);
    if (items.length) openOverlay({ mod: "omo-sidebar-agents", kind: "popup", width: 220, height: 16 + items.length * 32, props: { agentMenu: address } });
  }

  agentMenu(t, address) {
    return v_flex()
      .w_full()
      .p(6)
      .bg(t.popover)
      .text_size(13)
      .children(
        menuItems(address).map(([label, command, args], i) =>
          h_flex()
            .id(`agent-menu-${i}`)
            .h(32)
            .px(8)
            .rounded(7)
            .items_center()
            .cursor_pointer()
            .text_color(label.startsWith("Close") ? t.blocked : t.foreground)
            .hover((el) => el.bg(t.hover))
            .on_click(() => {
              closeOverlay(props().overlay);
              run(command, args);
            })
            .child(label),
        ),
      );
  }

  readHud(address, cx) {
    if (!this.dir) return null;
    const [on, id] = address.includes("/") ? address.split("/") : [null, address];
    const rel = `dashboard/hud/${safe(id)}.json`;
    const doc = readKey(this.hudCache, this.hudStale, this.hudLoading, `${id}|${on ?? ""}`, () => this.readData(rel, on), cx);
    return doc && typeof doc.updatedAt === "number" && Date.now() - doc.updatedAt < 120000 ? doc : null;
  }

  track(list, now) {
    let dirty = false;
    for (const a of list) {
      const s = a.status === "done" ? "idle" : a.status;
      if (this.changed[a.address]?.s === s) continue;
      this.changed[a.address] = { s, at: now };
      dirty = true;
    }
    if (!dirty) return;
    const listed = new Set(list.map((a) => a.address));
    for (const [k, c] of Object.entries(this.changed)) if (!listed.has(k) && now - c.at > 30 * 86400000) delete this.changed[k];
    localStorage.setItem("changed", JSON.stringify(this.changed));
  }

  setPins(pins) {
    this.pins = pins;
    localStorage.setItem("pins", JSON.stringify(pins));
  }

  prunePins(all) {
    const machine = (addr) => (addr.includes("/") ? addr.split("/")[0] : "");
    const heard = new Set(all.map((k) => machine(k.address)));
    const live = new Set(all.filter((k) => k.state === "live").map((k) => k.address));
    const kept = this.pins.filter((p) => !heard.has(machine(p)) || live.has(p));
    if (kept.length !== this.pins.length) this.setPins(kept);
  }

  since(a) {
    return this.changed[a.address]?.at ?? 0;
  }

  hold(list) {
    const cur = list.find((a) => a.focused);
    const same = cur && cur.address === this.held?.address;
    if (!same || cur.status !== "idle") this.held = cur ? { address: cur.address, rank: RANK[cur.status] ?? 0 } : null;
  }

  rank(a) {
    return RANK[this.effectiveStatus(a)] ?? 0;
  }

  effectiveStatus(a) {
    const sawDone = a.address === this.held?.address && this.held.rank === RANK.done && a.status === "idle";
    if (sawDone) return "done";
    return a.status === "working" && this.yourTurn(a) ? "idle" : a.status;
  }

  sortMenu(t) {
    const on = sortOf().id;
    return v_flex()
      .w_full()
      .p(6)
      .bg(t.popover)
      .text_size(13)
      .child(div().px(8).pt(4).pb(6).text_size(11.5).font_medium().text_color(t.dim).child("Sort agents"))
      .children(
        SORTS.map((s) =>
          h_flex()
            .id(`sort-${s.id}`)
            .h(32)
            .px(8)
            .gap(9)
            .rounded(7)
            .items_center()
            .cursor_pointer()
            .text_color(t.foreground)
            .hover((el) => el.bg(t.hover))
            .on_click(() => {
              setShared("agents.sort", s.id);
              closeOverlay(props().overlay);
            })
            .child(svg(`mods/workspace-chrome/${s.icon}.svg`).size(14).flex_none().text_color(t.muted))
            .child(div().flex_1().child(s.label))
            .when(s.id === on, (el) => el.child(svg("mods/workspace-chrome/check.svg").size(14).flex_none().text_color(t.accent))),
        ),
      );
  }

  peek(addr) {
    run("terminal.peek", { terminal: addr });
  }

  tree(all, addr, lead = []) {
    const kids = all.filter((k) => k.parent === addr && k.state === "live");
    return kids.flatMap((k, i) => {
      const last = i === kids.length - 1;
      return [
        { t: k, lines: [...lead, last ? "└" : "├"] },
        ...this.tree(all, k.address, [...lead, last ? "" : "│"]),
      ];
    });
  }

  subRow(t, s, shown) {
    const k = s.t;
    const st = kidStatus(k, this.listed);
    const pic = icon(k.program, 14, t.foreground);
    const on = k.address === shown;
    return h_flex()
      .id(`sub-${k.address}`)
      .pl(36)
      .pr(8)
      .my(1)
      .rounded(7)
      .h(30)
      .flex_none()
      .gap(0)
      .items_center()
      .text_size(12.5)
      .cursor_pointer()
      .when(on, (el) => el.bg(t.raised))
      .hover((s) => s.bg(t.hover))
      .on_click(() => this.peek(k.address))
      .on_mouse_down("right", (_e, cx) => {
        cx.stop_propagation();
        this.menu(k.address);
      })
      .children(
        s.lines.map((l) =>
          div()
            .self_start()
            .mt(-4)
            .w(9)
            .h(18)
            .mr(4)
            .flex_none()
            .when(Boolean(l), (el) => el.border_l(1.5).border_color(t.input))
            .when(l === "└" || l === "├", (el) => el.border_b(1.5).rounded_bl(6)),
        ),
      )
      .when(Boolean(pic), (el) => el.child(div().mr(7).child(pic)))
      .child(div().flex_1().min_w(0).truncate().text_color(on ? t.foreground : t.muted).child(k.name || k.template || k.program?.name || k.address))
      .child(this.statusPill(t, st, true));
  }

  // Status pill: Needs you / Working (with spinner) / Done / Idle
  statusPill(t, status, compact = false, idleLabel = "Idle") {
    if (status === "blocked") {
      return h_flex()
        .flex_none()
        .h(20)
        .px(compact ? 5 : 7)
        .gap(4)
        .items_center()
        .rounded(5)
        .bg(t.blocked + "28")
        .text_size(11)
        .font_semibold()
        .text_color(t.blocked)
        .child("!")
        .when(!compact, (el) => el.child("Needs you"));
    }
    if (status === "working") {
      return h_flex()
        .flex_none()
        .h(20)
        .px(compact ? 5 : 7)
        .gap(5)
        .items_center()
        .rounded(5)
        .bg(t.working + "22")
        .text_size(11)
        .font_semibold()
        .text_color(t.working)
        .child(svg("mods/workspace-chrome/spinner.svg").size(11).flex_none().text_color(t.working).spin(900))
        .when(!compact, (el) => el.child("Working"));
    }
    if (status === "done") {
      return h_flex()
        .flex_none()
        .h(20)
        .px(compact ? 5 : 7)
        .gap(4)
        .items_center()
        .rounded(5)
        .bg(t.done + "24")
        .text_size(11)
        .font_semibold()
        .text_color(t.done)
        .child("✓")
        .when(!compact, (el) => el.child("Done"));
    }
    if (compact) {
      return div().size(7).mx(3).flex_none().rounded(4).border(1.5).border_color(t.idle ?? t.dim);
    }
    return h_flex()
      .flex_none()
      .h(20)
      .px(7)
      .items_center()
      .rounded(5)
      .bg(t.raised)
      .text_size(11)
      .font_medium()
      .text_color(t.dim)
      .child(idleLabel);
  }

  chip(t, text, color, spin = false) {
    return h_flex()
      .h(20)
      .px(6)
      .gap(4)
      .flex_none()
      .items_center()
      .rounded(5)
      .bg(color + "24")
      .text_size(11)
      .font_semibold()
      .text_color(color)
      .when(spin, (el) => el.child(svg("mods/workspace-chrome/spinner.svg").size(10).flex_none().text_color(color).spin(900)))
      .child(text);
  }

  hoverBtn(t, id, child, tip, onClick, active = false) {
    return div()
      .id(id)
      .size(22)
      .flex_none()
      .flex()
      .items_center()
      .justify_center()
      .rounded(5)
      .bg(active ? t.accent + "24" : t.raised)
      .text_color(active ? t.accent : t.muted)
      .cursor_pointer()
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .tooltip(tip)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((e, cx) => {
        cx.stop_propagation();
        onClick(e, cx);
      })
      .child(child);
  }

  syncHeight(contentPx, cx) {
    const desired = Math.max(96, Math.min(440, Math.round((40 + contentPx + 10) / 16) * 16));
    if (this.lastDesiredPx !== desired) {
      this.lastDesiredPx = desired;
      cx.timer.after(16, () => {
        run("layout.resize", { id: "agents", weight: desired });
      });
    }
  }

  render(cx) {
    const t = theme();
    if (props()?.sortMenu) return this.sortMenu(t);
    if (props()?.agentMenu) return this.agentMenu(t, props().agentMenu);
    this.cx = cx;
    const collapsed = narrow();
    const sort = sortOf();
    let list = agents();
    this.listed = new Map(list.map((a) => [a.address, a.status]));
    const all = terminals();
    const shown = focused()?.agent;
    const now = Date.now();
    this.track(list, now);
    this.hold(list);

    const byPriority = sort.id === "priority";
    const byHost = sort.id === "host";
    const urgency = new Map(
      list.map((a) => [
        a.address,
        Math.max(this.rank(a), ...this.tree(all, a.address).map((s) => RANK[kidStatus(s.t, this.listed)] ?? 0)),
      ]),
    );
    const rankOf = (a) => urgency.get(a.address);
    if (byPriority) list = [...list].sort((x, y) => rankOf(y) - rankOf(x) || this.since(y) - this.since(x) || y.seq - x.seq);
    const hostKey = (a) => hostOf(a) ?? "";
    if (byHost) list = [...list].sort((x, y) => hostKey(x).localeCompare(hostKey(y)));
    const hostLabel = (h) => h ?? this.host ?? "This computer";
    this.prunePins(all);

    const pinned = this.pins.map((p) => list.find((a) => a.address === p)).filter(Boolean);
    const rest = list.filter((a) => !this.pins.includes(a.address));
    list = [...pinned, ...rest];
    setAgentOrder(list.map((a) => a.address));

    // Apply global sidebar filter if present
    const filterText = typeof shared(FILTER_KEY) === "string" ? String(shared(FILTER_KEY)).trim().toLowerCase() : "";
    const tabs = spaces().flatMap((s) => s.tabs);
    const label = (a) => {
      const tab = tabs.find((tab) => tab.id === a.tab);
      return tab ? title(tab, lead(tab)) : a.title || a.program?.name || "";
    };
    const filteredList = filterText
      ? list.filter((a) => {
          const hay = [a.space_name, label(a), a.title, a.program?.name, a.address, hostOf(a) ?? "local"].join(" ").toLowerCase();
          return hay.includes(filterText);
        })
      : list;

    // Live counts for header chips and attention strip
    const blockedAgents = list.filter((a) => this.effectiveStatus(a) === "blocked");
    const doneAgents = list.filter((a) => this.effectiveStatus(a) === "done");
    const workingAgents = list.filter((a) => this.effectiveStatus(a) === "working");
    const attentionTarget = blockedAgents[0] ?? doneAgents[0] ?? null;

    const detail = new Map(filteredList.map((a) => [a.address, /^\d+$/.test(label(a)) ? null : label(a)]));
    const seen = {};
    for (const a of filteredList) {
      const k = `${a.space_name}\u0000${detail.get(a.address) ?? ""}`;
      seen[k] = (seen[k] ?? 0) + 1;
    }
    for (const a of filteredList) {
      if (detail.get(a.address) == null && seen[`${a.space_name}\u0000`] > 1) detail.set(a.address, label(a));
    }

    let contentPx = attentionTarget && !collapsed ? 42 : 0;

    const choices = helperChoices();
    const defaultFolded = layoutOptions().helpers === "folded";
    const fold = (a, { count, top, folded, toggle }) => {
      return div()
        .id(`fold-${a.address}`)
        .h(20)
        .px(5)
        .gap(3)
        .flex()
        .items_center()
        .rounded(5)
        .bg(t.raised)
        .text_size(11)
        .text_color(folded ? t[top] ?? t.muted : t.muted)
        .when(Boolean(toggle), el => el.cursor_pointer().hover(s => s.bg(t.hover).text_color(t.foreground)).on_click(toggle))
        .child(svg(`mods/workspace-chrome/chevron-${folded ? "right" : "down"}.svg`).size(11).flex_none())
        .child(String(count));
    };

    const row = (a, i, helpers) => {
      const st = this.effectiveStatus(a);
      const pic = icon(a.program, 15, t.foreground);
      const more = detail.get(a.address);
      const machine = hostOf(a);
      const rosterInfo = collapsed ? null : this.readRoster(a.address, cx);

      if (collapsed) {
        contentPx += 34;
        return h_flex()
          .id(`ag-${a.address}`)
          .h(32)
          .my(1)
          .px(6)
          .flex_none()
          .items_center()
          .justify_center()
          .gap(4)
          .rounded(7)
          .cursor_pointer()
          .tooltip(`${a.space_name || label(a)} · ${st}`)
          .when(a.focused, (el) => el.bg(t.selected))
          .hover((s) => s.bg(t.hover))
          .on_click(() => run("pane.focus", { pane: a.pane }))
          .on_mouse_down("right", (_e, cx) => {
            cx.stop_propagation();
            this.menu(a.address);
          })
          .child(
            div()
              .size(22)
              .rounded(6)
              .bg(a.program?.tile ?? t.raised)
              .flex()
              .items_center()
              .justify_center()
              .child(pic ?? div().text_size(11).font_bold().text_color(t.foreground).child(String(i + 1))),
          )
          .child(this.statusPill(t, st, true));
      }

      const when = this.since(a);
      const idle = st === "idle" && !a.focused;
      const isPinned = this.pins.includes(a.address);
      const isHovered = this.hovered === a.address;
      const full = byPriority || isPinned || byHost;
      const primaryName = full ? a.space_name || label(a) : more ?? (/^\d+$/.test(label(a)) ? a.program?.name || label(a) : label(a));
      const secondaryMeta = [
        full && more && more !== primaryName ? more : null,
        machine && !byHost ? machine : null,
        st === "idle" ? this.background(a) : null,
        when ? duration(now - when) : null,
      ]
        .filter(Boolean)
        .join(" · ");

      const barColor =
        st === "blocked" ? t.blocked : st === "done" ? t.done : st === "working" ? t.working : a.focused ? t.accent : null;

      const rowH = rosterInfo ? 54 : secondaryMeta ? 42 : 36;
      contentPx += rowH + 2;

      return v_flex()
        .relative()
        .id(`ag-${a.address}`)
        .px(8)
        .pl(barColor ? 11 : 8)
        .py(rosterInfo || secondaryMeta ? 5 : 4)
        .min_h(rowH)
        .my(1)
        .flex_none()
        .justify_center()
        .gap(4)
        .rounded(8)
        .cursor_pointer()
        .when(a.focused, (el) => el.bg(t.selected))
        .when(!a.focused && st === "blocked", (el) => el.bg(t.blocked + "10"))
        .when(!a.focused, (el) => el.hover((s) => s.bg(t.hover)))
        .when(Boolean(barColor), (el) =>
          el.child(div().absolute().left(2).top(5).bottom(5).w(3).rounded(2).bg(barColor)),
        )
        .on_hover((on, cx) => {
          if (on) this.hovered = a.address;
          else if (this.hovered === a.address) this.hovered = null;
          cx.notify();
        })
        .on_click(() => run("pane.focus", { pane: a.pane }))
        .on_mouse_down("right", (_e, cx) => {
          cx.stop_propagation();
          this.menu(a.address);
        })
        .child(
          h_flex()
            .gap(9)
            .items_center()
            .min_w(0)
            .child(
              div()
                .id(`agent-fold-${a.address}`)
                .size(24)
                .flex_none()
                .rounded(6)
                .bg(a.program?.tile ?? t.raised)
                .flex()
                .items_center()
                .justify_center()
                .when(Boolean(helpers.toggle), el => el.on_click(helpers.toggle))
                .child(pic ?? div().size(10).rounded(5).bg(t.dim)),
            )
            .child(
              v_flex()
                .flex_1()
                .min_w(0)
                .gap(1)
                .child(
                  h_flex()
                    .gap(5)
                    .items_center()
                    .min_w(0)
                    .child(
                      div()
                        .flex_1()
                        .min_w(0)
                        .truncate()
                        .text_size(14)
                        .when(a.focused || st === "blocked" || st === "done", (el) => el.font_semibold())
                        .when(!a.focused && st !== "blocked" && st !== "done", (el) => el.font_medium())
                        .text_color(idle ? t.muted : t.foreground)
                        .child(primaryName),
                    )
                    .when(isPinned && !isHovered, (el) =>
                      el.child(svg("mods/workspace-chrome/pin.svg").size(11).flex_none().text_color(t.accent)),
                    ),
                )
                .when(Boolean(secondaryMeta), (el) =>
                  el.child(div().min_w(0).truncate().text_size(11.5).text_color(t.dim).child(secondaryMeta)),
                ),
            )
            .when(helpers.count > 0 && !isHovered, (el) => el.child(fold(a, helpers)))
            .when(!isHovered, (el) => el.child(this.statusPill(t, st, false, st === "idle" && this.yourTurn(a) ? "Your turn" : "Idle")))
            .when(isHovered, (el) =>
              el.child(
                h_flex()
                  .flex_none()
                  .gap(4)
                  .items_center()
                  .child(
                    this.hoverBtn(t, `ag-focus-${a.address}`, svg("mods/workspace-chrome/terminal.svg").size(12), "Focus agent", () =>
                      run("agent.focus", { terminal: a.address }),
                    ),
                  )
                  .child(
                    this.hoverBtn(t, `ag-peek-${a.address}`, svg("mods/workspace-chrome/square.svg").size(12), "Peek terminal", () =>
                      this.peek(a.address),
                    ),
                  )
                  .child(
                    this.hoverBtn(
                      t,
                      `pin-${a.address}`,
                      svg(`mods/workspace-chrome/${isPinned ? "pin-off" : "pin"}.svg`).size(12),
                      isPinned ? "Unpin agent" : "Pin to top",
                      (_e, cx) => {
                        this.setPins(isPinned ? this.pins.filter((p) => p !== a.address) : [...this.pins, a.address]);
                        this.hovered = null;
                        cx.notify();
                      },
                      isPinned,
                    ),
                  ),
              ),
            ),
        )
        .when(Boolean(rosterInfo), (el) =>
          el.child(
            h_flex()
              .pl(33)
              .pr(2)
              .gap(8)
              .items_center()
              .child(
                div()
                  .flex_1()
                  .h(4)
                  .rounded(2)
                  .bg(t.raised)
                  .overflow_hidden()
                  .child(
                    div()
                      .h_full()
                      .rounded(2)
                      .bg(rosterInfo.running > 0 ? t.working : t.done)
                      .w(`${Math.max(8, Math.round(rosterInfo.progress * 100))}%`),
                  ),
              )
              .child(
                div()
                  .flex_none()
                  .px(6)
                  .h(17)
                  .rounded(4)
                  .bg((rosterInfo.running > 0 ? t.working : t.done) + "22")
                  .text_size(10.5)
                  .font_medium()
                  .text_color(rosterInfo.running > 0 ? t.working : t.done)
                  .flex()
                  .items_center()
                  .child(
                    rosterInfo.running > 0
                      ? `${rosterInfo.running}/${rosterInfo.total} subagents`
                      : `${rosterInfo.total} subagent${rosterInfo.total === 1 ? "" : "s"}`,
                  ),
              ),
          ),
        );
    };

    const withKids = (a, i) => {
      const subs = collapsed ? [] : this.tree(all, a.address);
      const top = subs.map(s => kidStatus(s.t, this.listed))
        .reduce((m, s) => ((RANK[s] ?? 0) > (RANK[m] ?? 0) ? s : m), null);
      // A blocked helper temporarily opens the list without changing the person's choice.
      const folded = top !== "blocked" && (choices[a.address] ?? defaultFolded);
      const toggle = !subs.length || top === "blocked" ? null : (_e, cx) => {
        cx.stop_propagation();
        localStorage.setItem("helpers.folded", JSON.stringify({ ...helperChoices(), [a.address]: !folded }));
        cx.notify();
      };
      const r = row(a, i, { count: subs.length, top, folded, toggle });
      if (folded) return [r];
      contentPx += subs.length * 32;
      return [r, ...subs.map((s) => this.subRow(t, s, shown))];
    };

    const pinnedFiltered = filteredList.filter((a) => this.pins.includes(a.address));
    const restFiltered = filteredList.filter((a) => !this.pins.includes(a.address));
    const groups = pinnedFiltered.length ? [{ id: "pinned", label: "Pinned", status: null, members: pinnedFiltered }] : [];
    for (const a of restFiltered) {
      const r = rankOf(a) || RANK.idle;
      const id = byPriority ? `sec-${r}` : byHost ? `host-${hostKey(a)}` : `sp-${a.space}`;
      if (groups.at(-1)?.id === id) groups.at(-1).members.push(a);
      else
        groups.push({
          id,
          label: byPriority ? SECTION[r] : byHost ? hostLabel(hostOf(a)) : a.space_name || "",
          status: byPriority ? SECTION_STATUS[r] : null,
          host: byHost ? hostOf(a) : undefined,
          members: [a],
        });
    }

    const header = (g) => {
      const open = !this.folded.has(g.id);
      contentPx += 30;
      const top = byHost
        ? SECTION_STATUS[Math.max(0, ...g.members.map(rankOf))] ?? null
        : g.members.reduce((m, a) => ((RANK[this.effectiveStatus(a)] ?? 0) > (RANK[m] ?? 0) ? this.effectiveStatus(a) : m), null);
      return h_flex()
        .id(g.id)
        .px(8)
        .mt(2)
        .h(28)
        .flex_none()
        .gap(7)
        .rounded(6)
        .items_center()
        .text_size(12)
        .font_medium()
        .cursor_pointer()
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        .on_click((_e, cx) => {
          open ? this.folded.add(g.id) : this.folded.delete(g.id);
          cx.notify();
        })
        .when(byHost, (el) =>
          el.child(svg(`mods/workspace-chrome/${g.host === null ? "monitor" : "server"}.svg`).size(13).flex_none().text_color(t.muted)),
        )
        .child(div().truncate().text_color(t[g.status] ?? t.muted).child(g.label))
        .child(div().text_size(11.5).text_color(t.dim).child(String(g.members.length)))
        .child(div().flex_1())
        .when(!byPriority && (byHost || !open) && top && top !== "idle", (el) => el.child(this.statusPill(t, top, true)))
        .child(svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`).size(12).flex_none().text_color(t.dim));
    };

    const rows = collapsed
      ? filteredList.flatMap(withKids)
      : groups.flatMap((g) => [header(g), ...(this.folded.has(g.id) ? [] : g.members.flatMap(withKids))]);

    this.syncHeight(contentPx, cx);

    // Attention strip when any agent is blocked or done-unseen
    const attentionColor = blockedAgents.length > 0 ? t.blocked : t.done;
    const attentionLabel = [
      blockedAgents.length > 0 ? `${blockedAgents.length} needs you` : null,
      doneAgents.length > 0 ? `${doneAgents.length} done unseen` : null,
    ]
      .filter(Boolean)
      .join(" · ");

    return v_flex()
      .size_full()
      .min_h(0)
      .bg(t.chrome)
      .border_t(1)
      .border_color(t.border)
      .text_size(13.5)
      .when(Boolean(attentionTarget) && !collapsed, (el) =>
        el.child(
          h_flex()
            .id("ag-attention-strip")
            .mx(10)
            .mt(8)
            .px(10)
            .h(32)
            .gap(8)
            .flex_none()
            .items_center()
            .rounded(8)
            .bg(attentionColor + "20")
            .border_1()
            .border_color(attentionColor + "66")
            .cursor_pointer()
            .hover((s) => s.bg(attentionColor + "30"))
            .tooltip(`Click to jump to ${attentionTarget.space_name || attentionTarget.address}`)
            .on_click(() => run("agent.focus", { terminal: attentionTarget.address }))
            .child(
              div()
                .size(18)
                .rounded(5)
                .bg(attentionColor)
                .text_size(11)
                .font_bold()
                .text_color("#ffffff")
                .flex()
                .items_center()
                .justify_center()
                .flex_none()
                .child(blockedAgents.length > 0 ? "!" : "✓"),
            )
            .child(div().flex_1().min_w(0).truncate().text_size(12.5).font_semibold().text_color(attentionColor).child(attentionLabel))
            .child(div().flex_none().text_size(11.5).font_medium().text_color(attentionColor).child("Jump →")),
        ),
      )
      .when(!collapsed, (el) =>
        el.child(
          h_flex()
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
                .child(div().text_size(12.5).font_semibold().text_color(t.muted).child("Agents"))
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
                    .child(String(list.length)),
                )
                .when(blockedAgents.length > 0, (h) => h.child(this.chip(t, `${blockedAgents.length} needs you`, t.blocked)))
                .when(workingAgents.length > 0, (h) => h.child(this.chip(t, `${workingAgents.length} working`, t.working, true)))
                .when(doneAgents.length > 0 && blockedAgents.length === 0, (h) => h.child(this.chip(t, `${doneAgents.length} done`, t.done))),
            )
            .child(
              div()
                .id("ag-sort")
                .size(26)
                .flex_none()
                .flex()
                .items_center()
                .justify_center()
                .rounded(6)
                .text_color(t.muted)
                .cursor_pointer()
                .hover((s) => s.bg(t.hover).text_color(t.foreground))
                .on_click(() => openOverlay({ mod: "omo-sidebar-agents", kind: "popup", width: 210, height: 180, props: { sortMenu: true } }))
                .tooltip(`Sort agents: ${sort.label}`)
                .child(svg(`mods/workspace-chrome/${sort.icon}.svg`).size(14)),
            ),
        ),
      )
      .when(filteredList.length === 0 && !collapsed, (el) =>
        el.child(
          div()
            .px(14)
            .py(8)
            .text_size(12.5)
            .text_color(t.dim)
            .child(
              filterText
                ? `No agents matching "${filterText}"`
                : "No agent status yet. Agents show up here when they report their status.",
            ),
        ),
      )
      .child(
        v_flex()
          .id("ag-list")
          .flex_1()
          .min_h(0)
          .px(collapsed ? 4 : 8)
          .pb(8)
          .overflow_y_scrollbar()
          .mode("scrolling")
          .children(rows),
      )
      .when(collapsed, (el) =>
        el.child(
          h_flex()
            .h(30)
            .items_center()
            .justify_center()
            .child(
              div()
                .id("collapse")
                .size(26)
                .rounded(6)
                .flex()
                .items_center()
                .justify_center()
                .text_size(14)
                .text_color(t.muted)
                .cursor_pointer()
                .hover((s) => s.bg(t.hover).text_color(t.foreground))
                .on_click(toggleSidebar)
                .child("»"),
            ),
        ),
      );
  }
}
