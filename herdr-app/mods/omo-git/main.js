// Git: the focused terminal's repository at a glance. Branch: what this branch adds on top of the default
// branch (commits, files, uncommitted work). Branches: every local branch, searchable, with its pull request,
// how far it is from the default branch and the worktree it is checked out in. Worktrees: each checkout of the
// repo with its state and the Herdr sessions working in it. Graph: the history as colored lanes with labels,
// details, files and diffs per commit, and the git actions behind a right-click menu, each confirmed inline.
// Opened as a pane with props { folder, on?, view? } it shows that repository instead of the focused pane's.

import { View, div, image, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import { agents, exec, nextCommand, panes, props, run, settings, spaces, theme, window } from "herdr";

// Polling stops while macOS hides the window (another Space, minimized, covered); the next tick after it shows again catches up.
const windowHidden = () => window()?.visible === false;
import { Graph } from "./graph.js";
import { git, gitPath, inside, location, pathKey, resolveRepo } from "./repo.js";

const SEP = "\u001f";
const VIEWS = [["branch", "Branch"], ["branches", "Branches"], ["worktrees", "Worktrees"], ["graph", "Graph"]];
const GRAPH_KEYS = ["escape", "down", "up", "enter"];

const lines = (text) => (text ?? "").split(/\r?\n/).filter(Boolean);

function shortstat(text) {
  const n = (re) => Number(re.exec(text ?? "")?.[1] ?? 0);
  return { files: n(/(\d+) files? changed/), add: n(/(\d+) insertions?/), del: n(/(\d+) deletions?/) };
}

export default class OmoGit extends View {
  init(_props, cx) {
    this.view = props()?.view ?? localStorage.getItem("view") ?? "branch";
    this.data = null;
    this.loading = false;
    this.query = "";
    this.handle = cx.focus_handle();
    this.search = InputState.new({ placeholder: "Find a branch" });
    this.search.on("change", (_e, cx) => { this.query = this.search.value(); cx.notify(); });
    this.graph = new Graph({ changed: (cx) => this.refresh(cx, true), focus: () => this.handle.focus() });
    this.graph.init();
    cx.timer.every(15000, (cx) => { if (windowHidden()) return; this.refresh(cx, true); if (this.view === "graph") this.graph.refresh(cx, true); });
    cx.spawn(async (cx) => {
      for (;;) {
        const command = await nextCommand();
        if (VIEWS.some(([id]) => id === command)) this.setView(command, cx);
        else if (command === "refresh") { this.refresh(cx); this.graph.refresh(cx, true); cx.notify(); }
        else if (this.view === "graph" && this.graph.command(command, cx)) cx.notify();
      }
    });
  }

  setView(id, cx) { this.view = id; localStorage.setItem("view", id); cx.notify(); }

  async close() { this.graph.close(); this.search.release(); }

  refresh(cx, quiet = false) {
    const loc = location();
    const key = JSON.stringify(loc);
    if (!loc.cwd || (this.loading && this.key === key)) return;
    this.key = key;
    this.loading = !quiet || !this.data;
    cx.spawn(async (cx) => {
      const data = await this.read(loc).catch((e) => ({ error: String(e?.message ?? e) }));
      if (this.key !== key) return;
      this.data = data;
      this.loading = false;
      cx.notify();
    });
  }

  async read({ cwd, on }) {
    const repo = await resolveRepo(cwd, on);
    if (!repo) return { error: "Not in a git repository", cwd };
    const { top, pre } = repo;
    const g = (args) => git([...pre, ...args], top, on);
    const [branch, originHead, upstream, status, wtList, refs, prs] = await Promise.all([
      g(["branch", "--show-current"]),
      g(["symbolic-ref", "--short", "refs/remotes/origin/HEAD"]),
      g(["rev-list", "--left-right", "--count", "@{u}...HEAD"]),
      g(["status", "--porcelain=v1"]),
      g(["worktree", "list", "--porcelain"]),
      g(["for-each-ref", "refs/heads", "--sort=-committerdate", `--format=%(refname:short)${SEP}%(committerdate:relative)${SEP}%(subject)${SEP}%(upstream:short)`]),
      exec("gh", ["pr", "list", "--state", "open", "--limit", "100", "--json", "number,headRefName,isDraft,reviewDecision,title"], { cwd: top, on })
        .then((r) => (r.code === 0 ? JSON.parse(r.stdout) : null), () => null),
    ]);
    let base = originHead?.trim() || null;
    if (!base) for (const name of ["main", "master"]) if (await g(["rev-parse", "--verify", "--quiet", name])) { base = name; break; }
    const current = branch?.trim() || null;
    const [behindUp, aheadUp] = (upstream?.trim().split(/\s+/) ?? []).map(Number);
    const [log, stat, dirtyStat] = await Promise.all([
      base ? g(["log", `--format=%h${SEP}%s${SEP}%cr${SEP}%an`, "-n", "60", `${base}..HEAD`]) : null,
      base ? g(["diff", "--shortstat", `${base}...HEAD`]) : null,
      g(["diff", "--shortstat", "HEAD"]),
    ]);
    const prByBranch = new Map((prs ?? []).map((p) => [p.headRefName, p]));
    const worktrees = wtList ? wtList.replaceAll("\r\n", "\n").split("\n\n").filter(Boolean).map((block) => {
      const path = gitPath(block.match(/^worktree (.+)$/m)?.[1] ?? "");
      return {
        path: pathKey(path) === pathKey(top) ? top : path,
        branch: block.match(/^branch refs\/heads\/(.+)$/m)?.[1] ?? null,
        detached: block.includes("\ndetached"),
        bare: block.includes("\nbare"),
      };
    }).filter((w) => w.path && (!w.bare || w.path === top)).map((w) => (w.path === top && !w.branch && current ? { ...w, branch: current, detached: false } : w)) : [];
    const branchList = lines(refs).slice(0, 60).map((line) => {
      const [name, age, subject, up] = line.split(SEP);
      return { name, age, subject, upstream: up || null, pr: prByBranch.get(name) ?? null, worktree: worktrees.find((w) => w.branch === name)?.path ?? null };
    });
    const vsBase = base ? await Promise.all(branchList.map((b) => g(["rev-list", "--left-right", "--count", `${base}...${b.name}`]))) : [];
    branchList.forEach((b, i) => { const [behind, ahead] = (vsBase[i]?.trim().split(/\s+/) ?? []).map(Number); b.ahead = ahead; b.behind = behind; });
    const dirty = await Promise.all(worktrees.map((w) => (w.path === top ? g(["status", "--porcelain=v1"]) : git(["status", "--porcelain=v1"], w.path, on))));
    worktrees.forEach((w, i) => { w.dirty = dirty[i] === null ? null : lines(dirty[i]).length; });
    return {
      top, on, base, current, aheadUp, behindUp,
      commits: lines(log).map((line) => { const [sha, subject, age, author] = line.split(SEP); return { sha, subject, age, author }; }),
      onTop: shortstat(stat),
      uncommitted: { count: lines(status).length, ...shortstat(dirtyStat) },
      branches: branchList, worktrees, prs: prs !== null,
    };
  }

  sessionsIn(path, on) {
    const states = new Map(agents().map((a) => [a.address, a]));
    const machineOf = (address) => (address.includes("/") ? address.split("/")[0] : null);
    return panes().filter((p) => p.terminal && p.cwd && inside(p.cwd, path) && machineOf(p.terminal) === (on ?? null))
      .map((p) => ({ pane: p, agent: states.get(p.terminal) ?? null, space: spaces().find((s) => s.tabs.some((tab) => tab.id === p.tab)) ?? null }));
  }

  render(cx) {
    const t = theme();
    const key = JSON.stringify(location());
    if (key !== this.key) this.refresh(cx);
    const d = this.data;
    const mono = settings().font_family ?? "JetBrains Mono";
    const chip = (text, color, icon) => h_flex().h(24).px(7).gap(5).flex_none().items_center().rounded(5).bg(color + "22").text_size(13.2).text_color(color)
      .when(Boolean(icon), (el) => el.child(svg(icon).size(13).flex_none())).child(div().truncate().max_w(180).child(text));
    const tile = (id, label, value, sub, color) => v_flex().id(id).flex_1().min_w(0).p(10).gap(3).rounded(8).border_1().border_color(t.border).bg(t.surface)
      .child(div().text_size(12).font_medium().text_color(t.dim).child(label))
      .child(div().text_size(24).font_semibold().truncate().text_color(color ?? t.foreground).child(value))
      .child(div().text_size(12.6).truncate().text_color(t.dim).child(sub ?? ""));
    const plusMinus = (add, del) => h_flex().gap(6).flex_none().text_size(13.2).font_family(mono)
      .child(div().text_color(t.ansi2).child(`+${add}`)).child(div().text_color(t.ansi1).child(`−${del}`));
    const prChip = (pr) => pr && chip(`#${pr.number}${pr.isDraft ? " draft" : ""}`, pr.isDraft ? t.dim : pr.reviewDecision === "APPROVED" ? t.ansi2 : pr.reviewDecision === "CHANGES_REQUESTED" ? t.ansi1 : t.ansi4, "mods/omo-tabs/git-pull-request.svg");
    const aheadBehind = (ahead, behind) => h_flex().gap(6).flex_none().text_size(13.2).font_family(mono)
      .when(ahead > 0, (el) => el.child(div().text_color(t.ansi2).child(`↑${ahead}`)))
      .when(behind > 0, (el) => el.child(div().text_color(t.ansi3).child(`↓${behind}`)))
      .when(!ahead && !behind, (el) => el.child(div().text_color(t.dim).child("even")));

    const header = h_flex().h(50).flex_none().px(14).gap(8).items_center().border_b(1).border_color(t.border)
      .child(div().font_semibold().child("Git"))
      .when(Boolean(d?.current), (el) => el.child(chip(d.current, t.accent, "mods/workspace-chrome/git-branch.svg")))
      .when(Boolean(d?.top) && !d?.current, (el) => el.child(chip("detached", t.ansi3)))
      .when(Boolean(d?.aheadUp || d?.behindUp), (el) => el.child(aheadBehind(d.aheadUp, d.behindUp)))
      .child(div().flex_1())
      .when(this.loading, (el) => el.child(svg("mods/workspace-chrome/spinner.svg").size(14).text_color(t.dim).spin(900)))
      .child(div().id("git-refresh").size(24).flex().items_center().justify_center().rounded(6).text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground))
        .tooltip("Refresh").on_click((_e, cx) => { this.refresh(cx); this.graph.refresh(cx, true); }).child("↻"));
    const tabs = h_flex().h(43).flex_none().px(10).gap(8).items_center().border_b(1).border_color(t.border)
      .child(h_flex().h(29).rounded(6).border_1().border_color(t.border).overflow_hidden().text_size(13.8)
        .children(VIEWS.map(([id, label]) => div().id(`view-${id}`).px(10).h_full().flex().items_center()
          .bg(this.view === id ? t.raised : t.background).text_color(this.view === id ? t.foreground : t.dim)
          .hover((s) => s.text_color(t.foreground))
          .on_click((_e, cx) => this.setView(id, cx))
          .child(id === "branches" && d?.branches ? `${label} ${d.branches.length}` : id === "worktrees" && d?.worktrees ? `${label} ${d.worktrees.length}` : label))))
      .child(div().flex_1().min_w(0).truncate().text_right().text_size(13.2).text_color(t.dim).child(d?.top ? `${d.on ? d.on + ":" : ""}${d.top.split("/").pop()}` : ""));

    const card = v_flex().id("omo-git").size_full().min_h(0).rounded(10).overflow_hidden().bg(t.background).border_1().border_color(t.border).text_color(t.foreground).text_size(15.6)
      .track_focus(this.handle)
      .on_key_down((e, cx) => {
        if (this.view !== "graph" || !GRAPH_KEYS.includes(e.key)) return;
        if (e.key !== "escape" && this.graph.confirm?.typing >= 0) return;
        if (this.graph.command(e.key, cx)) cx.stop_propagation();
      });
    if (!d || d.error) {
      return card.child(header).child(v_flex().flex_1().items_center().justify_center().gap(8).p(24)
        .child(svg("mods/workspace-chrome/git-branch.svg").size(28).text_color(t.dim))
        .child(div().text_size(15).text_color(t.muted).child(d?.error ?? (this.loading ? "Reading the repository…" : "Focus a terminal in a git repository")))
        .when(Boolean(d?.cwd), (el) => el.child(div().text_size(13.2).text_color(t.dim).child(d.cwd))));
    }

    const branchView = () => v_flex()
      .child(h_flex().pt(14).gap(8)
        .child(tile("t-commits", "COMMITS", String(d.commits.length), d.base ? `on top of ${d.base}` : "no default branch", d.commits.length ? t.accent : t.dim))
        .child(tile("t-files", "FILES", String(d.onTop.files), `+${d.onTop.add} −${d.onTop.del}`))
        .child(tile("t-dirty", "UNCOMMITTED", String(d.uncommitted.count), d.uncommitted.count ? `+${d.uncommitted.add} −${d.uncommitted.del}` : "clean", d.uncommitted.count ? t.ansi3 : t.ansi2)))
      .when(Boolean(d.onTop.add + d.onTop.del), (el) => {
        const total = d.onTop.add + d.onTop.del;
        return el.child(h_flex().mt(10).h(6).w_full().rounded(3).overflow_hidden()
          .child(div().h_full().bg(t.ansi2).w(`${(d.onTop.add / total * 100).toFixed(1)}%`))
          .child(div().h_full().bg(t.ansi1).w(`${(d.onTop.del / total * 100).toFixed(1)}%`)));
      })
      .child(h_flex().pt(10).gap(6).flex_wrap()
        .when(Boolean(d.branches.find((b) => b.name === d.current)?.pr), (el) => el.child(prChip(d.branches.find((b) => b.name === d.current).pr)))
        .child(h_flex().id("open-changes").h(26).px(8).gap(5).items_center().rounded(6).border_1().border_color(t.border).text_size(13.8).text_color(t.muted)
          .hover((s) => s.bg(t.hover).text_color(t.foreground))
          .on_click(() => run("layout.select", { stack: "panel-body", child: "changes" }))
          .child(svg("mods/changes/changes.svg").size(14)).child("Open diff in Changes")))
      .child(h_flex().pt(16).pb(6).gap(7).items_center()
        .child(div().flex_none().text_size(12.6).font_medium().text_color(t.dim).child(d.base ? `COMMITS SINCE ${d.base.toUpperCase()}` : "COMMITS"))
        .child(div().flex_1().h(1).bg(t.border)))
      .when(d.commits.length === 0, (el) => el.child(div().text_size(14.4).text_color(t.dim).child(d.base ? `Nothing on top of ${d.base} yet` : "No base branch found")))
      .children(d.commits.map((c, i) => h_flex().id(`c-${i}`).py(5).gap(10).items_start()
        .child(v_flex().w(10).flex_none().items_center().pt(4)
          .child(div().size(8).rounded(4).bg(i === 0 ? t.accent : t.background).border(1.5).border_color(t.accent)))
        .child(v_flex().flex_1().min_w(0).gap(1)
          .child(div().text_size(15).truncate().child(c.subject))
          .child(h_flex().gap(6).text_size(12.6).text_color(t.dim)
            .child(div().font_family(mono).text_color(t.muted).child(c.sha)).child(`${c.author} · ${c.age}`)))));

    const branchesView = () => {
      const q = this.query.trim().toLowerCase();
      const list = d.branches.filter((b) => !q || b.name.toLowerCase().includes(q) || (b.subject ?? "").toLowerCase().includes(q));
      return v_flex()
        .child(div().id("branch-search").mt(12).h(36).px(10).flex().items_center().rounded(8).border_1().border_color(t.border).bg(t.surface).cursor_text()
          .on_mouse_down("left", (_e, cx) => cx.stop_propagation()).child(Input.new(this.search).h_full().w_full().text_size(14.4).text_color(t.foreground)))
        .when(!d.prs, (el) => el.child(div().pt(6).text_size(12.6).text_color(t.dim).child("Pull requests unavailable (gh not signed in or no GitHub remote)")))
        .child(div().pt(8).text_size(12.6).text_color(t.dim).child(`${list.length} of ${d.branches.length} branches · newest first${d.base ? ` · ↑↓ vs ${d.base}` : ""}`))
        .children(list.map((b, i) => {
          const isCurrent = b.name === d.current;
          const space = b.worktree ? spaces().find((s) => (s.machine ?? null) === d.on && (pathKey(s.folder) === pathKey(b.worktree) || s.tabs?.some((tab) => panes().some((p) => p.tab === tab.id && p.cwd && inside(p.cwd, b.worktree))))) : null;
          return h_flex().id(`b-${i}`).mt(4).px(10).py(7).gap(10).items_center().rounded(8).border_1()
            .border_color(isCurrent ? t.accent + "66" : t.border).bg(isCurrent ? t.accent + "12" : t.surface)
            .when(Boolean(space), (el) => el.cursor_pointer().hover((s) => s.bg(t.hover)).on_click(() => run("space.select", { id: space.id })))
            .child(svg("mods/workspace-chrome/git-branch.svg").size(15).flex_none().text_color(isCurrent ? t.accent : t.dim))
            .child(v_flex().flex_1().min_w(0).gap(1)
              .child(h_flex().gap(6).items_center()
                .child(div().min_w(0).truncate().text_size(15).font_family(mono).when(isCurrent, (el) => el.font_semibold()).child(b.name))
                .when(isCurrent, (el) => el.child(chip("current", t.accent)))
                .when(Boolean(b.worktree) && !isCurrent, (el) => el.child(chip(space ? "open" : "worktree", t.ansi6, "mods/workspace-chrome/folder.svg"))))
              .child(div().text_size(12.6).truncate().text_color(t.dim).child(`${b.age} · ${b.subject ?? ""}`)))
            .when(Boolean(b.pr), (el) => el.child(prChip(b.pr)))
            .when(d.base && b.name !== d.base.replace(/^origin\//, ""), (el) => el.child(aheadBehind(b.ahead, b.behind)));
        }));
    };

    const worktreesView = () => v_flex().pt(4)
      .children(d.worktrees.map((w, i) => {
        const here = d.top === w.path;
        const people = this.sessionsIn(w.path, d.on);
        const b = d.branches.find((x) => x.name === w.branch);
        const space = spaces().find((s) => (s.machine ?? null) === d.on && pathKey(s.folder) === pathKey(w.path)) ?? people.find((p) => p.space)?.space ?? null;
        return v_flex().id(`wt-${i}`).mt(10).p(12).gap(8).rounded(10).border_1().border_color(here ? t.accent + "66" : t.border).bg(t.surface)
          .child(h_flex().gap(8).items_center()
            .child(svg("mods/workspace-chrome/folder.svg").size(16).flex_none().text_color(here ? t.accent : t.muted))
            .child(v_flex().flex_1().min_w(0)
              .child(div().text_size(15.6).font_semibold().truncate().child(w.path.split("/").pop()))
              .child(div().text_size(12.6).truncate().text_color(t.dim).child(w.path)))
            .when(here, (el) => el.child(chip("you are here", t.accent)))
            .when(!here, (el) => el.child(div().id(`wt-open-${i}`).h(26).px(8).flex().items_center().rounded(6).border_1().border_color(t.border).text_size(13.2).text_color(t.muted)
              .hover((s) => s.bg(t.hover).text_color(t.foreground))
              .on_click(() => (space ? run("space.select", { id: space.id }) : run("space.new", { folder: w.path, ...(d.on ? { machine: d.on } : {}) })))
              .child(space ? "Go to space" : "Open space"))))
          .child(h_flex().gap(6).flex_wrap().items_center()
            .child(w.branch ? chip(w.branch, t.accent, "mods/workspace-chrome/git-branch.svg") : chip("detached", t.ansi3))
            .when(w.dirty !== null, (el) => el.child(chip(w.dirty ? `${w.dirty} uncommitted` : "clean", w.dirty ? t.ansi3 : t.ansi2)))
            .when(Boolean(b?.pr), (el) => el.child(prChip(b.pr)))
            .when(Boolean(b) && Boolean(d.base), (el) => el.child(aheadBehind(b.ahead, b.behind))))
          .child(v_flex().gap(4)
            .when(people.length === 0, (el) => el.child(div().text_size(13.2).text_color(t.dim).child("No session here")))
            .children(people.map((p, j) => {
              const prog = p.pane.program;
              const status = p.agent?.status;
              return h_flex().id(`wt-${i}-s-${j}`).h(31).px(8).gap(8).items_center().rounded(6).bg(t.background).cursor_pointer()
                .hover((s) => s.bg(t.hover)).on_click(() => run("pane.focus", { pane: p.pane.pane }))
                .when(Boolean(prog?.icon), (el) => el.child(prog.tint ? svg(prog.icon).size(15).text_color(t.foreground) : image(prog.icon).size(15)))
                .child(div().flex_1().min_w(0).truncate().text_size(14.4).child(`${prog?.name ?? "Terminal"} · ${p.space?.name ?? ""}`))
                .when(status === "working", (el) => el.child(svg("mods/workspace-chrome/spinner.svg").size(13).text_color(t.working).spin(900)))
                .when(Boolean(status) && status !== "working", (el) => el.child(div().size(7).rounded(4).bg(t[status] ?? t.dim)));
            })));
      }));

    const body = this.view === "graph" ? this.graph.render(cx, t, mono) : v_flex().id("git-body").flex_1().min_h(0).px(14).pb(14).overflow_y_scrollbar()
      .child(this.view === "branches" ? branchesView() : this.view === "worktrees" ? worktreesView() : branchView());
    return card.child(header).child(tabs).child(body);
  }
}
