// Render: a pane beside an OmO session (opened by omo-tabs, props { terminal }) drawing the json-render spec
// (https://json-render.dev) that session shows with its `render` tool, natively. Reads
// <data>/render/<terminal>/current.json { id, title, spec: { root, elements }, state }; a setState action updates the
// view here, any other action ends it and is written whole to result.json there { id, action, params, state, at }.

import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import { appHome, home, props, readTextFile, theme, watchFolder, writeTextFile } from "herdr";

const LOAD_MS = 10_000;
const RETRY_MS = 5_000;
const parseJson = (raw) => { try { return raw ? JSON.parse(raw) : null; } catch { return null; } };

// JSON pointer ("/a/b") into state.
const getAt = (state, path) => String(path ?? "").split("/").filter(Boolean).reduce((v, k) => (v == null ? undefined : v[k]), state);
function setAt(state, path, value) {
  const keys = String(path ?? "").split("/").filter(Boolean);
  if (!keys.length) return state;
  const next = structuredClone(state ?? {});
  let node = next;
  for (const k of keys.slice(0, -1)) node = node[k] = typeof node[k] === "object" && node[k] !== null ? node[k] : {};
  node[keys.at(-1)] = value;
  return next;
}
// A prop may be { $state: "/path" } or { $bindState: "/path" }.
const resolve = (v, state) => (v && typeof v === "object" && !Array.isArray(v) && (v.$state || v.$bindState) ? getAt(state, v.$state ?? v.$bindState) : v);

async function dataDir(cx) {
  const fallback = `${home()}/.omo/agent/omo-mods`;
  const raw = await Promise.race([readTextFile(`${appHome()}/mods/omo-render/paths.json`).catch(() => null), cx.sleep(LOAD_MS).then(() => null)]);
  return parseJson(raw)?.dataDir || fallback;
}

export default class Render extends View {
  init(_props, cx) {
    this.view = null;
    this.inputs = new Map();
    this.error = null;
    cx.spawn(async (cx) => {
      this.dir = `${await dataDir(cx)}/render/${String(props()?.terminal ?? "none").replace(/[^\w.-]/g, "_")}`;
      await this.load(cx);
      for (;;) {
        let changed;
        try { changed = await watchFolder(this.dir); } catch { changed = null; }
        if (changed === null) await cx.sleep(RETRY_MS);
        await this.load(cx);
      }
    });
  }

  async load(cx) {
    const view = parseJson(await readTextFile(`${this.dir}/current.json`).catch(() => null));
    const answered = parseJson(await readTextFile(`${this.dir}/result.json`).catch(() => null));
    if (view?.id !== this.view?.id || view?.at !== this.view?.at) {
      this.view = view?.spec?.elements ? { ...view, state: view.state ?? {} } : null;
      this.inputs.clear();
      this.error = null;
    }
    this.done = Boolean(this.view && answered?.id === this.view.id);
    cx.notify();
  }

  async act(binding, extra, cx) {
    if (!binding || !this.view || this.done) return;
    const params = { ...(binding.params ?? {}), ...extra };
    if (binding.action === "setState") {
      this.view.state = setAt(this.view.state, params.statePath, params.value);
      cx.notify();
      return;
    }
    const result = { id: this.view.id, action: binding.action, params, state: this.view.state, at: Date.now() };
    try {
      // showView removes the previous result; never overwrite another pane's answer.
      await writeTextFile(`${this.dir}/result.json`, JSON.stringify(result), null);
      if (this.view?.id !== result.id) return;
      this.error = null;
      this.done = true;
    } catch (error) {
      if (this.view?.id !== result.id || this.done) return;
      this.error = `Couldn't send the answer: ${error?.message ?? error}`;
    }
    cx.notify();
  }

  input(id, el) {
    if (!this.inputs.has(id)) {
      const state = InputState.new({ placeholder: String(el.props?.placeholder ?? "") });
      const bound = el.props?.value?.$bindState ?? el.props?.value?.$state;
      const initial = resolve(el.props?.value, this.view.state);
      if (initial != null) state.set_value(String(initial));
      state.on("change", (_e, cx) => { if (bound) { this.view.state = setAt(this.view.state, bound, state.value()); cx.notify(); } });
      state.on("enter", (_e, cx) => this.act(el.on?.submit, { value: state.value() }, cx));
      this.inputs.set(id, state);
    }
    return this.inputs.get(id);
  }

  draw(id, t) {
    const el = this.view.spec.elements[id];
    if (!el) return div();
    const state = this.view.state;
    const p = Object.fromEntries(Object.entries(el.props ?? {}).map(([k, v]) => [k, resolve(v, state)]));
    const tone = (name) => ({ muted: t.dim, success: t.ansi2, warning: t.ansi3, danger: t.ansi1, primary: t.accent })[name] ?? t.foreground;
    const kids = () => (el.children ?? []).map((c) => this.draw(c, t));
    switch (el.type) {
      case "Stack": {
        const box = (p.direction === "horizontal" ? h_flex().items_center() : v_flex()).gap(Number(p.gap ?? 1) * 6).p(Number(p.padding ?? 0) * 6).min_w(0)
          .when(p.border === "rounded", (e) => e.rounded(8).border_1().border_color(t.border));
        return p.title ? v_flex().gap(6).child(div().text_size(12.5).font_semibold().text_color(t.muted).child(String(p.title))).child(box.children(kids())) : box.children(kids());
      }
      case "Text": return div().text_color(tone(p.tone)).child(String(p.content ?? ""));
      case "Markdown": return v_flex().gap(4).children(String(p.content ?? "").split(/\n{2,}/).map((para) => {
        const h = /^(#{1,3})\s+(.*)/s.exec(para);
        return h ? div().font_semibold().text_size(17 - h[1].length).child(h[2]) : div().text_color(t.foreground).child(para.replace(/[*_`]/g, ""));
      }));
      case "Button": return div().id(`r-${id}`).h(30).px(12).flex().flex_none().items_center().justify_center().rounded(7).text_size(13)
        .bg(p.tone === "primary" ? t.accent : t.raised).text_color(p.tone === "primary" ? t.background : tone(p.tone))
        .when(!this.done, (e) => e.hover((s) => s.opacity(0.85)).on_click((_e, cx) => this.act(el.on?.press, {}, cx)))
        .when(this.done, (e) => e.opacity(0.5)).child(String(p.label ?? "Button"));
      case "Meter": {
        const frac = Math.min(1, Math.max(0, Number(p.value ?? 0) / Number(p.max || 100)));
        return h_flex().gap(8).items_center()
          .child(div().w(90).truncate().text_size(12.5).text_color(t.muted).child(String(p.label ?? "")))
          .child(div().flex_1().h(6).rounded(3).overflow_hidden().bg(t.raised).child(div().h_full().rounded(3).bg(frac >= 0.9 ? t.ansi1 : frac >= 0.7 ? t.ansi3 : t.ansi2).w(`${(frac * 100).toFixed(1)}%`)))
          .child(div().text_size(12).text_color(t.dim).child(`${Math.round(frac * 100)}%`));
      }
      case "Table": {
        const cols = Array.isArray(p.columns) ? p.columns : [];
        const row = (cells, head, i) => h_flex().id(`r-${id}-${i}`).gap(8).py(4).px(6).border_b(1).border_color(t.border)
          .children(cells.map((c) => div().flex_1().min_w(0).truncate().text_size(12.5).when(head, (e) => e.font_semibold().text_color(t.muted)).child(String(c ?? ""))));
        return v_flex().rounded(6).border_1().border_color(t.border).overflow_hidden()
          .child(row(cols, true, "h")).children((Array.isArray(p.rows) ? p.rows : []).map((r, i) => row(Array.isArray(r) ? r : [r], false, i)));
      }
      case "Listbox": return v_flex().gap(2).children((Array.isArray(p.items) ? p.items : []).map((item, i) => {
        const label = typeof item === "object" ? item?.label ?? item?.value : item, value = typeof item === "object" ? item?.value ?? item?.label : item;
        return div().id(`r-${id}-${i}`).px(8).py(5).rounded(6).text_size(13).bg(t.raised)
          .when(!this.done, (e) => e.hover((s) => s.bg(t.hover)).on_click((_e, cx) => this.act(el.on?.select, { value }, cx))).child(String(label ?? ""));
      }));
      case "Input": return v_flex().gap(4)
        .when(Boolean(p.label), (e) => e.child(div().text_size(12.5).text_color(t.muted).child(String(p.label))))
        .child(div().h(30).px(8).rounded(6).border_1().border_color(t.border).bg(t.raised).flex().items_center()
          .child(Input.new(this.input(id, el)).w_full().text_size(13).text_color(t.foreground)));
      default: return div().text_color(t.ansi1).child(`Unsupported component ${el.type}`);
    }
  }

  render() {
    const t = theme();
    const card = v_flex().id("omo-render").size_full().min_h(0).rounded(10).overflow_hidden().bg(t.background).border_1().border_color(t.border).text_color(t.foreground).text_size(14);
    const header = h_flex().h(50).flex_none().px(16).gap(10).items_center().border_b(1).border_color(t.border)
      .child(div().text_size(16).font_semibold().child("Render"))
      .child(div().flex_1().min_w(0).truncate().text_right().text_size(12.5).text_color(this.error ? t.ansi1 : t.dim)
        .child(this.error ?? (this.view ? `${this.view.title ?? this.view.id}${this.done ? " · answered" : ""}` : "")));
    if (!this.view) return card.child(header).child(v_flex().flex_1().items_center().justify_center().gap(10).p(24)
      .child(svg("mods/omo-tabs/puzzle.svg").size(32).text_color(t.dim))
      .child(div().text_color(t.muted).child("Nothing to show"))
      .child(div().text_size(13).text_color(t.dim).text_center().child("The session beside this pane shows a json-render UI here with its render tool.")));
    return card.child(header).child(v_flex().id("render-body").flex_1().min_h(0).p(14).overflow_y_scrollbar().child(this.draw(this.view.spec.root, t)));
  }
}
