// Agents in priority, by-space or by-host views; parents take their most urgent sub-agent's place.

import { View, div, image, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import {
  agents,
  terminals,
  panes,
  focused,
  spaces,
  machines,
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
  setBadge,
  checking,
} from "herdr";
import { remoteText } from "./remote.js";
import { keepWatching } from "./watch.js";

// Polling stops while macOS hides the window (another Space, minimized, covered); the next tick after it shows again catches up.
const windowHidden = () => window()?.visible === false;

const FILTER_KEY = "omo-sidebar.filter";
const AGENT_STATES_SHARED_KEY = "omo.agentStates";
const STALE_MS = 24 * 3600_000;
const HUD_FRESH_MS = 120_000;
// A host read Herdr dropped (a mod reload can strand one) never settles; after this long the file is read again.
const LOAD_MS = 10_000;

const readMachines = () => (typeof machines === "function" ? machines() : []) ?? [];
const readLayoutOptions = () => (typeof layoutOptions === "function" ? layoutOptions() : {}) ?? {};

export function splitAddress(address) {
  if (typeof address !== "string") return [null, ""];
  const idx = address.indexOf("/");
  return idx === -1 ? [null, address] : [address.slice(0, idx), address.slice(idx + 1)];
}

export function isSshTerminal(term) {
  const argv = term?.foreground?.argv?.length ? term.foreground.argv : term?.argv;
  return Array.isArray(argv) && /(^|[\\/])ssh(?:\.exe)?$/i.test(String(argv[0] ?? ""));
}

/**
 * Identity safety gate: OmO dashboard HUD/roster files belong only to a direct OmO session
 * on that terminal — never to an SSH child (whose launcher terminal id is not the remote session)
 * and never to a different agent/program that reused the same terminal id.
 */
export function canUseOmoDashboard(agent, term, pane) {
  if (isSshTerminal(term)) return false;
  const app = term?.report?.app ?? agent?.app ?? pane?.app ?? null;
  const prog = agent?.program?.key ?? pane?.program?.key ?? null;
  if (app && app !== "omo" && app !== "senpi") return false;
  if (!app && prog && prog !== "omo" && prog !== "senpi" && prog !== "agent") return false;
  return true;
}

export function isHostReachable(host, liveMachines = []) {
  if (!host) return true;
  const live = (liveMachines ?? []).find((m) => m?.name === host);
  return live?.layout !== "unavailable";
}

function isActivateKey(e) {
  return !Object.values(e?.modifiers ?? {}).some(Boolean) && ["enter", "space", " "].includes(e?.key);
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

/** @param {string} key */
function readPreference(key) {
  try {
    return parseJson(localStorage.getItem(key));
  } catch {
    return null;
  }
}

/** @param {string} key @param {unknown} value */
function savePreference(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    console.warn(`Agents: ${key} will only apply in this window.`);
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

// The sidebar's rail goes by its width, not a flag: dragging its edge narrows it too.
const narrow = () => (find(layout(), "sidebar")?.size?.px ?? Infinity) < 160;

// To the rail (on macOS wide enough for the traffic lights), or back to the width it had.
function toggleSidebar() {
  const width = find(layout(), "sidebar")?.size?.px;
  if (!narrow()) setShared("sidebar.width", width);
  setShared("sidebar.collapsed", !narrow());
  run("layout.resize", { id: "sidebar", px: narrow() ? (shared("sidebar.width") ?? 330) : window()?.platform === "macos" ? 76 : 44 });
}

const clean = (s) =>
  (s ?? "")
    .replace(/^(?:\[ [!.] \] |[✋⏳]\uFE0F?(?=\s)|(?!(?:\p{Emoji}\uFE0F|[#*]\u20E3))[^\p{L}\p{N}\p{Ps}\p{Pi}\p{Emoji_Presentation}])+/u, "")
    .trim();

function leadPanes(all) {
  const leads = new Map();
  for (const p of all ?? []) {
    if (!p?.terminal) continue;
    const current = leads.get(p.tab);
    if (!current || (!current.program?.agent && (p.program?.agent || (!current.focused && p.focused)))) leads.set(p.tab, p);
  }
  return leads;
}

function title(tab, l) {
  const prog = l?.program?.name;
  const live = clean(l?.pane_name || l?.title);
  const path = /^[~/]|^[A-Za-z]:\\/.test((l?.title ?? "").replace(/^[^\p{L}\p{N}~/]+/u, ""));
  const telling = live && live !== (l?.terminal ?? l?.address) && live !== prog && !path && !live.includes("@") && live.toLowerCase() !== l?.program?.key;
  return (tab.name === prog || !tab.named) && telling ? live : tab.name;
}

const RANK = { blocked: 4, done: 3, working: 2, idle: 1, unreachable: 0 };
export const kidStatus = (k, listed) => {
  if (listed.has(k.address)) return listed.get(k.address);
  const s = k.status;
  return s === "error" ? "blocked" : s === "done" ? "idle" : s;
};
const SORTS = [
  { id: "priority", label: "Priority", icon: "clock" },
  { id: "grouped", label: "Grouped by space", icon: "layers" },
  { id: "host", label: "Grouped by host", icon: "server" },
];
const hostOf = (a) => splitAddress(a?.address)[0];
const sortOf = () => SORTS.find((s) => s.id === shared("agents.sort")) ?? SORTS[0];
const SECTION = { 4: "Needs you", 3: "Done", 2: "Working", 1: "Idle", 0: "Unreachable" };
const SECTION_STATUS = { 4: "blocked", 3: "done", 2: "working" };

/**
 * Resolves an agent's accurate work/session state from Herdr status, identity-verified HUD,
 * terminal report, live sub-agents, focus-held done state, and host reachability.
 */
export function resolveAgentState(agent, { hud = null, term = null, children = [], machineReachable = true, held = null } = {}) {
  const host = hostOf(agent);
  if (!machineReachable) {
    return {
      status: "unreachable",
      pill: "Unreachable",
      detail: host ? `${host} unreachable` : "Host unreachable",
      bgSummary: null,
      yourTurn: false,
      paused: false,
      goalActive: false,
      blockedChildren: 0,
      firstBlockedChild: null,
    };
  }

  const sawDone = Boolean(agent?.address && agent.address === held?.address && held?.rank === RANK.done && agent.status === "idle");
  const nowText = typeof hud?.now === "string" ? hud.now.trim() : "";
  const goalStatus = typeof hud?.goal?.status === "string" ? hud.goal.status.trim().toLowerCase() : null;
  const parts = nowText ? nowText.split(" · ") : [];
  const primary = parts[0] ?? "";
  const bgSummary = parts.slice(1).join(" · ").replace(/ background jobs?/g, " bg") || null;

  const hudWaiting = /^waiting for your answer/i.test(primary);
  const hudPaused = /^paused\b/i.test(primary) || (goalStatus === "paused" && /^idle\b/i.test(primary));
  const hudIdle = /^idle\b/i.test(primary);
  const hudActivity = /^(?:running |thinking)/i.test(primary) ? primary : null;
  const goalBlocked = goalStatus === "blocked";
  const goalActive = goalStatus === "active";

  const blockedKids = (children ?? []).filter((c) => c.status === "blocked");
  const blockedChildren = blockedKids.length;
  const firstBlockedChild = agent.status === "blocked" || hudWaiting || goalBlocked ? null : blockedKids[0]?.address ?? null;
  const reportMsg = typeof term?.report?.msg === "string" && term.report.msg.trim() ? term.report.msg.trim() : null;

  if (agent.status === "blocked" || hudWaiting || goalBlocked) {
    return {
      status: "blocked",
      pill: hudWaiting ? "Needs answer" : goalBlocked ? "Goal blocked" : "Needs you",
      detail: hudWaiting ? "Waiting for your answer" : reportMsg || (goalBlocked ? hud?.goal?.objective || null : null),
      bgSummary,
      yourTurn: false,
      paused: false,
      goalActive: false,
      blockedChildren,
      firstBlockedChild,
    };
  }

  if (blockedChildren > 0) {
    return {
      status: "blocked",
      pill: "Helper blocked",
      detail: `${blockedChildren} helper${blockedChildren === 1 ? "" : "s"} need${blockedChildren === 1 ? "s" : ""} you`,
      bgSummary,
      yourTurn: false,
      paused: false,
      goalActive,
      blockedChildren,
      firstBlockedChild,
    };
  }

  if (sawDone || agent.status === "done") {
    return {
      status: "done",
      pill: "Done",
      detail: reportMsg,
      bgSummary: null,
      yourTurn: false,
      paused: false,
      goalActive: false,
      blockedChildren: 0,
      firstBlockedChild: null,
    };
  }

  if (hudPaused) {
    return {
      status: "idle",
      pill: "Paused",
      detail: bgSummary || "Paused",
      bgSummary,
      yourTurn: false,
      paused: true,
      goalActive: false,
      blockedChildren: 0,
      firstBlockedChild: null,
    };
  }

  if (hudIdle && !goalActive && (agent.status === "working" || agent.status === "idle")) {
    return {
      status: "idle",
      pill: "Your turn",
      detail: bgSummary,
      bgSummary,
      yourTurn: true,
      paused: false,
      goalActive: false,
      blockedChildren: 0,
      firstBlockedChild: null,
    };
  }

  if (agent.status === "working") {
    return {
      status: "working",
      pill: hudIdle && goalActive ? "Goal active" : "Working",
      detail: hudActivity || (hudIdle && goalActive ? bgSummary || "Goal active" : reportMsg),
      bgSummary,
      yourTurn: false,
      paused: false,
      goalActive,
      blockedChildren: 0,
      firstBlockedChild: null,
    };
  }

  return {
    status: "idle",
    pill: "Idle",
    detail: null,
    bgSummary: null,
    yourTurn: false,
    paused: false,
    goalActive: false,
    blockedChildren: 0,
    firstBlockedChild: null,
  };
}

export function agentAccessibleLabel(a, primaryName, state, rosterInfo, helpers, isPinned) {
  const parts = [primaryName || a.space_name || a.address];
  if (a.focused) parts.push("focused");
  if (a.program?.name && a.program.name !== primaryName) parts.push(a.program.name);
  const host = hostOf(a);
  if (host) parts.push(`on ${host}`);
  parts.push(state.pill);
  if (state.detail && state.detail !== state.pill) parts.push(state.detail);
  if (rosterInfo?.total > 0) {
    parts.push(rosterInfo.running > 0 ? `${rosterInfo.running} of ${rosterInfo.total} subagents running` : `${rosterInfo.total} subagents`);
  } else if (helpers?.count > 0) {
    parts.push(`${helpers.count} helper${helpers.count === 1 ? "" : "s"}`);
  }
  if (isPinned) parts.push("pinned");
  return parts.join(", ");
}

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
    const savedChanged = readPreference("changed");
    this.changed = savedChanged && typeof savedChanged === "object" && !Array.isArray(savedChanged) ? savedChanged : {};
    const savedPins = readPreference("pins");
    const choices = readPreference("helpers.folded");
    this.helperChoices = choices && typeof choices === "object" && !Array.isArray(choices) ? choices : {};
    this.pins = Array.isArray(savedPins) ? savedPins.filter((p) => typeof p === "string") : [];
    this.host = null;
    this.hovered = null;
    this.lastDesiredPx = null;
    this.lastPublishedKey = null;
    this.handle = typeof cx?.focus_handle === "function" ? cx.focus_handle() : null;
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
        const r = await exec("hostname", window()?.platform === "windows" ? [] : ["-s"]).catch((error) => ({ code: 1, stdout: String(error) }));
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
      this.cx = cx;
      this.updateBadge();
      cx.timer.every(2000, () => this.updateBadge());
    }
  }

  updateBadge() {
    const liveAgents = agents();
    const allTerminals = terminals();
    const liveMachines = readMachines();
    const listed = new Map(liveAgents.map((a) => [a.address, a.status]));
    const termByAddr = new Map(allTerminals.map((t) => [t.address, t]));
    const paneByTerm = new Map(panes().filter((p) => p.terminal).map((p) => [p.terminal, p]));
    const waiting = new Set();
    for (const a of liveAgents) {
      const host = hostOf(a);
      if (!isHostReachable(host, liveMachines)) continue;
      const term = termByAddr.get(a.address);
      const pane = paneByTerm.get(a.address);
      const hud = this.cx && canUseOmoDashboard(a, term, pane) ? this.readHud(a.address, this.cx) : null;
      const children = this.tree(allTerminals, a.address).map((s) => ({ address: s.t.address, status: kidStatus(s.t, listed) }));
      const resolved = resolveAgentState(a, { hud, term, children, machineReachable: true, held: this.held });
      if (resolved.status === "blocked") waiting.add(resolved.firstBlockedChild ?? a.address);
    }
    const text = waiting.size ? String(waiting.size) : null;
    if (text === this.badge) return;
    this.badge = text;
    setBadge(text);
  }

  close() {
    if (this.badge) setBadge(null);
  }

  readRoster(address, cx, hud = null) {
    if (!this.dir) return null;
    const [on, id] = splitAddress(address);
    const rel = `dashboard/roster/${safe(id)}.json`;
    const doc = readKey(this.rosterCache, this.rosterStale, this.rosterLoading, `${id}|${on ?? ""}`, () => this.readData(rel, on), cx);
    if (!doc || (typeof doc.updatedAt === "number" && Date.now() - doc.updatedAt > STALE_MS)) return null;
    if (hud?.sessionId && doc.sessionId && hud.sessionId !== doc.sessionId) return null;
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
      .role("menu")
      .accessibility_label(`Actions for ${address}`)
      .on_key_down((e, cx) => {
        if (e.key === "escape") {
          cx.stop_propagation();
          closeOverlay(props().overlay);
        }
      })
      .children(
        menuItems(address).map(([label, command, args], i) =>
          h_flex()
            .id(`agent-menu-${i}`)
            .h(32)
            .px(8)
            .rounded(7)
            .items_center()
            .cursor_pointer()
            .role("menu_item")
            .tab_index(0)
            .accessibility_label(label)
            .text_color(label.startsWith("Close") ? t.blocked : t.foreground)
            .hover((el) => el.bg(t.hover))
            .on_click(() => {
              closeOverlay(props().overlay);
              run(command, args);
            })
            .on_key_down((e, cx) => {
              if (!isActivateKey(e)) return;
              cx.stop_propagation();
              closeOverlay(props().overlay);
              run(command, args);
            })
            .child(label),
        ),
      );
  }

  readHud(address, cx) {
    if (!this.dir) return null;
    const [on, id] = splitAddress(address);
    const rel = `dashboard/hud/${safe(id)}.json`;
    const doc = readKey(this.hudCache, this.hudStale, this.hudLoading, `${id}|${on ?? ""}`, () => this.readData(rel, on), cx);
    const now = Date.now();
    return doc && typeof doc.updatedAt === "number" && Number.isFinite(doc.updatedAt) && now - doc.updatedAt < HUD_FRESH_MS && doc.updatedAt <= now + 60_000 ? doc : null;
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
    savePreference("changed", this.changed);
  }

  isPinned(a) {
    return Boolean(a?.pinned || this.pins.includes(a?.address));
  }

  togglePin(a, cx) {
    const pinned = this.isPinned(a);
    this.setPins(pinned ? this.pins.filter((p) => p !== a.address) : [...this.pins, a.address]);
    run("terminal.pin", { terminal: a.address, pinned: !pinned });
    this.hovered = null;
    cx.notify();
  }

  setPins(pins) {
    this.pins = pins;
    savePreference("pins", pins);
  }

  prunePins(all) {
    const machine = (addr) => splitAddress(addr)[0] ?? "";
    const heard = new Set(all.map((k) => machine(k.address)));
    const live = new Set(all.filter((k) => k.state === "live").map((k) => k.address));
    const kept = this.pins.filter((p) => !heard.has(machine(p)) || live.has(p));
    if (kept.length !== this.pins.length) this.setPins(kept);
  }

  since(a) {
    return typeof a?.since === "number" && Number.isFinite(a.since) && a.since > 0 ? a.since : (this.changed[a.address]?.at ?? 0);
  }

  hold(list) {
    const cur = list.find((a) => a.focused);
    const same = cur && cur.address === this.held?.address;
    if (!same || cur.status !== "idle") this.held = cur ? { address: cur.address, rank: RANK[cur.status] ?? 0 } : null;
  }

  sortMenu(t) {
    const on = sortOf().id;
    return v_flex()
      .w_full()
      .p(6)
      .bg(t.popover)
      .text_size(13)
      .role("menu")
      .accessibility_label("Sort agents")
      .on_key_down((e, cx) => {
        if (e.key === "escape") {
          cx.stop_propagation();
          closeOverlay(props().overlay);
        }
      })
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
            .role("menu_item_radio")
            .aria_selected(s.id === on)
            .tab_index(0)
            .accessibility_label(`Sort by ${s.label}${s.id === on ? ", selected" : ""}`)
            .text_color(t.foreground)
            .hover((el) => el.bg(t.hover))
            .on_click(() => {
              setShared("agents.sort", s.id);
              closeOverlay(props().overlay);
            })
            .on_key_down((e, cx) => {
              if (!isActivateKey(e)) return;
              cx.stop_propagation();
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

  focusAgent(a) {
    if (a?.pane) run("pane.focus", { pane: a.pane });
    else if (a?.address) run("agent.focus", { terminal: a.address });
  }

  tree(all, addr, lead = [], visited = new Set([addr])) {
    const kids = (all ?? []).filter((k) => k && k.parent === addr && k.state === "live" && k.address && !visited.has(k.address));
    return kids.flatMap((k, i) => {
      const last = i === kids.length - 1;
      const nextVisited = new Set(visited);
      nextVisited.add(k.address);
      return [
        { t: k, lines: [...lead, last ? "└" : "├"] },
        ...this.tree(all, k.address, [...lead, last ? "" : "│"], nextVisited),
      ];
    });
  }

  subRow(t, s, shown) {
    const k = s.t;
    const st = kidStatus(k, this.listed);
    const pic = icon(k.program, 14, t.foreground);
    const on = k.address === shown;
    const name = k.name || k.template || k.program?.name || k.address;
    const kept = this.listed.has(k.address);
    const activate = () => (kept ? run("pane.focus", { terminal: k.address }) : this.peek(k.address));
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
      .role("tree_item")
      .aria_selected(Boolean(on))
      .tab_index(0)
      .accessibility_label(`Subagent ${name}, ${st}, activate to ${kept ? "focus" : "peek"}`)
      .when(on, (el) => el.bg(t.raised))
      .hover((s) => s.bg(t.hover))
      .on_click(activate)
      .on_key_down((e, cx) => {
        if (!isActivateKey(e)) return;
        cx.stop_propagation();
        activate();
      })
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
      .child(div().flex_1().min_w(0).truncate().text_color(on ? t.foreground : t.muted).child(name))
      .child(this.statusPill(t, st, true));
  }

  statusPill(t, status, compact = false, label = null) {
    if (status === "unreachable") {
      if (compact) return div().size(7).mx(3).flex_none().rounded(4).bg(t.dim);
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
        .child(label || "Unreachable");
    }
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
        .when(!compact, (el) => el.child(label || "Needs you"));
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
        .when(!compact, (el) => el.child(label || "Working"));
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
        .when(!compact, (el) => el.child(label || "Done"));
    }
    if (compact) {
      return div().size(7).mx(3).flex_none().rounded(4).border(1.5).border_color(t.idle ?? t.dim);
    }
    const pausedOrTurn = label === "Paused" || label === "Your turn";
    return h_flex()
      .flex_none()
      .h(20)
      .px(7)
      .items_center()
      .rounded(5)
      .bg(t.raised)
      .text_size(11)
      .font_medium()
      .text_color(pausedOrTurn ? t.muted : t.dim)
      .child(label || "Idle");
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
      .role("button")
      .tab_index(0)
      .accessibility_label(tip)
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .tooltip(tip)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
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

  publishStates(rawList, stateByAddr, hudByAddr, now) {
    const published = {};
    const fingerprint = {};
    for (const a of rawList) {
      const st = stateByAddr.get(a.address);
      if (!st) continue;
      const entry = {
        address: a.address,
        space: a.space,
        machine: hostOf(a),
        sourceStatus: a.status,
        seq: a.seq,
        status: st.status,
        pill: st.pill,
        yourTurn: st.yourTurn,
        paused: st.paused,
        blockedChildren: st.blockedChildren,
        sessionId: hudByAddr.get(a.address)?.sessionId ?? null,
      };
      fingerprint[a.address] = entry;
      published[a.address] = { ...entry, updatedAt: now };
    }
    const key = JSON.stringify(fingerprint);
    if (key === this.lastPublishedKey && now - this.lastPublishedAt < 90_000) return;
    this.lastPublishedKey = key;
    this.lastPublishedAt = now;
    setShared(AGENT_STATES_SHARED_KEY, published);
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
    const collapsed = narrow();
    const sort = sortOf();
    const rawList = agents();
    this.listed = new Map(rawList.map((a) => [a.address, a.status]));
    const all = terminals();
    const allPanes = panes();
    const liveMachines = readMachines();
    const termByAddr = new Map(all.map((k) => [k.address, k]));
    const paneByTerm = new Map(allPanes.filter((p) => p.terminal).map((p) => [p.terminal, p]));
    const shown = focused()?.agent;
    const now = Date.now();
    this.track(rawList, now);
    this.hold(rawList);
    this.prunePins(all);

    const treeByAddr = new Map();
    const hudByAddr = new Map();
    const stateByAddr = new Map();
    for (const a of rawList) {
      const machineReachable = isHostReachable(hostOf(a), liveMachines);
      const subs = machineReachable ? this.tree(all, a.address) : [];
      treeByAddr.set(a.address, subs);
      const term = termByAddr.get(a.address) ?? null;
      const pane = paneByTerm.get(a.address) ?? null;
      const hud = machineReachable && canUseOmoDashboard(a, term, pane) ? this.readHud(a.address, cx) : null;
      hudByAddr.set(a.address, hud);
      const children = subs.map((s) => ({ address: s.t.address, status: kidStatus(s.t, this.listed) }));
      stateByAddr.set(a.address, resolveAgentState(a, { hud, term, children, machineReachable, held: this.held }));
    }
    this.publishStates(rawList, stateByAddr, hudByAddr, now);

    const nested = new Set(collapsed ? [] : rawList.flatMap((a) => (treeByAddr.get(a.address) ?? []).map((s) => s.t.address)));
    let list = rawList.filter((a) => this.isPinned(a) || !nested.has(a.address));

    const byPriority = sort.id === "priority";
    const byHost = sort.id === "host";
    const kidRank = (k) => {
      const s = kidStatus(k, this.listed);
      return RANK[s === "done" ? "idle" : s] ?? 0;
    };
    const urgency = new Map(
      list.map((a) => {
        const baseRank = RANK[stateByAddr.get(a.address).status] ?? 0;
        const subs = treeByAddr.get(a.address) ?? [];
        return [a.address, baseRank === 0 ? 0 : Math.max(baseRank, ...subs.map((s) => kidRank(s.t)))];
      }),
    );
    const rankOf = (a) => urgency.get(a.address) ?? 0;
    if (byPriority) list = [...list].sort((x, y) => rankOf(y) - rankOf(x) || this.since(y) - this.since(x) || y.seq - x.seq);
    const hostKey = (a) => hostOf(a) ?? "";
    if (byHost) list = [...list].sort((x, y) => hostKey(x).localeCompare(hostKey(y)));
    const hostLabel = (h) => h ?? this.host ?? "This computer";

    const pinned = list.filter((a) => this.isPinned(a));
    const rest = list.filter((a) => !this.isPinned(a));
    list = [...pinned, ...rest];
    setAgentOrder(list.map((a) => a.address));

    // Apply global sidebar filter if present
    const filterText = typeof shared(FILTER_KEY) === "string" ? String(shared(FILTER_KEY)).trim().toLowerCase() : "";
    const leads = leadPanes(allPanes);
    const tabCounts = new Map();
    for (const a of list) tabCounts.set(a.tab, (tabCounts.get(a.tab) ?? 0) + 1);
    const tabsById = new Map(spaces().flatMap((s) => s.tabs ?? []).map((tab) => [tab.id, tab]));
    const labels = new Map(
      list.map((a) => {
        const tab = tabsById.get(a.tab);
        const many = (tabCounts.get(a.tab) ?? 0) > 1;
        return [a.address, tab ? title(many ? { ...tab, named: false } : tab, many ? a : leads.get(a.tab)) : a.pane_name || a.title || a.program?.name || ""];
      }),
    );
    const label = (a) => labels.get(a.address) ?? "";
    const filteredList = filterText
      ? list.filter((a) => {
          const st = stateByAddr.get(a.address);
          const hay = [a.space_name, label(a), a.title, a.program?.name, a.address, hostOf(a) ?? "local", st?.pill, st?.detail].join(" ").toLowerCase();
          return hay.includes(filterText);
        })
      : list;

    const stateOf = (a) => stateByAddr.get(a.address) ?? resolveAgentState(a);
    const blockedAgents = list.filter((a) => stateOf(a).status === "blocked");
    const doneAgents = list.filter((a) => stateOf(a).status === "done");
    const workingAgents = list.filter((a) => stateOf(a).status === "working");
    const attentionTarget = blockedAgents[0] ?? doneAgents[0] ?? null;
    const attentionState = attentionTarget ? stateOf(attentionTarget) : null;
    const attentionJumpAddress = attentionState?.firstBlockedChild ?? attentionTarget?.address;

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

    const choices = this.helperChoices;
    const defaultFolded = readLayoutOptions().helpers === "folded";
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
        .role("button")
        .tab_index(toggle ? 0 : -1)
        .accessibility_label(`${count} helper${count === 1 ? "" : "s"}, ${folded ? "collapsed" : "expanded"}${toggle ? "" : " (locked open while blocked)"}`)
        .when(Boolean(toggle), (el) =>
          el
            .cursor_pointer()
            .hover((s) => s.bg(t.hover).text_color(t.foreground))
            .on_click(toggle)
            .on_key_down((e, cx) => {
              if (!isActivateKey(e)) return;
              cx.stop_propagation();
              toggle(e, cx);
            }),
        )
        .child(svg(`mods/workspace-chrome/chevron-${folded ? "right" : "down"}.svg`).size(11).flex_none())
        .child(String(count));
    };

    const totalVisible = filteredList.length;
    const posOf = new Map(filteredList.map((a, idx) => [a.address, idx + 1]));

    const row = (a, i, helpers) => {
      const state = stateOf(a);
      const st = state.status;
      const pic = icon(a.program, 15, t.foreground);
      const more = detail.get(a.address);
      const machine = hostOf(a);
      const term = termByAddr.get(a.address) ?? null;
      const pane = paneByTerm.get(a.address) ?? null;
      const hud = hudByAddr.get(a.address) ?? null;
      const rosterInfo = collapsed || st === "unreachable" || !canUseOmoDashboard(a, term, pane) ? null : this.readRoster(a.address, cx, hud);
      const isPinned = this.isPinned(a);
      const pos = posOf.get(a.address) ?? i + 1;

      if (collapsed) {
        contentPx += 34;
        const compactLabel = agentAccessibleLabel(a, a.space_name || label(a), state, null, helpers, isPinned);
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
          .role("list_item")
          .aria_selected(Boolean(a.focused))
          .set_position(pos, totalVisible)
          .tab_index(0)
          .accessibility_label(compactLabel)
          .tooltip(compactLabel)
          .when(a.focused, (el) => el.bg(t.selected))
          .when(st === "unreachable" && !a.focused, (el) => el.opacity(0.75))
          .hover((s) => s.bg(t.hover))
          .on_click(() => this.focusAgent(a))
          .on_key_down((e, cx) => {
            if (!isActivateKey(e)) return;
            cx.stop_propagation();
            this.focusAgent(a);
          })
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
          .child(this.statusPill(t, st, true, state.pill));
      }

      const when = this.since(a);
      const idle = (st === "idle" || st === "unreachable") && !a.focused;
      const isHovered = this.hovered === a.address;
      const full = byPriority || isPinned || byHost;
      const primaryName = full ? a.space_name || label(a) : more ?? (/^\d+$/.test(label(a)) ? a.program?.name || label(a) : label(a));
      const secondaryMeta = [
        full && more && more !== primaryName ? more : null,
        machine && !byHost ? machine : null,
        state.detail && state.detail !== state.pill ? state.detail : null,
        st !== "unreachable" && when ? duration(now - when) : null,
      ]
        .filter(Boolean)
        .join(" · ");

      const barColor =
        st === "blocked" ? t.blocked : st === "done" ? t.done : st === "working" ? t.working : a.focused ? t.accent : st === "unreachable" ? t.dim : null;

      const rowH = rosterInfo ? 54 : secondaryMeta ? 42 : 36;
      contentPx += rowH + 2;
      const rowA11y = agentAccessibleLabel(a, primaryName, state, rosterInfo, helpers, isPinned);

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
        .role("list_item")
        .aria_selected(Boolean(a.focused))
        .set_position(pos, totalVisible)
        .tab_index(0)
        .accessibility_label(rowA11y)
        .when(a.focused, (el) => el.bg(t.selected))
        .when(!a.focused && st === "blocked", (el) => el.bg(t.blocked + "10"))
        .when(!a.focused && st === "unreachable", (el) => el.opacity(0.75))
        .when(!a.focused, (el) => el.hover((s) => s.bg(t.hover)))
        .when(Boolean(barColor), (el) =>
          el.child(div().absolute().left(2).top(5).bottom(5).w(3).rounded(2).bg(barColor)),
        )
        .on_hover((on, cx) => {
          if (on) this.hovered = a.address;
          else if (this.hovered === a.address) this.hovered = null;
          cx.notify();
        })
        .on_click(() => this.focusAgent(a))
        .on_key_down((e, cx) => {
          if (isActivateKey(e)) {
            cx.stop_propagation();
            this.focusAgent(a);
          } else if (
            e.key === "p" &&
            (!e.keystroke || e.keystroke === "p") &&
            !e.modifiers?.platform &&
            !e.modifiers?.control &&
            !e.modifiers?.alt &&
            !e.modifiers?.function
          ) {
            cx.stop_propagation();
            this.togglePin(a, cx);
          } else if ((e.key === "left" || e.key === "right") && helpers.toggle) {
            if ((e.key === "left" && !helpers.folded) || (e.key === "right" && helpers.folded)) {
              cx.stop_propagation();
              helpers.toggle(e, cx);
            }
          }
        })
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
                .when(Boolean(helpers.toggle), (el) => el.on_click(helpers.toggle))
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
            .when(!isHovered, (el) => el.child(this.statusPill(t, st, false, state.pill)))
            .when(isHovered, (el) =>
              el.child(
                h_flex()
                  .flex_none()
                  .gap(4)
                  .items_center()
                  .child(
                    this.hoverBtn(t, `ag-focus-${a.address}`, svg("mods/workspace-chrome/terminal.svg").size(12), `Focus ${primaryName}`, () =>
                      run("agent.focus", { terminal: a.address }),
                    ),
                  )
                  .child(
                    this.hoverBtn(t, `ag-peek-${a.address}`, svg("mods/workspace-chrome/square.svg").size(12), `Peek ${primaryName}`, () =>
                      this.peek(a.address),
                    ),
                  )
                  .child(
                    this.hoverBtn(
                      t,
                      `pin-${a.address}`,
                      svg(`mods/workspace-chrome/${isPinned ? "pin-off" : "pin"}.svg`).size(12),
                      isPinned ? `Unpin ${primaryName}` : `Pin ${primaryName} to top`,
                      (_e, cx) => this.togglePin(a, cx),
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
                  .role("progress_indicator")
                  .accessibility_label(
                    `${Math.round(rosterInfo.progress * 100)}% complete, ${rosterInfo.running} of ${rosterInfo.total} subagents running`,
                  )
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
      const subs = collapsed ? [] : treeByAddr.get(a.address) ?? [];
      const top = subs
        .map((s) => kidStatus(s.t, this.listed))
        .reduce((m, s) => ((RANK[s] ?? 0) > (RANK[m] ?? 0) ? s : m), null);
      // A blocked helper temporarily opens the list without changing the person's choice.
      const folded = top !== "blocked" && (choices[a.address] ?? defaultFolded);
      const toggle =
        !subs.length || top === "blocked"
          ? null
          : (_e, cx) => {
              cx.stop_propagation();
              choices[a.address] = !folded;
              savePreference("helpers.folded", choices);
              cx.notify();
            };
      const r = row(a, i, { count: subs.length, top, folded, toggle });
      if (folded) return [r];
      contentPx += subs.length * 32;
      return [r, ...subs.map((s) => this.subRow(t, s, shown))];
    };

    const pinnedFiltered = filteredList.filter((a) => this.isPinned(a));
    const restFiltered = filteredList.filter((a) => !this.isPinned(a));
    const groups = pinnedFiltered.length ? [{ id: "pinned", label: "Pinned", status: null, members: pinnedFiltered }] : [];
    for (const a of restFiltered) {
      const r = rankOf(a);
      const id = byPriority ? `sec-${r}` : byHost ? `host-${hostKey(a)}` : `sp-${a.space}`;
      if (groups.at(-1)?.id === id) groups.at(-1).members.push(a);
      else
        groups.push({
          id,
          label: byPriority ? SECTION[r] ?? "Idle" : byHost ? hostLabel(hostOf(a)) : a.space_name || "",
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
        : g.members.reduce((m, a) => ((RANK[stateOf(a).status] ?? 0) > (RANK[m] ?? 0) ? stateOf(a).status : m), null);
      const toggleGroup = (_e, cx) => {
        open ? this.folded.add(g.id) : this.folded.delete(g.id);
        cx.notify();
      };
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
        .role("button")
        .tab_index(0)
        .accessibility_label(`${g.label}, ${g.members.length} agent${g.members.length === 1 ? "" : "s"}, ${open ? "expanded" : "collapsed"}`)
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        .on_click(toggleGroup)
        .on_key_down((e, cx) => {
          if (!isActivateKey(e)) return;
          cx.stop_propagation();
          toggleGroup(e, cx);
        })
        .when(byHost, (el) =>
          el.child(svg(`mods/workspace-chrome/${g.host === null ? "monitor" : "server"}.svg`).size(13).flex_none().text_color(t.muted)),
        )
        .child(div().truncate().text_color(t[g.status] ?? t.muted).child(g.label))
        .child(div().text_size(11.5).text_color(t.dim).child(String(g.members.length)))
        .child(div().flex_1())
        .when(!byPriority && (byHost || !open) && top && top !== "idle" && top !== "unreachable", (el) => el.child(this.statusPill(t, top, true)))
        .child(svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`).size(12).flex_none().text_color(t.dim));
    };

    const rows = collapsed
      ? filteredList.flatMap(withKids)
      : groups.flatMap((g) => [header(g), ...(this.folded.has(g.id) ? [] : g.members.flatMap(withKids))]);

    this.syncHeight(contentPx, cx);

    const attentionColor = blockedAgents.length > 0 ? t.blocked : t.done;
    const attentionLabel = [
      blockedAgents.length > 0 ? `${blockedAgents.length} ${blockedAgents.length === 1 ? "needs" : "need"} you` : null,
      doneAgents.length > 0 ? `${doneAgents.length} done unseen` : null,
    ]
      .filter(Boolean)
      .join(" · ");
    const jumpToAttention = () => {
      if (attentionJumpAddress) run("agent.focus", { terminal: attentionJumpAddress });
    };

    return v_flex()
      .id("omo-sidebar-agents-root")
      .size_full()
      .min_h(0)
      .bg(t.chrome)
      .border_t(1)
      .border_color(t.border)
      .text_size(13.5)
      .role("region")
      .accessibility_label("Agents")
      .when(Boolean(this.handle), (el) => el.track_focus(this.handle))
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
            .role("button")
            .tab_index(0)
            .accessibility_label(`Attention needed: ${attentionLabel}. Activate to jump to ${attentionTarget.space_name || attentionJumpAddress}`)
            .hover((s) => s.bg(attentionColor + "30"))
            .tooltip(`Click to jump to ${attentionTarget.space_name || attentionJumpAddress}`)
            .on_click(jumpToAttention)
            .on_key_down((e, cx) => {
              if (!isActivateKey(e)) return;
              cx.stop_propagation();
              jumpToAttention();
            })
            .child(
              div()
                .size(18)
                .rounded(5)
                .bg(attentionColor)
                .text_size(11)
                .font_bold()
                .text_color(t.accent_foreground ?? "#ffffff")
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
                .child(div().text_size(12.5).font_semibold().text_color(t.muted).role("heading").aria_level(2).child("Agents"))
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
                .when(blockedAgents.length > 0, (h) => h.child(this.chip(t, `${blockedAgents.length} needs you`, t.blocked, false, `${blockedAgents.length} agent${blockedAgents.length === 1 ? "" : "s"} need you`)))
                .when(workingAgents.length > 0, (h) => h.child(this.chip(t, `${workingAgents.length} working`, t.working, true, `${workingAgents.length} agent${workingAgents.length === 1 ? "" : "s"} working`)))
                .when(doneAgents.length > 0 && blockedAgents.length === 0, (h) => h.child(this.chip(t, `${doneAgents.length} done`, t.done, false, `${doneAgents.length} agent${doneAgents.length === 1 ? "" : "s"} finished unseen`))),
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
                .role("button")
                .tab_index(0)
                .accessibility_label(`Sort agents: ${sort.label}`)
                .hover((s) => s.bg(t.hover).text_color(t.foreground))
                .on_click(() => openOverlay({ mod: "omo-sidebar-agents", kind: "popup", width: 210, height: 180, props: { sortMenu: true } }))
                .on_key_down((e, cx) => {
                  if (!isActivateKey(e)) return;
                  cx.stop_propagation();
                  openOverlay({ mod: "omo-sidebar-agents", kind: "popup", width: 210, height: 180, props: { sortMenu: true } });
                })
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
          .role("list")
          .accessibility_label("Agents list")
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
                .role("button")
                .tab_index(0)
                .accessibility_label("Expand sidebar")
                .tooltip("Expand sidebar")
                .hover((s) => s.bg(t.hover).text_color(t.foreground))
                .on_click(toggleSidebar)
                .on_key_down((e, cx) => {
                  if (!isActivateKey(e)) return;
                  cx.stop_propagation();
                  toggleSidebar();
                })
                .child("»"),
            ),
        ),
      );
  }
}
