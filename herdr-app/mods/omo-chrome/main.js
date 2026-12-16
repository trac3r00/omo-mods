// The sidebar's brand bar (with optional inline global filter for spaces & agents) and footer:
// Herdr's workspace-chrome scaled to 1.2x rhythm, with the brand row centered on macOS's window buttons at any zoom.
import { View, div, image, svg } from "gpui-kit";
import { h_flex, v_flex, InputState, Input } from "gpui-base";
import { theme, run, props, window, shared, setShared, updates, layout, layoutOptions, settings, spaces, agents, machines } from "herdr";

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

// A hidden sidebar is restored from omo-tabs; a rail can expand itself.
function toggleSidebar() {
  const width = find(layout(), "sidebar")?.size?.px;
  const collapsed = width < 160;
  if (!collapsed) setShared("sidebar.width", width);
  // Mods edited before the rail went by width still read the flag.
  setShared("sidebar.collapsed", !collapsed);
  if (!collapsed && layoutOptions().sidebar_button === "hide") {
    run("layout.hide", { id: "sidebar" });
    run("layout.show", { id: "sheet-left-margin" });
    return;
  }
  run("layout.resize", { id: "sidebar", px: collapsed ? (shared("sidebar.width") ?? 330) : window()?.platform === "macos" ? 76 : 44 });
}

// The window buttons in this mod's px. The layout's `traffic_lights` [x, y] are window px (not
// zoomed) for the close button's 14x16 frame, whose 12 px circle is centered in it: the circles'
// middle is y + 8, the third circle ends at x + 53, and `right` keeps 11 px after it.
function lights() {
  const root = layout(), w = window();
  if (w?.platform !== "macos" || w.titlebar !== "none" || w.fullscreen || !root?.traffic_lights) return null;
  const zoom = settings().zoom || 1;
  const [x, y] = root.traffic_lights;
  return { right: (x + 64) / zoom, center: (y + 8) / zoom };
}

const ROW = 30;

export default class OmoChrome extends View {
  init(_props, cx) {
    if (props()?.footer) return;
    const initial = typeof shared(FILTER_KEY) === "string" ? String(shared(FILTER_KEY)) : "";
    this.filtering = Boolean(initial);
    this.filterInput = InputState.new({ placeholder: "Filter spaces & agents…", value: initial });
    this.filterInput.on("change", (_e, cx) => {
      const val = this.filterInput.value();
      if (shared(FILTER_KEY) !== val) setShared(FILTER_KEY, val);
      cx.notify();
    });
    this.filterInput.on("submit", (_e, cx) => {
      if (!this.filterInput.value().trim()) {
        this.clearFilter(cx);
      }
    });
  }

  clearFilter(cx) {
    this.filtering = false;
    if (this.filterInput.value()) this.filterInput.set_value("");
    if (shared(FILTER_KEY)) setShared(FILTER_KEY, "");
    cx.notify();
  }

  toggleFilter(cx) {
    if (this.filtering) {
      this.clearFilter(cx);
    } else {
      this.filtering = true;
      this.filterInput.focus();
      cx.notify();
    }
  }

  button(id, label, action, tip, active = false) {
    const t = theme();
    return div()
      .id(id)
      .size(28)
      .flex_none()
      .flex()
      .items_center()
      .justify_center()
      .rounded(7)
      .bg(active ? t.accent + "24" : t.chrome)
      .text_color(active ? t.accent : t.muted)
      .cursor_pointer()
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .when(Boolean(tip), (el) => el.tooltip(tip))
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click(action)
      .child(label);
  }

  render() {
    const t = theme();
    const collapsed = narrow();
    const stop = (_e, cx) => cx.stop_propagation();

    if (props()?.footer) {
      const ready = Boolean(updates().app.ready);
      const remote = machines().filter((m) => m.name);
      const connectedRemote = remote.filter((m) => m.layout === "ready").length;
      const row = (id, icon, label, sub, action, badge, tip) =>
        h_flex()
          .id(id)
          .h(34)
          .px(collapsed ? 6 : 10)
          .gap(10)
          .items_center()
          .justify_between()
          .rounded(8)
          .text_color(t.muted)
          .hover((s) => s.bg(t.hover).text_color(t.foreground))
          .cursor_pointer()
          .tooltip(tip ?? (collapsed ? label : (sub ?? label)))
          .on_click(action)
          .child(
            h_flex()
              .gap(10)
              .items_center()
              .min_w(0)
              .flex_1()
              .when(collapsed, (el) => el.justify_center())
              .child(svg(`mods/omo-chrome/${icon}.svg`).size(15).flex_none())
              .when(!collapsed, (el) => el.child(div().text_size(13.5).font_medium().truncate().child(label))),
          )
          .when(!collapsed && Boolean(badge), (el) => el.child(badge))
          .when(!collapsed && !badge && Boolean(sub), (el) => el.child(div().text_size(11.5).text_color(t.dim).flex_none().child(sub)));

      const updateBadge = ready
        ? h_flex()
            .h(20)
            .px(7)
            .gap(5)
            .items_center()
            .rounded(5)
            .bg(t.accent + "24")
            .text_size(11)
            .font_semibold()
            .text_color(t.accent)
            .child(div().size(6).rounded(3).bg(t.accent))
            .child("Update")
        : null;

      const allReady = remote.length > 0 && connectedRemote === remote.length;
      const machineBadge = remote.length
        ? h_flex()
            .h(20)
            .px(7)
            .gap(5)
            .items_center()
            .rounded(5)
            .bg(t.raised)
            .text_size(11)
            .font_medium()
            .text_color(allReady ? t.foreground : t.muted)
            .child(div().size(6).rounded(3).bg(allReady ? t.done : connectedRemote > 0 ? t.working : t.dim))
            .child(allReady ? `${remote.length}` : `${connectedRemote}/${remote.length}`)
        : null;
      const machineTip = remote.length
        ? `Manage machine (${connectedRemote}/${remote.length} connected)`
        : "Manage machine · Connect & configure";

      return v_flex()
        .size_full()
        .bg(t.chrome)
        .border_t(1)
        .border_color(t.border)
        .px(8)
        .py(6)
        .gap(2)
        .justify_center()
        .text_size(13.5)
        .child(row("settings", "settings", "Settings", "Preferences & themes", () => run("app.settings"), updateBadge))
        .child(row("machine", "server", "Manage machine", "Connect & configure", () => run("mod.open", { name: "omo-machines" }), machineBadge, machineTip));
    }

    const q = typeof shared(FILTER_KEY) === "string" ? String(shared(FILTER_KEY)) : "";
    if (q && !this.filtering) this.filtering = true;
    const l = collapsed ? null : lights();
    const top = l ? Math.max(0, l.center - ROW / 2) : null;
    const spCount = spaces().length;
    const agCount = agents().length;

    return h_flex()
      .size_full()
      .bg(t.chrome)
      .border_b(1)
      .border_color(t.border)
      .pl(l ? l.right : collapsed ? 6 : 14)
      .pr(10)
      .gap(6)
      .when(l === null, (el) => el.items_center())
      .when(l !== null, (el) => el.items_start().pt(top))
      .when(!collapsed && !this.filtering, (el) =>
        el.child(
          h_flex()
            .flex_1()
            .min_w(0)
            .h(ROW)
            .gap(8)
            .items_center()
            .child(image("frame/welcome/herdr.png").size(22).rounded(6).flex_none())
            .child(div().text_size(15).font_semibold().text_color(t.foreground).truncate().child("Herdr"))
            .child(
              div()
                .px(6)
                .h(18)
                .rounded(5)
                .bg(t.raised)
                .text_size(11)
                .font_medium()
                .text_color(t.muted)
                .flex()
                .items_center()
                .flex_none()
                .tooltip(`${spCount} spaces · ${agCount} agents`)
                .child("OmO"),
            ),
        ),
      )
      .when(!collapsed && this.filtering, (el) =>
        el.child(
          h_flex()
            .flex_1()
            .min_w(0)
            .h(28)
            .px(8)
            .gap(6)
            .items_center()
            .rounded(7)
            .bg(t.background)
            .border_1()
            .border_color(q ? t.accent : t.input)
            .on_mouse_down("left", stop)
            .child(svg("mods/omo-chrome/search.svg").size(13).flex_none().text_color(q ? t.accent : t.dim))
            .child(Input.new(this.filterInput).h_full().w_full().text_size(13).text_color(t.foreground))
            .child(
              div()
                .id("filter-clear")
                .size(18)
                .flex_none()
                .flex()
                .items_center()
                .justify_center()
                .rounded(4)
                .text_color(t.dim)
                .cursor_pointer()
                .hover((s) => s.bg(t.hover).text_color(t.foreground))
                .tooltip("Clear filter")
                .on_mouse_down("left", stop)
                .on_click((_e, cx) => {
                  cx.stop_propagation();
                  this.clearFilter(cx);
                })
                .child(svg("mods/workspace-chrome/x.svg").size(12)),
            ),
        ),
      )
      .when(!collapsed, (el) =>
        el
          .child(
            this.button(
              "filter-toggle",
              svg("mods/omo-chrome/search.svg").size(15),
              (_e, cx) => this.toggleFilter(cx),
              this.filtering ? "Close sidebar filter" : "Filter spaces & agents",
              this.filtering || Boolean(q),
            ),
          )
          .child(
            this.button(
              "palette",
              svg("mods/workspace-chrome/terminal.svg").size(15),
              () => run("mod.open", { name: "picker" }),
              "Command palette",
            ),
          ),
      )
      // On the macOS rail the traffic lights fill the row; the agents list's » unfolds it.
      .when(!(collapsed && window()?.platform === "macos"), (el) =>
        el.child(
          this.button(
            "sidebar-toggle",
            svg("mods/omo-chrome/sidebar.svg").size(15),
            toggleSidebar,
            collapsed ? "Expand sidebar" : layoutOptions().sidebar_button === "hide" ? "Hide sidebar" : "Collapse sidebar to rail",
          ),
        ),
      );
  }
}
