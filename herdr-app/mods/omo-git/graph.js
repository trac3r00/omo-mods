// The Graph view: the repository's history as colored lanes with branch, tag and remote labels, the checked-out
// branch marked, uncommitted changes as a dashed row on top; a commit opens its details, files and each file's
// diff. A right-click (or the `menu` command) opens the actions menu inside the panel, and every action that
// changes the repository asks first in an inline confirm. After the community Git Graph mod
// (rabeeh-ta/herdr-git-graph), at omo-git's 1.2x text size.
import { div, svg, PathBuilder } from "gpui-kit";
import { v_flex, h_flex, Scrollbar, v_virtual_list, VirtualListScrollHandle, InputState, Input } from "gpui-base";
import { exec, watchFolder, readTextFile, settings, notify, run, home } from "herdr";
import { layoutLanes } from "./lanes.js";
import { READ, location, resolveRepo } from "./repo.js";
import { STATUS, UNCOMMITTED, LABEL, MENU, logArgs, parseLog, parseStatus, withUncommitted, labelsOf, hitLabel, menuFor, menuHeight,
  confirmFor, initialValues, validate, commandsFor, doneText, gitError, fileArgs, joinFiles, diffArgs, diffRows } from "./git.js";

const PAGE = 300, ROW = 30, LANE = 14, PAD = 7, DOT = 10, DATE = 74, AUTHOR = 144, HASH = 80, DIFF_ROW = 24, WIDE = 600;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const pad2 = (n) => String(n).padStart(2, "0");
const icon = (name) => (name.includes("/") ? name : `mods/omo-git/icons/${name}.svg`);
const laneColors = (t) => [t.ansi4, t.ansi2, t.ansi5, t.ansi3, t.ansi6, t.ansi1, t.ansi12, t.ansi10, t.ansi13, t.ansi11, t.ansi14, t.ansi9];
const isRefChange = (p) => /\/(HEAD|packed-refs)$|\/refs\//.test(p);
const inGitDir = (p) => p.includes("/.git/") || p.endsWith("/.git");

function ago(seconds) {
  const s = Date.now() / 1000 - seconds;
  if (s < 60) return "now";
  if (s < 3600) return `${Math.round(s / 60)}m`;
  if (s < 86400) return `${Math.round(s / 3600)}h`;
  if (s < 86400 * 30) return `${Math.round(s / 86400)}d`;
  const d = new Date(seconds * 1000);
  return d.getFullYear() === new Date().getFullYear() ? `${MONTHS[d.getMonth()]} ${d.getDate()}` : `${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}

function stamp(seconds) {
  const d = new Date(seconds * 1000);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

const slashed = (path) => path.replaceAll("\\", "/");
const tilde = (path, on) => (!on && path && slashed(path).startsWith(slashed(home())) ? "~" + path.slice(home().length) : path);
const brief = (c) => ({ hash: c.hash, subject: c.subject, parents: c.parents });
const count = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const sameFiles = (a, b) => a.length === b.length && a.every((f, i) => f.path === b[i].path && f.status === b[i].status);
const scopeOf = ({ all, remotes }) => `${all} ${remotes}`;
const SEEN = 24, DETAILS = 200;
const keep = (map, key, value, max) => { map.delete(key); map.set(key, value); if (map.size > max) map.delete(map.keys().next().value); };

const folderState = () => ({
  state: "loading", root: null, pre: [], on: null, cwd: null, error: null,
  base: [], commits: [], rows: [], lanes: 1, labels: new Map(), index: new Map(), hasMore: false, limit: PAGE, files: [], ctx: null,
  head: null, current: null, branches: [], remoteNames: [], signature: null, scope: null, moreAsked: null,
  selected: null, details: null, diff: null,
});

// One round of git calls for a repository; status names paths from the root. `pre` names the work tree
// for a core.bare checkout, as the rest of omo-git does.
async function readFolder(repo, { all, remotes, limit }) {
  const g = (args) => exec("git", [...repo.pre, ...READ, ...args], { cwd: repo.top, on: repo.on });
  const [log, head, current, branches, remoteNames, status] = await Promise.all([
    g(logArgs({ all, remotes, limit: limit + 1 })), g(["rev-parse", "--verify", "-q", "HEAD"]), g(["symbolic-ref", "-q", "--short", "HEAD"]),
    g(["for-each-ref", "--format=%(refname)", "refs/heads"]), g(["remote"]), g(STATUS)]);
  if (log.code !== 0 && head.code === 0) throw new Error(log.stderr.trim());
  const base = log.code === 0 ? parseLog(log.stdout) : [];
  return {
    root: repo.top, pre: repo.pre, on: repo.on, base: base.slice(0, limit), limit, hasMore: base.length > limit,
    head: head.code === 0 ? head.stdout.trim() : null, current: current.code === 0 ? current.stdout.trim() : null,
    branches: branches.stdout.split("\n").filter(Boolean).map((r) => r.replace(/^refs\/heads\//, "")),
    remoteNames: remoteNames.stdout.split("\n").filter(Boolean),
    files: status.code === 0 ? parseStatus(status.stdout) : [],
    signature: [log.stdout, head.stdout, current.stdout, branches.stdout, remoteNames.stdout].join("\0"), scope: scopeOf({ all, remotes }),
  };
}

export class Graph {
  constructor(host) { this.host = host; }

  init() {
    this.listId = `omo-git-graph-${Math.random().toString(36).slice(2)}`;
    this.diffId = `${this.listId}-diff`;
    this.scroll = VirtualListScrollHandle.new();
    this.all = true; this.remotes = true; this.wide = false; this.graphMax = 160; this.scale = null; this.width = 0; this.height = 0;
    this.watchToken = 0; this.seen = new Map(); this.commitDetails = new Map();
    this.reset();
  }

  close() { this.watchToken++; this.closeConfirm(); this.scroll?.release(); }

  key() { return JSON.stringify(location()); }

  reset() {
    Object.assign(this, folderState());
    this.watchToken++; this.watching = null; this.menu = null; this.pendingMenu = null; this.closeConfirm();
  }

  enter(context) {
    if (this.context && ["ready", "empty", "norepo"].includes(this.state)) {
      keep(this.seen, this.context, Object.fromEntries(Object.keys(folderState()).map((k) => [k, this[k]])), SEEN);
    }
    this.context = context; this.reset(); this.loading = null;
    const kept = this.seen.get(context);
    if (kept && (kept.state === "norepo" || kept.scope === scopeOf(this))) {
      Object.assign(this, kept);
      if (this.root && !this.commits.length) this.build();
    }
  }

  // A load belongs to its folder: a new folder starts at once, and a slower load for the old one drops its result.
  refresh(cx, full = true) {
    const { cwd, on } = location(), context = this.key();
    if (context !== this.context) { this.enter(context); full = true; }
    if (!cwd) { this.state = "nofolder"; return; }
    if (this.loading === context) { this.again = this.again === "full" || full ? "full" : "status"; return; }
    this.loading = context; this.again = null;
    const { all, remotes, limit } = this, stale = () => this.key() !== context;
    cx.spawn(async (cx) => {
      try {
        if (full || !this.root) {
          const repo = await resolveRepo(cwd, on);
          if (stale()) return;
          if (!repo) { this.reset(); Object.assign(this, { state: "norepo", cwd, on }); return; }
          const read = await readFolder({ ...repo, on }, { all, remotes, limit });
          if (stale()) return;
          if (!on) this.watch(read.root, read.pre, context, cx);
          const shown = this.state === "ready" || this.state === "empty";
          if (shown && read.signature === this.signature && read.scope === this.scope && sameFiles(read.files, this.files)) return;
          Object.assign(this, read, { cwd });
        } else {
          const status = await exec("git", [...this.pre, ...READ, ...STATUS], { cwd: this.root, on: this.on });
          if (stale()) return;
          const files = status.code === 0 ? parseStatus(status.stdout) : [];
          if (sameFiles(files, this.files)) return;
          this.files = files;
        }
        this.build();
        if (this.selected === UNCOMMITTED && this.details) this.loadDetails(this.commits[0], cx);
      } catch (e) {
        if (!stale()) { this.state = "error"; this.error = String(e?.message ?? e); }
      } finally {
        if (this.loading === context) {
          this.loading = null; cx.notify();
          if (this.again) this.refresh(cx, this.again === "full");
        }
      }
    });
  }

  build() {
    const commits = withUncommitted(this.base, this.files.length, this.head);
    const { rows, width } = layoutLanes(commits);
    this.commits = commits; this.rows = rows; this.lanes = width;
    this.labels = new Map(commits.map((c) => [c.hash, labelsOf(c, this.remotes)]));
    this.index = new Map(commits.map((c, i) => [c.hash, i]));
    this.ctx = { root: this.root, pre: this.pre, on: this.on, current: this.current, head: this.head, branches: this.branches, remotes: this.remoteNames };
    this.state = commits.length ? "ready" : "empty"; this.error = null;
    if (this.selected && !this.index.has(this.selected)) { this.selected = null; this.details = null; this.diff = null; }
  }

  // Ref moves reload the history; other edits only the uncommitted row, at most every 1.5 s.
  watch(root, pre, context, cx) {
    if (this.watching === root) return;
    this.watching = root;
    const token = this.watchToken;
    const loop = (dir, gitDir) => cx.spawn(async (cx) => {
      try {
        while (token === this.watchToken) {
          const paths = (await watchFolder(dir)).map((p) => p.replace(/\\/g, "/"));
          if (token !== this.watchToken) return;
          if (paths.some((p) => (gitDir || inGitDir(p)) && isRefChange(p))) this.refresh(cx, true);
          else if (paths.some((p) => !gitDir && !inGitDir(p))) this.statusSoon(cx);
        }
      } catch { if (token === this.watchToken) this.watching = null; }
    });
    loop(root, false);
    cx.spawn(async (cx) => {
      const common = (await exec("git", [...pre, ...READ, "rev-parse", "--git-common-dir"], { cwd: root })).stdout.trim();
      const dir = /^([a-zA-Z]:)?[\\/]/.test(common) ? common : `${root}/${common}`;
      if (token === this.watchToken && this.key() === context && !dir.startsWith(`${root}/`)) loop(dir, true);
    });
  }

  statusSoon(cx) {
    if (this.statusTimer) return;
    this.statusTimer = true;
    cx.timer.after(Math.max(0, 1500 - (Date.now() - (this.lastStatus ?? 0))), (cx) => {
      this.statusTimer = false; this.lastStatus = Date.now(); this.refresh(cx, false);
    });
  }

  loadMore(cx) { this.limit += PAGE; this.refresh(cx); cx.notify(); }
  setScope(all, cx) { if (this.all !== all) { this.all = all; this.limit = PAGE; this.refresh(cx); } cx.notify(); }
  setRemotes(cx) { this.remotes = !this.remotes; this.refresh(cx); cx.notify(); }

  fetch(cx) {
    if (this.fetching || !this.ctx) return;
    this.fetching = true;
    const ctx = this.ctx;
    cx.spawn(async (cx) => {
      await this.perform({ type: "fetch" }, {}, ctx);
      this.fetching = false; this.changed(cx);
    });
    cx.notify();
  }

  // Runs an action's git commands in order, stopping at the first failure.
  async perform(action, values, ctx, toast = true) {
    try {
      for (const args of commandsFor(action, values)) {
        const r = await exec("git", [...ctx.pre, ...args], { cwd: ctx.root, on: ctx.on });
        if (r.code !== 0) {
          const message = gitError(r);
          if (toast) notify({ title: `Couldn't ${action.type === "checkout" ? "check out" : "do that"}`, body: message, level: "error" });
          return { ok: false, message };
        }
      }
      notify({ title: doneText(action, values), level: "success", timeout: 3000 });
      return { ok: true };
    } catch (e) {
      const message = String(e?.message ?? e);
      if (toast) notify({ title: "Git didn't run", body: message, level: "error" });
      return { ok: false, message };
    }
  }

  changed(cx) { this.refresh(cx, true); this.host.changed(cx); cx.notify(); }

  graphWidth() { return Math.min(PAD * 2 + this.lanes * LANE, this.graphMax); }
  labelLimit() { return this.width ? this.width - 10 - DATE - LABEL.GAP - (this.wide ? AUTHOR + HASH + LABEL.GAP * 2 : 0) : Infinity; }
  unit() { return this.scale ?? settings().zoom ?? 1; }
  detailsHeight() { return Math.min(400, Math.max(220, Math.round((this.height || 600) * 0.45))); }

  // A left press, then on release the list names the row: together, a click on a label.
  clicked(key, cx) {
    const press = this.press; this.press = null;
    if (key === "more") return this.loadMore(cx);
    const commit = this.commits[this.index.get(key)];
    if (!commit) return;
    if (press?.count >= 2) {
      const hit = hitLabel(this.labels.get(key), press.x, this.graphWidth(), this.labelLimit());
      if (hit) this.checkout(hit.part, cx);
      return;
    }
    this.pick(commit, cx);
  }

  checkout(part, cx) {
    const ctx = this.ctx;
    const go = (name) => cx.spawn(async (cx) => { await this.perform({ type: "checkout", name }, {}, ctx); this.changed(cx); });
    if (part.kind === "branch" && part.name !== ctx.current) go(part.name);
    else if (part.kind === "remote") {
      const branch = part.name.slice(part.name.indexOf("/") + 1);
      if (ctx.branches.includes(branch)) { if (branch !== ctx.current) go(branch); }
      else this.ask({ type: "checkoutRemote", name: part.name, remote: part.name.slice(0, part.name.indexOf("/")), branch }, ctx, cx);
    }
  }

  // The row names what was pressed; the panel around the list, which hears the same press next, says where.
  contextMenu(key, e) {
    const commit = this.commits[this.index.get(key)];
    if (!commit || !this.ctx) return;
    if (e.bounds?.height) this.scale = e.bounds.height / ROW;
    const x = (e.local_position?.x ?? 0) / this.unit();
    const hit = commit.uncommitted ? null : hitLabel(this.labels.get(key), x, this.graphWidth(), this.labelLimit());
    const target = commit.uncommitted ? { kind: "uncommitted", commit: brief(commit) }
      : hit && hit.part.kind !== "head" ? { kind: hit.part.kind, name: hit.part.name, commit: brief(commit) }
      : { kind: "commit", commit: brief(commit) };
    this.pendingMenu = { target };
  }

  placeMenu(e, cx) {
    const pending = this.pendingMenu;
    this.pendingMenu = null;
    if (!pending) return;
    const u = this.unit();
    this.openMenu(pending.target, { x: (e.local_position?.x ?? 0) / u, y: (e.local_position?.y ?? 0) / u }, cx);
  }

  openMenu(target, at, cx) {
    const items = menuFor(target, this.ctx), h = menuHeight(items);
    const x = Math.max(0, Math.min(at.x, (this.width || 400) - MENU.WIDTH - 4));
    const y = Math.max(0, Math.min(at.y, (this.height || 400) - h - 4));
    this.menu = { items, target, x, y, at: -1, busy: null };
    cx.notify();
  }

  choose(i, cx) {
    const m = this.menu, it = m?.items[i];
    if (!it || it.separator || m.busy !== null) return;
    const a = it.action, ctx = this.ctx;
    if (a.type === "copy") {
      this.menu = null;
      cx.write_to_clipboard(a.text);
      notify({ title: "Copied", body: a.text, level: "success", timeout: 2000 });
    } else if (a.type === "showChanges") {
      this.menu = null;
      run("layout.select", { stack: "panel-body", child: "changes" });
      run("layout.show", { id: "panel" });
    } else if (!this.ask(a, ctx, cx)) {
      m.busy = i;
      cx.spawn(async (cx) => { await this.perform(a, {}, ctx); this.menu = null; this.changed(cx); });
    }
    cx.notify();
  }

  // Opens the inline confirm for an action; false when it has none and runs at once.
  ask(action, ctx, cx) {
    const spec = confirmFor(action, ctx);
    if (!spec) return false;
    this.menu = null;
    this.closeConfirm();
    const values = initialValues(spec);
    const inputs = (spec.inputs ?? []).map((field, i) => {
      const state = InputState.new({ value: field.value ?? "", placeholder: field.label });
      state.on("change", (_e, cx) => { if (this.confirm?.inputs[i]?.state === state) { values[field.id] = state.value(); this.confirm.error = null; cx.notify(); } });
      state.on("submit", (_e, cx) => this.runConfirm(cx));
      state.on("focus", (_e, cx) => { if (this.confirm) { this.confirm.typing = i; cx.notify(); } });
      state.on("blur", (_e, cx) => { if (this.confirm?.typing === i) { this.confirm.typing = -1; cx.notify(); } });
      return { field, state };
    });
    this.confirm = { action, spec, ctx, values, inputs, error: null, busy: false, typing: -1 };
    const first = inputs[0];
    if (first) {
      if (first.field.value) first.state.set_selected_range({ start: 0, end: first.field.value.length });
      first.state.focus();
    }
    cx.notify();
    return true;
  }

  closeConfirm() {
    for (const { state } of this.confirm?.inputs ?? []) state.release();
    this.confirm = null;
  }

  runConfirm(cx) {
    const c = this.confirm;
    if (!c || c.busy) return;
    const problem = validate(c.spec, c.values);
    if (problem) { c.error = problem; cx.notify(); return; }
    c.busy = true; c.error = null;
    cx.spawn(async (cx) => {
      const result = await this.perform(c.action, c.values, c.ctx, false);
      if (this.confirm !== c) return;
      c.busy = false;
      if (result.ok) this.closeConfirm(); else c.error = result.message;
      this.changed(cx);
    });
    cx.notify();
  }

  confirmDanger() {
    const c = this.confirm, choice = c?.spec.choice;
    return Boolean(c?.spec.danger || choice?.options.find((o) => o.value === c.values[choice.id])?.danger);
  }

  pick(commit, cx) {
    if (this.selected === commit.hash) { this.selected = null; this.details = null; this.diff = null; cx.notify(); return; }
    this.select(commit, cx);
  }

  select(commit, cx) {
    this.selected = commit.hash; this.details = null; this.diff = null;
    this.loadDetails(commit, cx);
    this.host.focus();
    cx.notify();
  }

  loadDetails(commit, cx) {
    const hash = commit.hash, git = (args) => exec("git", [...this.pre, ...READ, ...args], { cwd: this.root, on: this.on });
    const key = `${this.on}\0${this.root}\0${hash}`, known = !commit.uncommitted && this.commitDetails.get(key);
    if (known) { this.details = known; return; }
    cx.spawn(async (cx) => {
      try {
        let details;
        if (commit.uncommitted) {
          const numstat = this.head ? await git(["diff", "--no-renames", "--no-ext-diff", "--numstat", "HEAD"]) : { stdout: "" };
          const stats = joinFiles(this.files.map((f) => `${f.status}\t${f.path}`).join("\n"), numstat.stdout);
          details = { files: stats.map((f, i) => ({ ...f, untracked: this.files[i]?.untracked })).slice(0, 500), more: Math.max(0, stats.length - 500) };
        } else {
          const args = fileArgs(commit);
          const [body, status, numstat] = await Promise.all([git(["show", "-s", "--format=%an%x1f%ae%x1f%cn%x1f%ct%x1f%B", hash]), git(args.status), git(args.numstat)]);
          if (body.code !== 0) throw new Error(body.stderr.trim());
          const [author, email, committer, committed, message] = body.stdout.split("\x1f");
          const files = joinFiles(status.stdout, numstat.stdout);
          details = { author, email, committer, committed: Number(committed), message: (message ?? "").trim(), files: files.slice(0, 500), more: Math.max(0, files.length - 500) };
          keep(this.commitDetails, key, details, DETAILS);
        }
        if (this.selected === hash) this.details = details;
      } catch (e) { if (this.selected === hash) this.details = { error: String(e?.message ?? e) }; }
      cx.notify();
    });
  }

  openDiff(commit, file, cx) {
    this.diff = { path: file.path, rows: null, width: 300 };
    const hash = commit.hash;
    cx.spawn(async (cx) => {
      let rows;
      try {
        if (commit.uncommitted && file.untracked) {
          const text = await readTextFile(`${this.root}/${file.path}`, { on: this.on }).catch(() => null);
          rows = text === null || text.includes("\0") ? [{ kind: "", text: "Binary or unreadable file" }]
            : diffRows(`@@ -0,0 +1 @@\n${text.slice(0, 400000).split("\n").slice(0, 3000).map((l) => `+${l}`).join("\n")}`);
        } else {
          const r = await exec("git", [...this.pre, ...READ, ...diffArgs(commit, file.path)], { cwd: this.root, on: this.on });
          if (r.code !== 0) throw new Error(r.stderr.trim());
          rows = diffRows(r.stdout) ?? [{ kind: "", text: file.binary ? "Binary file changed" : "No text changes" }];
        }
      } catch (e) { rows = [{ kind: "", text: `Can't show this diff: ${e?.message ?? e}` }]; }
      if (this.selected === hash && this.diff?.path === file.path) {
        this.diff = { path: file.path, rows, width: Math.max(300, ...rows.map((r) => r.text.length * LABEL.CHAR + 80)) };
      }
      cx.notify();
    });
    cx.notify();
  }

  // Keys and `omo-git.<command>`s: escape, up, down, enter, menu. True when the graph took it.
  command(name, cx) {
    if (name === "escape") {
      if (this.menu) this.menu = null;
      else if (this.confirm) this.closeConfirm();
      else if (this.diff) this.diff = null;
      else if (this.selected) { this.selected = null; this.details = null; }
      else return false;
      cx.notify();
      return true;
    }
    if (name === "down" || name === "up") {
      const step = name === "down" ? 1 : -1;
      if (this.menu) {
        const n = this.menu.items.length;
        for (let k = 1; k <= n; k++) {
          const i = (this.menu.at + step * k + n * 2) % n;
          if (!this.menu.items[i].separator) { this.menu.at = i; break; }
        }
        cx.notify();
        return true;
      }
      if (this.confirm || this.state !== "ready") return false;
      const i = this.selected ? this.index.get(this.selected) : -1;
      const next = Math.max(0, Math.min(this.commits.length - 1, i + step));
      if (next !== i) { this.select(this.commits[next], cx); this.scroll.scroll_to_item(next); }
      return true;
    }
    if (name === "enter") {
      if (this.menu) { this.choose(this.menu.at, cx); return true; }
      if (this.confirm) { this.runConfirm(cx); return true; }
      const commit = this.commits[this.index.get(this.selected)];
      if (commit && this.details?.files?.length && !this.diff) { this.openDiff(commit, this.details.files[0], cx); return true; }
      return false;
    }
    if (name === "menu") {
      const commit = this.commits[this.index.get(this.selected)];
      if (!commit || !this.ctx || this.confirm) return false;
      this.openMenu(commit.uncommitted ? { kind: "uncommitted", commit: brief(commit) } : { kind: "commit", commit: brief(commit) }, { x: this.graphWidth() + 8, y: 72 }, cx);
      return true;
    }
    return false;
  }

  graphCell(row, commit, colors, t, width) {
    const x = (lane) => PAD + lane * LANE + LANE / 2, y = (v) => v * ROW, paths = new Map();
    for (const [a, ya, b, yb, c, dashed] of row.segments) {
      const color = dashed ? t.dim : colors[c % colors.length], key = `${color}${dashed ? "-" : ""}`;
      let p = paths.get(key)?.p ?? (dashed ? PathBuilder.stroke(1.8).dash_array([3, 3]) : PathBuilder.stroke(1.8));
      p = p.move_to(x(a), y(ya));
      if (a === b) p = p.line_to(x(b), y(yb));
      else { const mid = (y(ya) + y(yb)) / 2; p = p.cubic_bezier_to(x(b), y(yb), x(a), mid, x(b), mid); }
      paths.set(key, { p, color });
    }
    const color = commit.uncommitted ? t.dim : colors[row.lane % colors.length];
    const dot = div().absolute().left(x(row.lane) - DOT / 2).top(ROW / 2 - DOT / 2).size(DOT).rounded(DOT / 2);
    return div().relative().flex_none().w(width).h(ROW).overflow_hidden()
      .children([...paths.values()].map(({ p, color }) => window.paint_path(p.build(), color).absolute().top(0).left(0).size_full()))
      .child(commit.head || commit.uncommitted ? dot.bg(t.background).border(2).border_color(color) : dot.bg(color));
  }

  label(label, color, t, mono) {
    const current = label.kind === "branch" && label.head;
    const edge = label.kind === "tag" ? t.ansi3 : label.kind === "head" ? t.accent : color;
    return h_flex().flex_none().w(label.width).h(LABEL.HEIGHT).rounded(5).border_1().border_color(edge).overflow_hidden()
      .when(current, (e) => e.bg(color)).when(label.kind === "head", (e) => e.bg(t.accent))
      .children(label.parts.map((part, i) => {
        const fg = current || part.kind === "head" ? t.background : part.kind === "tag" ? t.ansi3 : i > 0 ? t.muted : t.foreground;
        const glyph = part.kind === "branch" ? (part.head ? "check" : "branch") : part.kind === "tag" ? "tag" : "cloud";
        return h_flex().w(part.width).h_full().flex_none().px(LABEL.PAD).gap(4).items_center().overflow_hidden()
          .when(i > 0, (e) => e.border_l(1).border_color(edge).bg(current ? t.background + "33" : edge + "1f"))
          .when(Boolean(part.icon), (e) => e.child(svg(icon(glyph)).size(12).flex_none().text_color(fg)))
          .child(div().font_family(mono).text_size(LABEL.FONT).when(current, (e) => e.font_semibold()).text_color(fg).child(part.text));
      }));
  }

  row(i, t, colors, mono, width) {
    const commit = this.commits[i], row = this.rows[i], color = colors[row.lane % colors.length];
    const fg = commit.uncommitted ? t.muted : commit.parents.length > 1 ? t.dim : t.foreground;
    return h_flex().id(`c-${commit.hash}`).w_full().h(ROW).flex_none().pr(10).gap(LABEL.GAP).items_center().overflow_hidden()
      .when(commit.head, (e) => e.bg(color + "14")).when(this.selected === commit.hash, (e) => e.bg(t.selected)).hover((s) => s.bg(t.hover))
      .child(this.graphCell(row, commit, colors, t, width))
      .child(h_flex().flex_1().min_w(0).h_full().gap(LABEL.GAP).items_center().overflow_hidden()
        .children(this.labels.get(commit.hash).map((l) => this.label(l, color, t, mono)))
        .child(div().flex_1().min_w(0).truncate().text_color(fg).when(commit.head, (e) => e.font_semibold()).child(commit.subject)))
      .child(div().w(DATE).flex_none().text_right().truncate().text_size(13.2).text_color(t.dim).child(commit.uncommitted ? "*" : ago(commit.time)))
      .when(this.wide, (e) => e
        .child(div().w(AUTHOR).flex_none().truncate().text_size(13.8).text_color(t.muted).child(commit.uncommitted ? "*" : commit.author))
        .child(div().w(HASH).flex_none().font_family(mono).text_size(13.2).text_color(t.dim).child(commit.uncommitted ? "*" : commit.hash.slice(0, 8))));
  }

  button(id, glyph, text, action, t, tip) {
    return h_flex().id(id).h(29).px(8).gap(6).flex_none().items_center().rounded(6).border_1().border_color(t.border).text_size(13.8).cursor_pointer()
      .text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click(action).when(Boolean(tip), (e) => e.tooltip(tip))
      .child(svg(icon(glyph)).size(14).flex_none()).when(Boolean(text), (e) => e.child(text));
  }

  toolbar(t) {
    const segment = (id, text, on, action) => div().id(id).px(10).h_full().flex().items_center().text_size(13.8).cursor_pointer()
      .bg(on ? t.raised : t.background).text_color(on ? t.foreground : t.dim).hover((s) => s.text_color(t.foreground)).on_click(action).child(text);
    return h_flex().h(42).flex_none().px(14).gap(8).items_center().border_b(1).border_color(t.border)
      .child(h_flex().h(29).flex_none().rounded(6).border_1().border_color(t.border).overflow_hidden()
        .child(segment("graph-all", "All branches", this.all, (_e, cx) => this.setScope(true, cx)))
        .child(segment("graph-current", "Current", !this.all, (_e, cx) => this.setScope(false, cx))))
      .child(h_flex().id("graph-remotes").h(29).px(6).gap(6).flex_none().items_center().rounded(6).cursor_pointer().text_size(13.8).text_color(t.muted)
        .hover((s) => s.bg(t.hover).text_color(t.foreground)).on_click((_e, cx) => this.setRemotes(cx))
        .child(div().size(15).flex_none().rounded(4).border_1().border_color(this.remotes ? t.accent : t.input).when(this.remotes, (e) => e.bg(t.accent)).flex().items_center().justify_center()
          .when(this.remotes, (e) => e.child(svg(icon("check")).size(11).text_color(t.accent_foreground))))
        .child("Remotes"))
      .child(div().flex_1())
      .when(this.remoteNames.length > 0, (e) => e.child(this.button("graph-fetch", "fetch", this.fetching ? "Fetching…" : "Fetch", (_e, cx) => this.fetch(cx), t, "git fetch --all")));
  }

  columns(t, width) {
    const head = (text, w) => div().when(w !== undefined, (e) => e.w(w).flex_none()).truncate().child(text);
    return h_flex().h(28).flex_none().pr(10).gap(LABEL.GAP).items_center().border_b(1).border_color(t.border).text_size(12.6).font_medium().text_color(t.dim)
      .child(head("GRAPH", width).pl(PAD)).child(div().flex_1().min_w(0).child("DESCRIPTION"))
      .child(head("DATE", DATE).text_right())
      .when(this.wide, (e) => e.child(head("AUTHOR", AUTHOR)).child(head("COMMIT", HASH)));
  }

  list(t, mono) {
    const colors = laneColors(t), width = this.graphWidth(), count = this.commits.length + (this.hasMore ? 1 : 0);
    return div().flex_1().min_h(0).relative()
      .on_mouse_down("left", (e) => { this.press = { x: (e.local_position?.x ?? 0) / this.unit(), count: e.click_count }; })
      .child(v_virtual_list(this.listId, count, ROW, (i) => this.commits[i]?.hash ?? "more",
        (range, cx) => {
          if (range.end > this.commits.length && this.hasMore && !this.loading && this.moreAsked !== this.limit) {
            this.moreAsked = this.limit;
            cx.spawn(async (cx) => this.loadMore(cx));
          }
          return Array.from({ length: range.end - range.start }, (_x, k) => range.start + k).map((i) => i < this.commits.length
            ? this.row(i, t, colors, mono, width)
            : div().id("graph-more").h(ROW).flex_none().px(14).flex().items_center().text_color(t.accent).hover((s) => s.bg(t.hover))
              .child(this.loading ? "Loading more commits…" : `Load ${PAGE} more commits`));
        })
        .track_scroll(this.scroll)
        .on_item_click((key, cx) => this.clicked(key, cx))
        .on_item_secondary_click((key, e) => this.contextMenu(key, e))
        .size_full())
      .child(Scrollbar.vertical(this.listId).viewport_from_layout().absolute().inset_0());
  }

  detailsPane(t, mono) {
    const commit = this.commits[this.index.get(this.selected)], d = this.details;
    if (!commit) return div();
    const top = h_flex().h(38).flex_none().px(12).gap(6).items_center().border_b(1).border_color(t.border).text_size(13.8);
    const close = div().id("graph-details-close").px(7).py(2).rounded(5).text_color(t.dim).cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_click((_e, cx) => { this.selected = null; this.details = null; this.diff = null; cx.notify(); }).child("×");
    const pane = (bar, content) => v_flex().flex_none().h(this.detailsHeight()).border_t(1).border_color(t.border).child(bar).child(content);
    if (this.diff) {
      const rows = this.diff.rows;
      return pane(top.child(div().id("graph-diff-back").px(7).py(2).rounded(5).text_color(t.muted).cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground))
          .on_click((_e, cx) => { this.diff = null; cx.notify(); }).child("← Files"))
          .child(div().flex_1().min_w(0).truncate().font_family(mono).text_size(13.2).text_color(t.foreground).child(this.diff.path)).child(close),
        div().flex_1().min_h(0).relative().font_family(mono).text_size(13.2)
          .when(!rows, (e) => e.child(div().p(12).text_color(t.dim).child("Loading diff…")))
          .when(Boolean(rows), (e) => e.child(div().id(`${this.diffId}-x`).size_full().overflow_x_scrollbar()
              .child(div().w_full().min_w(this.diff.width).h_full().child(v_virtual_list(this.diffId, rows.length, DIFF_ROW, (i) => String(i),
                (range) => rows.slice(range.start, range.end).map((r) => this.diffRow(r, t))).size_full())))
            .child(Scrollbar.vertical(this.diffId).viewport_from_layout().absolute().inset_0())));
    }
    const title = commit.uncommitted ? "Uncommitted changes" : `Commit ${commit.hash.slice(0, 8)}`;
    const bar = top.child(div().flex_1().text_color(t.muted).child(title))
      .when(Boolean(commit.uncommitted), (e) => e.child(div().id("graph-open-changes").px(7).py(2).rounded(5).text_color(t.accent).cursor_pointer().hover((s) => s.bg(t.hover))
        .on_click(() => { run("layout.select", { stack: "panel-body", child: "changes" }); run("layout.show", { id: "panel" }); }).child("Open Changes")))
      .child(close);
    const body = v_flex().id("graph-details").flex_1().min_h(0).overflow_y_scrollbar().px(14).py(10).gap(4);
    if (d?.error) return pane(bar, body.child(div().text_color(t.ansi1).child(d.error)));
    const meta = (k, v, color) => h_flex().gap(8).text_size(13.8).child(div().w(80).flex_none().text_color(t.dim).child(k)).child(div().min_w(0).truncate().text_color(color ?? t.muted).child(v));
    const head = commit.uncommitted ? body : body
      .child(div().font_semibold().child(commit.subject))
      .child(meta("Commit", commit.hash, t.accent).font_family(mono))
      .child(meta("Parents", commit.parents.map((p) => p.slice(0, 8)).join(", ") || "none"))
      .child(meta("Author", `${commit.author} <${commit.email}>`))
      .child(meta("Date", `${stamp(commit.time)} · ${ago(commit.time)}`));
    if (!d) return pane(bar, head.child(div().pt(8).text_size(13.8).text_color(t.dim).child(commit.uncommitted ? "Loading…" : "Loading files…")));
    const add = d.files.reduce((n, f) => n + f.add, 0), del = d.files.reduce((n, f) => n + f.del, 0);
    const lines = commit.uncommitted ? "" : d.message.split("\n").slice(1).join("\n").trim();
    return pane(bar, head
      .when(Boolean(d.committer && d.committer !== d.author), (el) => el.child(meta("Committer", d.committer)))
      .when(Boolean(lines), (el) => el.child(v_flex().pt(6).children(lines.split("\n").map((line) => div().text_size(14.4).text_color(t.muted).child(line || " ")))))
      .child(h_flex().pt(8).pb(2).gap(8).items_center().text_size(13.8)
        .child(div().text_color(t.muted).child(count(d.files.length + d.more, "file")))
        .when(add > 0 || del > 0, (e) => e.child(div().text_color(t.ansi2).child(`+${add}`)).child(div().text_color(t.ansi1).child(`−${del}`))))
      .children(d.files.map((f, i) => {
        const parts = f.path.split("/"), name = parts.pop();
        const sc = f.status === "A" ? t.ansi2 : f.status === "D" || f.status === "U" ? t.ansi1 : t.blocked;
        return h_flex().id(`gf-${i}`).h(30).flex_none().px(6).gap(8).items_center().rounded(6).cursor_pointer().hover((s) => s.bg(t.hover))
          .on_click((_e, cx) => this.openDiff(commit, f, cx))
          .child(div().w(14).flex_none().text_size(13.2).text_color(sc).child(f.status))
          .child(h_flex().flex_1().min_w(0).child(div().text_color(t.dim).truncate().child(parts.length ? parts.join("/") + "/" : "")).child(div().min_w(0).truncate().child(name)))
          .when(f.add > 0, (e) => e.child(div().text_size(13.2).text_color(t.ansi2).child(`+${f.add}`)))
          .when(f.del > 0, (e) => e.child(div().text_size(13.2).text_color(t.ansi1).child(`−${f.del}`)));
      }))
      .when(d.more > 0, (e) => e.child(div().text_size(13.2).text_color(t.dim).child(`and ${d.more} more`))));
  }

  diffRow({ kind, number, text }, t) {
    if (kind === "@") return div().w_full().px(12).h(DIFF_ROW).flex_none().truncate().bg(t.raised).text_color(t.dim).child(text);
    return h_flex().w_full().h(DIFF_ROW).flex_none().gap(10).when(kind === "+", (e) => e.bg(t.ansi2 + "18")).when(kind === "-", (e) => e.bg(t.ansi1 + "18"))
      .child(div().w(40).flex_none().text_right().text_color(t.dim).child(number === undefined ? "" : String(number)))
      .child(div().flex_1().min_w(0).truncate().child(text));
  }

  confirmPane(t) {
    const c = this.confirm, s = c.spec, danger = this.confirmDanger();
    const label = (text) => div().pt(10).pb(6).text_size(12.6).font_medium().text_color(t.dim).child(text);
    const button = (id, text, primary, action) => h_flex().id(id).h(34).px(14).items_center().rounded(8).border_1()
      .border_color(primary ? (danger ? t.ansi1 : t.solid) : t.input).bg(primary ? (danger ? t.ansi1 : t.solid) : t.raised)
      .text_color(primary ? (danger ? t.background : t.solid_foreground) : t.foreground).text_size(14.4).font_medium().cursor_pointer()
      .hover((st) => st.opacity(0.88)).on_click(action).child(text);
    return v_flex().id("graph-confirm").flex_none().max_h(this.detailsHeight() + 80).overflow_hidden().border_t(1).border_color(t.border).bg(t.surface).px(14).py(12)
        .child(h_flex().items_center().gap(8)
          .child(svg(icon(danger ? "reset" : "check")).size(16).flex_none().text_color(danger ? t.ansi1 : t.accent))
          .child(div().flex_1().min_w(0).truncate().text_size(15.6).font_semibold().child(s.title))
          .child(div().text_size(12.6).text_color(t.dim).child("Esc cancels")))
        .when(Boolean(s.detail), (el) => el.child(div().pt(6).text_size(14.4).text_color(t.muted).child(s.detail)))
        .children(c.inputs.map(({ field, state }, i) => v_flex()
          .child(label(field.label))
          .child(div().id(`gc-input-${field.id}`).h(36).px(10).flex().items_center().rounded(8).border_1().border_color(c.typing === i ? t.accent : t.input).bg(t.background).cursor_text()
            .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
            .child(Input.new(state).h_full().w_full().text_size(14.4).text_color(t.foreground)))))
        .when(Boolean(s.choice), (el) => el.child(label(s.choice.label)).children(s.choice.options.map((o) => {
          const on = c.values[s.choice.id] === o.value;
          return h_flex().id(`gc-choice-${o.value}`).h(38).mb(4).px(10).gap(10).items_center().rounded(8).border_1().cursor_pointer()
            .border_color(on ? (o.danger ? t.ansi1 : t.accent) : t.border).when(on, (e) => e.bg(t.selected)).hover((st) => st.bg(t.hover))
            .on_click((_e, cx) => { c.values[s.choice.id] = o.value; c.error = null; cx.notify(); })
            .child(div().size(15).flex_none().rounded(8).border_1().border_color(on ? (o.danger ? t.ansi1 : t.accent) : t.input).flex().items_center().justify_center()
              .when(on, (e) => e.child(div().size(7).rounded(4).bg(o.danger ? t.ansi1 : t.accent))))
            .child(div().font_medium().child(o.label))
            .when(Boolean(o.detail), (e) => e.child(div().text_size(13.2).text_color(o.danger ? t.ansi1 : t.dim).child(o.detail)));
        })))
        .children((s.checks ?? []).map((k) => {
          const on = Boolean(c.values[k.id]);
          return h_flex().id(`gc-check-${k.id}`).pt(10).gap(9).items_center().cursor_pointer()
            .on_click((_e, cx) => { c.values[k.id] = !on; cx.notify(); })
            .child(div().size(16).flex_none().rounded(4).border_1().border_color(on ? t.accent : t.input).when(on, (e) => e.bg(t.accent)).flex().items_center().justify_center()
              .when(on, (e) => e.child(svg(icon("check")).size(12).text_color(t.accent_foreground))))
            .child(div().text_size(14.4).child(k.label));
        }))
        .when(Boolean(c.error), (el) => el.child(div().pt(10).text_size(13.8).text_color(t.ansi1).child(c.error)))
        .child(h_flex().pt(14).gap(8).justify_end()
          .child(button("gc-cancel", "Cancel", false, (_e, cx) => { this.closeConfirm(); cx.notify(); }))
          .child(button("gc-ok", c.busy ? "Working…" : s.confirm, true, (_e, cx) => this.runConfirm(cx))));
  }

  menuPane(t) {
    const m = this.menu;
    const danger = (it) => it.action.type.startsWith("delete") || it.action.type === "reset" || it.action.type === "resetUncommitted";
    return v_flex().id("graph-menu").absolute().left(m.x).top(m.y).w(MENU.WIDTH).p(MENU.PAD).rounded(10).bg(t.popover).border_1().border_color(t.border).shadow_lg().text_size(14.4)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_mouse_down("right", (_e, cx) => cx.stop_propagation())
      .children(m.items.map((it, i) => it.separator
        ? div().mx(7).my(4).h(1).flex_none().bg(t.border)
        : h_flex().id(`gm-${i}`).h(MENU.ROW).flex_none().px(9).gap(9).rounded(7).items_center().cursor_pointer()
          .text_color(danger(it) ? t.ansi1 : t.foreground)
          .when(i === m.at || m.busy === i, (el) => el.bg(t.selected)).hover((s) => s.bg(t.hover))
          .on_click((_e, cx) => this.choose(i, cx))
          .child(svg(icon(it.icon)).size(16).flex_none().text_color(danger(it) ? t.ansi1 : t.muted))
          .child(div().flex_1().min_w(0).truncate().child(m.busy === i ? "Working…" : it.label))));
  }

  empty(t) {
    const s = this.state, where = tilde(this.cwd, this.on);
    const [glyph, title, body] = s === "nofolder" ? ["folder", "No folder", "Focus a terminal to see the history of the repository it's in."]
      : s === "norepo" ? ["folder", "Not a git repository", `${where ?? "This folder"} isn't inside a git repository. Focus a terminal in a repository to see its history.`]
      : s === "empty" ? ["commit", "No commits yet", "Make the first commit and it shows up here."]
      : s === "error" ? ["graph", "Can't read the history", this.error]
      : ["graph", "Loading history…", ""];
    return v_flex().flex_1().min_h(0).items_center().justify_center().gap(10).px(28).pb(40)
      .child(div().size(54).rounded(14).bg(t.raised).border_1().border_color(t.border).flex().items_center().justify_center()
        .child(svg(icon(glyph)).size(26).text_color(s === "error" ? t.ansi1 : t.muted)))
      .child(div().text_size(16.8).font_semibold().text_color(t.foreground).child(title))
      .when(Boolean(body), (e) => e.child(div().max_w(320).text_center().text_size(14.4).text_color(t.muted).child(body)));
  }

  render(cx, t, mono) {
    if (this.key() !== this.context) this.refresh(cx);
    const ready = this.state === "ready", width = this.graphWidth();
    return div().id("graph").flex_1().min_h(0).relative().overflow_hidden().text_size(15)
      .on_size_change((size, cx) => {
        const u = this.unit(), w = size.width / u, wide = w >= WIDE, graphMax = Math.max(70, Math.round(w * 0.4));
        this.width = w; this.height = size.height / u;
        if (wide !== this.wide || graphMax !== this.graphMax) { this.wide = wide; this.graphMax = graphMax; cx.notify(); }
      })
      .on_mouse_down("right", (e, cx) => this.placeMenu(e, cx))
      .child(v_flex().size_full().min_h(0)
        .when(ready, (e) => e.child(this.toolbar(t)).child(this.columns(t, width)).child(this.list(t, mono))
          .when(Boolean(this.confirm), (el) => el.child(this.confirmPane(t)))
          .when(!this.confirm && Boolean(this.selected), (el) => el.child(this.detailsPane(t, mono))))
        .when(!ready, (e) => e.child(this.empty(t))))
      .when(Boolean(this.menu), (e) => e
        .child(div().id("graph-menu-catch").absolute().inset_0()
          .on_mouse_down("left", (_e, cx) => { this.menu = null; cx.stop_propagation(); cx.notify(); })
          .on_mouse_down("right", (_e, cx) => { this.menu = null; cx.stop_propagation(); cx.notify(); }))
        .child(this.menuPane(t)));
  }
}
