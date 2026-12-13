import { View, div } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, Scrollbar, v_virtual_list, TextView } from "gpui-base";
import { spaces, panes, focused, exec, readTextFile, watchFolder, theme, settings, window } from "herdr";

// Polling stops while macOS hides the window (another Space, minimized, covered); the next tick after it shows again catches up.
const windowHidden = () => window()?.visible === false;

function focusedLocation() {
  const space = spaces().find((s) => s.active), f = focused();
  const pane = f?.pane ? panes().find(p => p.pane === f.pane) : null;
  const on = f?.pane === null ? (f.terminal?.includes("/") ? f.terminal.split("/")[0] : null) : space?.machine ?? null;
  return { cwd: pane?.cwd || f?.cwd || space?.folder, on };
}
// A worktree picked in the panel replaces the focused folder until the focus moves elsewhere.
let picked = null;
function location() {
  const base = focusedLocation(), from = JSON.stringify(base);
  if (picked && picked.from !== from) picked = null;
  return picked ? { cwd: picked.cwd, on: picked.on } : base;
}

const PR_FIELDS = "number,title,state,isDraft,url,body,headRefName,baseRefName,reviewDecision,statusCheckRollup,additions,deletions,changedFiles,comments";
function checks(rollup) {
  const runs = (rollup ?? []).map((c) => c.conclusion || c.state || c.status || "");
  const failed = runs.filter((s) => /FAIL|ERROR|CANCEL|TIMED/i.test(s)).length, pending = runs.filter((s) => /PENDING|QUEUED|IN_PROGRESS|EXPECTED/i.test(s)).length;
  if (!runs.length) return { text: "no checks", tone: "dim" };
  return failed ? { text: `${failed}/${runs.length} checks failing`, tone: "ansi1" } : pending ? { text: `${pending}/${runs.length} checks running`, tone: "blocked" } : { text: `${runs.length} checks passing`, tone: "ansi2" };
}
function prMarkdown(p) {
  const lines = [`### #${p.number} ${p.title}`, `\`${p.headRefName}\` → \`${p.baseRefName}\` · +${p.additions} −${p.deletions} in ${p.changedFiles} files`, "", p.body?.trim() || "_No description._"];
  for (const c of p.comments ?? []) lines.push("", "---", "", `**${c.author?.login ?? "?"}**`, "", c.body?.trim() || "");
  return lines.join("\n");
}
const key = () => JSON.stringify(location());
/** @param {string} path */
const gitPath = (path) => /^(?:[a-z]:[\\/]|\\\\|\/\/)/i.test(path) ? path.replaceAll("\\", "/").replace(/^\/\/\?\/UNC\//i, "//").replace(/^\/\/\?\/(?=[a-z]:\/)/i, "") : path;
/** @param {string} path */
function pathKey(path) {
  const value = gitPath(path).replace(/\/$/, "");
  return /^(?:[a-z]:|\/\/)/i.test(value) ? value.toLowerCase() : value;
}

// The repository holding cwd. A checkout whose config says core.bare=true still has its files beside .git, so git
// is pointed at that work tree. exec rejects when git cannot start (a folder this machine does not have).
async function gitRoot(cwd, on) {
  try {
    const top = await exec("git", ["rev-parse", "--show-toplevel"], { cwd, on });
    if (top.code === 0) return { root: gitPath(top.stdout.trim()), pre: [] };
    const dir = await exec("git", ["rev-parse", "--absolute-git-dir"], { cwd, on });
    const bare = await exec("git", ["config", "--get", "core.bare"], { cwd, on });
    const gitDir = gitPath(dir.stdout.trim());
    if (dir.code === 0 && bare.stdout.trim() === "true" && gitDir.endsWith("/.git")) {
      const root = /^(?:[a-z]:)?\/\.git$/i.test(gitDir) ? gitDir.slice(0, -4) : gitDir.slice(0, -5);
      return { root, pre: ["--work-tree", root] };
    }
    return { error: "Not a git repository" };
  } catch {
    return { error: `Folder not found${on ? ` on ${on}` : " on this computer"}: ${cwd}` };
  }
}
const countLines = (text) => text ? text.split("\n").length - Number(text.endsWith("\n")) : 0;

// Numbers each diff line once, so a frame only draws the rows on screen.
function diffRows(lines) {
  let old = 0, next = 0;
  return lines.map((line) => {
    const match = /^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(line);
    if (match) { old = +match[1]; next = +match[2]; return { kind: "@", text: line }; }
    const kind = line[0];
    if (kind === "-") return { kind, number: old++, text: line.slice(1) || " " };
    if (kind === "+") return { kind, number: next++, text: line.slice(1) || " " };
    if (kind === " ") { old++; return { kind, number: next++, text: line.slice(1) || " " }; }
    return { kind: "", text: line };
  });
}

export default class Changes extends View {
  init(_props, cx) {
    this.files = []; this.rows = []; this.diffWidth = 0; this.message = ""; this.handle = cx.focus_handle();
    this.input = InputState.new({ placeholder: "Commit message" });
    this.input.on("change", (_e, cx) => {
      const hadMessage = Boolean(this.message.trim());
      this.message = this.input.value();
      if (hadMessage !== Boolean(this.message.trim())) cx.notify();
    });
    this.input.on("submit", (_e, cx) => this.commit(cx));
    this.input.on("focus", (_e, cx) => { this.typing = true; cx.notify(); });
    this.input.on("blur", (_e, cx) => { this.typing = false; cx.notify(); });
    this.refresh(cx);
    cx.timer.every(10000, (cx) => windowHidden() || this.refresh(cx));
  }

  watch(root, cx) {
    if (this.on || this.watched === root) return;
    this.watched = root;
    cx.spawn(async (cx) => {
      try {
        while (this.watched === root) {
          await watchFolder(root);
          if (this.watched === root) this.refresh(cx);
        }
      } catch { this.watched = null; }
    });
  }

  refresh(cx) {
    if (this.loading || this.busy) return;
    const { cwd, on } = location(), context = key();
    if (context !== this.context) {
      this.context = context; this.root = null; this.files = []; this.open = null;
      this.setLines([]); this.message = ""; this.input.set_value(""); this.error = null; this.note = null; this.watched = null; this.closed = false; this.limited = false;
      this.worktrees = []; this.pr = null; this.createUrl = null; this.showPr = false; this.pre = [];
    }
    if (!cwd) return;
    this.loading = true;
    cx.spawn(async (cx) => {
      try {
        const located = await gitRoot(cwd, on);
        if (key() !== context) return;
        if (located.error) { this.root = null; this.files = []; this.setLines([]); this.open = null; this.error = located.error; return; }
        const { root, pre } = located, git = (args) => exec("git", [...pre, ...args], { cwd: root, on });
        const status = await git(["status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=all"]);
        if (status.code !== 0) throw new Error(status.stderr);
        const head = await git(["rev-parse", "--verify", "HEAD"]);
        const stats = {};
        const results = head.code === 0 ? [await git(["diff", "HEAD", "--numstat", "-z", "--no-renames"])] : [await git(["diff", "--cached", "--numstat", "-z", "--no-renames"]), await git(["diff", "--numstat", "-z", "--no-renames"])];
        for (const result of results) {
          if (result.code !== 0) throw new Error(result.stderr);
          for (const entry of result.stdout.split("\0")) {
            const [a, d, ...parts] = entry.split("\t");
            if (!parts.length) continue;
            const path = parts.join("\t"), old = stats[path] ?? { add: 0, del: 0 };
            stats[path] = { add: old.add + (Number(a) || 0), del: old.del + (Number(d) || 0), binary: a === "-" };
          }
        }
        const files = [];
        const entries = status.stdout.split("\0").filter(Boolean);
        for (const entry of entries.slice(0, 1000)) {
          const xy = entry.slice(0, 2), path = entry.slice(3), fresh = xy === "??";
          const conflict = xy.includes("U") || xy === "AA" || xy === "DD";
          const s = conflict ? "U" : xy.includes("D") ? "D" : fresh || xy.includes("A") ? "A" : "M";
          const stat = stats[path] ?? { add: 0, del: 0 };
          files.push({ path, status: s, fresh, ...stat });
        }
        if (key() !== context) return;
        this.root = root; this.on = on; this.pre = pre; this.hasHead = head.code === 0; this.files = files; this.limited = entries.length > 1000; this.error = null;
        await this.loadWork(root, on, pre, context);
        this.watch(root, cx);
        if (this.open && !files.some((f) => f.path === this.open)) { this.open = null; this.setLines([]); }
        // The first file's diff shows until you pick another.
        if (!this.open && !this.closed && files.length) this.open = files[0].path;
        if (this.open) {
          try { await this.load(this.open, context); }
          catch { if (key() === context) this.setLines(["Cannot preview this diff (too large or unreadable)"]); }
        }
      } catch (e) { if (key() === context) this.error = String(e); }
      finally { this.loading = false; cx.notify(); }
    });
  }

  // Worktrees of this repo, each with its branch's pull request, and the full PR for the shown one.
  async loadWork(root, on, pre, context) {
    const [list, prs, pr] = await Promise.all([
      exec("git", [...pre, "worktree", "list", "--porcelain"], { cwd: root, on }),
      exec("gh", ["pr", "list", "--state", "all", "--limit", "100", "--json", "number,state,isDraft,headRefName"], { cwd: root, on }).catch(() => null),
      exec("gh", ["pr", "view", "--json", PR_FIELDS], { cwd: root, on }).catch(() => null),
    ]);
    if (key() !== context) return;
    const byBranch = {};
    if (prs?.code === 0) for (const p of JSON.parse(prs.stdout)) if (!byBranch[p.headRefName] || p.state === "OPEN") byBranch[p.headRefName] = p;
    this.worktrees = list.code === 0 ? list.stdout.replaceAll("\r\n", "\n").split("\n\n").filter(Boolean).map((block) => {
      const path = gitPath(block.match(/^worktree (.+)$/m)?.[1] ?? ""), branch = block.match(/^branch refs\/heads\/(.+)$/m)?.[1] ?? (block.includes("detached") ? "detached" : "");
      return { path: pathKey(path) === pathKey(root) ? root : path, branch, pr: byBranch[branch] ?? null };
    }).filter((w) => w.path) : [];
    this.pr = pr?.code === 0 ? JSON.parse(pr.stdout) : null;
    if (!this.pr) {
      const branch = this.worktrees.find((w) => w.path === root)?.branch;
      const repo = prs?.code === 0 ? (await exec("gh", ["repo", "view", "--json", "url", "-q", ".url"], { cwd: root, on }).catch(() => null))?.stdout.trim() : "";
      this.createUrl = repo && branch && branch !== "detached" ? `${repo}/compare/${encodeURIComponent(branch)}?expand=1` : null;
    }
    if (this.showPr && !this.pr) this.showPr = false;
  }

  pickWorktree(path, cx) {
    const base = focusedLocation(), cwd = pathKey(base.cwd ?? ""), target = pathKey(path);
    picked = target === cwd || (!picked && cwd.startsWith(target + "/")) ? null : { cwd: path, on: this.on ?? null, from: JSON.stringify(base) };
    this.refresh(cx); cx.notify();
  }

  workSection(t) {
    const badge = (pr) => !pr ? null : div().px(5).py(1).rounded(4).text_size(12).border_1().border_color(t.border)
      .text_color(pr.state === "OPEN" ? (pr.isDraft ? t.dim : t.ansi2) : pr.state === "MERGED" ? t.accent : t.ansi1).child(`#${pr.number} ${pr.isDraft ? "draft" : pr.state.toLowerCase()}`);
    const trees = (this.worktrees ?? []).length > 1 ? v_flex().id("work-list").flex_none().max_h(160).overflow_y_scrollbar().p(6).border_b(1).border_color(t.border).children(this.worktrees.map((w) =>
      h_flex().id(`work-${w.path}`).h(31).flex_none().px(8).gap(8).items_center().rounded(7).cursor_pointer().when(w.path === this.root, (e) => e.bg(t.selected)).hover((s) => s.bg(t.hover))
        .on_click((_e, cx) => this.pickWorktree(w.path, cx))
        .child(div().flex_1().min_w(0).truncate().child(w.branch || w.path.split("/").pop()))
        .child(div().max_w(120).truncate().text_size(12).text_color(t.dim).child(w.path.split("/").pop()))
        .when(Boolean(w.pr), (e) => e.child(badge(w.pr))))) : null;
    const p = this.pr;
    /** @param {string} id @param {string} label @param {(cx: import("gpui-kit").Context) => void} go */
    const link = (id, label, go) => div().id(id).px(6).h(26).flex().items_center().rounded(5).text_size(13.2).text_color(t.muted).cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_e, cx) => go(cx)).child(label);
    const card = p ? (() => { const c = checks(p.statusCheckRollup); return v_flex().flex_none().px(12).py(8).gap(4).border_b(1).border_color(t.border)
      .child(h_flex().gap(6).items_center().child(badge(p)).child(div().flex_1().min_w(0).truncate().font_semibold().child(p.title)))
      .child(h_flex().gap(8).items_center().text_size(13.2)
        .child(div().text_color(t[c.tone] ?? t.dim).child(c.text))
        .when(Boolean(p.reviewDecision), (e) => e.child(div().text_color(t.dim).child(p.reviewDecision.toLowerCase().replace(/_/g, " "))))
        .child(div().flex_1())
        .child(link("pr-details", this.showPr ? "Diff" : "Details", (cx) => { this.showPr = !this.showPr; cx.notify(); }))
        .child(link("pr-open", "Open", (cx) => cx.open_url(p.url)))); })()
      : this.root ? h_flex().flex_none().px(12).h(38).gap(8).items_center().border_b(1).border_color(t.border).text_size(13.2).text_color(t.dim).child(div().flex_1().child("No pull request for this branch"))
        .when(Boolean(this.createUrl), (e) => e.child(link("pr-create", "Create", (cx) => cx.open_url(this.createUrl)))) : null;
    return [trees, card].filter(Boolean);
  }

  async load(path, context) {
    const file = this.files.find((f) => f.path === path), root = this.root, on = this.on;
    if (!file) return;
    let lines;
    if (file.fresh || (!this.hasHead && file.status === "A")) {
      const text = await readTextFile(`${root}/${path}`, { on }).catch(() => null);
      if (text === null) lines = ["Cannot preview this file (binary, too large, or unreadable)"];
      else if (text.includes("\0")) lines = ["Binary file · no text diff"];
      else {
        file.add = countLines(text);
        lines = [`@@ -0,0 +1,${file.add} @@`, ...text.slice(0, 400000).replace(/\n$/, "").split("\n").slice(0, 1500).map(l => `+${l}`)];
      }
    } else {
      const r = await exec("git", [...(this.pre ?? []), "diff", ...(this.hasHead ? ["HEAD"] : []), "--no-ext-diff", "--no-textconv", "--no-color", "--", path], { cwd: root, on });
      if (r.code !== 0) throw new Error(r.stderr);
      const all = r.stdout.replace(/\n$/, "").split("\n"), first = all.findIndex((l) => l.startsWith("@@"));
      lines = first < 0 ? [file.binary ? "Binary file changed" : "No text diff available"] : all.slice(first);
    }
    if (key() === context && this.open === path) this.setLines(lines.slice(0, 1500).map(line => line.length > 4000 ? line.slice(0, 4000) + "… (line truncated)" : line));
  }

  setLines(lines) {
    this.rows = diffRows(lines);
    this.diffWidth = Math.max(300, ...lines.map(line => line.length * 8 + 60));
  }

  pick(path, cx) {
    this.open = this.open === path ? null : path; this.setLines([]); this.note = null;
    this.closed = !this.open;
    const context = this.context;
    if (this.open) cx.spawn(async (cx) => {
      try { await this.load(path, context); }
      catch (e) { if (key() === context && this.open === path) this.note = `Cannot preview this diff (too large or unreadable): ${e}`; }
      cx.notify();
    });
    cx.notify();
  }

  commit(cx) {
    if (!this.message.trim() || !this.root || this.busy || this.loading || this.context !== key()) return;
    const root = this.root, on = this.on, pre = this.pre ?? [], context = this.context, message = this.message.trim();
    this.busy = true; this.note = null;
    cx.spawn(async (cx) => {
      try {
        for (const args of [["add", "-A"], ["commit", "-m", message]]) {
          const r = await exec("git", [...pre, ...args], { cwd: root, on });
          if (r.code !== 0) throw new Error((r.stderr || r.stdout).trim());
        }
        if (key() === context) { this.message = ""; this.input.set_value(""); }
      } catch (e) { if (key() === context) this.note = `Commit failed: ${e}`; }
      finally { this.busy = false; this.refresh(cx); cx.notify(); }
    });
    cx.notify();
  }

  diffRow({ kind, number, text }, t) {
    if (kind === "@") return div().w_full().px(12).h(24).flex_none().truncate().bg(t.raised).text_color(t.dim).child(text);
    return h_flex().w_full().h(24).flex_none().gap(10).when(kind === "+", (e) => e.bg(t.ansi2 + "18")).when(kind === "-", (e) => e.bg(t.ansi1 + "18"))
      .child(div().w(30).flex_none().text_right().text_color(t.dim).child(number === undefined ? "" : String(number)))
      .child(div().flex_1().min_w(0).truncate().child(text));
  }

  render(cx) {
    if (key() !== this.context) this.refresh(cx);
    const t = theme(), add = this.files.reduce((n, f) => n + f.add, 0), del = this.files.reduce((n, f) => n + f.del, 0);
    const enabled = Boolean(this.message.trim() && this.root && !this.busy && !this.loading);
    return v_flex().id("changes").size_full().min_h(0).rounded(10).overflow_hidden().bg(t.background).border_1().border_color(t.border).text_color(t.foreground).text_size(15.6).track_focus(this.handle)
      .on_key_down((e, cx) => {
        if (e.key === "escape" && this.typing) { this.typing = false; this.handle.focus(); cx.stop_propagation(); cx.notify(); }
      })
      .child(h_flex().h(50).flex_none().px(14).gap(8).items_center().border_b(1).border_color(t.border)
        .child(div().font_semibold().child("Changes"))
        .when(Boolean(picked), (e) => e.child(div().id("work-back").px(5).py(1).rounded(4).text_size(12).text_color(t.accent).cursor_pointer().on_click((_e, cx) => { picked = null; this.refresh(cx); cx.notify(); }).child("← focused")))
        .child(div().px(5).py(1).rounded(4).border_1().border_color(t.border).text_size(12).text_color(t.muted).child(`${this.files.length} files`))
        .child(div().flex_1()).child(div().text_size(13.2).text_color(t.ansi2).child(`+${add}`)).child(div().text_size(13.2).text_color(t.ansi1).child(`−${del}`)))
      .children(this.workSection(t))
      .child(v_flex().id("changes-list").flex_none().h(Math.min(240, Math.max(52, this.files.length * 34 + 12))).overflow_y_scrollbar().p(6).border_b(1).border_color(t.border).children(this.files.map((f) => {
        const parts = f.path.split("/"), name = parts.pop();
        return h_flex().id(`change-${f.path}`).h(34).flex_none().px(8).gap(8).items_center().rounded(7).cursor_pointer().when(this.open === f.path, (e) => e.bg(t.selected)).hover((s) => s.bg(t.hover)).on_click((_e, cx) => this.pick(f.path, cx))
          .child(div().w(14).text_size(13.2).text_color(f.status === "A" ? t.ansi2 : f.status === "D" ? t.ansi1 : f.status === "U" ? t.ansi1 : t.blocked).child(f.status))
          .child(h_flex().flex_1().min_w(0).child(div().text_color(t.dim).truncate().child(parts.length ? parts.join("/") + "/" : "")).child(div().max_w(260).min_w(0).truncate().child(name)))
          .when(f.add > 0, (e) => e.child(div().text_size(13.2).text_color(t.ansi2).child(`+${f.add}`))).when(f.del > 0, (e) => e.child(div().text_size(13.2).text_color(t.ansi1).child(`−${f.del}`)));
      })).when(!this.files.length, (e) => e.child(div().p(8).text_color(t.dim).child(this.error || (this.loading ? "Loading changes…" : this.root ? "No uncommitted changes" : "No folder")))))
      .when(this.limited, el => el.child(div().px(12).py(4).text_size(13.2).text_color(t.dim).child("Showing the first 1,000 changed files")))
      .when(this.showPr && Boolean(this.pr), (e) => e.child(div().id("pr-body").flex_1().min_h(0).p(12).overflow_y_scrollbar().child(TextView.markdown("pr-markdown", prMarkdown(this.pr)).selectable(true).on_link_click((url, cx) => cx.open_url(url)))))
      .when(!(this.showPr && this.pr), (e) => e.child(div().flex_1().min_h(0).relative().font_family(settings().font_family ?? "JetBrains Mono").text_size(13.2)
        .child(div().id("changes-diff-x").size_full().overflow_x_scrollbar()
          .child(div().w_full().min_w(this.diffWidth).h_full().child(v_virtual_list("changes-diff", this.rows.length, 24, (i) => String(i),
            (range) => this.rows.slice(range.start, range.end).map((row) => this.diffRow(row, t))).size_full())))
        .child(Scrollbar.vertical("changes-diff").viewport_from_layout().absolute().inset_0())
        .when(!this.open && this.files.length > 0, (e) => e.child(div().absolute().top(6).px(12).text_color(t.dim).child("Select a file to view its changes")))))
      .when(Boolean(this.note), (e) => e.child(div().px(10).pb(8).text_size(13.2).text_color(t.ansi1).child(this.note)))
      .child(h_flex().flex_none().p(10).gap(8).border_t(1).border_color(t.border)
        .child(div().id("commit-message").flex_1().min_w(0).h(38).px(10).flex().items_center().rounded(8).border_1().border_color(this.typing ? t.accent : t.border).cursor_text().on_mouse_down("left", (_e, cx) => cx.stop_propagation()).child(Input.new(this.input).h_full().text_size(14.4).text_color(t.foreground)))
        .child(div().id("commit").h(38).px(14).flex().items_center().rounded(8).bg(enabled ? t.solid : t.raised).text_color(enabled ? t.solid_foreground : t.dim).text_size(14.4).when(enabled, (e) => e.cursor_pointer()).on_click((_e, cx) => this.commit(cx)).child(this.busy ? "Committing…" : "Commit")));
  }
}
