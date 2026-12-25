import { View, div, svg, image } from "gpui-kit";
import { h_flex } from "gpui-base";
import { spaces, panes, focused, run, openOverlay, theme, window, shared, setShared, layout, layoutOptions, settings, appHome, exec, home, readTextFile, watchFolder } from "herdr";

const parseJson = (raw) => { try { return raw ? JSON.parse(raw) : null; } catch { return null; } };

const PANELS = [
  ["files", "Files", "mods/files/file.svg"],
  ["changes", "Changes", "mods/changes/changes.svg"],
  ["git", "Git", "mods/workspace-chrome/git-branch.svg"],
  ["omo", "HUD", "mods/omo-tabs/list-checks.svg"],
  ["quota", "Quota", "mods/omo-tabs/gauge.svg"],
  ["omo-agents", "Agents", "mods/omo-tabs/bot.svg"],
  ["runners", "Runners", "mods/omo-tabs/server.svg"],
  ["plugins", "Plugins", "mods/omo-tabs/puzzle.svg"],
];

// An OmO session's `render` tool writes <data>/render/<terminal>/current.json. A view newer than the last one handled
// opens an omo-render pane to the right of that terminal (once; later views reuse it), and focus goes back to
// wherever it was so typing is never cut off. Views already there when Herdr starts never open panes.
class RenderPanes {
  constructor(cx) {
    this.handled = parseJson(localStorage.getItem("renderHandled")) ?? {};
    this.owned = parseJson(localStorage.getItem("renderPanes")) ?? {};
    cx.spawn(async (cx) => {
      const raw = await Promise.race([readTextFile(`${appHome()}/mods/omo-tabs/paths.json`).catch(() => null), cx.sleep(10_000).then(() => null)]);
      this.root = parseJson(raw)?.dataDir || `${home()}/.omo/agent/omo-mods`;
      this.dir = `${this.root}/render`;
      cx.notify();
      // A watch on a missing folder fails and retries slowly, which would delay the first pane.
      if (window()?.platform === "windows") {
        const encoded = encodeURIComponent(this.dir).replaceAll("'", "%27");
        await exec("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command",
          `[void][IO.Directory]::CreateDirectory([Uri]::UnescapeDataString('${encoded}'))`]).catch(() => {});
      } else await exec("mkdir", ["-p", this.dir]).catch(() => {});
      await this.scan(true);
      cx.timer.every(3000, () => { this.reap(); });
      for (;;) {
        let changed;
        try { changed = await watchFolder(this.dir); } catch { changed = null; }
        if (changed === null) await cx.sleep(5_000);
        await this.scan(false);
        await this.reap();
      }
    });
  }

  // Each render pane belongs to one session's terminal, wherever its tab is. It closes once its job is over: the view
  // was answered or cleared, or that terminal is gone. A pane the person closed is simply forgotten.
  async reap() {
    const live = panes();
    let changed = false;
    // A split can land after open() looked, so a render pane nobody owns belongs to the session in its tab.
    const claimed = new Set(Object.values(this.owned));
    for (const p of live) {
      if (p.mod !== "omo-render" || claimed.has(p.pane)) continue;
      const owner = live.find((q) => q.terminal && q.tab === p.tab && !this.owned[q.terminal]);
      if (owner) { this.owned[owner.terminal] = p.pane; claimed.add(p.pane); changed = true; }
    }
    for (const [terminal, pane] of Object.entries(this.owned)) {
      if (!live.some((p) => p.pane === pane && p.mod === "omo-render")) { delete this.owned[terminal]; changed = true; continue; }
      const view = parseJson(await readTextFile(`${this.dir}/${terminal}/current.json`).catch(() => null));
      const answered = parseJson(await readTextFile(`${this.dir}/${terminal}/result.json`).catch(() => null));
      const over = !live.some((p) => p.terminal === terminal) || !view || answered?.id === view.id;
      if (!over) continue;
      run("pane.close", { pane });
      delete this.owned[terminal];
      changed = true;
    }
    if (changed) localStorage.setItem("renderPanes", JSON.stringify(this.owned));
  }

  async scan(startup) {
    const live = panes();
    for (const p of live) {
      if (!p.terminal || p.mod) continue;
      const view = parseJson(await readTextFile(`${this.dir}/${p.terminal}/current.json`).catch(() => null));
      if (!view?.at || view.at <= (this.handled[p.terminal] ?? 0)) continue;
      this.handled[p.terminal] = view.at;
      if (!startup && !live.some((q) => q.pane === this.owned[p.terminal] && q.mod === "omo-render")) this.open(p);
    }
    localStorage.setItem("renderHandled", JSON.stringify(this.handled));
  }

  open(target) {
    const before = new Set(panes().map((p) => p.pane));
    const focused = panes().find((p) => p.focused)?.pane;
    run("pane.split", { direction: "right", pane: target.pane, mod: "omo-render", props: { terminal: target.terminal } });
    const made = panes().find((p) => !before.has(p.pane) && p.mod === "omo-render");
    if (made) { this.owned[target.terminal] = made.pane; localStorage.setItem("renderPanes", JSON.stringify(this.owned)); }
    if (focused) run("pane.focus", { pane: focused });
  }
}

function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

function showSidebar() {
  run("layout.show", { id: "sidebar" });
  run("layout.hide", { id: "sheet-left-margin" });
}

export default class Tabs extends View {
  init(_props, cx) {
    this.renderPanes = new RenderPanes(cx);
    this.pressed = null;
    this.panels = JSON.parse(localStorage.getItem("panels") ?? "{}");
    this.omoPanes = new Set();
    /** @type {{ key: string, ready: boolean } | null} */
    this.runnerProbe = null;
  }

  /** @param {{hidden?: boolean, size?: {px?: number}} | null} sidebar @param {string | boolean} mode */
  syncSidebar(sidebar, mode) {
    const previous = this.sidebarMode;
    this.sidebarMode = mode;
    if (!sidebar) return;
    const width = sidebar.size?.px ?? 330;
    // Convert an existing fold when the setting changes, not a user's narrow drag.
    if (mode === "hide" && width < 160 && (previous === "rail" || sidebar.hidden)) {
      if (!sidebar.hidden) {
        run("layout.hide", { id: "sidebar" });
        run("layout.show", { id: "sheet-left-margin" });
      }
      run("layout.resize", { id: "sidebar", px: shared("sidebar.width") ?? 330 });
    } else if (mode === "rail" && previous === "hide" && sidebar.hidden) {
      if (width >= 160) setShared("sidebar.width", width);
      run("layout.resize", { id: "sidebar", px: window()?.platform === "macos" ? 76 : 44 });
      showSidebar();
    }
  }

  // The launching machine, not the runner, records the terminal and space in its own namespace.
  /** @param {import("herdr").SpaceInfo} space @param {import("gpui-kit").Context} cx */
  runnerPane(space, cx) {
    const f = focused();
    const pane = f?.space === space.id && !f.shown && f.terminal && panes().find(p =>
      p.pane === f.pane && p.tab === f.tab && p.terminal === f.terminal && p.program?.key === "ssh");
    if (!pane || !this.renderPanes.root || this.omoPanes.has(pane.pane)) { this.runnerProbe = null; return null; }
    const address = f.terminal;
    const [machine, terminal] = address.includes("/") ? address.split("/") : [null, address];
    const on = space.machine || machine;
    if (machine && machine !== on) return null;
    const prefix = on ? `${on}/` : "";
    const workspace = space.id.startsWith(prefix) ? space.id.slice(prefix.length) : space.id;
    const key = `${space.id}|${pane.pane}|${address}`;
    if (this.runnerProbe?.key === key) return this.runnerProbe.ready ? pane : null;
    const probe = { key, ready: false };
    this.runnerProbe = probe;
    const current = () => this.runnerProbe === probe && focused()?.terminal === address && focused()?.space === space.id;
    const path = `${on ? ".omo/agent/omo-mods" : this.renderPanes.root}/runner/spaces.json`;
    /** @param {import("gpui-kit").AsyncContext} cx */
    const check = async (cx, retry = true) => {
      const records = parseJson(await readTextFile(path, { on }).catch(() => ""));
      if (!current()) return;
      const row = Array.isArray(records) && records.slice().reverse().find(r => r?.paneId === terminal || r?.paneId === address);
      const age = Date.now() - row?.openedAt;
      if (row && (row.workspaceId === "" || row.workspaceId === workspace || row.workspaceId === space.id) &&
          typeof row.runner === "string" && row.runner.trim() && typeof row.handoffId === "string" && /^[\w-]+$/.test(row.handoffId) &&
          typeof row.openedAt === "number" && age >= -60_000 && age < 24 * 3600_000) {
        probe.ready = true;
        cx.notify();
      } else if (retry) {
        // openSpace publishes after starting ssh. Retry that race once, not on every draw.
        cx.timer.after(1500, cx => { if (current()) return check(cx, false); });
      }
    };
    cx.spawn(check);
    return null;
  }

  /** @param {import("gpui-kit").Context} cx */
  revealOmo(space, shown, panel, body, cx) {
    if (!space || !panel || this.pending) return;
    const isOmo = p => p.program?.key === "omo" || p.app === "omo";
    const isClaude = p => !isOmo(p) && (p.program?.key === "claude" || /^claude(-code)?$/.test(p.app ?? ""));
    const seenAs = p => isClaude(p) ? `${p.pane}|claude` : p.pane;
    const fresh = panes().filter(p => (isOmo(p) || isClaude(p)) && shown.some(tab => tab.id === p.tab) && !this.omoPanes.has(seenAs(p)));
    const runner = this.runnerPane(space, cx);
    if (runner) fresh.push(runner);
    if (fresh.length === 0) return;
    for (const p of fresh) this.omoPanes.add(seenAs(p));
    if (!panel.hidden && body?.active === "omo") return;
    run("layout.select", { stack: "panel-body", child: "omo" });
    run("layout.show", { id: "panel" });
  }

  // The side panel is remembered per space: switching shows that space's choice
  // (closed if it never had one), and opening or closing it records it.
  syncPanel(space, panel, body, enabled) {
    if (!panel) return;
    const now = panel.hidden ? null : body?.active ?? null;
    let want = now && !enabled.includes(now) ? enabled[0] ?? null : now;
    if (space && space.id !== this.space) {
      const first = this.space === undefined;
      this.space = space.id; this.pending = null;
      if (!(first && !(space.id in this.panels))) {
        const stored = this.panels[space.id] ?? null;
        want = enabled.includes(stored) ? stored : null;
      }
    }
    // Until the restore lands (or something else won), the old state isn't a choice.
    if (this.pending) {
      const pending = this.pending.want;
      if (pending !== now && (pending === null || enabled.includes(pending)) && Date.now() < this.pending.until) return;
      this.pending = null;
    }
    if (want !== now) {
      this.pending = { want, until: Date.now() + 1000 };
      if (want) {
        run("layout.select", { stack: "panel-body", child: want });
        if (panel.hidden) run("layout.show", { id: "panel" });
      } else run("layout.hide", { id: "panel" });
      return;
    }
    if (!space || this.panels[space.id] === now) return;
    this.panels[space.id] = now;
    localStorage.setItem("panels", JSON.stringify(this.panels));
  }

  render(cx) {
    const t = theme();
    const space = spaces().find(p => p.active);
    const shown = space?.tabs ?? [];
    const stop = (_e, cx) => cx.stop_propagation();
    const button = (id, label, action) => div().id(id).size(26).flex_none().flex().items_center().justify_center().rounded(6).text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground))
      .on_mouse_down("left", stop).on_click(action).child(label);
    const item = (c, i) => {
      const program = panes().find(p => p.tab === c.id && p.program?.agent)?.program ?? panes().find(p => p.tab === c.id)?.program;
      const name = /^tb\d+$/.test(c.name) ? program?.name ?? "Terminal" : c.name;
      return h_flex().id(`tab-${c.id}`).h(29).px(10).gap(7).rounded(7).items_center().flex_none().text_size(12.8)
        .border(1).border_color(c.active ? t.border : t.chrome).bg(c.active ? t.raised : t.chrome).text_color(c.active ? t.foreground : t.muted)
        .hover(s => s.bg(t.hover))
        .on_mouse_down("left", (e, cx) => { cx.stop_propagation(); this.pressed = i; if (e.click_count === 2) run("tab.rename", { id: c.id }); })
        .on_mouse_up("left", () => {
          const from = this.pressed; this.pressed = null;
          if (from !== null && from !== i) run("tab.move", { id: shown[from].id, index: space.tabs.findIndex(x => x.id === c.id) + 1 });
          else run("tab.select", { id: c.id });
        })
        .on_mouse_down("right", () => openOverlay({ mod: "menu", kind: "popup", width: 200, props: { tab: "tab", target: { id: c.id, space: space.id } } }))
        .when(Boolean(program?.icon), el => el.child(program.tint ? svg(program.icon).size(14).text_color(t.muted) : image(program.icon).size(14)))
        .child(div().max_w(170).truncate().child(c.zoomed ? `${name} Z` : name))
        .when(c.status === "working", el => el.child(svg("mods/workspace-chrome/spinner.svg").size(12).flex_none().text_color(t.working).spin(900)))
        .when(c.status === "blocked" || c.status === "done", el => el.child(div().size(6).rounded(3).bg(t[c.status])))
        .when(c.active, el => el.child(div().id(`close-${c.id}`).text_color(t.dim).on_mouse_down("left", stop).on_click((_e, cx) => { cx.stop_propagation(); run("tab.close", { id: c.id }); }).child(svg("mods/pane/close.svg").size(12))));
    };
    const root = layout(), sidebar = find(root, "sidebar"), w = window();
    const options = layoutOptions();
    this.syncSidebar(sidebar, options.sidebar_button ?? "rail");
    // Old saved rails and a dragged-narrow sidebar can be smaller than the window buttons.
    const lightsPadding = w?.platform === "macos" && w.titlebar === "none" && !w.fullscreen && root?.traffic_lights
      ? Math.max(10, (root.traffic_lights[0] + 64) / settings().zoom - (sidebar?.hidden ? 0 : sidebar?.size?.px ?? 0))
      : 10;
    const panel = find(root, "panel"), body = find(root, "panel-body");
    const workspace = shared("workspace.panels");
    const visible = PANELS.filter(([id]) => {
      if ((id === "files" || id === "changes") && Array.isArray(workspace) && !workspace.includes(id)) return false;
      return options[id === "omo-agents" ? "panel_agents" : `panel_${id}`] !== false;
    });
    const enabled = visible.map(([id]) => id);
    this.syncPanel(space, panel, body, enabled);
    if (enabled.includes("omo")) this.revealOmo(space, shown, panel, body, cx);
    const panelButton = (id, label, icon) => {
      const on = panel && !panel.hidden && body?.active === id;
      return h_flex().id(`panel-${id}`).h(26).px(8).gap(5).flex_none().items_center().rounded(6)
        .text_size(12).bg(on ? t.selected : t.chrome).text_color(on ? t.foreground : t.muted)
        .hover(s => s.bg(t.hover)).on_mouse_down("left", stop)
        .on_click(() => {
          if (on) run("layout.hide", { id: "panel" });
          else { run("layout.select", { stack: "panel-body", child: id }); run("layout.show", { id: "panel" }); }
        }).child(svg(icon).size(14)).child(label);
    };
    return h_flex().size_full().min_w(0).px(10).pl(lightsPadding).gap(3).items_center().bg(t.chrome).border_b(1).border_color(t.border)
      .on_mouse_up("left", () => { this.pressed = null; })
      .on_scroll_wheel(e => { if (Math.abs(e.delta.y) >= 1) run(e.delta.y > 0 ? "tab.prev" : "tab.next"); })
      .when(sidebar?.hidden, el => el.child(button("restore-sidebar", svg("mods/omo-chrome/sidebar.svg").size(15), () => {
        setShared("sidebar.collapsed", false);
        showSidebar();
      }).tooltip("Show sidebar")))
      .child(h_flex().id("tab-scroll").flex_1().min_w(0).h_full().items_center().gap(3).overflow_x_scrollbar().children(shown.map(item)))
      .child(button("tab-new", "+", () => openOverlay({ mod: "new-menu", kind: "popup", width: 250, height: 512 })))
      .children(visible.map(([id, label, icon]) => panelButton(id, label, icon)))
      .when(window()?.buttons, el => el.child(button("minimize", "−", () => run("window.minimize")))
        .child(button("maximize", "□", () => run("window.maximize")))
        .child(button("close-window", svg("mods/pane/close.svg").size(13), () => run("window.close"))));
  }
}
