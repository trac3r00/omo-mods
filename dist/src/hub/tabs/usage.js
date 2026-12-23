const USAGE_CSS = `
.acct{padding:var(--s-3) 0;display:grid;grid-template-columns:minmax(0,1fr) auto;gap:var(--s-1) var(--s-3)}
.acct + .acct{box-shadow:0 -1px 0 var(--line-soft)}
.acct .who{display:flex;align-items:center;gap:6px;flex-wrap:wrap;min-width:0}
.acct .who b{font:var(--t-heading)}
.acct .who .plan{font:var(--t-caption);color:var(--ink-3)}
.acct .left{text-align:right;font:600 20px/1.1 var(--font-sans);font-variant-numeric:tabular-nums}
.acct .left small{display:block;font:var(--t-caption);color:var(--ink-3)}
.acct .acct-body{grid-column:1/-1;min-width:0}
.acct .ctl{grid-column:1/-1;display:flex;gap:var(--s-2);align-items:center;margin-top:var(--s-2)}
.acct.in-use{background:var(--wash-1);margin:0 calc(var(--s-3) * -1);padding:var(--s-3);border-radius:var(--r-md)}
.acct-overview{margin:0 0 var(--s-2);padding:0 var(--s-3);border-radius:var(--r-md);background:var(--surface-2)}
.acct-overview > summary{min-height:var(--hit);align-items:center;flex-wrap:wrap;overflow-wrap:anywhere}
.acct-overview .overview-copy{min-width:0;overflow-wrap:anywhere}
.acct-overview .disc-body{display:grid;gap:var(--s-2)}
.acct-overview .overview-row{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:var(--s-1) var(--s-3);font:var(--t-caption)}
.acct-overview .overview-row b{font-weight:500;color:var(--ink)}
.acct-overview .overview-row span{font-variant-numeric:tabular-nums;color:var(--ink-2)}
.acct-overview .overview-row small{grid-column:1/-1;color:var(--ink-3);font:var(--t-caption)}
.setting{display:flex;align-items:center;gap:var(--s-3);flex-wrap:wrap;min-height:var(--hit)}
.setting + .setting{box-shadow:0 -1px 0 var(--line-soft);padding-top:var(--s-2);margin-top:var(--s-2)}
.setting .lbl{flex:1;min-width:12rem}
.setting .lbl b{display:block;font:var(--t-body);font-weight:500}
.setting .lbl span{font:var(--t-caption);color:var(--ink-3)}
.switch{position:relative;width:52px;height:var(--hit);border:0;background:transparent;cursor:pointer;flex:none;padding:0}
.switch::before{content:"";position:absolute;left:2px;top:8px;width:48px;height:28px;border-radius:14px;background:var(--surface-3);transition:background-color var(--dur-standard) var(--ease-standard)}
.switch::after{content:"";position:absolute;top:11px;left:5px;width:22px;height:22px;border-radius:50%;background:var(--ink);transition:transform var(--dur-standard) var(--ease-standard)}
.switch[aria-checked=true]::before{background:var(--accent-fill)}.switch[aria-checked=true]::after{transform:translateX(20px)}
.chart{margin-top:var(--s-4);color:var(--ink-3)}
.chart svg{display:block;width:100%;height:auto}
.chart text{fill:var(--ink-3);font:12px var(--font-sans)}
.hours{display:flex;align-items:flex-end;gap:2px;height:64px;margin-top:var(--s-3)}
.hours > div{flex:1;display:flex;flex-direction:column;justify-content:flex-end;height:100%}
.hours .ok{background:var(--accent);border-radius:2px 2px 0 0;opacity:.85}.hours .bad{background:var(--bad)}
.ev{display:grid;grid-template-columns:auto auto minmax(0,1fr);gap:var(--s-2);padding:var(--s-2) 0;font:var(--t-caption);align-items:baseline}
.ev + .ev{box-shadow:0 -1px 0 var(--line-soft)}
.ev .t{color:var(--ink-3);font-variant-numeric:tabular-nums;white-space:nowrap}
.ev .why{color:var(--ink-3)}
.chain{font:var(--t-code);font-size:12.5px;color:var(--ink-2);padding:var(--s-1) 0;overflow-wrap:anywhere}
.chain b{color:var(--ink);font-weight:500}
`;

function windowMeter(w, now, sub) {
  return meter(w.label, w.usedPercent, w.resetsAt ? "resets in " + dur(w.resetsAt - now) : "", sub);
}
const STATUS_PAGES = { claude: ["Claude", "https://status.claude.com"], openai: ["OpenAI", "https://status.openai.com"] };
function statusChips(list) {
  if (!list.length) return "";
  return '<div class="toolbar" style="margin-top:var(--s-3)">' + list.map((st) => {
    const [name, home] = STATUS_PAGES[st.page] || [st.page, ""];
    const fine = !st.error && st.indicator === "none" && !st.incidents.length;
    const kind = st.error ? "" : fine ? "ok" : st.indicator === "minor" || st.indicator === "none" ? "warn" : "bad";
    const title = name + " " + (st.error ? "status unavailable" : fine ? "operational" : st.incidents[0] ? st.incidents[0].name : st.description);
    const url = (st.incidents[0] && st.incidents[0].url) || home;
    return url ? '<a class="chip ' + kind + '" href="' + esc(url) + '" target="_blank" rel="noopener noreferrer">' + esc(title) + "</a>" : chip(title, kind);
  }).join("") + "</div>";
}
function rate(v) { return v === undefined ? "–" : (v * 100).toFixed(v < 0.1 ? 1 : 0) + "%"; }
function resetCreditText(a) {
  if (!a.resetCredits) return "";
  const suffix = a.resetCredits === 1 ? "" : "s";
  return a.resetCreditsApplicable === undefined ? a.resetCredits + " reset credit" + suffix : a.resetCreditsApplicable + "/" + a.resetCredits + " applicable";
}
function secs(ms) { return ms === undefined ? "–" : (ms / 1000).toFixed(1) + "s"; }
const table = (head, rows) => '<div class="table-wrap"><table class="table"><thead><tr>' + head.map((h, i) => "<th" + (i ? ' class="n"' : "") + ">" + h + "</th>").join("") + "</tr></thead><tbody>" + rows.join("") + "</tbody></table></div>";
const tr = (cells) => "<tr>" + cells.map((c, i) => "<td" + (i ? ' class="n"' : "") + ">" + c + "</td>").join("") + "</tr>";

function insightsHtml(s, now) {
  const out = [];
  const sp = s.spend;
  if (sp) {
    const cap = [sp.cap && sp.cap.dailyUsd !== undefined ? "cap " + money(sp.cap.dailyUsd) + "/day" : "", sp.cap && sp.cap.monthlyUsd !== undefined ? "cap " + money(sp.cap.monthlyUsd) + "/30d" : ""].filter(Boolean).join(" · ");
    out.push(card("API spend", "per-token providers only", '<div class="stats">' + stat("today", money(sp.today)) + stat("30 days", money(sp.month), cap || "no cap · /usage cap daily 5") + "</div>" + (sp.capReached ? '<p class="note bad">' + esc(sp.capReached) + " · API-billed turns are held</p>" : "")));
  }
  const x = s.insights;
  if (!x) return out;
  const cols = [["today", x.today], ["7 days", x.week], ["30 days", x.month]];
  const perf = [["Requests", (p) => String(p.requests)], ["Error rate", (p) => rate(p.errorRate)], ["Response time", (p) => secs(p.responseMs)], ["Tokens/s", (p) => (p.tokensPerSecond === undefined ? "–" : Math.round(p.tokensPerSecond))], ["Cache saved", (p) => (p.cacheSavings === undefined ? "–" : money(p.cacheSavings))]];
  out.push(card("Performance", "estimated from message timestamps", table(["", ...cols.map((c) => c[0])], perf.map(([label, f]) => tr([label, ...cols.map((c) => f(c[1]))])))
    + (x.byModel.length ? table(["Model (30d)", "Cost", "Response", "Errors"], x.byModel.map((m) => tr([esc(m.bucket), money(m.summary.cost), secs(m.summary.responseMs), rate(m.summary.errorRate)]))) : "")));
  const max = Math.max(1, ...x.hourly.map((h) => h.requests));
  out.push(card("Last 48 hours", "requests per hour · red is the share that failed", '<div class="hours" role="img" aria-label="Requests per hour over the last 48 hours">' + x.hourly.map((h) => {
    const total = Math.max(2, Math.round((h.requests / max) * 64));
    const bad = h.requests ? Math.min(total, Math.max(h.errors ? 1 : 0, Math.round((h.errors / h.requests) * total))) : 0;
    return '<div title="' + esc(h.hour) + ": " + h.requests + " requests, " + h.errors + ' failed"><div class="bad" style="height:' + bad + 'px"></div><div class="ok" style="height:' + (total - bad) + 'px"></div></div>';
  }).join("") + "</div>"));
  if (x.byProject.length) out.push(card("Projects", "30 days", table(["Project", "Cost", "Requests"], x.byProject.map((p) => tr([esc(p.project), money(p.summary.cost), String(p.summary.requests)])))));
  if (x.sessions.length) out.push(card("Recent sessions", "", table(["Session", "Cost", "Requests", "Last"], x.sessions.map((r) => tr([esc(r.title || r.sessionId.slice(0, 8)) + '<span class="meta">' + esc(r.project) + "</span>", money(r.summary.cost), String(r.summary.requests), dur(now - r.last) + " ago"])))));
  if (x.blocks.length) out.push(card("5-hour blocks", "how subscription limits reset", table(["Provider", "Started", "Cost", "Requests"], x.blocks.map((b) => tr([esc(b.provider), esc(new Date(b.start).toLocaleString([], { weekday: "short", hour: "2-digit", minute: "2-digit" })) + (b.active ? " " + chip(dur(b.end - now) + " left", "live") : ""), money(b.perf.cost), String(b.perf.requests)])))));
  if (x.external.length) out.push(card("Other tools", "tokens from their own logs", table(["Tool", "Today", "7 days", "30 days", "Sessions"], x.external.map((e) => tr([esc(e.title) + '<span class="meta">' + e.topModels.map((m) => esc(m.model)).join(", ") + "</span>", tok(e.today.total), tok(e.week.total), tok(e.month.total), String(e.month.sessions)])))));
  return out;
}

function accountOverview(accounts) {
  if (accounts.length < 2) return { usable: "", disclosure: "" };
  const snapshots = accounts.map((account) => {
    const windows = account.windows.filter((window) => window.id !== "extra_usage");
    const lasting = windows.filter((window) => window.kind === "weekly" || window.kind === "monthly");
    const tightest = [...(lasting.length ? lasting : windows)].sort((a, b) => b.usedPercent - a.usedPercent)[0];
    const fiveHour = windows.find((window) => window.kind === "5h");
    return { account, tightest, fiveHour: fiveHour && fiveHour !== tightest ? fiveHour : undefined };
  });
  const usable = accounts.filter((account) => account.tier === "included" && !account.error && !account.blockedByUs).length;
  const summary = snapshots.map(({ account, tightest, fiveHour }) => account.label + " " + (tightest ? pct(tightest.usedPercent) : "–") + (fiveHour ? " (5h " + pct(fiveHour.usedPercent) + ")" : "")).join(" · ");
  const rows = snapshots.map(({ account, tightest, fiveHour }) => '<div class="overview-row"><b>' + esc(account.label) + "</b><span>" + (tightest ? pct(tightest.usedPercent) + " used" : "No usage reading") + (fiveHour ? " · 5h " + pct(fiveHour.usedPercent) : "") + "</span><small>Most-used window: " + esc(tightest ? tightest.kind : "unknown") + "</small></div>").join("");
  return { usable: usable + "/" + accounts.length + " usable", disclosure: '<details class="disc acct-overview"><summary title="Tightest window usage: ' + esc(summary) + '">' + icon("chevron", 16, "chev") + '<span class="overview-copy">' + esc(summary) + '</span></summary><div class="disc-body">' + rows + "</div></details>" };
}

function accountRow(p, a, i, n, now) {
  const credits = a.credits ? (a.credits.kind === "extra-usage" ? "Extra usage: " : "Credits: ") + (!a.credits.enabled ? "off" : a.credits.unlimited ? "unlimited" : a.credits.balance !== undefined ? money(a.credits.balance, a.credits.currency) + " left" : a.credits.used !== undefined ? money(a.credits.used, a.credits.currency) + " used" : "on") : "";
  const resetCredits = resetCreditText(a);
  const reached = a.windows.filter((w) => w.usedPercent >= 100);
  const nextReset = reached.filter((w) => w.resetsAt).sort((x, y) => x.resetsAt - y.resetsAt)[0];
  const reachedLine = reached.length ? '<p class="note ' + (a.tier === "paid" ? "warn" : "bad") + '">quota reached · ' + esc(nextReset ? "resets in " + dur(nextReset.resetsAt - now) : "no reset reported") + " · " + esc(a.tier === "paid" ? "using extra usage" : a.credits && a.credits.enabled ? "extra usage not spendable" : "no extra usage") + "</p>" : "";
  const unavailable = (a.models || []).filter((m) => !m.available).map((m) => m.model + (m.availableAt ? " until " + dur(m.availableAt - now) : "")).join(", ");
  const key = esc(p.id) + "|" + esc(a.account);
  const tier = a.error ? chip("error", "bad") : a.tier === "exhausted" ? chip("exhausted", "bad") : a.tier === "included" ? chip("included", "ok") : a.tier === "paid" ? chip("paid", "warn") : chip(a.tier);
  const notes = [
    a.error ? '<p class="note bad">' + esc(a.error) + "</p>" : "",
    a.refreshError ? '<p class="note">Refresh failed (' + esc(a.refreshError) + "). Showing the reading from " + dur(now - a.fetchedAt) + " ago.</p>" : "",
    a.forecastNote ? '<p class="note' + (a.forecast && a.forecast.runsOutAt ? " warn" : "") + '">' + esc(a.forecastNote) + " (estimate)</p>" : "",
    reachedLine,
    credits ? '<p class="note">' + esc(credits) + (a.credits.enabled && !a.credits.usable ? " (not spendable)" : "") + (resetCredits ? " · limit-reset credits: " + resetCredits : "") + "</p>" : "",
    unavailable ? '<p class="note">Unavailable: ' + esc(unavailable) + "</p>" : "",
    a.blockedByUs ? '<p class="note warn">Held back for ' + dur(a.blockedUntil - now) + ": " + esc(a.blockReason) + "</p>" : "",
    p.manualPin === a.account ? '<p class="note warn">Pinned manually. Priority routing is paused for this provider.</p>' : "",
  ].join("");
  return '<div class="acct' + (a.active ? " in-use" : "") + '"><div class="who"><span class="faint num">' + (i + 1) + ".</span><b>" + esc(a.label) + "</b>" + (a.plan ? '<span class="plan">' + esc(a.plan) + "</span>" : "") + tier + (a.active ? chip("in use", "live") : "") + (a.provenance && a.provenance !== "official" ? chip(a.provenance, "bad") : "") + "</div>"
    + '<div class="left">' + pct(a.headroom) + "<small>left</small></div>"
    + '<div class="acct-body">' + a.windows.map((w) => windowMeter(w, now, false)).join("") + (a.subLimits || []).map((w) => windowMeter(w, now, true)).join("") + notes + "</div>"
    + '<div class="ctl">' + iconBtn("up", "Move " + a.label + " up", 'data-move="' + key + '|-1"' + (i === 0 ? " disabled" : ""), "sm icon") + iconBtn("down", "Move " + a.label + " down", 'data-move="' + key + '|1"' + (i === n - 1 ? " disabled" : ""), "sm icon") + '<span class="spacer"></span>' + (a.active || a.tier === "exhausted" ? "" : btn("Use first", 'data-pin="' + key + '"', "sm")) + "</div></div>";
}

function dailyChart(daily) {
  if (!daily.length) return '<p class="hint">No sessions recorded yet.</p>';
  const w = isPhone() ? 360 : 900, h = isPhone() ? 140 : 150, pad = 26, max = Math.max(...daily.map((d) => d.total.total), 1), bw = (w - pad) / daily.length;
  let bars = "", line = "";
  daily.forEach((d, i) => { const t = d.total, bh = (t.total / max) * (h - pad - 10), x = pad + i * bw, prompt = t.input + t.cacheRead + t.cacheWrite, hit = prompt ? t.cacheRead / prompt : 0;
    bars += '<rect x="' + (x + 2) + '" y="' + (h - pad - bh) + '" width="' + Math.max(2, bw - 4) + '" height="' + bh + '" rx="3" fill="var(--accent)" opacity=".75"><title>' + d.day + ": " + tok(t.total) + " tokens, cache " + Math.round(hit * 100) + "%</title></rect>";
    line += (i ? " L" : "M") + (x + bw / 2) + " " + (h - pad - hit * (h - pad - 10));
    if (i % Math.ceil(daily.length / 6) === 0) bars += '<text x="' + x + '" y="' + (h - 8) + '">' + d.day.slice(5) + "</text>"; });
  return '<div class="chart"><svg viewBox="0 0 ' + w + " " + h + '" role="img" aria-label="Daily tokens with cache hit rate"><text x="0" y="12">' + tok(max) + "</text>" + bars + '<path d="' + line + '" fill="none" stroke="var(--ok)" stroke-width="2"/></svg><p class="hint">Bars: tokens per day · green line: cache hit rate</p></div>';
}

function apiGroups(s) {
  if (Array.isArray(s.apiGroups) && s.apiGroups.length) return s.apiGroups;
  const groups = new Map();
  let otherIndex = 0;
  for (const account of s.api) {
    const key = account.provider === "anthropic" ? "anthropic" : "other\u0000" + otherIndex++;
    const group = groups.get(key) || { provider: account.provider, title: account.provider === "anthropic" ? "Anthropic API" : account.label, accounts: [] };
    group.accounts.push(account);
    groups.set(key, group);
  }
  return Array.from(groups.values());
}

function apiConsoleText(account, now) {
  const budget = account.console;
  if (!budget) return "";
  const parts = [];
  if (budget.available !== undefined) parts.push(money(budget.available) + " available");
  if (budget.cap !== undefined) parts.push(money(budget.cap) + " cap");
  if (budget.spent !== undefined) parts.push(money(budget.spent) + " spent");
  if (budget.percentUsed !== undefined) parts.push(budget.percentUsed.toFixed(1) + "% used");
  const age = budget.fetchedAt ? (now - budget.fetchedAt < 60000 ? " · read just now" : " · read " + dur(now - budget.fetchedAt) + " ago") : "";
  return parts.join(" · ") + age + (budget.organization ? " · " + budget.organization : "");
}

function apiSpendText(account) {
  const spend = account.localSpend;
  if (!spend) return "–";
  return money(spend.today) + " today · " + money(spend.month) + " / 30d" + (spend.shared ? " · shared" : "") + (spend.dailyCap !== undefined ? " · shared daily cap " + money(spend.dailyCap) : "") + (spend.monthlyCap !== undefined ? " · " + (spend.monthlyCap > 0 ? pct((spend.month / spend.monthlyCap) * 100) + " of " + money(spend.monthlyCap) + " cap" : "no cap") : "");
}

function apiAvailableText(account, now) {
  const budget = apiConsoleText(account, now);
  if (budget) return budget;
  if (account.credits && account.credits.balance !== undefined) return money(account.credits.balance, account.credits.currency) + " left";
  if (account.error) return account.error;
  return "–";
}

function apiCreditsCard(s, now) {
  const groups = apiGroups(s);
  const rows = groups.map((group) => {
    if (group.accounts.length === 1) {
      const account = group.accounts[0];
      return tr([esc(account.label), esc(account.plan || ""), esc(apiAvailableText(account, now)), esc(apiSpendText(account))]);
    }
    const accounts = group.accounts.map((account) => {
      const detail = apiAvailableText(account, now);
      return '<div><b>' + esc(account.account) + '</b> <span>' + esc(detail) + '</span></div>';
    }).join("");
    return tr(['<b>' + esc(group.title) + '</b><span class="meta">' + group.accounts.length + ' keys</span>', "", accounts, esc(apiSpendText(group.accounts[0]))]);
  });
  return card("API credits", "Console caps and provider balances · /usage refresh updates the Console reading", table(["Provider", "Plan", "Available / cap", "Spend"], rows));
}

function renderUsage(s) {
  const now = s.generatedAt, c = s.config;
  const version = s.version && s.version.current ? "OmO " + s.version.current + (s.version.available ? " (available " + s.version.available + ")" : "") : "";
  const poll = s.pollSeconds ? "poll " + dur(s.pollSeconds * 1000) : "";
  const age = s.updatedAt ? now - s.updatedAt : undefined;
  const updated = age === undefined ? "" : age < 60_000 ? "updated just now" : "updated " + dur(age) + " ago";
  const subtitle = [version, updated, poll].filter(Boolean).join(" · ");
  document.getElementById("age").textContent = subtitle || "No usage data yet";
  const settings = '<div class="setting"><div class="lbl"><b>Steer accounts automatically</b><span>' + (s.steeringAvailable ? "Accounts drain top to bottom" + (c.autopilot ? "; autopilot picks the soonest reset until you reorder" : "") + ". Switches happen only before a new run, so the prompt cache stays warm." : "Live steering needs an open OmO session.") + '</span></div><button type="button" class="switch" role="switch" aria-checked="' + (c.steering ? "true" : "false") + '" aria-label="Steer accounts automatically" data-usage="steering"></button></div>'
    + '<div class="setting"><div class="lbl"><b>Paid credits</b><span>When included quota runs out.</span></div><div class="seg" role="group" aria-label="Paid credits"><button type="button" data-usage="paid" data-value="never" aria-pressed="' + (c.paidPolicy === "never") + '">Never</button><button type="button" data-usage="paid" data-value="last-resort" aria-pressed="' + (c.paidPolicy !== "never") + '">Last resort</button></div></div>'
    + '<div class="setting"><div class="lbl"><b>Server errors</b><span>' + (c.pauseOnServerError ? "Work pauses while a provider declares an incident. Other errors retry or fail over." : "OmO's native retry handles provider outages.") + "</span></div>" + chip(c.pauseOnServerError ? "pause" : "native", c.pauseOnServerError ? "ok" : "") + "</div>" + statusChips(s.providerStatus || []);
  const cards = [card("Routing", c.steering ? "steering · " + c.routing : "observe only", settings)];
  for (const p of s.providers) {
    const overview = accountOverview(p.accounts);
    const cap = [overview.usable, p.needPercent !== undefined ? "next run needs " + p.needPercent.toFixed(1) + "%" : ""].filter(Boolean).join(" · ");
    cards.push(card(p.title, cap, overview.disclosure + p.accounts.map((a, i) => accountRow(p, a, i, p.accounts.length, now)).join("")
      + (p.pinReason ? '<p class="note">' + esc(p.pinReason) + "</p>" : "") + p.notes.map((n) => '<p class="note warn">' + esc(n) + "</p>").join("") + (p.manualPin ? '<div class="toolbar" style="margin-top:var(--s-3)">' + btn("Resume priority routing", 'data-auto="' + esc(p.id) + '"') + "</div>" : "")));
  }
  if (!s.providers.length) cards.push(card("Subscriptions", "", emptyState("gauge", "No subscription accounts", "Sign in with /login inside OmO, then refresh.")));
  const t = s.tokens, hit = (v) => v === undefined ? "–" : Math.round(v * 100) + "%";
  cards.push(card("Tokens and cache", "from your OmO session logs", '<div class="stats">' + [["Today", t.today, t.cacheHit.today], ["7 days", t.week, t.cacheHit.week], ["30 days", t.month, t.cacheHit.month]].map(([k, a, h]) => stat(k, tok(a.total), "cache " + hit(h) + " · " + money(a.cost))).join("") + stat("All time", tok(t.all.total), money(t.all.cost)) + "</div>" + dailyChart(t.daily)
    + (t.byModel.length ? table(["Model (30d)", "Tokens", "Input", "Output", "Cache read", "Hit", "Cost"], t.byModel.slice(0, 10).map((r) => { const m = r.month, pr = m.input + m.cacheRead + m.cacheWrite; return tr([esc(r.bucket), tok(m.total), tok(m.input), tok(m.output), tok(m.cacheRead), pr ? Math.round(m.cacheRead / pr * 100) + "%" : "–", money(m.cost)]); })) : "")));
  cards.push(...insightsHtml(s, now));
  cards.push(s.api.length ? apiCreditsCard(s, now) : card("API credits", "", '<p class="hint">No API credit providers found.</p>'));
  cards.push(card("Models", s.models.available + " of " + s.models.total + " available", s.models.total ? table(["Provider", "Available"], s.models.byProvider.slice(0, 12).map((r) => tr([esc(r.provider), r.available + " / " + r.total]))) + (s.models.recent.length ? '<p class="note">New this week: ' + s.models.recent.map((m) => esc(m.provider + "/" + m.id)).join(", ") + "</p>" : "") : '<p class="hint">The model catalog is captured when OmO starts with this extension.</p>'));
  const chains = Object.entries(s.fallbackChains);
  cards.push(card("Model priority", "OmO fallback chains", chains.length ? chains.map(([k, v]) => '<div class="chain"><b>' + esc(k) + "</b> → " + v.map(esc).join(" → ") + "</div>").join("") + '<p class="hint">Change them with /fallback in OmO.</p>' : '<p class="hint">Shown while an OmO session is connected.</p>'));
  cards.push(card("Recent routing", "", s.events.length ? s.events.map((e) => '<div class="ev"><span class="t">' + new Date(e.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) + "</span>" + chip(e.kind, e.kind === "block" ? "bad" : e.kind === "pause" ? "warn" : e.kind === "clear" ? "ok" : "live") + "<span>" + esc([e.provider, e.from && e.to ? e.from + " → " + e.to : e.to].filter(Boolean).join(" ")) + ' <span class="why">' + esc(e.reason) + "</span></span></div>").join("") : '<p class="hint">Nothing yet.</p>'));
  return "<style>" + USAGE_CSS + "</style>" + screen("Usage", subtitle, '<div class="grid-2">' + cards.join("") + "</div>");
}

RENDER.usage = renderUsage;
HANDLERS.push(async (d, b) => {
  if (d.usage === "paid") { if ((state.usage.config.paidPolicy === "never") === (d.value === "never")) return; return act("usage", "paid", { value: d.value }, "Saved"); }
  if (d.usage === "steering") return act("usage", "steering", { value: !state.usage.config.steering }, "Saved");
  if (d.pin) { const [provider, name] = d.pin.split("|"); return act("usage", "pin", { provider, name }, name + " is now first"); }
  if (d.auto) return act("usage", "auto", { provider: d.auto }, "Priority routing resumed");
  if (d.move) { const [provider, name, dir] = d.move.split("|"); const p = state.usage.providers.find((x) => x.id === provider); const order = p.accounts.map((x) => x.account); const i = order.indexOf(name), j = i + Number(dir); [order[i], order[j]] = [order[j], order[i]]; return act("usage", "priority", { provider, order }, "Priority saved"); }
});
