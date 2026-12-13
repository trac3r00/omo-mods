// Files: Herdr's shipped Files panel (a lazy tree of the focused pane's folder, git marks, other machines),
// with previews inside the panel after the community Preview Plus mod: Markdown rendered with a Preview/Source
// toggle and relative links followed in place (Back retraces them), images fitted with zoom, PDFs page by page
// (PDFKit on macOS), code and text with syntax highlighting. Text is 1.2x Herdr's defaults, like omo-git.
import { View, div, svg, image } from "gpui-kit";
import { v_flex, h_flex, Editor, EditorState, TextView } from "gpui-base";
import { spaces, panes, focused, exec, readTextFile, watchFolder, theme, settings, window, props, nextCommand, run, shared } from "herdr";

// Polling stops while macOS hides the window (another Space, minimized, covered); the next tick after it shows again catches up.
const windowHidden = () => window()?.visible === false;
import { kind, dirname, basename, extension, resolveLink, normalize, fitSize, reference, resolvePath, windowsPath, pathKey } from "./paths.js";
import { loadMedia, openFile } from "./media.js";
import { stageMarkdown } from "./markdown.js";

// Opened as a pane with props { file, root?, on? }, the panel shows that file and its folder's tree.
function location() {
  const p = props();
  if (typeof p?.file === "string") return { cwd: workspacePath(p.root ?? dirname(p.file)), on: p.on ?? null, space: null, file: workspacePath(p.file) };
  const space = spaces().find(s => s.active), f = focused();
  const pane = f?.pane ? panes().find(p => p.pane === f.pane) : null;
  const on = f?.pane === null ? (f.terminal?.includes("/") ? f.terminal.split("/")[0] : null) : space?.machine ?? null;
  return { cwd: workspacePath(pane?.cwd || f?.cwd || space?.folder), on, space: space?.id };
}
/** @param {string} path */
const workspacePath = (path) => windowsPath(path) ? normalize(path) : path;
/** @param {string} root */
const prefixOf = (root) => root.replace(/\/$/, "") + "/";
const key = () => JSON.stringify(location());
const LANG = { md: "markdown", markdown: "markdown", mdx: "markdown", ts: "js", tsx: "js", mts: "js", cts: "js", jsx: "js", mjs: "js", cjs: "js", toml: "yaml", jsonc: "json", svelte: "html", vue: "html" };
const PER_FOLDER = 500, TOTAL = 5000, TEXT_LIMIT = 400000;
const samePath = (a, b) => pathKey(a) === pathKey(b) || a.replace(/^\/private\//, "/") === b.replace(/^\/private\//, "/");

// PowerShell reparses everything after -Command, even separate argv entries. Only embed
// URI-encoded data, never a literal path (including PowerShell's smart quotes).
/** @param {string} path @param {string} script @param {{cwd?: string, on: string | null}} options */
function powershell(path, script, options) {
  const encoded = encodeURIComponent(path).replaceAll("'", "%27");
  const setup = `$ErrorActionPreference='Stop'; [Console]::OutputEncoding=[Text.UTF8Encoding]::new($false); $p=[Uri]::UnescapeDataString('${encoded}'); `;
  return exec("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", setup + script], options);
}

async function directory(path, on) {
  if (on ? windowsPath(path) : window()?.platform === "windows") {
    const r = await powershell(path, "Get-ChildItem -LiteralPath $p -Force | Where-Object Name -ne '.git' | Select-Object -First 501 | ForEach-Object { @{ name=$_.Name; dir=($_.PSIsContainer -and -not ($_.Attributes -band [IO.FileAttributes]::ReparsePoint)) } } | ConvertTo-Json -Compress", { on });
    if (r.code !== 0) throw new Error(r.stderr || "Cannot list this folder");
    const result = JSON.parse(r.stdout || "[]");
    return Array.isArray(result) ? result : [result];
  }
  const script = 'n=0; for p in "$1"/* "$1"/.[!.]* "$1"/..?*; do [ -e "$p" ] || [ -L "$p" ] || continue; name=${p##*/}; [ "$name" = .git ] && continue; if [ -d "$p" ] && [ ! -L "$p" ]; then kind=d; else kind=f; fi; printf "%s\\0%s\\0" "$kind" "$name"; n=$((n+1)); [ "$n" -gt 500 ] && break; done; test -d "$1"';
  const r = await exec("sh", ["-c", script, "files", path], { on });
  if (r.code !== 0) throw new Error(r.stderr || "Cannot list this folder");
  const fields = r.stdout.split("\0"), out = [];
  for (let i = 0; i + 1 < fields.length; i += 2) out.push({ name: fields[i + 1], dir: fields[i] === "d" });
  return out;
}

// The file a reference points at on the target machine (its HOME expands `~/`, `cwd` anchors a relative path), or
// null when no such file.
async function locate(path, cwd, on) {
  if (on ? windowsPath(path) || windowsPath(cwd) : window()?.platform === "windows") {
    const r = await powershell(path, "if ($p.StartsWith('~/')) { $p = Join-Path $HOME $p.Substring(2) }; if (Test-Path -LiteralPath $p -PathType Leaf) { (Get-Item -LiteralPath $p -Force).FullName }", { cwd, on });
    if (r.code !== 0) throw new Error(r.stderr || "Cannot check this file");
    return r.stdout ? normalize(r.stdout.trimEnd()) : null;
  }
  const script = 'p=$1; case "$p" in "~/"*) p="$HOME/${p#\\~/}";; /*) ;; *) p="$PWD/$p";; esac; if [ -f "$p" ]; then printf "%s" "$p"; fi';
  const r = await exec("sh", ["-c", script, "open", path], { cwd, on });
  if (r.code !== 0) throw new Error(r.stderr || "Cannot check this file");
  return r.stdout ? normalize(r.stdout) : null;
}

export default class Files extends View {
  init(_props, cx) {
    this.saved = new Map();
    this.entries = new Map(); this.folders = new Set(); this.pending = new Set(); this.marks = {};
    this.history = []; this.watchedFiles = new Set();
    this.openSequence = 0;
    this.viewport = { width: 400, height: 500 }; this.zoom = null; this.page = 1; this.total = 0; this.source = false;
    this.refresh(cx);
    cx.timer.every(10000, cx => windowHidden() || this.refresh(cx));
    cx.timer.every(3000, cx => windowHidden() || this.sharedOpen(cx));
    cx.spawn(async cx => {
      for (;;) {
        const command = await nextCommand();
        if (command.startsWith("open:")) this.openReference({ path: command.slice(5), machine: null }, cx);
        else if (command === "back") this.back(cx);
        else if (command === "source") { this.source = true; cx.notify(); }
        else if (command === "preview") { this.source = false; cx.notify(); }
        else if (command === "refresh") { this.reloadFile(cx); this.refresh(cx); cx.notify(); }
        else if (command === "fit") this.setZoom(null, cx);
        else if (command === "zoom-in") this.setZoom((this.zoom ?? this.fitScale()) * 1.25, cx);
        else if (command === "zoom-out") this.setZoom((this.zoom ?? this.fitScale()) / 1.25, cx);
        else if (command === "next") this.turnPage(1, cx);
        else if (command === "previous") this.turnPage(-1, cx);
      }
    });
  }

  watch(root, cx) {
    if (this.on || this.watched === root) return;
    this.watched = root;
    const context = this.context;
    cx.spawn(async cx => {
      try {
        while (this.context === context) {
          const changed = (await watchFolder(root)).map(normalize);
          if (!this.current(context)) continue;
          this.refresh(cx);
          if (changed.some(p => [...this.watchedFiles].some(f => samePath(f, p)))) this.reloadFile(cx);
        }
      }
      catch { if (this.context === context) this.watched = null; }
    });
  }

  current(context) {
    return this.context === context && key() === context.origin;
  }

  async loadFolder(path, context) {
    const { on, cwd: root } = context;
    const entries = await directory(path ? prefixOf(root) + path : root, on);
    if (!this.current(context) || (path && !this.folders.has(path))) return;
    const used = [...this.entries.entries()].filter(([p]) => p !== path).reduce((n, [, e]) => n + e.length, 0);
    this.entries.set(path, entries.slice(0, Math.max(0, Math.min(PER_FOLDER, TOTAL - used))).sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name)));
    if (entries.length > PER_FOLDER || used + entries.length > TOTAL) this.limited = true;
  }

  refresh(cx) {
    const origin = key(), place = this.openRoot?.origin === origin ? this.openRoot : location();
    const { cwd, on } = place, file = "file" in place ? place.file : undefined, next = JSON.stringify({ origin, cwd, on });
    if (next !== this.context?.key) {
      if (this.context) this.saved.set(this.context.key, { folders: this.folders, file: this.file, history: this.history, source: this.source, page: this.page, zoom: this.zoom });
      const saved = this.saved.get(next) ?? (file ? { file } : null);
      this.context = { key: next, origin, cwd, on }; this.root = cwd; this.on = on; this.entries = new Map(); this.folders = new Set(saved?.folders);
      this.pending = new Set(); this.marks = {}; this.clear(); this.watched = null; this.error = null; this.limited = false;
      this.loading = false;
      if (saved?.file) {
        this.file = saved.file; this.history = saved.history ?? []; this.source = saved.source ?? false; this.page = saved.page ?? 1; this.zoom = saved.zoom ?? null;
        this.load(cx);
      }
    }
    if (!cwd || this.loading) return;
    const context = this.context;
    this.loading = true;
    this.limited = false;
    cx.spawn(async cx => {
      try {
        for (const path of ["", ...this.folders]) {
          if (!this.current(context)) return;
          await this.loadFolder(path, context);
        }
        const top = await exec("git", ["rev-parse", "--show-toplevel"], { cwd, on }).catch(() => null);
        const marks = {};
        if (top?.code === 0) {
          // Writes nothing under .git (index lock, fsmonitor cookie): the folder watch would refresh again.
          const status = await exec("git", ["--no-optional-locks", "-c", "core.fsmonitor=false", "status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=normal"], { cwd, on }).catch(() => null);
          if (status?.code === 0) for (const entry of status.stdout.split("\0").filter(Boolean).slice(0, TOTAL)) {
            const xy = entry.slice(0, 2);
            marks[pathKey(prefixOf(workspacePath(top.stdout.trim())) + entry.slice(3))] = xy === "??" || xy.includes("A") ? "A" : xy.includes("U") ? "U" : xy.includes("D") ? "D" : "M";
          }
        }
        if (!this.current(context)) return;
        this.marks = marks; this.error = null; this.watch(cwd, cx);
      } catch (e) { if (this.current(context)) this.error = String(e); }
      finally { if (this.context === context) this.loading = false; cx.notify(); }
    });
  }

  toggle(path, cx) {
    if (this.folders.has(path)) {
      for (const folder of [...this.folders]) if (folder === path || folder.startsWith(path + "/")) {
        this.folders.delete(folder);
        this.entries.delete(folder);
      }
    } else {
      this.folders.add(path);
      if (!this.entries.has(path) && !this.pending.has(path)) {
        const context = this.context;
        this.pending.add(path);
        cx.spawn(async cx => {
          try { await this.loadFolder(path, context); }
          catch (e) { if (this.current(context)) this.error = String(e); }
          finally { if (this.context === context) this.pending.delete(path); cx.notify(); }
        });
      }
    }
    cx.notify();
  }

  clear() {
    this.code?.release(); this.code = null; this.file = null; this.request = null; this.history = [];
    this.text = null; this.blocks = null; this.media = null; this.fileError = null; this.actionError = null; this.imageWarning = false;
    this.loadingFile = false; this.reloadPending = false; this.watchedFiles = new Set(); this.source = false; this.zoom = null; this.page = 1; this.total = 0;
    this.jumpHint = null;
  }

  sharedOpen(cx) {
    const request = shared("omo.files.open");
    if (!request || typeof request !== "object" || !("path" in request) || typeof request.path !== "string") return;
    if ("machine" in request && request.machine != null && typeof request.machine !== "string") return;
    const token = JSON.stringify(request);
    if (this.sharedRequest === token) return;
    this.sharedRequest = token;
    this.openReference(request, cx);
  }

  openReference(item, cx) {
    run("layout.select", { stack: "panel-body", child: "files" });
    run("layout.show", { id: "panel" });
    const origin = key(), place = location(), on = item.machine === undefined ? place.on : item.machine;
    const cwd = on === place.on ? place.cwd : undefined;
    const parsed = reference(item.path), sequence = ++this.openSequence;
    const target = { ...parsed, line: item.line ?? parsed.line, column: item.column ?? parsed.column };
    cx.spawn(async cx => {
      try {
        const file = await locate(resolvePath(target.path, cwd || "."), cwd || undefined, on);
        if (sequence !== this.openSequence || origin !== key()) return;
        if (!file) throw new Error("This file is no longer available");
        if (on !== this.on || !this.root || !pathKey(file).startsWith(pathKey(prefixOf(this.root)))) {
          this.openRoot = { origin, cwd: dirname(file), on };
        }
        this.refresh(cx);
        const relative = file.slice(prefixOf(this.root).length).split("/");
        relative.pop();
        for (let i = 1; i <= relative.length; i++) this.folders.add(relative.slice(0, i).join("/"));
        const context = this.context;
        await this.loadFolder("", context);
        for (const folder of this.folders) {
          if (!this.current(context) || sequence !== this.openSequence) return;
          await this.loadFolder(folder, context);
        }
        if (!this.current(context) || sequence !== this.openSequence) return;
        this.show(file, cx);
        this.jumpHint = target.line ? `Line ${target.line}${target.column ? `:${target.column}` : ""}` : null;
      } catch (e) { if (sequence === this.openSequence && origin === key()) this.actionError = String(e?.message ?? e); }
      cx.notify();
    });
  }

  show(file, cx, remember = false) {
    if (remember && this.file) this.history.push({ file: this.file, source: this.source, zoom: this.zoom, page: this.page });
    this.file = file; this.source = false; this.zoom = null; this.page = 1; this.total = 0; this.jumpHint = null;
    this.load(cx);
    cx.notify();
  }

  load(cx) {
    const file = this.file;
    if (!file) return;
    const context = this.context, on = this.on, type = kind(file), request = { file, page: this.page };
    this.request = request; this.code?.release(); this.code = null; this.text = null; this.blocks = null; this.media = null;
    this.fileError = null; this.actionError = null; this.imageWarning = false; this.loadingFile = true; this.reloadPending = false;
    this.watchedFiles = new Set([normalize(file)]);
    const live = () => this.request === request && this.current(context);
    cx.spawn(async cx => {
      try {
        if (type === "image" || type === "pdf") {
          const media = await loadMedia(file, on, request.page, type);
          if (!live()) return;
          this.media = media; this.page = media.page; this.total = media.pages;
        } else {
          const text = await readTextFile(file, { on });
          if (!live()) return;
          if (text === null) throw new Error("This file is no longer available");
          if (text.includes("\0")) throw new Error("Binary file · no text preview");
          this.text = text.length > TEXT_LIMIT ? text.slice(0, TEXT_LIMIT) + "\n\n… (file truncated)" : text;
          if (type === "markdown") {
            const staged = await stageMarkdown(this.text, file, on);
            if (!live()) return;
            this.blocks = staged.blocks; this.imageWarning = staged.unavailable;
            for (const f of staged.files) this.watchedFiles.add(normalize(f));
          }
          const t = theme(), ext = extension(file) || "txt";
          this.code = EditorState.new({ language: LANG[ext] ?? ext, readonly: true, value: this.text,
            font_family: settings().font_family, font_size: 14.4,
            syntax: { keyword: t.ansi5, string: t.ansi2, comment: t.dim, function: t.ansi4, type: t.ansi3, number: t.ansi1, constant: t.ansi6 } });
        }
      } catch (e) { if (live()) this.fileError = String(e?.message ?? e) || "Cannot preview this file (binary, too large, or unreadable)"; }
      finally {
        if (live()) { this.loadingFile = false; if (this.reloadPending) this.load(cx); }
        cx.notify();
      }
    });
  }

  reloadFile(cx) {
    if (!this.file) return;
    if (this.loadingFile) this.reloadPending = true; else this.load(cx);
  }

  follow(href, cx) {
    if (!this.file) return;
    try {
      const link = resolveLink(this.file, href);
      if (link.url) cx.open_url(link.url);
      else if (link.file && link.file !== this.file) return this.show(link.file, cx, true);
    } catch (e) { this.actionError = String(e?.message ?? e); }
    cx.notify();
  }

  back(cx) {
    if (this.history.length) {
      const previous = this.history.pop();
      this.file = previous.file; this.source = previous.source; this.zoom = previous.zoom; this.page = previous.page; this.total = 0;
      this.load(cx);
    } else this.clear();
    cx.notify();
  }

  fitScale() {
    return this.media ? fitSize(this.media.width, this.media.height, this.viewport, null, kind(this.file) === "image").scale : 1;
  }

  setZoom(value, cx) { this.zoom = value === null ? null : Math.min(8, Math.max(0.05, value)); cx.notify(); }

  turnPage(delta, cx) {
    if (kind(this.file ?? "") !== "pdf" || !this.total) return;
    const page = Math.min(this.total, Math.max(1, this.page + delta));
    if (page !== this.page) { this.page = page; this.load(cx); cx.notify(); }
  }

  openExternal(cx) {
    const file = this.file;
    if (!file) return;
    cx.spawn(async cx => {
      try { await openFile(file, this.on); }
      catch (e) { if (this.file === file) { this.actionError = String(e?.message ?? e); cx.notify(); } }
    });
  }

  measure(size, cx) {
    // Measurements come in window points; builder sizes are scaled by the app zoom.
    const zoom = settings().zoom || 1, viewport = { width: size.width / zoom, height: size.height / zoom };
    if (Math.abs(this.viewport.width - viewport.width) > 0.5 || Math.abs(this.viewport.height - viewport.height) > 0.5) { this.viewport = viewport; cx.notify(); }
  }

  rows(prefix, depth, out, t) {
    if (out.length >= TOTAL || depth > 40) return out;
    for (const entry of this.entries.get(prefix) ?? []) {
      if (out.length >= TOTAL) break;
      const path = prefix ? `${prefix}/${entry.name}` : entry.name, open = this.folders.has(path), full = prefixOf(this.root) + path, mark = this.marks[pathKey(full)];
      out.push(h_flex().id(`file-${path}`).h(34).flex_none().pl(8 + depth * 20).pr(8).gap(8).items_center().rounded(7).cursor_pointer().hover(s => s.bg(t.hover))
        .when(pathKey(this.file) === pathKey(full), el => el.bg(t.selected))
        .on_click((_e, cx) => entry.dir ? this.toggle(path, cx) : this.show(full, cx))
        .child(entry.dir ? svg(`mods/omo-files/chevron-${open ? "down" : "right"}.svg`).size(14).flex_none().text_color(t.dim) : div().w(14).flex_none())
        .child(svg(`mods/omo-files/${entry.dir ? "folder" : "file"}.svg`).size(16).flex_none().text_color(t.muted))
        .child(div().flex_1().min_w(0).truncate().child(entry.name))
        .when(Boolean(mark), el => el.child(div().text_size(13.2).text_color(mark === "A" ? t.ansi2 : mark === "D" || mark === "U" ? t.ansi1 : t.blocked).child(mark))));
      if (entry.dir && open) this.rows(path, depth + 1, out, t);
    }
    return out;
  }

  preview(type, t) {
    if (this.fileError || this.loadingFile) return div().flex_1().p(14).text_size(14.4).text_color(t.dim).child(this.fileError || "Loading…");
    if (this.media) {
      const size = fitSize(this.media.width, this.media.height, this.viewport, this.zoom, type === "image");
      return div().id("files-media").flex_1().min_h(0).min_w(0).overflow_scrollbar().on_size_change((size, cx) => this.measure(size, cx))
        .child(v_flex().min_w_full().min_h_full().w(size.width + 28).h(size.height + 28).p(14).items_center().justify_center()
          .child(image(this.media.path).w(size.width).h(size.height).flex_none()));
    }
    if (type === "markdown" && !this.source) {
      const file = this.file;
      return v_flex().id("files-markdown").flex_1().min_h(0).overflow_y_scrollbar().p(14).gap(12).on_size_change((size, cx) => this.measure(size, cx))
        .children((this.blocks ?? [{ text: this.text ?? "" }]).map((block, i) => {
          if (!block.media) return TextView.markdown(`files-md-${file}-${i}`, block.text).selectable(true).scrollable(false).w_full().flex_none()
            .text_size(15.6).text_color(t.foreground).on_link_click((url, cx) => this.follow(url, cx));
          const width = Math.min(block.media.width, Math.max(1, this.viewport.width - 28));
          return div().id(`files-md-image-${i}`).w(width).h(width * block.media.height / block.media.width).flex_none().cursor_pointer()
            .on_click((_e, cx) => this.follow(block.href, cx)).child(image(block.media.path).size_full());
        }));
    }
    return this.code ? Editor.new(this.code).flex_1().min_h(0) : div().flex_1();
  }

  render(cx) {
    if (key() !== this.context?.origin) this.refresh(cx);
    const request = shared("omo.files.open");
    if (request && JSON.stringify(request) !== this.sharedRequest) cx.spawn(cx => this.sharedOpen(cx));
    const t = theme(), file = this.file, type = file ? kind(file) : null, media = type === "image" || type === "pdf";
    const prefix = this.root && prefixOf(this.root), inside = file && prefix && pathKey(file).startsWith(pathKey(prefix));
    const where = file ? (inside ? dirname(file.slice(prefix.length)).replace(/^\.$/, basename(this.root)) : dirname(file)) : this.root ? basename(this.root) : "";
    const segment = (id, label, selected, action, enabled = true) => div().id(id).px(10).h_full().flex().items_center().text_size(13.8)
      .bg(selected ? t.raised : t.background).text_color(!enabled ? t.border : selected ? t.foreground : t.dim)
      .when(enabled, el => el.cursor_pointer().hover(s => s.text_color(t.foreground)).on_click((_e, cx) => action(cx))).child(label);
    const segmented = (...children) => h_flex().h(29).flex_none().rounded(6).border_1().border_color(t.border).overflow_hidden().children(children);

    const header = h_flex().h(50).flex_none().px(14).gap(8).items_center().border_b(1).border_color(t.border)
      .when(Boolean(file), el => el.child(div().id("files-back").size(26).flex_none().flex().items_center().justify_center().rounded(6).cursor_pointer().text_color(t.muted)
        .hover(s => s.bg(t.hover).text_color(t.foreground)).tooltip(this.history.length ? "Back" : "Back to files").on_click((_e, cx) => this.back(cx)).child("←")))
      .child(div().font_semibold().min_w(0).truncate().child(file ? basename(file) : "Files"))
      .child(div().flex_1().min_w(0).truncate().text_right().text_size(13.2).text_color(t.dim).child(where));

    const toolbar = h_flex().h(42).flex_none().px(14).gap(8).items_center().border_b(1).border_color(t.border)
      .when(type === "markdown", el => el.child(segmented(
        segment("files-preview", "Preview", !this.source, cx => { this.source = false; cx.notify(); }),
        segment("files-source", "Source", this.source, cx => { this.source = true; cx.notify(); }))))
      .when(media, el => el.child(segmented(
        segment("files-fit", "Fit", this.zoom === null, cx => this.setZoom(null, cx)),
        segment("files-zoom-out", "−", false, cx => this.setZoom((this.zoom ?? this.fitScale()) / 1.25, cx), Boolean(this.media)),
        segment("files-zoom-100", "100%", this.zoom === 1, cx => this.setZoom(1, cx)),
        segment("files-zoom-in", "+", false, cx => this.setZoom((this.zoom ?? this.fitScale()) * 1.25, cx), Boolean(this.media)))))
      .when(type === "pdf", el => el.child(segmented(
        segment("files-page-prev", "‹", false, cx => this.turnPage(-1, cx), this.page > 1),
        div().px(8).h_full().flex().items_center().text_size(13.2).text_color(t.dim).child(`${this.page} / ${this.total || "…"}`),
        segment("files-page-next", "›", false, cx => this.turnPage(1, cx), this.page < this.total))))
      .child(div().flex_1())
      .child(div().id("files-open").h(29).px(10).flex_none().flex().items_center().rounded(6).border_1().border_color(t.border).text_size(13.8)
        .text_color(this.on ? t.border : t.dim).when(!this.on, el => el.cursor_pointer().hover(s => s.bg(t.hover).text_color(t.foreground)).on_click((_e, cx) => this.openExternal(cx)))
        .tooltip(this.on ? "Open is only available for files on this machine" : "Open in the system application").child("Open"));

    return v_flex().id("files").size_full().min_h(0).rounded(10).overflow_hidden().bg(t.background).border_1().border_color(t.border).text_color(t.foreground).text_size(15.6)
      .child(header)
      .when(Boolean(file), el => el.child(toolbar))
      .when(Boolean(this.jumpHint), el => el.child(div().px(14).py(4).text_size(13.2).text_color(t.dim).child(`${this.jumpHint} · editor jump unavailable`)))
      .when(Boolean(this.actionError), el => el.child(div().px(14).py(8).text_size(13.2).text_color(t.ansi1).child(this.actionError)))
      .when(Boolean(this.imageWarning && type === "markdown" && !this.source), el => el.child(div().px(14).py(8).text_size(13.2).text_color(t.dim)
        .child(this.on ? "Inline images are only shown for files on this machine" : "Some inline images could not be loaded")))
      .when(!file, el => el.child(v_flex().id("files-tree").flex_1().min_h(0).overflow_y_scrollbar().p(6).children(this.rows("", 0, [], t))
        .when(Boolean(this.error) || !this.entries.get("")?.length, el => el.child(div().p(8).text_size(14.4).text_color(t.dim).child(this.error || (this.loading ? "Loading files…" : this.root ? "No files" : "No folder"))))
        .when(this.limited, el => el.child(div().p(8).text_size(13.2).text_color(t.dim).child("File list limited to 500 entries per folder and 5,000 total")))))
      .when(Boolean(file), el => el.child(this.preview(type, t)));
  }
}
