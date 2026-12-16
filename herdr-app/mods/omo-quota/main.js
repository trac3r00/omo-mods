// Quota: every provider account omo-mods tracks, in two tabs. Subscriptions: each limit window as a bar with a
// pace marker, the account's tier, forecast and cooldown, its paid headroom (Codex credits, Claude extra usage) and
// reset credits, and the provider's service status. APIs: local spend,
// Console budgets and balances. Reads omo-mods' usage folder (snapshot.json, state.json, routing.json, status.json).

import { View, div, image } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { appHome, exec, home, notify, readTextFile, theme, watchFolder, window } from "herdr";
import { liveSession, panelFocus, remoteNotice, remoteText } from "./remote.js";

// Redraws stop while macOS hides the window (another Space, minimized, covered); the next tick after it shows again catches up.
const windowHidden = () => window()?.visible === false;

// A host read Herdr dropped (a mod reload can strand one) never settles; after this long it is given up.
const LOAD_MS = 10_000;

// Herdr's folder watch fails three ways (herdr.d.ts, watchFolder): it rejects while 64 folders already wait, an idle
// watch can be reclaimed and go quiet, and a batch holding the folder itself means "refresh everything". keepWatching
// holds one watch on `folder` for good and calls onChange(paths, cx) for a batch, or onChange(null, cx) to read
// everything again (a failed, root or quiet watch). Call the returned check(cx) from a timer: a watch that heard
// nothing for QUIET_MS is cancelled and armed again.
const QUIET_MS = 15_000;
const RETRY_MS = 5_000;
// Windows watchers report canonical paths (including the extended-length prefix); auth watches the parent.
/** @param {string} path */
const watchPath = (path) => path.replaceAll("\\", "/").replace(/^\/\/\?\/UNC\//i, "//").replace(/^\/\/\?\//, "").replace(/\/+$/, "").replace(/\/[^/]+\/\.\.$/, "");
function keepWatching(cx, folder, onChange) {
  let watch = null;
  let heard = Date.now();
  cx.spawn(async (cx) => {
    for (;;) {
      let changed;
      try { watch = watchFolder(folder); changed = await watch; } catch { changed = null; }
      if (changed === null) { await onChange(null, cx); await cx.sleep(RETRY_MS); continue; }
      // [] is a cancelled watch (check already read everything); touching cx ends this loop in a closed copy.
      if (!changed.length) { await cx.sleep(0); continue; }
      heard = Date.now();
      const paths = changed.map(watchPath);
      await onChange(paths.includes(watchPath(folder)) ? null : paths, cx);
    }
  });
  return (cx) => {
    if (Date.now() - heard < QUIET_MS) return;
    heard = Date.now();
    watch?.cancel?.();
    onChange(null, cx);
  };
}

// paths.json names the data folder and the CLI; a read Herdr never answers gives up after LOAD_MS (usual folder, no CLI).
async function paths(cx) {
  const raw = await Promise.race([readTextFile(`${appHome()}/mods/omo-quota/paths.json`).catch(() => null), cx.sleep(LOAD_MS).then(() => null)]);
  return { dataDir: `${home()}/.omo/agent/omo-mods`, ...parseJsonSafe(raw) };
}

const PROVIDERS = {
  "chatgpt-subscription": "ChatGPT",
  "anthropic-subscription": "Claude",
  anthropic: "Anthropic API",
  openai: "OpenAI API",
  "opencode-go": "OpenCode Go",
  cursor: "Cursor",
  cpa: "CLIProxyAPI",
  opengateway: "OpenGateway",
  openrouter: "OpenRouter",
  xai: "xAI",
};
const ICONS = {
  "chatgpt-subscription": "icons/codex.svg",
  openai: "icons/codex.svg",
  "anthropic-subscription": "icons/claude.svg",
  anthropic: "icons/claude.svg",
  cursor: "icons/cursor.svg",
  "opencode-go": "icons/opencode.svg",
};
const TILES = { "anthropic-subscription": "#d9775726", anthropic: "#d9775726", "chatgpt-subscription": "#ffffff14", openai: "#ffffff14" };
const STATUS_PAGE = { "anthropic-subscription": "claude", anthropic: "claude", "chatgpt-subscription": "openai", openai: "openai" };
const WINDOW_SECONDS = { "5h": 5 * 3600, daily: 86400, weekly: 7 * 86400, monthly: 30 * 86400 };
const DEFAULT_PREFS = { order: [], hidden: [], hiddenLimits: [], onDemand: [], pins: [], expanded: [], compact: false, resetExact: false, alerts: false };
const MAX_PINS = 4;
const TABS = [["subscription", "Subscriptions"], ["api", "APIs"]];
const level = (t, used) => (used >= 92 ? t.ansi1 : used >= 80 ? t.ansi9 ?? t.ansi1 : used >= 60 ? t.ansi3 : t.ansi2);
const name = (provider) => PROVIDERS[provider] ?? provider;

function until(at, now) {
  const ms = at - now;
  if (!(ms > 0)) return "now";
  const m = Math.ceil(ms / 60000);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return h < 48 ? `${h}h ${m % 60}m` : `${Math.floor(h / 24)}d ${h % 24}h`;
}

function at(ms) {
  const d = new Date(ms);
  const day = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][d.getDay()];
  return `${day} ${d.getHours() % 12 || 12}:${String(d.getMinutes()).padStart(2, "0")} ${d.getHours() < 12 ? "AM" : "PM"}`;
}

function ago(ms) {
  const m = Math.floor(ms / 60000);
  return m < 1 ? "just now" : m < 60 ? `${m}m ago` : `${Math.floor(m / 60)}h ago`;
}

// Whole numbers with thousands separators (the mod runtime formats no locale).
const thousands = (n) => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ",");

function money(n, currency) {
  const v = typeof n === "number" ? n : 0;
  return currency === "USD" || !currency ? `$${v.toFixed(2)}` : `${v.toFixed(2)} ${currency}`;
}

function parseJsonSafe(raw) {
  try { return raw ? JSON.parse(raw) : {}; } catch { return {}; }
}

async function readJson(path) {
  const raw = await readTextFile(path).catch(() => null);
  try { return raw ? JSON.parse(raw) : null; } catch { return null; }
}

export default class OmoQuota extends View {
  init(_props, cx) {
    this.snapshot = null;
    this.state = null;
    this.routing = null;
    this.status = null;
    this.error = null;
    this.pins = {};
    this.pinsAt = 0;
    this.selection = {};
    this.sessionCache = new Map();
    this.sessionReadAt = new Map();
    this.sessionLoading = new Set();
    this.mode = localStorage.getItem("mode") === "left" ? "left" : "used";
    this.tab = localStorage.getItem("tab") === "api" ? "api" : "subscription";
    this.prefs = { ...DEFAULT_PREFS, ...parseJsonSafe(localStorage.getItem("prefs")) };
    this.alerted = parseJsonSafe(localStorage.getItem("alerted"));
    this.customizing = false;
    cx.spawn(async (cx) => {
      this.paths = await paths(cx);
      this.root = this.paths.dataDir;
      this.dir = `${this.root}/usage`;
      await this.load(cx);
      this.checkUsage = keepWatching(cx, this.dir, (changed, cx) => (!changed || changed.some((p) => /\/(snapshot|state|routing|status)\.json$/.test(p)) ? this.load(cx) : null));
      // The OmO folder holds every session's files, so a busy one can send a root batch often: pins are read again
      // for one at most every QUIET_MS (each read runs the omo-mods CLI).
      this.checkAuth = keepWatching(cx, `${this.root}/..`, (changed, cx) => {
        if (changed ? !changed.some((p) => /\/auth\.json$/.test(p)) : Date.now() - this.pinsAt < QUIET_MS) return null;
        return this.loadPins(cx);
      });
    });
    cx.timer.every(30000, (cx) => windowHidden() || cx.notify());
    cx.timer.every(3000, (cx) => { if (windowHidden()) return; this.checkUsage?.(cx); this.checkAuth?.(cx); this.refreshAccount(cx); });
  }

  // Poll the focused session without redrawing for unchanged files or HUD heartbeats.
  /** @param {import("gpui-kit").Context} cx */
  refreshAccount(cx) {
    const next = this.pick(cx);
    const prev = this.currentAccount;
    if (next?.provider !== prev?.provider || next?.name !== prev?.name || next?.on !== prev?.on) cx.notify();
  }

  sessionRead(key, load, cx) {
    if ((!this.sessionCache.has(key) || Date.now() - this.sessionReadAt.get(key) >= 3000) && !this.sessionLoading.has(key)) {
      this.sessionLoading.add(key);
      cx.spawn(async (cx) => {
        try { this.sessionCache.set(key, await load()); }
        catch { this.sessionCache.set(key, null); }
        finally { this.sessionReadAt.set(key, Date.now()); this.sessionLoading.delete(key); this.refreshAccount(cx); }
      });
    }
    return this.sessionCache.get(key);
  }

  pick(cx, focus = panelFocus()) {
    if (!this.root) return null;
    for (const address of focus.own) {
      const [on, id] = address.includes("/") ? address.split("/") : [null, address];
      const live = liveSession(address, focus.all.find(p => p.terminal === address), () => null);
      if (live?.report.ssh) return null;
      const hud = this.sessionRead(`hud|${address}`, async () => {
        const rel = `dashboard/hud/${id.replace(/[^\w.-]/g, "_")}.json`;
        return on ? parseJsonSafe(await remoteText(`.omo/agent/omo-mods/${rel}`, on)) : readJson(`${this.root}/${rel}`);
      }, cx);
      if (!hud || typeof hud.updatedAt !== "number" || Date.now() - hud.updatedAt >= 24 * 3600_000) {
        if (live) return null;
        continue;
      }
      if (hud.account && hud.account.provider === hud.provider) return { ...hud.account, on };
      // Existing sessions cannot be reloaded: consult their already-published session identity.
      const owner = !hud.sessionId ? this.sessionRead(`owner|${address}`, async () => {
        const rel = `dashboard/owners/${id.replace(/[^\w.-]/g, "_")}.json`;
        return on ? parseJsonSafe(await remoteText(`.omo/agent/omo-mods/${rel}`, on)) : readJson(`${this.root}/${rel}`);
      }, cx) : null;
      const sessionId = hud.sessionId || owner?.sessionId;
      if (!sessionId || !hud.provider) return null;
      const identity = this.sessionRead(`identity|${address}|${sessionId}`, async () => {
        const root = on ? ".omo/agent/omo-mods" : this.root;
        const readIdentity = async (path) => on ? parseJsonSafe(await remoteText(path, on)) : readJson(path);
        if (this.identityPath?.id === sessionId && this.identityPath.on === on) return readIdentity(this.identityPath.path);
        if (on || typeof window !== "function" || window()?.platform !== "windows") {
          try {
            const result = await exec("sh", ["-c", 'hash=$(printf %s "$1" | shasum -a 256); hash=${hash%% *}; cat "$2/usage/session-$hash.json"', "sh", sessionId, root], { on });
            return result.code === 0 ? parseJsonSafe(result.stdout) : null;
          } catch (error) {
            if (!on || !/cannot start sh\b|spawn sh ENOENT/i.test(String(error))) throw error;
          }
        }
        // Only the Windows identity file changes. Hash its session ID once, not every poll.
        const result = await exec(on ? "bun.exe" : this.paths.bunPath || "bun.exe", ["-e",
          'console.log(new Bun.CryptoHasher("sha256").update(process.argv[1]).digest("hex"))', "--", sessionId], { on });
        const hash = result.stdout.trim();
        if (result.code !== 0 || !/^[a-f0-9]{64}$/.test(hash)) return null;
        const path = `${root}/usage/session-${hash}.json`;
        this.identityPath = { id: sessionId, on, path };
        return readIdentity(path);
      }, cx);
      let selected = identity?.providers?.[hud.provider]?.lastUsed;
      // Claude: the engine records the account each session's last turn ran on beside the session file.
      if (typeof selected !== "string" && hud.provider === "anthropic-subscription" && typeof hud.sessionFile === "string") {
        const binding = this.sessionRead(`binding|${address}|${hud.sessionFile}`, async () => {
          const path = `${hud.sessionFile}.claude-sdk-oauth-binding.json`;
          return on ? parseJsonSafe(await remoteText(path, on)) : readJson(path);
        }, cx);
        selected = binding?.sessionId === sessionId ? binding.accountName : undefined;
      }
      return typeof selected === "string" ? { provider: hud.provider, name: selected, on } : null;
    }
    return null;
  }

  async load(cx) {
    const [snapshot, state, routing, status] = await Promise.all(["snapshot", "state", "routing", "status"].map((f) => readJson(`${this.dir}/${f}.json`)));
    // Hosts started before reset grants shipped still publish snapshots without these fields.
    if (snapshot?.accounts) snapshot.accounts = await Promise.all(snapshot.accounts.map(async (account) => {
      if (account.provider !== "anthropic-subscription" || account.resetGrants) return account;
      const cached = await readJson(`${this.dir}/anthropic-reset-grants-${encodeURIComponent(account.account)}.json`);
      const grants = cached?.grants;
      return Array.isArray(grants) ? { ...account, resetGrants: grants,
        resetCredits: grants.reduce((sum, grant) => sum + grant.left, 0),
        resetCreditsApplicable: grants.reduce((sum, grant) => sum + (grant.usableNow ? grant.left : 0), 0),
      } : account;
    }));
    this.snapshot = snapshot;
    this.state = state;
    this.routing = routing;
    this.status = status;
    this.error = snapshot ? null : "No usage snapshot yet. It appears once an OmO session with omo-mods has run.";
    await this.loadPins(cx);
    cx.notify();
  }

  async loadPins(cx) {
    if (!this.paths?.cliPath || !this.paths?.bunPath) return;
    this.pinsAt = Date.now();
    try {
      const result = await exec(this.paths.bunPath, [this.paths.cliPath, "usage", "pins", "--json"]);
      if (result.code !== 0) throw new Error("Cannot read subscription pins");
      this.pins = JSON.parse(result.stdout);
      this.pinError = null;
    } catch {
      this.pinError = "Cannot read subscription pins";
    }
    cx.notify();
  }

  selectAccount(provider, account, cx) {
    if (this.selection[provider]?.pending) return;
    this.selection[provider] = { pending: true, text: "pending" };
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const args = account === null ? ["auto", provider] : ["pin", provider, account];
        const result = await exec(this.paths.bunPath, [this.paths.cliPath, "usage", ...args]);
        if (result.code !== 0) throw new Error("Account selection failed");
        await this.load(cx);
        if (this.pinError) throw new Error(this.pinError);
        this.selection[provider] = { text: "✓" };
      } catch (error) {
        this.selection[provider] = { text: "✗", error: error instanceof Error ? error.message : "Account selection failed" };
      }
      cx.notify();
    });
  }

  selectionButton(t, id, label, primary, onClick) {
    return div().id(id).h(26).px(10).flex().items_center().rounded(6).text_size(12)
      .bg(primary ? t.accent : t.raised).text_color(primary ? t.background : t.foreground)
      .hover((st) => st.bg(primary ? t.accent + "cc" : t.hover)).on_click(onClick).child(label);
  }

  savePrefs(cx) {
    localStorage.setItem("prefs", JSON.stringify(this.prefs));
    cx.notify();
  }

  // Providers in the person's saved order; ones never placed keep their snapshot order after them.
  ordered(keys) {
    const rank = (k) => { const i = this.prefs.order.indexOf(k); return i < 0 ? this.prefs.order.length + keys.indexOf(k) : i; };
    return [...keys].sort((a, b) => rank(a) - rank(b));
  }

  move(keys, key, delta, cx) {
    const list = this.ordered(keys);
    const i = list.indexOf(key), j = i + delta;
    if (i < 0 || j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j], list[i]];
    this.prefs.order = [...list, ...this.prefs.order.filter((k) => !list.includes(k))];
    this.savePrefs(cx);
  }

  toggle(listName, key, cx) {
    const list = this.prefs[listName];
    this.prefs[listName] = list.includes(key) ? list.filter((k) => k !== key) : [...list, key];
    this.savePrefs(cx);
  }

  controls(t, keys, key) {
    if (!this.customizing) return [];
    const hidden = this.prefs.hidden.includes(key);
    const icon = (id, label, onClick) => div().id(id).size(26).flex().items_center().justify_center().rounded(6).text_size(13).text_color(t.muted).bg(t.raised)
      .hover((st) => st.bg(t.hover).text_color(t.foreground)).on_click(onClick).child(label);
    return [h_flex().gap(4).flex_none()
      .child(icon(`up-${key}`, "↑", (_e, cx) => this.move(keys, key, -1, cx)))
      .child(icon(`down-${key}`, "↓", (_e, cx) => this.move(keys, key, 1, cx)))
      .child(icon(`hide-${key}`, hidden ? "show" : "hide", (_e, cx) => this.toggle("hidden", key, cx)).w(46))];
  }

  bar(t, id, w, now) {
    const used = Math.min(100, Math.max(0, Number(w.usedPercent) || 0));
    const shown = this.mode === "left" ? 100 - used : used;
    const color = level(t, used);
    const span = (w.windowSeconds ?? WINDOW_SECONDS[w.kind] ?? 0) * 1000;
    const pace = typeof w.resetsAt === "number" && span > 0 ? Math.min(100, Math.max(0, (1 - (w.resetsAt - now) / span) * 100)) : null;
    const paceMark = pace === null ? null : this.mode === "left" ? 100 - pace : pace;
    const delta = pace === null ? null : Math.round(pace - used);
    const note = [typeof w.resetsAt === "number" ? (this.prefs.resetExact ? `resets ${at(w.resetsAt)}` : `resets in ${until(w.resetsAt, now)}`) : null,
      used >= 100 ? null : delta === null ? null : delta >= 0 ? `${delta}% under pace` : `${-delta}% ahead of pace`].filter(Boolean).join(" · ");
    const label = (w.label || w.kind || w.id).replace(/ \(all models\)$/, "");
    // A sub-limit (w.scope) is marked on its label only, so every bar in a card starts and ends at the same x.
    return v_flex().id(id).py(this.prefs.compact ? 3 : 6).gap(5)
      .child(h_flex().gap(10).items_center()
        .child(h_flex().w(132).flex_none().gap(5).items_center()
          .when(Boolean(w.scope), (el) => el.child(div().flex_none().text_size(13.5).text_color(t.dim).child("↳")))
          .child(div().min_w(0).truncate().text_size(13.5).text_color(w.scope ? t.dim : t.muted).child(label)))
        .child(div().flex_1().min_w(0).h(8).relative().rounded(4).bg(t.raised)
          .child(div().absolute().top(0).left(0).h_full().rounded(4).bg(color).w(`${shown.toFixed(1)}%`))
          .when(paceMark !== null, (el) => el.child(div().absolute().top(-3).h(14).w(2).bg(t.foreground + "aa").left(`${paceMark.toFixed(1)}%`))))
        .child(div().w(48).flex_none().text_right().text_size(14).font_semibold().text_color(used >= 60 ? color : t.foreground).child(`${shown.toFixed(0)}%`)))
      .when(Boolean(note) && !this.prefs.compact, (el) => el.child(div().pl(142).text_size(12).text_color(delta !== null && delta < 0 && used < 100 ? t.ansi3 : t.dim).child(note)));
  }

  // Paid headroom beyond the plan: Codex credits (a balance) or Claude extra usage (spend, against a monthly limit when
  // one is set), laid out like a limit row so it lines up with the bars above it. Off when the account has not enabled it.
  creditLine(t, id, c) {
    const kind = c.kind === "extra-usage" ? "Extra usage" : "Credits";
    const limit = typeof c.limit === "number" && c.limit > 0 ? c.limit : null;
    const used = typeof c.used === "number" ? c.used : limit !== null && typeof c.balance === "number" ? Math.max(0, limit - c.balance) : null;
    const pct = c.enabled && limit !== null && used !== null ? Math.min(100, Math.max(0, (used / limit) * 100)) : null;
    const shown = pct === null ? null : this.mode === "left" ? 100 - pct : pct;
    const blocked = c.enabled && !c.usable;
    const state = !c.enabled ? "off" : c.unlimited ? "unlimited"
      : c.kind === "codex-credits" ? (typeof c.balance === "number" ? `${thousands(c.balance)} left` : "on")
      : typeof c.balance === "number" && limit === null ? `${money(c.balance, c.currency)} left`
      : used !== null ? `${money(used, c.currency)} used` : "on";
    const color = !c.enabled ? t.dim : blocked ? t.ansi1 : pct !== null ? level(t, pct) : t.foreground;
    const note = pct === null ? null : [`${money(used, c.currency)} of ${money(limit, c.currency)} used`, blocked ? "not spendable" : null].filter(Boolean).join(" · ");
    return v_flex().id(id).py(this.prefs.compact ? 3 : 6).gap(5)
      .child(h_flex().gap(10).items_center()
        .child(div().w(132).flex_none().truncate().text_size(13.5).text_color(t.muted).child(kind))
        .when(pct !== null, (el) => el
          .child(div().flex_1().min_w(0).h(8).rounded(4).bg(t.raised).child(div().h_full().rounded(4).bg(color).w(`${shown.toFixed(1)}%`)))
          .child(div().w(48).flex_none().text_right().text_size(14).font_semibold().text_color(pct >= 60 ? color : t.foreground).child(`${shown.toFixed(0)}%`)))
        .when(pct === null, (el) => el.child(div().flex_1().min_w(0).truncate().text_size(13.5).font_semibold().text_color(color).child(blocked ? `${state} · not spendable` : state))))
      .when(Boolean(note) && !this.prefs.compact, (el) => el.child(div().pl(142).text_size(12).text_color(blocked ? t.ansi1 : t.dim).child(note)));
  }

  alert(key, w, label) {
    const used = Number(w.usedPercent) || 0;
    const window = `${key}@${w.resetsAt ?? ""}`;
    if (!this.prefs.alerts || used < 90 || this.alerted[window]) return;
    this.alerted[window] = Date.now();
    localStorage.setItem("alerted", JSON.stringify(Object.fromEntries(Object.entries(this.alerted).filter(([, t]) => Date.now() - t < 31 * 86400000))));
    notify({ title: `${label} is almost out`, body: `${Math.round(used)}% used${typeof w.resetsAt === "number" ? `, resets ${at(w.resetsAt)}` : ""}`, level: used >= 100 ? "error" : "warning" });
  }

  pill(t, text, color) {
    return h_flex().h(22).px(8).gap(5).flex_none().items_center().rounded(6).bg(color + "22").text_size(12).text_color(color).child(text);
  }

  tile(t, id, label, value, sub, color) {
    return v_flex().id(id).flex_1().min_w(0).p(12).gap(3).rounded(10).border_1().border_color(t.border).bg(t.surface)
      .child(div().text_size(11.5).font_medium().text_color(t.dim).child(label))
      .child(div().text_size(22).font_semibold().truncate().text_color(color ?? t.foreground).child(value))
      .child(div().text_size(12).truncate().text_color(t.dim).child(sub ?? ""));
  }

  providerTile(t, provider) {
    const icon = ICONS[provider];
    return div().size(34).flex_none().rounded(8).bg(TILES[provider] ?? t.raised).flex().items_center().justify_center()
      .child(icon ? image(icon).size(19) : div().text_size(15).font_bold().text_color(t.foreground).child(name(provider)[0]?.toUpperCase() ?? "?"));
  }

  card(t, id, provider, sub, right, children) {
    return v_flex().id(id).mt(12).p(this.prefs.compact ? 10 : 14).gap(4).rounded(12).border_1().border_color(t.border).bg(t.surface)
      .when(this.prefs.hidden.includes(provider), (el) => el.opacity(0.45))
      .child(h_flex().gap(12).items_center().pb(6)
        .child(this.providerTile(t, provider))
        .child(v_flex().flex_1().min_w(0)
          .child(div().text_size(15.5).font_semibold().truncate().child(name(provider)))
          .child(div().text_size(12).text_color(t.dim).truncate().child(sub)))
        .children(right))
      .children(children);
  }

  subscriptions(t, accounts, now) {
    const pins = new Map((this.snapshot?.steering ?? []).map((s) => [s.provider, s]));
    const stateOf = new Map((this.state?.accounts ?? []).map((a) => [`${a.provider}/${a.account}`, a]));
    const cooled = this.routing?.cooled ?? {};
    const limitsOf = (a) => [...(a.windows ?? []), ...(a.subLimits ?? [])];
    const all = accounts.flatMap((a) => limitsOf(a).map((w) => ({ a, w })));
    const atLimit = accounts.filter((a) => (stateOf.get(`${a.provider}/${a.account}`)?.tier ?? a.tier) === "exhausted").length;
    const tight = [...all].filter(({ w }) => (Number(w.usedPercent) || 0) < 100).sort((x, y) => (Number(y.w.usedPercent) || 0) - (Number(x.w.usedPercent) || 0))[0];
    const groups = [];
    for (const a of accounts) (groups.find((g) => g.provider === a.provider) ?? groups[groups.push({ provider: a.provider, accounts: [] }) - 1]).accounts.push(a);

    const account = (a, gi, ai, single) => {
      const pin = this.pins[a.provider];
      const inUse = pin?.pinned === a.account;
      const usingNow = this.currentAccount?.provider === a.provider && this.currentAccount?.name === a.account;
      const st = stateOf.get(`${a.provider}/${a.account}`);
      const tier = st?.tier ?? a.tier;
      const coolUntil = cooled[a.provider]?.[a.account];
      const limits = limitsOf(a);
      // Codex reset credits: one-time credits that clear a reached limit before its window ends; `applicable` says how
      // many of them the current limit would take right now.
      const resets = typeof a.resetCredits === "number" && a.resetCredits > 0 ? a.resetCredits : null;
      const applicable = typeof a.resetCreditsApplicable === "number" ? a.resetCreditsApplicable : null;
      const resetsHint = applicable === null ? "Whether one applies right now is not reported."
        : applicable > 0 ? `${applicable} of ${resets} can be applied to the current limit right now.` : `None applies right now (0 of ${resets} applicable to the current limit).`;
      const grantsHint = a.resetGrants?.map((g) => `${g.label}: ${g.left}/${g.total} · ${g.usableNow ? "usable now" : g.unavailableReason || "not usable now"}${g.endsAt ? ` · expires ${new Date(g.endsAt).toISOString().slice(0, 10)}` : ""} · clears ${g.clears.join(", ") || "not reported"}`).join("\n");
      return v_flex().id(`acct-${gi}-${ai}`).pt(single ? 0 : 10).gap(2)
        .child(h_flex().gap(8).items_center().flex_wrap().pb(2)
          .when(!single, (el) => el.child(div().text_size(14).font_semibold().child(a.label || a.account)))
          .when(Boolean(a.plan) && !single, (el) => el.child(div().text_size(12.5).text_color(t.dim).child(a.plan)))
          .child(div().flex_1())
          .when(usingNow, (el) => el.child(this.pill(t, "Using now", t.background).bg(t.accent).font_semibold()))
          .when(inUse, (el) => el.child(this.pill(t, "pinned", t.accent)))
          .when(inUse && this.currentAccount?.provider === a.provider && !usingNow, (el) => el.child(this.pill(t, "switches on next turn", t.muted)))
          .when(Boolean(pin?.accounts?.includes(a.account)) && !inUse, (el) => el.child(this.selectionButton(t, `use-${a.provider}-${a.account}`, "Use", true,
            (_e, cx) => this.selectAccount(a.provider, a.account, cx))))
          .when(tier === "exhausted", (el) => el.child(this.pill(t, "at limit", t.ansi1)))
          .when(tier === "paid", (el) => el.child(this.pill(t, a.credits?.kind === "extra-usage" ? "using extra usage" : "using credits", t.ansi3)))
          .when(typeof coolUntil === "number" && coolUntil > now, (el) => el.child(this.pill(t, `cooling ${until(coolUntil, now)}`, t.ansi3)))
          .when(resets !== null, (el) => el.child(this.pill(t, `Resets available: ${resets}`, applicable ? t.ansi2 : t.muted).id(`resets-${gi}-${ai}`)
            .tooltip(grantsHint || `One-time credits that clear a reached limit before its window ends. ${resetsHint}`))))
        .children((() => {
          const rows = limits.map((w, wi) => ({ w, wi, key: `${a.provider}/${a.account}/${w.id}` }));
          for (const r of rows) if (!this.prefs.hiddenLimits.includes(r.key)) this.alert(r.key, r.w, `${name(a.provider)}${single ? "" : ` ${a.label || a.account}`} · ${(r.w.label || r.w.kind).replace(/ \(all models\)$/, "")}`);
          const cardKey = `${a.provider}/${a.account}`;
          const extra = rows.filter((r) => this.prefs.onDemand.includes(r.key) && !this.prefs.hiddenLimits.includes(r.key));
          const open = this.customizing || this.prefs.expanded.includes(cardKey);
          const chip = (id, label, active, onClick) => div().id(id).h(24).px(8).flex().items_center().rounded(6).text_size(11.5)
            .bg(active ? t.accent + "33" : t.raised).text_color(active ? t.accent : t.muted).hover((st) => st.bg(t.hover)).on_click(onClick).child(label);
          const row = ({ w, wi, key }) => h_flex().gap(6).items_center()
            .child(div().flex_1().min_w(0).when(this.prefs.hiddenLimits.includes(key), (el) => el.opacity(0.4)).child(this.bar(t, `w-${gi}-${ai}-${wi}`, w, now)))
            .when(this.customizing, (el) => el
              .child(chip(`pin-${key}`, this.prefs.pins.includes(key) ? "★" : "☆", this.prefs.pins.includes(key), (_e, cx) => {
                if (!this.prefs.pins.includes(key) && this.prefs.pins.length >= MAX_PINS) this.prefs.pins = this.prefs.pins.slice(1);
                this.toggle("pins", key, cx);
              }))
              .child(chip(`od-${key}`, "on demand", this.prefs.onDemand.includes(key), (_e, cx) => this.toggle("onDemand", key, cx)))
              .child(chip(`lim-${key}`, this.prefs.hiddenLimits.includes(key) ? "show" : "hide", false, (_e, cx) => this.toggle("hiddenLimits", key, cx))));
          const always = rows.filter((r) => this.customizing || (!this.prefs.hiddenLimits.includes(r.key) && !this.prefs.onDemand.includes(r.key)));
          // The credit line hides like a limit (Customize: hide / show); API balances belong to the APIs tab.
          const creditKey = `${cardKey}/#credits`, creditHidden = this.prefs.hiddenLimits.includes(creditKey);
          const creditRow = a.credits && a.credits.kind !== "api-balance" && (this.customizing || !creditHidden)
            ? h_flex().gap(6).items_center()
              .child(div().flex_1().min_w(0).when(creditHidden, (el) => el.opacity(0.4)).child(this.creditLine(t, `credit-${gi}-${ai}`, a.credits)))
              .when(this.customizing, (el) => el.child(chip(`lim-${creditKey}`, creditHidden ? "show" : "hide", false, (_e, cx) => this.toggle("hiddenLimits", creditKey, cx))))
            : null;
          return [
            ...always.map(row),
            ...(!this.customizing && extra.length ? [h_flex().id(`more-${cardKey}`).pt(4).gap(6).items_center().cursor_pointer().text_size(12).text_color(t.dim).hover((st) => st.text_color(t.foreground))
              .on_click((_e, cx) => this.toggle("expanded", cardKey, cx))
              .child(open ? "▾" : "▸").child(open ? "fewer limits" : `${extra.length} more limit${extra.length > 1 ? "s" : ""}`)] : []),
            ...(!this.customizing && open ? extra.map(row) : []),
            ...(creditRow ? [creditRow] : []),
          ];
        })())
        .when(Boolean(st?.forecast?.note) && !this.prefs.compact, (el) => el.child(div().pt(2).text_size(12).text_color(t.ansi3).child(`⚠ ${st.forecast.note}`)))
        .when(Boolean(a.refreshError), (el) => el.child(this.staleNote(t, a, now)))
        .when(Boolean(a.error) && limits.length === 0, (el) => el.child(div().text_size(12.5).text_color(t.dim).child(a.error)));
    };

    const pinned = this.prefs.pins.map((key) => {
      const [provider, account, ...rest] = key.split("/");
      const a = accounts.find((x) => x.provider === provider && x.account === account);
      const w = a && limitsOf(a).find((x) => x.id === rest.join("/"));
      return a && w ? { a, w, key } : null;
    }).filter(Boolean);
    return v_flex()
      .when(pinned.length > 0, (el) => el.child(h_flex().pt(14).gap(8).children(pinned.map(({ a, w, key }) => {
        const used = Math.min(100, Math.max(0, Number(w.usedPercent) || 0));
        const shown = this.mode === "left" ? 100 - used : used;
        return v_flex().id(`pinned-${key}`).flex_1().min_w(0).p(10).gap(6).rounded(10).border_1().border_color(level(t, used) + "55").bg(t.surface)
          .child(h_flex().gap(6).items_center()
            .child(div().size(18).flex_none().rounded(5).bg(TILES[a.provider] ?? t.raised).flex().items_center().justify_center()
              .child(ICONS[a.provider] ? image(ICONS[a.provider]).size(12) : div().text_size(10).child(name(a.provider)[0])))
            .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.muted).child((w.label || w.kind).replace(/ \(all models\)$/, ""))))
          .child(div().text_size(20).font_semibold().text_color(level(t, used)).child(`${shown.toFixed(0)}%`))
          .child(div().h(5).rounded(3).bg(t.raised).child(div().h_full().rounded(3).bg(level(t, used)).w(`${shown.toFixed(1)}%`)));
      }))))
      .child(h_flex().pt(14).gap(10)
        .child(this.tile(t, "s-acc", "ACCOUNTS", String(accounts.length), `${groups.length} providers`))
        .child(this.tile(t, "s-lim", "AT LIMIT", String(atLimit), atLimit ? "accounts used up" : "all usable", atLimit ? t.ansi1 : t.ansi2))
        .child(this.tile(t, "s-tight", "TIGHTEST", tight ? `${Math.round(tight.w.usedPercent)}%` : "–", tight ? `${name(tight.a.provider)} · ${(tight.w.label || tight.w.kind).replace(/ \(all models\)$/, "")}` : "", tight ? level(t, tight.w.usedPercent) : t.dim)))
      .children(this.ordered(groups.map((g) => g.provider)).filter((k) => this.customizing || !this.prefs.hidden.includes(k)).map((k) => groups.find((g) => g.provider === k)).map((g, gi) => {
        const steering = pins.get(g.provider);
        const usable = steering?.usable?.length ?? g.accounts.filter((a) => (stateOf.get(`${a.provider}/${a.account}`)?.tier ?? a.tier) !== "exhausted").length;
        const page = this.status?.[STATUS_PAGE[g.provider]];
        const incident = page && page.indicator && page.indicator !== "none";
        const single = g.accounts.length === 1;
        return this.card(t, `prov-${gi}`, g.provider,
          single ? (g.accounts[0].plan ?? "subscription") : `${usable}/${g.accounts.length} usable`,
          [
            this.pins[g.provider]?.manual ? this.selectionButton(t, `auto-${g.provider}`, "Auto", false, (_e, cx) => this.selectAccount(g.provider, null, cx)) : null,
            this.selection[g.provider] ? this.pill(t, this.selection[g.provider].text, this.selection[g.provider].error ? t.ansi1 : t.muted)
              .tooltip(this.selection[g.provider].error || "Account selection") : null,
            incident ? this.pill(t, page.description || "incident", t.ansi1) : null,
            ...this.controls(t, groups.map((x) => x.provider), g.provider),
          ].filter(Boolean),
          g.accounts.map((a, ai) => account(a, gi, ai, single)));
      }));
  }

  apis(t, accounts) {
    const spend = this.state?.spend;
    const byProvider = spend?.byProvider ?? {};
    const providers = [...new Set([...accounts.map((a) => a.provider), ...Object.keys(byProvider)])];
    return v_flex()
      .child(h_flex().pt(14).gap(10)
        .child(this.tile(t, "a-today", "SPENT TODAY", money(spend?.today), "all API providers"))
        .child(this.tile(t, "a-month", "THIS MONTH", money(spend?.month), "local ledger"))
        .child(this.tile(t, "a-keys", "KEYS", String(accounts.length), `${providers.length} providers`)))
      .children(this.ordered(providers).filter((k) => this.customizing || !this.prefs.hidden.includes(k)).map((provider, pi) => {
        const keys = accounts.filter((a) => a.provider === provider);
        const s = byProvider[provider];
        return this.card(t, `api-${pi}`, provider,
          keys.length ? `${keys.length} key${keys.length > 1 ? "s" : ""}` : "spend only",
          [...this.controls(t, providers, provider), s ? v_flex().items_end().child(div().text_size(15).font_semibold().child(money(s.month))).child(div().text_size(11.5).text_color(t.dim).child(`${money(s.today)} today`)) : null].filter(Boolean),
          keys.map((a, ki) => {
            const c = a.console;
            const bal = a.credits?.kind === "api-balance" ? a.credits : null;
            return v_flex().id(`key-${pi}-${ki}`).pt(8).gap(4)
              .child(h_flex().gap(8).items_center()
                .child(div().text_size(14).font_semibold().truncate().child((a.label || a.account).replace(/^.* · /, "")))
                .when(Boolean(a.plan), (el) => el.child(div().text_size(12).truncate().text_color(t.dim).child(a.plan)))
                .child(div().flex_1())
                .when(Boolean(bal), (el) => el.child(this.pill(t, `balance ${money(bal.balance, bal.currency)}`, bal.usable === false ? t.ansi1 : t.ansi2)))
                .when(a.tier === "exhausted" && !bal, (el) => el.child(this.pill(t, "exhausted", t.ansi1))))
              .when(Boolean(c), (el) => el
                .child(h_flex().gap(10).items_center()
                  .child(div().w(132).flex_none().text_size(13.5).text_color(t.muted).child("Console budget"))
                  .child(div().flex_1().min_w(0).h(8).rounded(4).bg(t.raised).child(div().h_full().rounded(4).bg(level(t, c.percentUsed ?? 0)).w(`${Math.min(100, c.percentUsed ?? 0).toFixed(1)}%`)))
                  .child(div().w(48).flex_none().text_right().text_size(14).font_semibold().child(`${Math.round(c.percentUsed ?? 0)}%`)))
                .child(div().pl(142).text_size(12).text_color(t.dim).child(`${money(c.available, c.currency)} of ${money(c.cap, c.currency)} available · ${c.organization ?? ""}`)))
              .when(Boolean(a.refreshError), (el) => el.child(this.staleNote(t, a, Date.now())))
              .when(Boolean(a.error), (el) => el.child(div().text_size(12).text_color(t.dim).child(a.error)));
          }));
      }));
  }

  // A failed refresh keeps the last good reading; without this line it would pass for a live one.
  staleNote(t, a, now) {
    return div().pt(2).text_size(12).text_color(t.ansi3).child(`⚠ Stale reading from ${ago(now - a.fetchedAt)} · ${a.refreshError}`);
  }

  render(cx) {
    const focus = panelFocus();
    this.currentAccount = this.pick(cx, focus);
    const remote = focus.address?.includes("/") ? focus.address : null;
    const missing = remote && !this.currentAccount && !this.sessionCache.get(`hud|${remote}`)?.updatedAt
      && liveSession(remote, focus.all.find(p => p.terminal === remote), () => null)?.report.ssh === false;
    const t = theme();
    const now = Date.now();
    const snap = this.snapshot;
    const accounts = Array.isArray(snap?.accounts) ? snap.accounts : [];
    const shown = accounts.filter((a) => (a.source === "api" ? "api" : "subscription") === this.tab);
    const count = (id) => accounts.filter((a) => (a.source === "api" ? "api" : "subscription") === id).length;
    const routing = Object.entries(this.pins).map(([provider, s]) => accounts.find((a) => a.provider === provider && a.account === s.pinned)).filter(Boolean);

    const header = h_flex().h(50).flex_none().px(16).gap(10).items_center().border_b(1).border_color(t.border)
      .child(div().text_size(16).font_semibold().child("Quota"))
      .child(div().flex_1().min_w(0).truncate().text_right().text_size(12.5).text_color(t.dim).child(snap?.updatedAt ? `updated ${ago(now - snap.updatedAt)}` : ""))
      .child(div().id("customize").h(26).px(10).flex().items_center().rounded(7).text_size(12.5)
        .bg(this.customizing ? t.accent + "33" : t.raised).text_color(this.customizing ? t.accent : t.muted)
        .hover((st) => st.bg(t.hover)).on_click((_e, cx) => { this.customizing = !this.customizing; cx.notify(); })
        .child(this.customizing ? "Done" : "Customize"))
      .when(this.tab === "subscription", (el) => el.child(h_flex().id("quota-mode").h(26).rounded(7).border_1().border_color(t.border).overflow_hidden().text_size(12.5)
        .children(["used", "left"].map((m) => div().id(`mode-${m}`).px(10).h_full().flex().items_center()
          .bg(this.mode === m ? t.raised : t.background).text_color(this.mode === m ? t.foreground : t.dim)
          .hover((s) => s.text_color(t.foreground))
          .on_click((_e, cx) => { this.mode = m; localStorage.setItem("mode", m); cx.notify(); })
          .child(m)))));
    const tabs = h_flex().h(44).flex_none().px(12).gap(6).items_center().border_b(1).border_color(t.border)
      .children(TABS.map(([id, label]) => h_flex().id(`tab-${id}`).h(30).px(12).gap(7).items_center().rounded(8)
        .bg(this.tab === id ? t.raised : t.background).text_size(13.5).text_color(this.tab === id ? t.foreground : t.dim)
        .when(this.tab === id, (el) => el.border_1().border_color(t.border))
        .hover((s) => s.text_color(t.foreground))
        .on_click((_e, cx) => { this.tab = id; localStorage.setItem("tab", id); cx.notify(); })
        .child(label)
        .child(div().px(6).h(18).flex().items_center().rounded(5).bg(t.background).text_size(11.5).text_color(t.dim).child(String(count(id))))))
      .child(div().flex_1())
      .when(routing.length > 0 || Boolean(this.currentAccount), (el) => el.child(div().min_w(0).text_size(12).text_color(t.dim).truncate().child([
        this.currentAccount ? `${name(this.currentAccount.provider)} ${this.currentAccount.name} · this session${this.currentAccount.on ? ` (${this.currentAccount.on})` : ""}` : null,
        routing.length ? `pinned: ${routing.map((a) => `${name(a.provider)} ${a.label || a.account}`).join(", ")}` : null,
      ].filter(Boolean).join(" · "))));

    const customizeBar = h_flex().pt(12).gap(10).items_center().flex_wrap().text_size(12.5).text_color(t.dim)
      .child(div().id("compact").h(26).px(10).flex().items_center().rounded(7).bg(this.prefs.compact ? t.accent + "33" : t.raised).text_color(this.prefs.compact ? t.accent : t.foreground)
        .hover((st) => st.bg(t.hover)).on_click((_e, cx) => { this.prefs.compact = !this.prefs.compact; this.savePrefs(cx); }).child(this.prefs.compact ? "✓ Compact" : "Compact"))
      .child(div().id("reset-format").h(26).px(10).flex().items_center().rounded(7).bg(this.prefs.resetExact ? t.accent + "33" : t.raised).text_color(this.prefs.resetExact ? t.accent : t.foreground)
        .hover((st) => st.bg(t.hover)).on_click((_e, cx) => { this.prefs.resetExact = !this.prefs.resetExact; this.savePrefs(cx); }).child(this.prefs.resetExact ? "✓ Exact reset times" : "Exact reset times"))
      .child(div().id("alerts").h(26).px(10).flex().items_center().rounded(7).bg(this.prefs.alerts ? t.accent + "33" : t.raised).text_color(this.prefs.alerts ? t.accent : t.foreground)
        .hover((st) => st.bg(t.hover)).on_click((_e, cx) => { this.prefs.alerts = !this.prefs.alerts; this.savePrefs(cx); }).child(this.prefs.alerts ? "✓ Alert at 90%" : "Alert at 90%"))
      .child(div().id("reset-prefs").h(26).px(10).flex().items_center().rounded(7).bg(t.raised).text_color(t.foreground)
        .hover((st) => st.bg(t.hover)).on_click((_e, cx) => { this.prefs = { ...DEFAULT_PREFS }; this.savePrefs(cx); }).child("Reset"))
      .child(div().child(`↑ ↓ reorder · ☆ pin up to ${MAX_PINS} on top · on demand folds a limit away · saved on this computer`));
    const body = v_flex().id("quota-body").flex_1().min_h(0).px(16).pb(16).overflow_y_scrollbar()
      .when(Boolean(remote), el => el.child(div().pt(12).text_size(13).text_color(t.dim)
        .child(`Usage and pins are local.${missing ? ` ${remoteNotice(remote, "session account")}` : ""}`)))
      .when(Boolean(this.error), (el) => el.child(div().pt(16).text_size(13.5).text_color(t.dim).child(this.error)))
      .when(Boolean(this.pinError), (el) => el.child(div().pt(10).text_size(12).text_color(t.ansi1).child(this.pinError)))
      .when(this.customizing, (el) => el.child(customizeBar))
      .when(!this.error, (el) => el.child(this.tab === "api" ? this.apis(t, shown) : this.subscriptions(t, shown, now)));

    return v_flex().id("omo-quota").size_full().min_h(0).rounded(10).overflow_hidden().bg(t.background).border_1().border_color(t.border).text_color(t.foreground).text_size(14.5)
      .child(header).child(tabs).child(body);
  }
}
