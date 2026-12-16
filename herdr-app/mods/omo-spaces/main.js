// Workspace spaces (omo-spaces): bigger colored avatars, left accent bars, aggregate agent status pills,
// unseen-done/blocked badges, branch and dirty/ahead/behind marks, collapsible machine groups with health dots,
// hover actions (new tab, rename, close with confirm), worktree nesting, drag reorder, and dynamic sidebar sizing.

import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { spaces, machines, panes, agents, run, openOverlay, exec, hc, theme, shared, setShared, watchFolder, window, layout, layoutOptions, checking } from "herdr";

// Polling stops while macOS hides the window (another Space, minimized, covered); the next tick after it shows again catches up.
const windowHidden = () => window()?.visible === false;

const FILTER_KEY = "omo-sidebar.filter";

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

// Where a space is now: its first terminal's live folder, else where it was made.
function place(s, ps) {
  const tabs = new Set((s.tabs ?? []).map((c) => c.id));
  return ps.find((p) => tabs.has(p.tab) && p.cwd)?.cwd || s.folder;
}
const rowHeight = ({ tree }) => (tree ? 32 : 36);
const where = (s, ps) => JSON.stringify([s.machine ?? null, place(s, ps)]);
const base = (path) => path.replace(/\/+$/, "").split("/").pop();
const FALLBACK = 60000;

/** @type {Record<string, `#${string}`>} */
const MARK = { ansi6: "#1b8a7e", ansi3: "#c8653a", ansi4: "#3f74d9", ansi5: "#7461e0", ansi2: "#2f8f55", ansi1: "#c24f84" };

/** @param {string} hex */
function lightSwatch(hex) {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map(c => c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.18;
}

/** @param {import("herdr").SpaceInfo} space @param {ReturnType<typeof theme>} t */
function spaceMark(space, t, compact = false) {
  const colors = shared("space.colors");
  const color = (colors && typeof colors === "object" && Reflect.get(colors, space.id)) || "ansi6";
  const custom = /^#[0-9a-f]{6}$/i.test(color);
  const fill = custom ? color : t[color] ?? t.ansi6;
  if (layoutOptions().space_marks !== "letter") {
    return div().size(compact ? 12 : 10).flex_none().rounded(4).bg(fill);
  }
  // The theme swatches can be pale under white lettering. Use a stronger
  // shade for named colors and choose the ink for custom swatches.
  const darkInk = custom && lightSwatch(color);
  return h_flex().size(22).flex_none().rounded(6).bg(MARK[color] ?? fill)
    .items_center().justify_center().text_size(compact ? 11.5 : 12).font_bold()
    .text_color(darkInk ? "#1b1b1b" : "#ffffff").child([...space.name][0]?.toUpperCase() ?? "?");
}

export function glyph(status) {
  return status === "blocked" || status === "done" ? "●" : "·";
}

export function tone(t, status) {
  return t[status] ?? t.unknown;
}

export default class OmoSpaces extends View {
  init(_props, cx) {
    this.git = {}; // where() -> { name, branch, ahead, behind, dirty, repo, linked }, null: not a repo
    this.checked = {};
    this.unsure = new Set();
    this.pending = new Set();
    this.busy = {};
    this.ready = {};
    this.at = {};
    this.watching = new Set();
    this.shown = new Set(spaces().map((s) => s.id));
    this.born = {};
    this.pressed = null;
    this.over = null;
    this.hovered = null;
    this.confirmClose = null;
    this.lastDesiredPx = null;
    this.machines = [];
    this.reconnecting = JSON.parse(localStorage.getItem("machines.reconnecting") ?? "{}");
    for (const state of Object.values(this.reconnecting)) state.busy = false;
    this.folded = new Set(JSON.parse(localStorage.getItem("machines.folded") ?? "[]"));
    this.refreshMachines(cx);
    cx.timer.every(15000, (cx) => windowHidden() || this.refreshMachines(cx));
    cx.timer.every(250, (cx) => windowHidden() || this.checkNew(cx));
  }

  checkNew(cx) {
    const now = Date.now();
    const sp = spaces();
    for (const s of sp) if (!this.shown.has(s.id)) this.born[s.id] ??= now;
    const due = this.due(now, sp, panes());
    if (due.size) this.refreshGit(due, cx);
    if (sp.some((s) => !this.shown.has(s.id))) cx.notify();
  }

  due(now, sp, ps) {
    const at = {};
    for (const s of sp) at[s.id] = where(s, ps);
    const keys = new Set(Object.values(at).filter((k) => JSON.parse(k)[1]));
    const due = new Set([...keys].filter((k) => !(k in this.git)));
    for (const [id, k] of Object.entries(at)) if (this.at[id] && this.at[id] !== k && keys.has(k)) due.add(k);
    this.at = at;
    const spaceOf = {};
    for (const s of sp) for (const t of s.tabs ?? []) spaceOf[t.id] = s;
    const busy = {};
    for (const p of ps) {
      if (!p.terminal || !spaceOf[p.tab]) continue;
      busy[p.pane] = p.status === "working" || !(p.program?.shell || p.program?.agent);
      if (this.busy[p.pane] && !busy[p.pane]) this.sameRepo(at[spaceOf[p.tab].id], keys).forEach((k) => due.add(k));
    }
    this.busy = busy;
    for (const m of machines()) {
      const ready = m.layout === "ready";
      if (ready && this.ready[m.name] === false) for (const k of keys) if (JSON.parse(k)[0] === m.name) due.add(k);
      this.ready[m.name] = ready;
    }
    if (window().active) {
      for (const k of keys) {
        const asks = this.git[k] || this.unsure.has(k);
        if (asks && !this.folded.has(JSON.parse(k)[0]) && now - (this.checked[k] ?? 0) > FALLBACK) due.add(k);
      }
    }
    return due;
  }

  sameRepo(key, keys) {
    const repo = this.git[key]?.repo;
    return [key, ...(repo ? [...keys].filter((k) => this.git[k]?.repo === repo) : [])];
  }

  refreshMachines(cx) {
    if (checking()) return;
    cx.spawn(async (cx) => {
      try {
        const r = await hc(["machine", "ls", "--json"]);
        if (r.code === 0) this.machines = (JSON.parse(r.stdout).machines ?? []).filter((m) => !m.temporary);
      } catch {}
      cx.notify();
    });
  }

  rebuilt(machine) {
    return machine?.state === "unreachable" && /^a different core answers there \("[^"]+"\)$/.test(machine.why ?? "");
  }

  reconnect(machine, cx) {
    const name = machine.name;
    if (this.reconnecting[name]?.busy) return;
    const state = (this.reconnecting[name] ??= { machine, removed: false });
    state.busy = true;
    state.error = null;
    localStorage.setItem("machines.reconnecting", JSON.stringify(this.reconnecting));
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const ask = async (args) => {
          const r = await hc([...args, "--json"]);
          if (r.code !== 0) {
            let error;
            try { error = JSON.parse(r.stdout || r.stderr).error?.message; } catch {}
            throw new Error(error || r.stderr || r.stdout || "Couldn't connect.");
          }
        };
        if (!state.removed) {
          await ask(["machine", "rm", name]);
          state.removed = true;
          localStorage.setItem("machines.reconnecting", JSON.stringify(this.reconnecting));
        }
        const args = ["machine", "add"];
        if (machine.via) args.push("--via", machine.target);
        else args.push(machine.target);
        args.push("--name", name);
        if (machine.session) args.push("--session", machine.session);
        if (machine.temporary) args.push("--temp");
        await ask(args);
        this.folded.delete(name);
        localStorage.setItem("machines.folded", JSON.stringify([...this.folded]));
        delete this.reconnecting[name];
      } catch (e) {
        state.error = String(e.message ?? e);
        state.busy = false;
      }
      localStorage.setItem("machines.reconnecting", JSON.stringify(this.reconnecting));
      this.refreshMachines(cx);
      cx.notify();
    });
  }

  refreshGit(keys, cx) {
    for (const k of keys) this.pending.add(k);
    if (this.refreshing) return;
    this.refreshing = true;
    cx.spawn(async (cx) => {
      while (this.pending.size) {
        const keys = [...this.pending];
        this.pending.clear();
        for (const key of keys) await this.check(key, cx);
      }
      const used = new Set(Object.values(this.git).filter(Boolean).map((g) => JSON.parse(g.repo)).filter(([on]) => !on).map(([, repo]) => repo));
      for (const repo of this.watching) if (!used.has(repo)) this.watching.delete(repo);
      this.refreshing = false;
      cx.notify();
    });
  }

  async check(key, cx) {
    const [on, cwd] = JSON.parse(key);
    this.checked[key] = Date.now();
    this.unsure.delete(key);
    try {
      const r = await exec("git", ["--no-optional-locks", "-c", "core.fsmonitor=false", "status", "--porcelain=v2", "--branch"], { cwd, on });
      if (r.code !== 0) {
        if (!/not a git repository/i.test(r.stderr)) this.unsure.add(key);
        this.git[key] = null;
        return;
      }
      const top = await exec("git", ["rev-parse", "--show-toplevel"], { cwd, on });
      const common = await exec("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd, on });
      const repo = common.stdout.trim();
      const name = repo.endsWith("/.git") ? base(repo.slice(0, -5)) : base(repo).replace(/\.git$/, "");
      const info = { name, branch: null, ahead: 0, behind: 0, dirty: 0, repo: JSON.stringify([on, repo]), linked: repo !== `${top.stdout.trim()}/.git` };
      for (const line of r.stdout.split("\n")) {
        if (line.startsWith("# branch.head ")) info.branch = line.slice(14);
        else if (line.startsWith("# branch.ab ")) {
          const [a, b] = line.slice(12).split(" ");
          info.ahead = Math.abs(parseInt(a, 10)) || 0;
          info.behind = Math.abs(parseInt(b, 10)) || 0;
        } else if (line && !line.startsWith("#")) {
          info.dirty += 1;
        }
      }
      this.git[key] = info;
      if (!on) this.watch(repo, cx);
    } catch {
      this.git[key] ??= null;
      this.unsure.add(key);
    }
  }

  watch(repo, cx) {
    if (this.watching.has(repo)) return;
    this.watching.add(repo);
    cx.spawn(async (cx) => {
      try {
        while (this.watching.has(repo)) {
          await watchFolder(repo);
          const mine = JSON.stringify([null, repo]);
          if (this.watching.has(repo)) this.refreshGit(Object.keys(this.git).filter((k) => this.git[k]?.repo === mine), cx);
        }
      } catch {
        this.watching.delete(repo);
      }
    });
  }

  menu(w) {
    openOverlay({ mod: "menu", kind: "popup", width: 200, height: 260, props: { tab: "space", target: { id: w.id } } });
  }

  ordered(filterText = "") {
    const sp = spaces(), ps = panes();
    const ready = (w) => this.shown.has(w.id) || where(w, ps) in this.git || Date.now() - (this.born[w.id] ??= Date.now()) > 1500;
    for (const w of sp) if (!this.shown.has(w.id) && ready(w)) this.shown.add(w.id);
    const q = filterText.trim().toLowerCase();
    const matches = (w, g) => {
      if (!q) return true;
      const hay = [w.name, w.machine ?? "local", w.branch ?? "", g?.name ?? "", g?.branch ?? ""].join(" ").toLowerCase();
      return hay.includes(q);
    };
    const list = sp
      .map((w, i) => ({ w, i, g: this.git[where(w, ps)] ?? null }))
      .filter((r) => this.shown.has(r.w.id) && matches(r.w, r.g));
    const mains = new Set(list.filter((r) => r.g && !r.g.linked).map((r) => r.g.repo));
    const nested = (r) => r.g?.linked && mains.has(r.g.repo);
    const out = [];
    const placed = new Set();
    for (const r of list) {
      if (nested(r)) continue;
      out.push({ ...r, tree: null });
      if (!r.g || r.g.linked || placed.has(r.g.repo)) continue;
      placed.add(r.g.repo);
      const kids = list.filter((k) => nested(k) && k.g.repo === r.g.repo);
      kids.forEach((k, n) => out.push({ ...k, tree: n === kids.length - 1 ? "└─" : "├─" }));
    }
    return out;
  }

  // Per-space aggregate agent counts
  spaceAgentStats() {
    const map = new Map();
    for (const a of agents()) {
      const cur = map.get(a.space) ?? { blocked: 0, done: 0, working: 0, idle: 0, total: 0 };
      cur.total += 1;
      if (a.status === "blocked") cur.blocked += 1;
      else if (a.status === "done") cur.done += 1;
      else if (a.status === "working") cur.working += 1;
      else cur.idle += 1;
      map.set(a.space, cur);
    }
    return map;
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

  hoverBtn(t, id, child, tip, onClick, danger = false) {
    return div()
      .id(id)
      .size(22)
      .flex_none()
      .flex()
      .items_center()
      .justify_center()
      .rounded(5)
      .bg(danger ? t.blocked + "24" : t.raised)
      .text_color(danger ? t.blocked : t.muted)
      .cursor_pointer()
      .hover((s) => s.bg(danger ? t.blocked : t.hover).text_color(danger ? "#ffffff" : t.foreground))
      .tooltip(tip)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_mouse_up("left", (_e, cx) => cx.stop_propagation())
      .on_click((e, cx) => {
        cx.stop_propagation();
        onClick(e, cx);
      })
      .child(child);
  }

  grouped(t, collapsed, rows, statsMap) {
    const draw = (r) => (collapsed ? this.compact(r, t, statsMap) : this.row(r, t, statsMap));
    const remote = [...new Set([...rows.map((r) => r.w.machine).filter(Boolean), ...this.machines.map((m) => m.name), ...Object.keys(this.reconnecting)])].sort();
    const loading = (m) => {
      const l = machines().find((k) => k.name === m)?.layout;
      return (
        l === "loading" ||
        (!l && this.machines.some((k) => k.name === m && k.state === "connected")) ||
        spaces().some((s) => (s.machine ?? null) === m && !this.shown.has(s.id))
      );
    };
    const loadingRow = (m) =>
      div().id(`machine-loading-${m ?? "local"}`).h(30).flex_none().px(10).flex().items_center().text_size(12.5).text_color(t.dim).child(collapsed ? "…" : "Loading spaces…");
    if (!remote.length) return { elements: loading(null) && !rows.length ? [loadingRow(null)] : rows.map(draw), contentPx: rows.reduce((s, r) => s + rowHeight(r) + 2, 0) };

    const machineNames = [null, ...remote];
    let contentPx = 0;
    const elements = machineNames.flatMap((m) => {
      const mine = rows.filter((r) => (r.w.machine ?? null) === m);
      const repair = this.reconnecting[m];
      const machine = this.machines.find((k) => k.name === m) ?? repair?.machine;
      const connected = !m || machine?.state === "connected";
      const rebuilt = this.rebuilt(machine) || !!repair;
      const folded = this.folded.has(m);
      contentPx += 30;
      const head = h_flex()
        .id(`machine-${m ?? "local"}`)
        .h(28)
        .mt(2)
        .flex_none()
        .px(collapsed ? 4 : 8)
        .gap(7)
        .rounded(6)
        .items_center()
        .text_size(12)
        .font_medium()
        .text_color(t.muted)
        .cursor_pointer()
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        .on_click((_e, cx) => {
          folded ? this.folded.delete(m) : this.folded.add(m);
          localStorage.setItem("machines.folded", JSON.stringify([...this.folded]));
          cx.notify();
        })
        .child(svg(`mods/workspace-chrome/${m ? "server" : "monitor"}.svg`).size(13).flex_none().text_color(connected ? t.muted : t.dim))
        .when(collapsed, (el) => el.child(div().size(6).rounded(3).flex_none().bg(connected ? t.done : rebuilt ? t.blocked : t.dim)))
        .when(!collapsed, (el) =>
          el
            .child(div().flex_1().min_w(0).truncate().child(m ?? "This computer"))
            .child(div().text_size(11.5).text_color(t.dim).flex_none().child(String(mine.length)))
            .when(!connected && !rebuilt, (el) =>
              el.child(
                div()
                  .px(5)
                  .h(18)
                  .rounded(4)
                  .bg(t.raised)
                  .text_size(10.5)
                  .text_color(t.dim)
                  .flex()
                  .items_center()
                  .flex_none()
                  .child((machine?.state ?? "asleep").replace(/_/g, " ")),
              ),
            )
            .when(rebuilt, (el) =>
              el.child(
                h_flex()
                  .flex_none()
                  .gap(4)
                  .items_center()
                  .child(div().max_w(120).truncate().text_size(11).text_color(t.blocked).child(repair?.error || "rebuilt"))
                  .child(
                    div()
                      .id(`machine-connect-${m}`)
                      .px(6)
                      .h(20)
                      .rounded(5)
                      .bg(t.accent + "24")
                      .text_size(11)
                      .text_color(repair?.error ? t.blocked : t.accent)
                      .hover((s) => s.bg(t.accent).text_color(t.accent_foreground))
                      .tooltip(repair?.error || "This machine was rebuilt or replaced. Click to connect to the new one.")
                      .on_click((_e, cx) => {
                        cx.stop_propagation();
                        this.reconnect(machine, cx);
                      })
                      .child(repair?.busy ? "Connecting…" : "Connect"),
                  ),
              ),
            )
            .when(connected, (el) =>
              el.child(
                div()
                  .id(`machine-add-${m ?? "local"}`)
                  .size(20)
                  .flex_none()
                  .flex()
                  .items_center()
                  .justify_center()
                  .rounded(5)
                  .text_color(t.dim)
                  .hover((s) => s.bg(t.raised).text_color(t.foreground))
                  .tooltip(`New space on ${m ?? "this computer"}`)
                  .on_click((_e, cx) => {
                    cx.stop_propagation();
                    run("space.new", { machine: m ?? "" });
                  })
                  .child(svg("mods/workspace-chrome/plus.svg").size(12)),
              ),
            )
            .child(
              div()
                .size(7)
                .rounded(4)
                .flex_none()
                .bg(connected ? t.done : rebuilt ? t.blocked : t.dim)
                .tooltip(connected ? "Connected" : rebuilt ? "Needs reconnect" : (machine?.state ?? "Offline")),
            )
            .child(svg(`mods/workspace-chrome/chevron-${folded ? "right" : "down"}.svg`).size(12).flex_none().text_color(t.dim)),
        );
      const empty = h_flex()
        .id(`machine-new-${m ?? "local"}`)
        .h(30)
        .flex_none()
        .px(10)
        .gap(8)
        .items_center()
        .rounded(7)
        .text_size(12.5)
        .text_color(t.dim)
        .cursor_pointer()
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        .on_click(() => run("space.new", { machine: m ?? "" }))
        .child(svg("mods/workspace-chrome/plus.svg").size(13))
        .when(!collapsed, (el) => el.child("New space here"));
      if (!collapsed && rebuilt) return [head];
      if (!folded) {
        if (mine.length) contentPx += mine.reduce((s, r) => s + rowHeight(r) + 2, 0);
        else contentPx += 32;
      }
      return [head, ...(folded ? [] : mine.length ? mine.map(draw) : [loading(m) ? loadingRow(m) : empty])];
    });
    return { elements, contentPx };
  }

  gitTail(g, tree, name, t) {
    if (!g) return null;
    const raw = g.branch ?? "detached";
    const same = (a) => a.toLowerCase() === name.toLowerCase();
    const branch = same(raw) || raw === "master" || raw === "main" ? "" : raw;
    const repo = tree || same(g.name) ? "" : g.name;
    const whereText = [repo, branch].filter(Boolean).join(" · ");
    const hasMarks = Boolean(whereText) || g.dirty > 0 || g.ahead > 0 || g.behind > 0;
    if (!hasMarks) return null;
    return h_flex()
      .min_w(0)
      .gap(5)
      .items_center()
      .text_size(12)
      .text_color(t.dim)
      .when(Boolean(whereText), (el) => el.child(div().min_w(0).max_w(110).truncate().child(whereText)))
      .when(g.dirty > 0, (el) =>
        el.child(
          div()
            .flex_none()
            .text_size(11.5)
            .font_medium()
            .text_color(t.working)
            .tooltip(`${g.dirty} uncommitted change${g.dirty === 1 ? "" : "s"}`)
            .child(`●${g.dirty}`),
        ),
      )
      .when(g.ahead > 0, (el) => el.child(div().flex_none().text_size(11.5).font_medium().text_color(t.done).child(`↑${g.ahead}`)))
      .when(g.behind > 0, (el) => el.child(div().flex_none().text_size(11.5).font_medium().text_color(t.blocked).child(`↓${g.behind}`)));
  }

  statusBadges(w, stats, t) {
    const blocked = stats?.blocked || (w.status === "blocked" ? 1 : 0);
    const done = stats?.done || (w.status === "done" ? 1 : 0);
    const working = stats?.working || (w.status === "working" ? 1 : 0);
    if (!blocked && !done && !working) return null;
    return h_flex()
      .flex_none()
      .gap(4)
      .items_center()
      .when(blocked > 0, (el) =>
        el.child(
          h_flex()
            .h(20)
            .px(6)
            .gap(3)
            .items_center()
            .rounded(5)
            .bg(t.blocked + "28")
            .text_size(11)
            .font_bold()
            .text_color(t.blocked)
            .tooltip(`${blocked} agent${blocked === 1 ? "" : "s"} need${blocked === 1 ? "s" : ""} you`)
            .child("!")
            .when(blocked > 1, (b) => b.child(String(blocked))),
        ),
      )
      .when(done > 0, (el) =>
        el.child(
          h_flex()
            .h(20)
            .px(6)
            .gap(3)
            .items_center()
            .rounded(5)
            .bg(t.done + "24")
            .text_size(11)
            .font_semibold()
            .text_color(t.done)
            .tooltip(`${done} agent${done === 1 ? "" : "s"} finished unseen`)
            .child("✓")
            .when(done > 1, (b) => b.child(String(done))),
        ),
      )
      .when(working > 0, (el) =>
        el.child(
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
            .tooltip(`${working} agent${working === 1 ? "" : "s"} working`)
            .child(svg("mods/workspace-chrome/spinner.svg").size(11).flex_none().text_color(t.working).spin(900))
            .when(working > 1, (b) => b.child(String(working))),
        ),
      );
  }

  row({ w, i, g, tree }, t, statsMap) {
    const on = w.active;
    const isHovered = this.hovered === w.id;
    const confirming = this.confirmClose === w.id;
    const stats = statsMap.get(w.id);
    const barColor =
      w.status === "blocked"
        ? t.blocked
        : w.status === "done"
          ? t.done
          : w.status === "working"
            ? t.working
            : on
              ? t.accent
              : null;

    const tail = this.gitTail(g, tree, w.name, t);
    const badges = this.statusBadges(w, stats, t);

    return v_flex()
      .relative()
      .id(`space-${w.id}`)
      .px(8)
      .pl(barColor ? 11 : 8)
      .h(rowHeight({ tree }))
      .my(1)
      .flex_none()
      .justify_center()
      .rounded(8)
      .cursor_pointer()
      .when(on, (el) => el.bg(t.selected))
      .when(!on && w.status === "blocked", (el) => el.bg(t.blocked + "10"))
      .when(!on, (el) => el.hover((s) => s.bg(t.hover)))
      .when(Boolean(barColor), (el) =>
        el.child(
          div()
            .absolute()
            .left(2)
            .top(tree ? 6 : 5)
            .bottom(tree ? 6 : 5)
            .w(3)
            .rounded(2)
            .bg(barColor),
        ),
      )
      .when(this.pressed === i && this.over !== i, (el) => el.opacity(0.5))
      .when(this.pressed !== null && this.over === i && this.pressed !== i, (el) =>
        el.child(
          div()
            .absolute()
            .left(0)
            .right(0)
            .h(2)
            .bg(t.accent)
            .when(this.pressed < i, (line) => line.bottom(0))
            .when(this.pressed > i, (line) => line.top(0)),
        ),
      )
      .on_hover((hovered, cx) => {
        if (hovered) {
          this.hovered = w.id;
        } else if (this.hovered === w.id) {
          this.hovered = null;
          if (this.confirmClose === w.id) this.confirmClose = null;
        }
        cx.notify();
      })
      .on_mouse_down("left", () => {
        this.pressed = i;
        this.over = i;
      })
      .on_mouse_move((_e, cx) => {
        const source = spaces()[this.pressed];
        const over = source && (source.machine ?? null) === (w.machine ?? null) ? i : null;
        if (this.pressed !== null && this.over !== over) {
          this.over = over;
          cx.notify();
        }
      })
      .on_mouse_up("left", (_e, cx) => {
        const from = this.pressed;
        const over = this.over;
        this.pressed = null;
        this.over = null;
        if (from !== null && over === i && from !== i) run("space.move", { id: spaces()[from].id, index: i + 1 });
        else if (from === i) run("space.select", { id: w.id });
        cx.notify();
      })
      .on_mouse_down("right", () => this.menu(w))
      .child(
        h_flex()
          .gap(9)
          .items_center()
          .min_w(0)
          .when(Boolean(tree), (el) =>
            el
              .pl(20)
              .child(svg("mods/workspace-chrome/branch.svg").size(14).flex_none().text_color(on ? t.accent : t.dim)),
          )
          .when(!tree, (el) => el.child(spaceMark(w, t)))
          .child(
            div()
              .flex_1()
              .min_w(0)
              .truncate()
              .text_size(tree ? 13 : 14)
              .when(on || w.status === "blocked" || w.status === "done", (el) => el.font_semibold())
              .when(!on && w.status !== "blocked" && w.status !== "done", (el) => el.font_medium())
              .text_color(on ? t.foreground : tree ? t.muted : t.foreground)
              .child(w.name),
          )
          .when(!isHovered && !confirming && Boolean(tail), (el) => el.child(tail))
          .when(!isHovered && !confirming && Boolean(badges), (el) => el.child(badges))
          .when((isHovered || confirming) && this.pressed === null, (el) =>
            el.child(
              h_flex()
                .flex_none()
                .gap(4)
                .items_center()
                .when(!confirming, (act) =>
                  act
                    .child(
                      this.hoverBtn(t, `sp-tab-${w.id}`, svg("mods/workspace-chrome/plus.svg").size(12), "New tab in space", () => {
                        run("space.select", { id: w.id });
                        run("tab.new", { space: w.id });
                      }),
                    )
                    .child(
                      this.hoverBtn(t, `sp-ren-${w.id}`, svg("mods/workspace-chrome/square-pen.svg").size(12), "Rename space", () =>
                        run("space.rename", { id: w.id }),
                      ),
                    )
                    .child(
                      this.hoverBtn(
                        t,
                        `sp-cls-${w.id}`,
                        svg("mods/workspace-chrome/x.svg").size(12),
                        "Close space…",
                        (_e, cx) => {
                          this.confirmClose = w.id;
                          cx.notify();
                        },
                      ),
                    ),
                )
                .when(confirming, (act) =>
                  act
                    .child(
                      div()
                        .id(`sp-confirm-${w.id}`)
                        .h(22)
                        .px(7)
                        .rounded(5)
                        .bg(t.blocked)
                        .text_size(11)
                        .font_semibold()
                        .text_color("#ffffff")
                        .flex()
                        .items_center()
                        .cursor_pointer()
                        .tooltip("Confirm closing this space and its terminals")
                        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
                        .on_mouse_up("left", (_e, cx) => cx.stop_propagation())
                        .on_click((_e, cx) => {
                          cx.stop_propagation();
                          this.confirmClose = null;
                          run("space.close", { id: w.id, confirmed: true });
                          cx.notify();
                        })
                        .child("Close?"),
                    )
                    .child(
                      this.hoverBtn(t, `sp-cancel-${w.id}`, svg("mods/workspace-chrome/x.svg").size(11), "Cancel", (_e, cx) => {
                        this.confirmClose = null;
                        cx.notify();
                      }),
                    ),
                ),
            ),
          ),
      );
  }

  compact({ w, i }, t, statsMap) {
    const stats = statsMap.get(w.id);
    const st = stats?.blocked ? "blocked" : stats?.done ? "done" : stats?.working ? "working" : w.status;
    const dotColor = st && st !== "idle" ? tone(t, st) : null;

    return h_flex()
      .relative()
      .id(`space-${w.id}`)
      .h(32)
      .my(1)
      .px(6)
      .flex_none()
      .items_center()
      .justify_center()
      .gap(4)
      .rounded(7)
      .cursor_pointer()
      .tooltip(`${i + 1}. ${w.name}${st ? ` (${st})` : ""}`)
      .when(w.active, (el) => el.bg(t.selected))
      .hover((s) => s.bg(t.hover))
      .on_click(() => run("space.select", { id: w.id }))
      .child(spaceMark(w, t, true))
      .when(Boolean(dotColor), (el) =>
        el.child(
          st === "working"
            ? svg("mods/workspace-chrome/spinner.svg").size(10).flex_none().text_color(t.working).spin(900)
            : div().size(7).rounded(4).flex_none().bg(dotColor),
        ),
      );
  }

  syncHeight(contentPx, cx) {
    const desired = Math.max(96, Math.min(460, Math.round((40 + contentPx + 10) / 16) * 16));
    if (this.lastDesiredPx !== desired) {
      this.lastDesiredPx = desired;
      cx.timer.after(16, () => {
        run("layout.resize", { id: "spaces", weight: desired });
      });
    }
  }

  render(cx) {
    const t = theme();
    const collapsed = narrow();
    const palette = ["ansi6", "ansi3", "ansi4", "ansi5", "ansi2", "ansi1"];
    const sp = spaces();
    const ids = new Set(sp.map((p) => p.id));
    const kept = Object.fromEntries(Object.entries(shared("space.colors") ?? {}).filter(([id]) => ids.has(id)));
    let changed = Object.keys(kept).length !== Object.keys(shared("space.colors") ?? {}).length;
    for (const p of sp) {
      if (kept[p.id] || p.name === "~") continue;
      const uses = (c) => Object.values(kept).filter((v) => v === c).length;
      kept[p.id] = palette.reduce((best, c) => (uses(c) < uses(best) ? c : best));
      changed = true;
    }
    if (changed) setShared("space.colors", kept);

    const filterText = typeof shared(FILTER_KEY) === "string" ? String(shared(FILTER_KEY)) : "";
    const rows = this.ordered(filterText);
    const statsMap = this.spaceAgentStats();
    const { elements, contentPx } = this.grouped(t, collapsed, rows, statsMap);
    this.syncHeight(contentPx, cx);

    // Aggregate header counts across spaces
    let blockedSpaces = 0, workingSpaces = 0, doneSpaces = 0;
    for (const s of sp) {
      const st = statsMap.get(s.id);
      if (st?.blocked || s.status === "blocked") blockedSpaces += 1;
      else if (st?.done || s.status === "done") doneSpaces += 1;
      else if (st?.working || s.status === "working") workingSpaces += 1;
    }

    return v_flex()
      .size_full()
      .min_h(0)
      .bg(t.chrome)
      .text_size(13.5)
      .child(
        h_flex()
          .h(38)
          .pl(collapsed ? 8 : 14)
          .pr(10)
          .gap(6)
          .flex_none()
          .items_center()
          .justify_between()
          .when(!collapsed, (el) =>
            el.child(
              h_flex()
                .gap(6)
                .items_center()
                .min_w(0)
                .flex_1()
                .child(div().text_size(12.5).font_semibold().text_color(t.muted).child("Spaces"))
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
                    .child(String(sp.length)),
                )
                .when(blockedSpaces > 0, (h) => h.child(this.chip(t, `${blockedSpaces} blocked`, t.blocked)))
                .when(doneSpaces > 0, (h) => h.child(this.chip(t, `${doneSpaces} done`, t.done)))
                .when(workingSpaces > 0 && blockedSpaces === 0, (h) => h.child(this.chip(t, `${workingSpaces} active`, t.working, true))),
            ),
          )
          .child(
            div()
              .id("space-new")
              .size(26)
              .flex_none()
              .flex()
              .items_center()
              .justify_center()
              .rounded(6)
              .text_color(t.muted)
              .cursor_pointer()
              .tooltip("New space")
              .hover((s) => s.bg(t.hover).text_color(t.foreground))
              .on_click(() => run("space.new"))
              .child(svg("mods/workspace-chrome/plus.svg").size(14)),
          ),
      )
      .when(rows.length === 0 && Boolean(filterText.trim()) && !collapsed, (el) =>
        el.child(div().px(14).py(8).text_size(12.5).text_color(t.dim).child(`No spaces matching "${filterText.trim()}"`)),
      )
      .child(
        v_flex()
          .id("spaces-scroll")
          .flex_1()
          .min_h(0)
          .px(collapsed ? 4 : 8)
          .pb(8)
          .overflow_y_scrollbar()
          .mode("scrolling")
          .on_mouse_up("left", (_e, cx) => {
            this.pressed = null;
            cx.notify();
          })
          .children(elements),
      );
  }
}
