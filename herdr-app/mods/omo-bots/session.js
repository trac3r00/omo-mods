// The focused OmO session, for sends that carry its context. omo-mods publishes <dataDir>/dashboard/bots/<terminal>.json
// per OmO terminal on the current build: {sessionId, updatedAt, bots: [{id, label, adapter, machine?, state, detail?}],
// deliveries: [{id, botId, text, withContext, state: sending|queued|running|done|failed, reply?, error?, createdAt,
// updatedAt}]}. It takes requests dropped in <dataDir>/dashboard/requests/<terminal>/<id>.json ({id, action: "bot",
// op: "send", botId, text, withContext} or {id, action: "bot", op: "insert", deliveryId}) and answers each in
// <terminal>.result.json {id, ok, error?, at}, keeping only its latest answer. Request writing, answer matching and the
// focused-session pick follow mods/omo-plugins/main.js. The data folder comes from mods/omo-bots/paths.json (written by
// the omo-mods installer), else ~/.omo/agent/omo-mods.
import { appHome, focused, home, panes, readTextFile, watchFolder } from "herdr";
import { remoteText, sendPanelRequest, liveSession } from "./remote.js";

// A host read Herdr dropped (a mod reload can strand one) never settles; after this long the file is read again.
const LOAD_MS = 10_000;

const STALE_MS = 24 * 3600_000;
const ANSWER_MS = 20_000;
export const LIVE = new Set(["sending", "queued", "running"]);

// Herdr's folder watch fails three ways (herdr.d.ts, watchFolder): it rejects while 64 folders already wait, an idle
// watch can be reclaimed and go quiet, and a batch holding the folder itself means "refresh everything". keepWatching
// holds one watch on `folder` for good and calls onChange(paths, cx) for a batch, or onChange(null, cx) to read
// everything again (a failed, root or quiet watch). Call the returned check(cx) from a timer: a watch that heard
// nothing for QUIET_MS is cancelled and armed again.
const QUIET_MS = 15_000;
const RETRY_MS = 5_000;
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
      const paths = changed.map(path => path.replaceAll("\\", "/").replace(/\/+$/, ""));
      await onChange(paths.includes(folder.replaceAll("\\", "/")) ? null : paths, cx);
    }
  });
  return (cx) => {
    if (Date.now() - heard < QUIET_MS) return;
    heard = Date.now();
    watch?.cancel?.();
    onChange(null, cx);
  };
}

// paths.json names the data folder; a read Herdr never answers gives up after LOAD_MS and keeps the usual folder.
async function dataDir(cx) {
  const fallback = `${home()}/.omo/agent/omo-mods`;
  const raw = await Promise.race([readTextFile(`${appHome()}/mods/omo-bots/paths.json`).catch(() => null), cx.sleep(LOAD_MS).then(() => null)]);
  try { return JSON.parse(raw ?? "{}").dataDir || fallback; } catch { return fallback; }
}

const safe = (address) => address.replace(/[^\w.-]/g, "_");
const parseJson = (raw) => { try { return raw ? JSON.parse(raw) : null; } catch { return null; } };
const relData = (path) => path.replaceAll("\\", "/").replace(/^.*?\/\.omo\/agent\/omo-mods(?=\/|$)/, ".omo/agent/omo-mods");
// A file under the data folder: here, or on that machine (relative to its home) through herdr-core.
const readData = (dir, on, rel) => (on
  ? remoteText(`.omo/agent/omo-mods/${rel}`, on)
  : readTextFile(`${dir}/${rel}`)).catch(() => null);

function request(dir, on, id, body) {
  const folder = `${on ? relData(dir) : dir}/dashboard/requests/${safe(id)}`;
  return sendPanelRequest(folder, body, on);
}

const explain = (error) => (/unknown panel action/i.test(error ?? "") ? "this session's omo-mods build has no bot actions yet; restart OmO on the current build" : error || "failed");

// A subagent's monitor tab holds no session of its own: the local terminals in other tabs whose agent slots
// (dashboard/agents/<terminal>.json, read by `slotsOf`) name this tab, so the panel shows the session that opened it.
const monitorOwners = (tab, all, slotsOf) => [...new Set(all.filter((p) => p.terminal && p.tab !== tab && !p.terminal.includes("/")).map((p) => p.terminal))]
  .filter((address) => slotsOf(address)?.slots?.some((slot) => slot.tabId === tab));

export class Session {
  constructor(cx) {
    this.cache = new Map(); // "<rel>|<machine>" -> the parsed snapshot (null when absent)
    this.stale = new Set();
    this.loading = new Map();
    // The usual folder until paths.json is read, so the panel never waits on that read to show a session.
    this.dir = `${home()}/.omo/agent/omo-mods`;
    this.invalid = new Set(); // keys whose file was there but not (yet) parsable, as in the middle of a write
    this.pending = new Map();
    this.outcomes = new Map();
    this.settling = false;
    cx.spawn(async (cx) => {
      const dir = await dataDir(cx);
      if (dir !== this.dir) { this.dir = dir; this.cache.clear(); this.loading.clear(); }
      cx.notify();
      this.check = keepWatching(cx, `${this.dir}/dashboard`, (changed, cx) => {
        if (!changed || changed.some((path) => path.endsWith(".result.json"))) this.settle(cx);
        // Everything: every file of this machine.
        const touched = [...this.cache.keys()].filter((key) => { const [file, on] = key.split("|"); return !on && !this.stale.has(key) && (!changed || changed.some((path) => path.endsWith(`/${file}`))); });
        if (!touched.length) return;
        for (const key of touched) this.stale.add(key);
        cx.notify();
      });
    });
    // Snapshots on other machines can't be watched; one with a delivery in flight, or one caught mid-write, is re-read too.
    cx.timer.every(5000, (cx) => {
      const due = [...this.cache].filter(([key, snap]) => key.split("|")[1] || this.invalid.has(key) || snap?.deliveries?.some((d) => LIVE.has(d.state)));
      if (!due.length) return;
      for (const [key] of due) this.stale.add(key);
      cx.notify();
    });
    cx.timer.every(1000, (cx) => { this.settle(cx); this.check?.(cx); });
  }

  read(rel, on, cx) {
    const key = `${rel}|${on ?? ""}`;
    if ((!this.cache.has(key) || this.stale.has(key)) && !(this.loading.get(key) > Date.now() - LOAD_MS)) {
      this.stale.delete(key);
      const started = Date.now();
      this.loading.set(key, started);
      cx.spawn(async (cx) => {
        const raw = await readData(this.dir, on, rel);
        const parsed = parseJson(raw);
        // Only the newest read of a key lands: an older one (another folder, or one read again) is dropped.
        if (this.loading.get(key) !== started) return;
        this.loading.delete(key);
        // A read that found what is already shown redraws nothing (each mod redraw is a whole-window redraw).
        const same = this.cache.has(key) && JSON.stringify(this.cache.get(key)) === JSON.stringify(parsed);
        this.cache.set(key, parsed);
        if (raw !== null && parsed === null) this.invalid.add(key);
        else this.invalid.delete(key);
        if (!same) cx.notify();
      });
    }
    return this.cache.get(key);
  }

  // The focused OmO terminal with a fresh bots snapshot, else another one in the tab; null when no session on the
  // current build is in the tab.
  pick(cx) {
    if (!this.dir) return null;
    const f = focused();
    const all = panes();
    const inTab = all.filter((p) => p.tab === f?.tab && p.terminal).map((p) => p.terminal);
    const own = new Set([f?.terminal, ...inTab].filter(Boolean));
    const owners = () => (f ? monitorOwners(f.tab, all, (address) => this.read(`dashboard/agents/${safe(address)}.json`, null, cx)) : []);
    for (const list of [() => own, owners]) for (const address of list()) {
      const [on, id] = address.includes("/") ? address.split("/") : [null, address];
      // A report alone cannot carry context. Never substitute the launcher or another pane.
      const live = liveSession(address, all.find(p => p.terminal === address), () => null);
      if (live?.report.ssh) return null;
      const snap = this.read(`dashboard/bots/${safe(id)}.json`, on, cx);
      if (snap && Date.now() - (snap.updatedAt ?? 0) < STALE_MS) return { address, on, id, snap };
      if (live) return null;
    }
    return null;
  }

  // An outcome that didn't come from a request (a direct send, a refused action).
  tell(key, state, text) {
    this.outcomes.set(key, { state, text, at: Date.now() });
  }

  // Sends one request and keeps its outcome under `key` (the place that asked): pending, then the session's answer.
  // `at` stays the time of asking, so a place can tell which deliveries came after it.
  ask(found, key, body, labels, cx) {
    if (!found?.snap || this.pick(cx)?.snap !== found.snap) return;
    const at = Date.now();
    this.outcomes.set(key, { state: "pending", text: labels.pending, at, via: "session" });
    cx.spawn(async (cx) => {
      let result;
      try {
        const rid = await request(this.dir, found.on, found.id, body);
        result = await new Promise((resolve) => this.pending.set(rid, { on: found.on, id: found.id, resolve, at: Date.now() }));
      } catch (e) { result = { ok: false, error: e?.message ?? String(e) }; }
      this.outcomes.set(key, result.ok ? { state: "ok", text: labels.ok, at, via: "session" } : { state: "bad", text: `${labels.fail}: ${explain(result.error)}`, at, via: "session" });
      cx.notify();
    });
    cx.notify();
  }

  // Matches the session's latest answer to the requests still waiting; one that stays unanswered gives up after ANSWER_MS.
  settle(cx) {
    if (!this.pending.size || this.settling) return;
    this.settling = true;
    cx.spawn(async (cx) => {
      try {
        const now = Date.now();
        for (const [rid, p] of [...this.pending]) {
          const res = parseJson(await readData(this.dir, p.on, `dashboard/requests/${safe(p.id)}.result.json`));
          const answer = res?.id === rid ? res : res?.recent?.findLast?.(r => r?.id === rid);
          if (answer) { this.pending.delete(rid); p.resolve(answer); }
          else if (now - p.at > ANSWER_MS) { this.pending.delete(rid); p.resolve({ ok: false, error: "no answer from the session in 20 s (is it running on the current omo-mods?)" }); }
        }
      } finally { this.settling = false; }
      cx.notify();
    });
  }
}
