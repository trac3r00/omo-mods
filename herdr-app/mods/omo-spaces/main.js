import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { spaces, machines, panes, agents, terminals, run, openOverlay, exec, hc, theme, shared, setShared, watchFolder, window, layout, layoutOptions, checking } from "herdr";

// Polling stops while macOS hides the window (another Space, minimized, covered); the next tick after it shows again catches up.
const windowHidden = () => window()?.visible === false;

const FILTER_KEY = "omo-sidebar.filter";
const HIDE_UNREACHABLE_STORAGE_KEY = "spaces.hideUnreachable";
const HIDE_UNREACHABLE_SHARED_KEY = "omo-spaces.hideUnreachable";
const AGENT_STATES_SHARED_KEY = "omo.agentStates";
const AGENT_STATE_TTL_MS = 180_000;

const readMachines = () => (typeof machines === "function" ? machines() : []) ?? [];
const readTerminals = () => (typeof terminals === "function" ? terminals() : []) ?? [];
const readLayoutOptions = () => (typeof layoutOptions === "function" ? layoutOptions() : {}) ?? {};
const norm = (value) => (typeof value === "string" ? value.trim().toLowerCase() : "");
const hostOf = (address) => {
  if (typeof address !== "string") return null;
  const idx = address.indexOf("/");
  return idx === -1 ? null : address.slice(0, idx);
};

function safeParseJson(raw, fallback) {
  try {
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

export function layoutUnreachableChoice(options = readLayoutOptions()) {
  const val = options?.unreachable_spaces;
  return val === "hide" || val === "show" ? val : null;
}

function parseHidePref(raw) {
  if (raw === true || raw === "true") return { hide: true, baseLayout: null, at: 0 };
  if (raw === false || raw === "false") return { hide: false, baseLayout: null, at: 0 };
  if (typeof raw === "string") return parseHidePref(safeParseJson(raw, null));
  if (raw && typeof raw === "object" && typeof raw.hide === "boolean") {
    const baseLayout = raw.baseLayout === "hide" || raw.baseLayout === "show" ? raw.baseLayout : null;
    const at = typeof raw.at === "number" && Number.isFinite(raw.at) ? raw.at : 0;
    return { hide: raw.hide, baseLayout, at };
  }
  return null;
}

/** @typedef {{hide: boolean, at: number, baseLayout: string | null}} HidePreference */
/** @param {{layoutChoice?: string, localPref?: HidePreference, sharedPref?: HidePreference}} options */
function currentPreference({ layoutChoice = null, localPref = null, sharedPref = null }) {
  const pick = (pref) => {
    if (!pref) return null;
    if (layoutChoice !== null && pref.baseLayout !== null && pref.baseLayout !== layoutChoice) return null;
    return pref;
  };
  const a = pick(localPref);
  const b = pick(sharedPref);
  return a && b ? (b.at > a.at ? b : a) : a ?? b;
}

/** @param {Parameters<typeof currentPreference>[0]} options */
export function resolveHideUnreachablePref(options = {}) {
  return currentPreference(options)?.hide ?? (options.layoutChoice === "hide");
}

/** @param {string} key @param {unknown} fallback */
function readSetting(key, fallback) {
  try {
    return safeParseJson(localStorage.getItem(key), fallback);
  } catch {
    return fallback;
  }
}

/** @param {string} key @param {unknown} value */
function saveSetting(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    console.warn(`Spaces: ${key} will only apply in this window.`);
  }
}

export function isRebuiltMachine(machine) {
  return norm(machine?.state) === "unreachable" && /^a different core answers there \("[^"]+"\)$/.test(machine?.why ?? "");
}

/**
 * Resolves live reachability for a machine (`null` = this computer).
 * Live `machines()` layout state takes precedence over the 15s polled `hc machine ls` snapshot
 * so reconnected machines reappear immediately and dropped ones hide immediately.
 */
export function machineReachability(name, liveMachines = [], polledMachines = [], reconnecting = {}) {
  if (!name) {
    return { reachable: true, state: "connected", connecting: false, rebuilt: false, needsLogin: false, reason: null };
  }
  const live = (liveMachines ?? []).find((m) => m?.name === name) ?? null;
  const configured = polledMachines.find((m) => m?.name === name);
  const saved = reconnecting[name];
  const repair = configured && !saved?.busy ? null : saved;
  const info = configured ?? repair?.machine;
  const rawState = norm(info?.state);
  const rebuilt = isRebuiltMachine(info) || Boolean(repair);
  const needsLogin = rawState === "needs_login";

  if (live?.layout === "ready") {
    return { reachable: true, state: "connected", connecting: false, rebuilt: false, needsLogin: false, reason: null };
  }
  if (repair?.busy) {
    return { reachable: true, state: "reconnecting", connecting: true, rebuilt, needsLogin: false, reason: repair.error ?? null };
  }
  if (live?.layout === "loading") {
    return { reachable: true, state: "loading", connecting: true, rebuilt: false, needsLogin: false, reason: null };
  }
  if (live?.layout === "unavailable") {
    const state = rawState && rawState !== "connected" && rawState !== "online" ? rawState : "unreachable";
    return { reachable: false, state, connecting: false, rebuilt, needsLogin, reason: info?.why ?? null };
  }
  if (rawState === "connected" || rawState === "online") {
    return { reachable: true, state: "connected", connecting: false, rebuilt: false, needsLogin: false, reason: null };
  }
  if (rawState === "connecting" || rawState === "reconnecting") {
    return { reachable: true, state: rawState, connecting: true, rebuilt, needsLogin: false, reason: info?.why ?? null };
  }
  if (rawState) {
    return { reachable: false, state: rawState, connecting: false, rebuilt, needsLogin, reason: info?.why ?? null };
  }
  return { reachable: true, state: "unknown", connecting: false, rebuilt: false, needsLogin: false, reason: null };
}

export function spaceReachability(space, liveMachines = [], polledMachines = [], reconnecting = {}) {
  if (space?.unreachable === true) {
    return { reachable: false, state: "unreachable", connecting: false, rebuilt: false, needsLogin: false, reason: space.unreachableReason ?? null };
  }
  return machineReachability(space?.machine ?? null, liveMachines, polledMachines, reconnecting);
}

function liveChildStatuses(allTerminals, parentAddress, listedStatuses, visited = new Set([parentAddress])) {
  const out = [];
  for (const term of allTerminals ?? []) {
    if (!term || term.state !== "live" || term.parent !== parentAddress || !term.address || visited.has(term.address)) continue;
    visited.add(term.address);
    const s = listedStatuses.has(term.address) ? listedStatuses.get(term.address) : term.status === "error" ? "blocked" : term.status === "done" ? "idle" : term.status;
    out.push(s);
    out.push(...liveChildStatuses(allTerminals, term.address, listedStatuses, visited));
  }
  return out;
}

/**
 * Computes an identity-safe, accurate work/session summary for one Space.
 * Uses `shared("omo.agentStates")` only when address, space, machine, and timestamp match.
 * Never shows live working spinners on an unreachable space.
 */
export function spaceWorkSummary(space, liveAgents = [], liveTerminals = [], publishedStates = null, reachable = true, now = Date.now()) {
  const spaceMachine = space?.machine ?? null;
  const mine = (liveAgents ?? []).filter((a) => a && a.space === space.id && (hostOf(a.address) ?? null) === spaceMachine);
  if (!reachable) {
    return { status: "unreachable", blocked: 0, done: 0, working: 0, yourTurn: 0, paused: 0, idle: 0, total: mine.length, reachable: false };
  }
  const listedStatuses = new Map((liveAgents ?? []).map((a) => [a.address, a.status]));
  const summary = { status: null, blocked: 0, done: 0, working: 0, yourTurn: 0, paused: 0, idle: 0, total: mine.length, reachable: true };
  for (const a of mine) {
    const pub = publishedStates && typeof publishedStates === "object" ? publishedStates[a.address] : null;
    const validPub =
      pub &&
      typeof pub === "object" &&
      pub.address === a.address &&
      pub.space === space.id &&
      pub.seq === a.seq &&
      pub.sourceStatus === a.status &&
      pub.status !== "unreachable" &&
      (pub.machine ?? null) === spaceMachine &&
      typeof pub.updatedAt === "number" &&
      Number.isFinite(pub.updatedAt) &&
      now - pub.updatedAt < AGENT_STATE_TTL_MS &&
      pub.updatedAt <= now + 60_000
        ? pub
        : null;

    const childStatuses = liveChildStatuses(liveTerminals, a.address, listedStatuses);
    const childBlocked = childStatuses.includes("blocked") || (validPub?.blockedChildren ?? 0) > 0;
    const rawStatus = validPub?.status ?? a.status;

    if (rawStatus === "blocked" || childBlocked) {
      summary.blocked += 1;
    } else if (rawStatus === "done") {
      summary.done += 1;
    } else if (rawStatus === "working") {
      summary.working += 1;
    } else {
      summary.idle += 1;
      if (validPub?.paused) summary.paused += 1;
      else if (validPub?.yourTurn) summary.yourTurn += 1;
    }
  }
  if (summary.total > 0) {
    summary.status =
      summary.blocked > 0
        ? "blocked"
        : summary.done > 0
          ? "done"
          : summary.working > 0
            ? "working"
            : summary.paused > 0
              ? "paused"
              : summary.yourTurn > 0
                ? "your_turn"
                : "idle";
  } else {
    summary.status = space?.status ?? null;
    if (space?.status === "blocked") summary.blocked = 1;
    else if (space?.status === "done") summary.done = 1;
    else if (space?.status === "working") summary.working = 1;
  }
  return summary;
}

export function spaceAccessibleLabel(w, summary, g, reach, preservedActive = false) {
  const parts = [w.name];
  if (w.active) parts.push("selected");
  if (w.machine) parts.push(`on ${w.machine}`);
  if (!reach.reachable) {
    parts.push(preservedActive ? `host ${reach.state.replace(/_/g, " ")}, kept visible because selected` : `host ${reach.state.replace(/_/g, " ")}`);
  } else if (summary) {
    if (summary.blocked > 0) parts.push(`${summary.blocked} agent${summary.blocked === 1 ? "" : "s"} need${summary.blocked === 1 ? "s" : ""} you`);
    if (summary.done > 0) parts.push(`${summary.done} finished unseen`);
    if (summary.working > 0) parts.push(`${summary.working} working`);
    if (!summary.blocked && !summary.done && !summary.working) {
      if (summary.paused > 0) parts.push("paused");
      else if (summary.yourTurn > 0) parts.push("your turn");
      else if (summary.total > 0) parts.push("idle");
    }
  }
  if (g?.branch) parts.push(`branch ${g.branch}`);
  if (g?.dirty > 0) parts.push(`${g.dirty} uncommitted change${g.dirty === 1 ? "" : "s"}`);
  if (g?.ahead > 0) parts.push(`${g.ahead} ahead`);
  if (g?.behind > 0) parts.push(`${g.behind} behind`);
  return parts.join(", ");
}

function isActivateKey(e) {
  return !Object.values(e?.modifiers ?? {}).some(Boolean) && ["enter", "space", " "].includes(e?.key);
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
  if (readLayoutOptions().space_marks !== "letter") {
    return div().size(compact ? 12 : 10).flex_none().rounded(4).bg(fill);
  }
  // The theme swatches can be pale under white lettering. Use a stronger
  // shade for named colors and choose the ink for custom swatches.
  const darkInk = custom && lightSwatch(color);
  return h_flex().size(22).flex_none().rounded(6).bg(MARK[color] ?? fill)
    .items_center().justify_center().text_size(compact ? 11.5 : 12).font_bold()
    .text_color(darkInk ? "#1b1b1b" : (t.accent_foreground ?? "#ffffff")).child([...space.name][0]?.toUpperCase() ?? "?");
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
    this.ready = new Map();
    this.at = {};
    this.watching = new Set();
    this.shown = new Set(spaces().map((s) => s.id));
    this.born = {};
    this.pressed = null;
    this.over = null;
    this.hovered = null;
    this.confirmClose = null;
    this.copiedLogin = null;
    this.lastDesiredPx = null;
    this.handle = typeof cx?.focus_handle === "function" ? cx.focus_handle() : null;
    /** @type {Array<{name: string, state: string, target: string, why?: string, session?: string, via?: boolean}>} */
    this.machines = [];
    this.reconnecting = Object.create(null);
    const savedReconnecting = readSetting("machines.reconnecting", {});
    for (const [name, state] of Object.entries(savedReconnecting ?? {})) {
      if (state?.removed === true && state.machine?.name === name && typeof state.machine.target === "string" && state.machine.target) {
        this.reconnecting[name] = { ...state, busy: false };
      }
    }
    const savedFolded = readSetting("machines.folded", []);
    this.folded = new Set(Array.isArray(savedFolded) ? savedFolded : []);
    this.lastLayoutChoice = layoutUnreachableChoice();
    this.hidePref = parseHidePref(readSetting(HIDE_UNREACHABLE_STORAGE_KEY, null));
    this.reconcileHideUnreachable();
    this.refreshMachines(cx);
    cx.timer.every(15000, (cx) => windowHidden() || this.refreshMachines(cx));
    cx.timer.every(250, (cx) => windowHidden() || this.checkNew(cx));
  }

  reconcileHideUnreachable() {
    const layoutChoice = layoutUnreachableChoice();
    if (layoutChoice !== null && layoutChoice !== this.lastLayoutChoice) {
      return this.setHideUnreachable(layoutChoice === "hide");
    }
    this.lastLayoutChoice = layoutChoice;
    const sharedPref = parseHidePref(shared(HIDE_UNREACHABLE_SHARED_KEY));
    const active = currentPreference({ layoutChoice, localPref: this.hidePref, sharedPref });
    if (active && active !== this.hidePref) {
      this.hidePref = active;
      saveSetting(HIDE_UNREACHABLE_STORAGE_KEY, active);
    }
    this.hideUnreachable = active?.hide ?? (layoutChoice === "hide");
  }

  setHideUnreachable(next, cx = null) {
    const value = Boolean(next);
    const layoutChoice = layoutUnreachableChoice();
    const record = { hide: value, baseLayout: layoutChoice, at: Date.now() };
    this.lastLayoutChoice = layoutChoice;
    this.hidePref = record;
    this.hideUnreachable = value;
    saveSetting(HIDE_UNREACHABLE_STORAGE_KEY, record);
    setShared(HIDE_UNREACHABLE_SHARED_KEY, record);
    cx?.notify();
  }

  checkNew(cx) {
    const now = Date.now();
    const sp = spaces();
    for (const s of sp) if (!this.shown.has(s.id)) this.born[s.id] ??= now;
    const live = readMachines();
    const reconnected = live.some((m) => m.name && m.layout === "ready" && !this.ready.get(m.name) &&
      this.machines.some((k) => k.name === m.name && !["connected", "online"].includes(norm(k.state))));
    const due = this.due(now, sp, panes(), live);
    if (reconnected) this.refreshMachines(cx);
    if (due.size) this.refreshGit(due, cx);
    if (reconnected || sp.some((s) => !this.shown.has(s.id))) cx.notify();
  }

  due(now, sp, ps, live = readMachines()) {
    /** @type {Record<string, string>} */
    const at = {};
    for (const s of sp) {
      const reach = spaceReachability(s, live, this.machines, this.reconnecting);
      if (reach.state === "connected") at[s.id] = where(s, ps);
    }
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
      const key = at[spaceOf[p.tab].id];
      if (keys.has(key) && this.busy[p.pane] && !busy[p.pane]) this.sameRepo(key, keys).forEach((k) => due.add(k));
    }
    this.busy = busy;
    for (const m of live) {
      const key = m?.name ?? null;
      const ready = m?.layout === "ready";
      if (ready && this.ready.get(key) === false) for (const k of keys) if (JSON.parse(k)[0] === key) due.add(k);
      this.ready.set(key, ready);
    }
    if (window()?.active) {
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
    if (checking() || this.polling) return;
    this.polling = true;
    cx.spawn(async (cx) => {
      try {
        this.machines = await this.machineList();
        for (const m of this.machines) {
          if (this.reconnecting[m.name] && !this.reconnecting[m.name].busy) {
            delete this.reconnecting[m.name];
            saveSetting("machines.reconnecting", this.reconnecting);
          }
        }
      } catch {
        this.machines.length = 0;
      } finally {
        this.polling = false;
      }
      cx.notify();
    });
  }

  async machineList() {
    const r = await hc(["machine", "ls", "--json"]);
    const list = r.code === 0 && safeParseJson(r.stdout, null)?.machines;
    if (!Array.isArray(list)) throw new Error("Cannot verify the current machine list.");
    return list.filter((m) => !m.temporary);
  }

  reconnect(machine, cx) {
    const name = machine.name;
    if (this.reconnecting[name]?.busy) return;
    const state = (this.reconnecting[name] ??= { machine, removed: false });
    state.busy = true;
    state.error = null;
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
        const current = (await this.machineList()).find((m) => m.name === name);
        if (state.removed ? current : !isRebuiltMachine(current) || current.target !== machine.target ||
          current.via !== machine.via || current.session !== machine.session || current.why !== machine.why) {
          throw new Error("Machine changed. Review it in Manage machine.");
        }
        if (!state.removed) {
          await ask(["machine", "rm", name]);
          state.removed = true;
          saveSetting("machines.reconnecting", this.reconnecting);
        }
        const args = ["machine", "add"];
        if (machine.via) args.push("--via", machine.target);
        else args.push(machine.target);
        args.push("--name", name);
        if (machine.session) args.push("--session", machine.session);
        if (machine.temporary) args.push("--temp");
        await ask(args);
        this.folded.delete(name);
        saveSetting("machines.folded", [...this.folded]);
        delete this.reconnecting[name];
      } catch (e) {
        state.error = String(e.message ?? e);
        state.busy = false;
      }
      saveSetting("machines.reconnecting", this.reconnecting);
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

  ordered(filterText = "", liveMachines = readMachines()) {
    const sp = spaces(), ps = panes();
    const ready = (w, reach) =>
      this.shown.has(w.id) || !place(w, ps) || !reach.reachable || where(w, ps) in this.git || Date.now() - (this.born[w.id] ??= Date.now()) > 1500;
    const q = filterText.trim().toLowerCase();
    const matches = (w, g) => {
      if (!q) return true;
      const hay = [w.name, w.machine ?? "local", w.branch ?? "", g?.name ?? "", g?.branch ?? ""].join(" ").toLowerCase();
      return hay.includes(q);
    };
    const allShown = sp
      .map((w, i) => {
        const reach = spaceReachability(w, liveMachines, this.machines, this.reconnecting);
        if (!this.shown.has(w.id) && ready(w, reach)) this.shown.add(w.id);
        const hiddenByReach = this.hideUnreachable && !reach.reachable && !w.active;
        const preservedActive = this.hideUnreachable && !reach.reachable && Boolean(w.active);
        return { w, i, g: this.git[where(w, ps)] ?? null, reach, hiddenByReach, preservedActive };
      })
      .filter((r) => this.shown.has(r.w.id));

    const matched = allShown.filter((r) => matches(r.w, r.g));
    const hiddenMatchingSpaces = matched.filter((r) => r.hiddenByReach).length;
    const unreachableSpacesTotal = allShown.filter((r) => !r.reach.reachable).length;
    const hiddenUnreachableSpaces = allShown.filter((r) => r.hiddenByReach).length;
    const list = matched.filter((r) => !r.hiddenByReach);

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
    return { rows: out, hiddenMatchingSpaces, unreachableSpacesTotal, hiddenUnreachableSpaces };
  }

  spaceAgentStats(sp = spaces(), liveMachines = readMachines()) {
    const liveAgents = agents();
    const liveTerminals = readTerminals();
    const published = shared(AGENT_STATES_SHARED_KEY);
    const now = Date.now();
    const map = new Map();
    for (const s of sp) {
      const reach = spaceReachability(s, liveMachines, this.machines, this.reconnecting);
      map.set(s.id, spaceWorkSummary(s, liveAgents, liveTerminals, published, reach.reachable, now));
    }
    return map;
  }

  chip(t, text, color, spin = false, label = text) {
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
      .role("status")
      .accessibility_label(label)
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
      .role("button")
      .tab_index(0)
      .accessibility_label(tip)
      .hover((s) => s.bg(danger ? t.blocked : t.hover).text_color(danger ? (t.accent_foreground ?? "#ffffff") : t.foreground))
      .tooltip(tip)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_mouse_up("left", (_e, cx) => cx.stop_propagation())
      .on_click((e, cx) => {
        cx.stop_propagation();
        onClick(e, cx);
      })
      .on_key_down((e, cx) => {
        if (!isActivateKey(e)) return;
        cx.stop_propagation();
        onClick(e, cx);
      })
      .child(child);
  }

  grouped(t, collapsed, rows, statsMap, liveMachines = readMachines()) {
    const totalRows = rows.length;
    const posOf = new Map(rows.map((r, idx) => [r.w.id, idx + 1]));
    const draw = (r) => (collapsed ? this.compact(r, t, statsMap, posOf.get(r.w.id), totalRows) : this.row(r, t, statsMap, posOf.get(r.w.id), totalRows));
    const allRemote = [
      ...new Set([
        ...spaces().map((s) => s.machine).filter(Boolean),
        ...liveMachines.map((m) => m.name).filter(Boolean),
        ...this.machines.map((m) => m.name).filter(Boolean),
        ...Object.keys(this.reconnecting),
      ]),
    ].sort();
    const loading = (m) => {
      const l = liveMachines.find((k) => k.name === m)?.layout;
      return (
        l === "loading" ||
        (!l && this.machines.some((k) => k.name === m && norm(k.state) === "connected")) ||
        spaces().some((s) => (s.machine ?? null) === m && !this.shown.has(s.id))
      );
    };
    const loadingRow = (m) =>
      div()
        .id(`machine-loading-${m ?? "local"}`)
        .h(30)
        .flex_none()
        .px(10)
        .flex()
        .items_center()
        .text_size(12.5)
        .text_color(t.dim)
        .role("status")
        .accessibility_label(`Loading spaces on ${m ?? "this computer"}`)
        .child(collapsed ? "…" : "Loading spaces…");

    let unreachableMachinesTotal = 0;
    let hiddenUnreachableMachines = 0;
    const visibleRemote = [];
    for (const m of allRemote) {
      const reach = machineReachability(m, liveMachines, this.machines, this.reconnecting);
      const mine = rows.filter((r) => (r.w.machine ?? null) === m);
      if (!reach.reachable) unreachableMachinesTotal += 1;
      if (this.hideUnreachable && !reach.reachable && mine.length === 0) {
        hiddenUnreachableMachines += 1;
        continue;
      }
      visibleRemote.push(m);
    }

    if (!visibleRemote.length) {
      return {
        elements: loading(null) && !rows.length ? [loadingRow(null)] : rows.map(draw),
        contentPx: rows.reduce((s, r) => s + rowHeight(r) + 2, 0),
        hasRemote: allRemote.length > 0,
        unreachableMachinesTotal,
        hiddenUnreachableMachines,
      };
    }

    const machineNames = [null, ...visibleRemote];
    let contentPx = 0;
    const elements = machineNames.flatMap((m) => {
      const mine = rows.filter((r) => (r.w.machine ?? null) === m);
      const repair = this.reconnecting[m];
      const machine = this.machines.find((k) => k.name === m) ?? repair?.machine;
      const reach = machineReachability(m, liveMachines, this.machines, this.reconnecting);
      const connected = reach.state === "connected";
      const rebuilt = reach.rebuilt;
      const login = !reach.reachable && reach.needsLogin ? `hc machine login ${m}` : null;
      const folded = this.folded.has(m);
      const machineLabel = m ?? "This computer";
      const stateText = connected ? "connected" : rebuilt ? "rebuilt, needs reconnect" : reach.state.replace(/_/g, " ");
      const toggleFold = (_e, cx) => {
        folded ? this.folded.delete(m) : this.folded.add(m);
        saveSetting("machines.folded", [...this.folded]);
        cx.notify();
      };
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
        .text_color(connected ? t.muted : t.dim)
        .cursor_pointer()
        .role("button")
        .tab_index(0)
        .accessibility_label(`${machineLabel}, ${mine.length} space${mine.length === 1 ? "" : "s"}, ${stateText}, ${folded ? "collapsed" : "expanded"}`)
        .tooltip(`${machineLabel} · ${stateText}`)
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        .on_click(toggleFold)
        .on_key_down((e, cx) => {
          if (!isActivateKey(e)) return;
          cx.stop_propagation();
          toggleFold(e, cx);
        })
        .child(svg(`mods/workspace-chrome/${m ? "server" : "monitor"}.svg`).size(13).flex_none().text_color(connected ? t.muted : t.dim))
        .when(collapsed, (el) => el.child(div().size(6).rounded(3).flex_none().bg(connected ? t.done : rebuilt ? t.blocked : reach.connecting ? t.working : t.dim)))
        .when(!collapsed, (el) =>
          el
            .child(div().flex_1().min_w(0).truncate().child(machineLabel))
            .child(div().text_size(11.5).text_color(t.dim).flex_none().child(String(mine.length)))
            .when(!connected && !rebuilt, (el) =>
              el.child(
                div()
                  .px(5)
                  .h(18)
                  .rounded(4)
                  .bg(reach.connecting ? t.working + "22" : t.raised)
                  .text_size(10.5)
                  .text_color(reach.connecting ? t.working : t.dim)
                  .flex()
                  .items_center()
                  .flex_none()
                  .child(reach.state.replace(/_/g, " ")),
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
                      .cursor_pointer()
                      .role("button")
                      .tab_index(0)
                      .accessibility_label(`Reconnect to rebuilt machine ${m}`)
                      .hover((s) => s.bg(t.accent).text_color(t.accent_foreground ?? "#ffffff"))
                      .tooltip(repair?.error || "This machine was rebuilt or replaced. Click to connect to the new one.")
                      .on_click((_e, cx) => {
                        cx.stop_propagation();
                        this.reconnect(machine, cx);
                      })
                      .on_key_down((e, cx) => {
                        if (!isActivateKey(e)) return;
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
                  .cursor_pointer()
                  .role("button")
                  .tab_index(0)
                  .accessibility_label(`New space on ${m ?? "this computer"}`)
                  .hover((s) => s.bg(t.raised).text_color(t.foreground))
                  .tooltip(`New space on ${m ?? "this computer"}`)
                  .on_click((_e, cx) => {
                    cx.stop_propagation();
                    run("space.new", { machine: m ?? "" });
                  })
                  .on_key_down((e, cx) => {
                    if (!isActivateKey(e)) return;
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
                .bg(connected ? t.done : rebuilt ? t.blocked : reach.connecting ? t.working : t.dim)
                .tooltip(connected ? "Connected" : rebuilt ? "Needs reconnect" : reach.state.replace(/_/g, " ")),
            )
            .child(svg(`mods/workspace-chrome/chevron-${folded ? "right" : "down"}.svg`).size(12).flex_none().text_color(t.dim)),
        );
      const loginGuide = !collapsed && login
        ? [
            v_flex()
              .px(8)
              .pb(6)
              .gap(3)
              .flex_none()
              .child(div().text_size(11).text_color(t.blocked).child("Needs login: run"))
              .child(
                h_flex()
                  .gap(5)
                  .items_center()
                  .child(div().flex_1().min_w(0).truncate().tooltip(login).text_size(11).text_color(t.muted).child(login))
                  .child(
                    div()
                      .id(`machine-login-copy-${m}`)
                      .flex_none()
                      .px(6)
                      .h(20)
                      .rounded(4)
                      .flex()
                      .items_center()
                      .text_size(11)
                      .text_color(t.foreground)
                      .bg(t.raised)
                      .cursor_pointer()
                      .role("button")
                      .tab_index(0)
                      .accessibility_label(`Copy login command for ${m}`)
                      .hover((s) => s.bg(t.hover))
                      .on_click((_e, cx) => {
                        cx.stop_propagation();
                        cx.write_to_clipboard?.(login);
                        this.copiedLogin = login;
                        cx.notify();
                      })
                      .on_key_down((e, cx) => {
                        if (!isActivateKey(e)) return;
                        cx.stop_propagation();
                        cx.write_to_clipboard?.(login);
                        this.copiedLogin = login;
                        cx.notify();
                      })
                      .child(this.copiedLogin === login ? "Copied" : "Copy"),
                  ),
              ),
          ]
        : [];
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
        .role("button")
        .tab_index(0)
        .accessibility_label(`New space on ${m ?? "this computer"}`)
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        .on_click(() => run("space.new", { machine: m ?? "" }))
        .on_key_down((e, cx) => {
          if (!isActivateKey(e)) return;
          cx.stop_propagation();
          run("space.new", { machine: m ?? "" });
        })
        .child(svg("mods/workspace-chrome/plus.svg").size(13))
        .when(!collapsed, (el) => el.child("New space here"));
      if (!collapsed && rebuilt && mine.length === 0) return [head];
      if (!folded) {
        if (loginGuide.length) contentPx += 38;
        if (mine.length) contentPx += mine.reduce((s, r) => s + rowHeight(r) + 2, 0);
        else if (reach.reachable) contentPx += 32;
      }
      return [
        head,
        ...loginGuide,
        ...(folded ? [] : mine.length ? mine.map(draw) : reach.reachable ? [loading(m) ? loadingRow(m) : empty] : []),
      ];
    });
    return { elements, contentPx, hasRemote: allRemote.length > 0, unreachableMachinesTotal, hiddenUnreachableMachines };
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

  statusBadges(w, stats, reach, t) {
    if (!reach.reachable) {
      const stateWord = reach.state.replace(/_/g, " ");
      return h_flex()
        .flex_none()
        .h(20)
        .px(6)
        .items_center()
        .rounded(5)
        .bg(t.raised)
        .text_size(10.5)
        .font_medium()
        .text_color(t.dim)
        .tooltip(`${w.machine ? `${w.machine} is ` : ""}${stateWord}`)
        .child(reach.rebuilt ? "Rebuilt" : "Offline");
    }
    const blocked = stats?.blocked ?? 0;
    const done = stats?.done ?? 0;
    const working = stats?.working ?? 0;
    const paused = stats?.paused ?? 0;
    const yourTurn = stats?.yourTurn ?? 0;
    if (!blocked && !done && !working && !paused && !yourTurn) return null;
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
      )
      .when(!blocked && !done && !working && paused > 0, (el) =>
        el.child(
          h_flex()
            .h(20)
            .px(6)
            .items_center()
            .rounded(5)
            .bg(t.raised)
            .text_size(10.5)
            .font_medium()
            .text_color(t.muted)
            .tooltip(`${paused} paused session${paused === 1 ? "" : "s"}`)
            .child("Paused"),
        ),
      )
      .when(!blocked && !done && !working && !paused && yourTurn > 0, (el) =>
        el.child(
          h_flex()
            .h(20)
            .px(6)
            .items_center()
            .rounded(5)
            .bg(t.raised)
            .text_size(10.5)
            .font_medium()
            .text_color(t.muted)
            .tooltip(`${yourTurn} session${yourTurn === 1 ? "" : "s"} waiting for your turn`)
            .child("Your turn"),
        ),
      );
  }

  row({ w, i, g, tree, reach, preservedActive }, t, statsMap, pos = 1, total = 1) {
    const on = Boolean(w.active);
    const isHovered = this.hovered === w.id;
    const confirming = this.confirmClose === w.id;
    const stats = statsMap.get(w.id);
    const st = stats?.status ?? (reach.reachable ? w.status : "unreachable");
    const fromIndex = this.pressed === null ? -1 : spaces().findIndex((s) => s.id === this.pressed);
    const barColor =
      st === "blocked"
        ? t.blocked
        : st === "done"
          ? t.done
          : st === "working"
            ? t.working
            : on
              ? t.accent
              : st === "unreachable"
                ? t.dim
                : null;

    const tail = reach.reachable ? this.gitTail(g, tree, w.name, t) : null;
    const badges = this.statusBadges(w, stats, reach, t);
    const a11yLabel = spaceAccessibleLabel(w, stats, g, reach, preservedActive);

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
      .role(tree ? "tree_item" : "list_item")
      .aria_selected(on)
      .set_position(pos, total)
      .tab_index(0)
      .accessibility_label(a11yLabel)
      .when(on, (el) => el.bg(t.selected))
      .when(!on && st === "blocked", (el) => el.bg(t.blocked + "10"))
      .when(!on, (el) => el.hover((s) => s.bg(t.hover)))
      .when(!reach.reachable && !on, (el) => el.opacity(0.75))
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
      .when(this.pressed === w.id && this.over !== w.id, (el) => el.opacity(0.5))
      .when(this.pressed !== null && this.over === w.id && this.pressed !== w.id, (el) =>
        el.child(
          div()
            .absolute()
            .left(0)
            .right(0)
            .h(2)
            .bg(t.accent)
            .when(fromIndex !== -1 && fromIndex < i, (line) => line.bottom(0))
            .when(fromIndex !== -1 && fromIndex > i, (line) => line.top(0)),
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
        this.pressed = w.id;
        this.over = w.id;
      })
      .on_mouse_move((_e, cx) => {
        const source = spaces().find((s) => s.id === this.pressed);
        const over = source && (source.machine ?? null) === (w.machine ?? null) ? w.id : null;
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
        const live = spaces();
        const targetIndex = live.findIndex((s) => s.id === w.id);
        const source = live.find((s) => s.id === from);
        if (from !== null && over === w.id && from !== w.id && source && targetIndex !== -1 && (source.machine ?? null) === (w.machine ?? null)) {
          run("space.move", { id: from, index: targetIndex + 1 });
        } else if (from === w.id && targetIndex !== -1) {
          run("space.select", { id: w.id });
        }
        cx.notify();
      })
      .on_key_down((e, cx) => {
        if (e.key === "escape" && this.confirmClose === w.id) {
          cx.stop_propagation();
          this.confirmClose = null;
          cx.notify();
          return;
        }
        if (isActivateKey(e)) {
          cx.stop_propagation();
          if (spaces().some((s) => s.id === w.id)) run("space.select", { id: w.id });
        }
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
              .when(on || st === "blocked" || st === "done", (el) => el.font_semibold())
              .when(!on && st !== "blocked" && st !== "done", (el) => el.font_medium())
              .text_color(!reach.reachable ? t.muted : on ? t.foreground : tree ? t.muted : t.foreground)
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
                    .when(reach.reachable, (r) =>
                      r.child(
                        this.hoverBtn(t, `sp-tab-${w.id}`, svg("mods/workspace-chrome/plus.svg").size(12), `New tab in ${w.name}`, () => {
                          run("space.select", { id: w.id });
                          run("tab.new", { space: w.id });
                        }),
                      ),
                    )
                    .when(reach.reachable, (r) =>
                      r.child(
                        this.hoverBtn(t, `sp-ren-${w.id}`, svg("mods/workspace-chrome/square-pen.svg").size(12), `Rename ${w.name}`, () =>
                          run("space.rename", { id: w.id }),
                        ),
                      ),
                    )
                    .child(
                      this.hoverBtn(
                        t,
                        `sp-cls-${w.id}`,
                        svg("mods/workspace-chrome/x.svg").size(12),
                        `Close ${w.name}…`,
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
                        .text_color(t.accent_foreground ?? "#ffffff")
                        .flex()
                        .items_center()
                        .cursor_pointer()
                        .role("button")
                        .tab_index(0)
                        .accessibility_label(`Confirm closing space ${w.name} and its terminals`)
                        .tooltip("Confirm closing this space and its terminals")
                        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
                        .on_mouse_up("left", (_e, cx) => cx.stop_propagation())
                        .on_click((_e, cx) => {
                          cx.stop_propagation();
                          this.confirmClose = null;
                          run("space.close", { id: w.id, confirmed: true });
                          cx.notify();
                        })
                        .on_key_down((e, cx) => {
                          if (!isActivateKey(e)) return;
                          cx.stop_propagation();
                          this.confirmClose = null;
                          run("space.close", { id: w.id, confirmed: true });
                          cx.notify();
                        })
                        .child("Close?"),
                    )
                    .child(
                      this.hoverBtn(t, `sp-cancel-${w.id}`, svg("mods/workspace-chrome/x.svg").size(11), "Cancel close", (_e, cx) => {
                        this.confirmClose = null;
                        cx.notify();
                      }),
                    ),
                ),
            ),
          ),
      );
  }

  compact({ w, i, reach, preservedActive }, t, statsMap, pos = 1, total = 1) {
    const stats = statsMap.get(w.id);
    const st = stats?.status ?? (reach.reachable ? w.status : "unreachable");
    const dotColor = st === "unreachable" ? t.dim : st && st !== "idle" && st !== "your_turn" && st !== "paused" ? tone(t, st) : null;
    const a11yLabel = spaceAccessibleLabel(w, stats, null, reach, preservedActive);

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
      .role("list_item")
      .aria_selected(Boolean(w.active))
      .set_position(pos, total)
      .tab_index(0)
      .accessibility_label(a11yLabel)
      .tooltip(`${i + 1}. ${a11yLabel}`)
      .when(w.active, (el) => el.bg(t.selected))
      .when(!reach.reachable && !w.active, (el) => el.opacity(0.75))
      .hover((s) => s.bg(t.hover))
      .on_click(() => run("space.select", { id: w.id }))
      .on_key_down((e, cx) => {
        if (!isActivateKey(e)) return;
        cx.stop_propagation();
        run("space.select", { id: w.id });
      })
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

  unreachableToggle(t, collapsed, hiddenCount, unreachableCount, cx) {
    const on = this.hideUnreachable;
    const label = on
      ? hiddenCount > 0
        ? `${hiddenCount} hidden`
        : "Online only"
      : unreachableCount > 0
        ? `Hide ${unreachableCount} offline`
        : "Hide offline";
    const tip = on
      ? hiddenCount > 0
        ? `Hiding ${hiddenCount} unreachable item${hiddenCount === 1 ? "" : "s"}. Reconnected spaces reappear automatically. Click to show all.`
        : "Hide unreachable spaces is on. Reconnected spaces reappear automatically. Click to show all."
      : unreachableCount > 0
        ? `Hide ${unreachableCount} unreachable item${unreachableCount === 1 ? "" : "s"}. They reappear automatically when reconnected.`
        : "Hide unreachable spaces automatically when a remote host disconnects.";
    const a11y = `Hide unreachable spaces: ${on ? "on" : "off"}${hiddenCount > 0 ? `, ${hiddenCount} hidden` : unreachableCount > 0 ? `, ${unreachableCount} unreachable` : ""}. ${tip}`;
    const toggle = (_e, cx) => {
      cx.stop_propagation();
      this.setHideUnreachable(!on, cx);
    };
    if (collapsed) {
      return div()
        .id("spaces-toggle-unreachable")
        .size(24)
        .flex_none()
        .flex()
        .items_center()
        .justify_center()
        .rounded(6)
        .bg(on ? t.accent + "24" : t.raised)
        .text_size(10.5)
        .font_semibold()
        .text_color(on ? t.accent : t.muted)
        .cursor_pointer()
        .role("switch")
        .aria_selected(on)
        .tab_index(0)
        .accessibility_label(a11y)
        .tooltip(tip)
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        .on_click(toggle)
        .on_key_down((e, cx) => {
          if (!isActivateKey(e)) return;
          toggle(e, cx);
        })
        .child(hiddenCount > 0 ? String(hiddenCount) : on ? "●" : "○");
    }
    return h_flex()
      .id("spaces-toggle-unreachable")
      .h(20)
      .px(6)
      .gap(4)
      .flex_none()
      .items_center()
      .rounded(5)
      .bg(on ? t.accent + "22" : t.raised)
      .text_size(11)
      .font_medium()
      .text_color(on ? t.accent : t.muted)
      .cursor_pointer()
      .role("switch")
      .aria_selected(on)
      .tab_index(0)
      .accessibility_label(a11y)
      .tooltip(tip)
      .hover((s) => s.bg(on ? t.accent + "30" : t.hover).text_color(on ? t.accent : t.foreground))
      .on_click(toggle)
      .on_key_down((e, cx) => {
        if (!isActivateKey(e)) return;
        toggle(e, cx);
      })
      .child(label);
  }

  render(cx) {
    const t = theme();
    const collapsed = narrow();
    this.reconcileHideUnreachable();

    const palette = ["ansi6", "ansi3", "ansi4", "ansi5", "ansi2", "ansi1"];
    const sp = spaces();
    const liveMachines = readMachines();
    const ids = new Set(sp.map((p) => p.id));
    if (this.confirmClose && !ids.has(this.confirmClose)) this.confirmClose = null;
    if (this.pressed && !ids.has(this.pressed)) {
      this.pressed = null;
      this.over = null;
    }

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
    const { rows, hiddenMatchingSpaces, unreachableSpacesTotal, hiddenUnreachableSpaces } = this.ordered(filterText, liveMachines);
    const statsMap = this.spaceAgentStats(sp, liveMachines);
    const { elements, contentPx, hasRemote, unreachableMachinesTotal, hiddenUnreachableMachines } = this.grouped(t, collapsed, rows, statsMap, liveMachines);
    const hiddenTotal = hiddenUnreachableSpaces > 0 ? hiddenUnreachableSpaces : hiddenUnreachableMachines;
    const unreachableTotal = unreachableSpacesTotal > 0 ? unreachableSpacesTotal : unreachableMachinesTotal;
    const showFilterToggle = hasRemote || unreachableTotal > 0 || this.hideUnreachable;
    const extraBannerPx = !collapsed && rows.length === 0 && Boolean(filterText.trim()) ? 36 : 0;
    this.syncHeight(contentPx + extraBannerPx, cx);

    let blockedSpaces = 0, workingSpaces = 0, doneSpaces = 0, reachableCount = 0;
    for (const s of sp) {
      const st = statsMap.get(s.id);
      if (!st?.reachable) continue;
      reachableCount += 1;
      if (st.status === "blocked") blockedSpaces += 1;
      else if (st.status === "done") doneSpaces += 1;
      else if (st.status === "working") workingSpaces += 1;
    }
    const headerCount = this.hideUnreachable ? rows.length : sp.length;

    return v_flex()
      .id("omo-spaces-root")
      .size_full()
      .min_h(0)
      .bg(t.chrome)
      .text_size(13.5)
      .role("region")
      .accessibility_label("Spaces")
      .when(Boolean(this.handle), (el) => el.track_focus(this.handle))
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
                .child(div().text_size(12.5).font_semibold().text_color(t.muted).role("heading").aria_level(2).child("Spaces"))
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
                    .tooltip(this.hideUnreachable && hiddenUnreachableSpaces > 0 ? `${reachableCount} reachable of ${sp.length} spaces` : `${sp.length} spaces`)
                    .child(String(headerCount)),
                )
                .when(blockedSpaces > 0, (h) => h.child(this.chip(t, `${blockedSpaces} blocked`, t.blocked, false, `${blockedSpaces} space${blockedSpaces === 1 ? "" : "s"} need you`)))
                .when(doneSpaces > 0, (h) => h.child(this.chip(t, `${doneSpaces} done`, t.done, false, `${doneSpaces} space${doneSpaces === 1 ? "" : "s"} finished unseen`)))
                .when(workingSpaces > 0 && blockedSpaces === 0, (h) => h.child(this.chip(t, `${workingSpaces} active`, t.working, true, `${workingSpaces} space${workingSpaces === 1 ? "" : "s"} working`))),
            ),
          )
          .child(
            h_flex()
              .gap(4)
              .items_center()
              .flex_none()
              .when(showFilterToggle, (el) => el.child(this.unreachableToggle(t, collapsed, hiddenTotal, unreachableTotal, cx)))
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
                  .role("button")
                  .tab_index(0)
                  .accessibility_label("New space")
                  .tooltip("New space")
                  .hover((s) => s.bg(t.hover).text_color(t.foreground))
                  .on_click(() => run("space.new"))
                  .on_key_down((e, cx) => {
                    if (!isActivateKey(e)) return;
                    cx.stop_propagation();
                    run("space.new");
                  })
                  .child(svg("mods/workspace-chrome/plus.svg").size(14)),
              ),
          ),
      )
      .when(rows.length === 0 && Boolean(filterText.trim()) && !collapsed, (el) =>
        el.child(
          h_flex()
            .px(14)
            .py(8)
            .gap(8)
            .items_center()
            .justify_between()
            .child(
              div()
                .flex_1()
                .min_w(0)
                .truncate()
                .text_size(12.5)
                .text_color(t.dim)
                .child(
                  hiddenMatchingSpaces > 0
                    ? `No reachable spaces matching "${filterText.trim()}" (${hiddenMatchingSpaces} unreachable hidden)`
                    : `No spaces matching "${filterText.trim()}"`,
                ),
            )
            .when(hiddenMatchingSpaces > 0, (b) =>
              b.child(
                div()
                  .id("spaces-show-unreachable")
                  .h(22)
                  .px(8)
                  .flex_none()
                  .flex()
                  .items_center()
                  .rounded(5)
                  .bg(t.accent + "22")
                  .text_size(11)
                  .font_semibold()
                  .text_color(t.accent)
                  .cursor_pointer()
                  .role("button")
                  .tab_index(0)
                  .accessibility_label("Show hidden unreachable spaces")
                  .hover((s) => s.bg(t.accent).text_color(t.accent_foreground ?? "#ffffff"))
                  .on_click((_e, cx) => this.setHideUnreachable(false, cx))
                  .on_key_down((e, cx) => {
                    if (!isActivateKey(e)) return;
                    cx.stop_propagation();
                    this.setHideUnreachable(false, cx);
                  })
                  .child("Show unreachable"),
              ),
            ),
        ),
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
          .role("list")
          .accessibility_label("Spaces list")
          .on_mouse_up("left", (_e, cx) => {
            this.pressed = null;
            this.over = null;
            cx.notify();
          })
          .children(elements),
      );
  }
}
