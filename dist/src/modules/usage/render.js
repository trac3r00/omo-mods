import { pad, truncateToWidth } from "../../shared/ansi.js";
import { consoleBudgetText } from "./api-format.js";
import { cacheHitRate } from "./ledger.js";
import { operational, STATUS_PAGES, statusSummary } from "./providers/status.js";
import { formatDuration } from "../../shared/data.js";
import { formatMoney, formatTokens, resetCreditText } from "./util.js";
import { groupApiAccounts } from "./view.js";
function bar(percent, width, theme) {
    const clamped = Math.max(0, Math.min(100, percent));
    const filled = Math.round((clamped / 100) * width);
    const color = clamped >= 100 ? "error" : clamped >= 85 ? "warning" : "success";
    return theme.fg(color, "█".repeat(filled)) + theme.fg("borderMuted", "░".repeat(width - filled));
}
function tierBadge(account, theme) {
    switch (account.tier) {
        case "included":
            return theme.fg("success", "included");
        case "paid":
            return theme.fg("warning", "paid");
        case "exhausted":
            return theme.fg("error", "exhausted");
        default:
            return theme.fg("muted", account.error ? "error" : "unknown");
    }
}
function windowLine(window, now, theme, indent) {
    const reset = window.resetsAt ? theme.fg("dim", ` resets ${formatDuration(window.resetsAt - now)}`) : "";
    return `${indent}${pad(window.label, 22)} ${bar(window.usedPercent, 16, theme)} ${pad(`${Math.round(window.usedPercent)}%`, 4)}${reset}`;
}
function accountLines(account, provider, now, theme) {
    const marker = account.active ? theme.fg("accent", "▸") : " ";
    const name = account.active ? theme.bold(theme.fg("accent", account.label)) : account.label;
    const plan = account.plan ? theme.fg("dim", account.plan) : "";
    const left = account.headroom === undefined ? "" : theme.fg("muted", `${account.headroom.toFixed(1)}% left`);
    const source = account.provenance === "official" ? theme.fg("dim", " · official") : account.provenance === "stale" ? theme.fg("warning", " · stale") : theme.fg("error", " · unavailable");
    const lines = [` ${marker} ${pad(name, 14)} ${pad(plan, 8)} ${pad(tierBadge(account, theme), 10)} ${left}${source}`];
    if (account.error)
        lines.push(theme.fg("error", `      ${account.error}`));
    if (account.refreshError)
        lines.push(theme.fg("dim", `      refresh failed (${account.refreshError}) · showing the reading from ${formatDuration(now - account.fetchedAt)} ago`));
    for (const window of account.windows)
        lines.push(windowLine(window, now, theme, "      "));
    if (account.forecastNote)
        lines.push(theme.fg(account.forecast?.runsOutAt === undefined ? "dim" : "warning", `      ${account.forecastNote} (est.)`));
    for (const window of account.subLimits)
        lines.push(windowLine(window, now, theme, "        ").replace(window.label, theme.fg("dim", window.label)));
    const reached = account.windows.filter((window) => window.usedPercent >= 100);
    if (reached.length > 0) {
        const next = reached.filter((window) => window.resetsAt !== undefined).sort((a, b) => (a.resetsAt ?? 0) - (b.resetsAt ?? 0))[0];
        const reset = next?.resetsAt ? `resets ${formatDuration(next.resetsAt - now)}` : "no reset reported";
        const extra = account.tier === "paid" ? "using extra usage" : account.credits?.enabled ? "extra usage not spendable" : "no extra usage";
        const resetCredit = resetCreditText(account);
        const resets = resetCredit ? ` · ${resetCredit}` : "";
        lines.push(theme.fg(account.tier === "paid" ? "warning" : "error", `      quota reached · ${reset} · ${extra}${resets}`));
    }
    if (account.credits) {
        const c = account.credits;
        const kind = c.kind === "extra-usage" ? "extra usage" : "credits";
        let state;
        if (!c.enabled)
            state = "off";
        else if (c.unlimited)
            state = "unlimited";
        else if (c.balance !== undefined)
            state = `${formatMoney(c.balance, c.currency)} left`;
        else if (c.used !== undefined)
            state = `${formatMoney(c.used, c.currency)} used`;
        else
            state = "on";
        lines.push(theme.fg("dim", `      ${kind}: ${state}${c.enabled && !c.usable ? " (not spendable)" : ""}`));
    }
    const blocked = account.models.filter((m) => !m.available);
    if (blocked.length > 0) {
        lines.push(theme.fg("dim", `      unavailable: ${blocked.map((m) => `${m.model}${m.availableAt ? ` until ${formatDuration(m.availableAt - now)}` : ""}`).join(", ")}`));
    }
    if (account.blockedByUs && account.blockedUntil) {
        lines.push(theme.fg("warning", `      held back ${formatDuration(account.blockedUntil - now)}: ${account.blockReason ?? ""}`));
    }
    if (provider.manualPin === account.account)
        lines.push(theme.fg("warning", "      pinned manually (routing paused for this provider; /usage auto to resume)"));
    return lines;
}
function pct(value) {
    return value === undefined ? "-" : `${(value * 100).toFixed(value < 0.1 ? 1 : 0)}%`;
}
function seconds(ms) {
    return ms === undefined ? "-" : `${(ms / 1000).toFixed(1)}s`;
}
export function insightLines(state, theme) {
    const lines = [];
    const spend = state.spend;
    const cap = [spend.cap.dailyUsd !== undefined ? `cap $${spend.cap.dailyUsd}/day` : "", spend.cap.monthlyUsd !== undefined ? `cap $${spend.cap.monthlyUsd}/30d` : ""].filter(Boolean).join(" · ");
    if (spend.month > 0 || cap) {
        lines.push(` ${theme.bold("API spend")}  ${theme.fg("dim", `today ${formatMoney(spend.today)} · 30d ${formatMoney(spend.month)}${cap ? ` · ${cap}` : " · no cap (/usage cap)"}`)}`);
        if (spend.capReached)
            lines.push(theme.fg("error", `   ${spend.capReached} · API-billed turns are held`));
        lines.push("");
    }
    const insights = state.insights;
    if (!insights)
        return lines;
    const est = theme.fg("dim", "est.");
    lines.push(` ${theme.bold("Performance")}  ${theme.fg("dim", "today · 7d · 30d")}`);
    const row = (label, values, note = "") => `   ${pad(label, 16)}${values.map((v) => pad(v, 9)).join("")}${note}`;
    const periods = [insights.today, insights.week, insights.month];
    lines.push(row("requests", periods.map((p) => String(p.requests))));
    lines.push(row("error rate", periods.map((p) => pct(p.errorRate))));
    lines.push(row("response time", periods.map((p) => seconds(p.responseMs)), ` ${est}`));
    lines.push(row("tokens/s", periods.map((p) => (p.tokensPerSecond === undefined ? "-" : Math.round(p.tokensPerSecond).toString())), ` ${est}`));
    lines.push(row("cache saved", periods.map((p) => (p.cacheSavings === undefined ? "-" : formatMoney(p.cacheSavings))), ` ${est}`));
    lines.push(theme.fg("dim", "   time to first token: not recorded by OmO"));
    for (const model of insights.byModel.slice(0, 4)) {
        lines.push(theme.fg("dim", `   ${pad(model.bucket, 40)} ${pad(formatMoney(model.summary.cost), 9)} ${pad(seconds(model.summary.responseMs), 7)} err ${pct(model.summary.errorRate)}`));
    }
    lines.push("");
    if (insights.byProject.length) {
        lines.push(` ${theme.bold("Projects")}  ${theme.fg("dim", "30d")}`);
        for (const project of insights.byProject.slice(0, 5))
            lines.push(`   ${pad(project.project, 44)} ${pad(formatMoney(project.summary.cost), 9)} ${project.summary.requests} req`);
        lines.push("");
    }
    if (insights.sessions.length) {
        lines.push(` ${theme.bold("Recent sessions")}`);
        for (const session of insights.sessions.slice(0, 5)) {
            const name = session.title ?? session.sessionId.slice(0, 8);
            lines.push(`   ${pad(name, 38)} ${pad(formatMoney(session.summary.cost), 9)} ${pad(`${session.summary.requests} req`, 9)} ${theme.fg("dim", formatDuration(state.generatedAt - session.last))} ago`);
        }
        lines.push("");
    }
    if (insights.blocks.length) {
        lines.push(` ${theme.bold("5-hour blocks")}`);
        for (const block of insights.blocks.slice(0, 4)) {
            const when = new Date(block.start).toLocaleString([], { weekday: "short", hour: "2-digit", minute: "2-digit" });
            const tag = block.active ? theme.fg("accent", ` active, ${formatDuration(block.end - state.generatedAt)} left`) : "";
            lines.push(`   ${pad(block.provider, 24)} ${pad(when, 14)} ${pad(formatMoney(block.perf.cost), 9)} ${block.perf.requests} req${tag}`);
        }
        lines.push("");
    }
    if (insights.external.length) {
        lines.push(` ${theme.bold("Other tools")}  ${theme.fg("dim", "tokens · today · 7d · 30d (cost not recorded)")}`);
        for (const tool of insights.external) {
            lines.push(`   ${pad(tool.title, 16)}${pad(formatTokens(tool.today.total), 9)}${pad(formatTokens(tool.week.total), 9)}${formatTokens(tool.month.total)}${theme.fg("dim", `  ${tool.month.sessions} session${tool.month.sessions === 1 ? "" : "s"}`)}`);
        }
        lines.push("");
    }
    return lines;
}
function apiAccountLines(api, label, now, theme) {
    const c = api.credits;
    const budget = consoleBudgetText(api, now);
    if (!c && api.localSpend) {
        const spend = api.localSpend;
        const capPct = spend.monthlyCap !== undefined && spend.monthlyCap > 0 ? ` (${((spend.month / spend.monthlyCap) * 100).toFixed(1)}% used)` : "";
        const lines = [
            `   ${pad(label, 30)} today ${formatMoney(spend.today)} · 30d ${formatMoney(spend.month)}${spend.shared ? " · shared" : ""}`,
            theme.fg("dim", `      Shared cap: daily ${spend.dailyCap === undefined ? "none" : formatMoney(spend.dailyCap)} · 30d ${spend.monthlyCap === undefined ? "none" : formatMoney(spend.monthlyCap)}${capPct}`),
        ];
        if (budget)
            lines.push(theme.fg("dim", `      Console: ${budget}`));
        lines.push(theme.fg("dim", api.provider === "opengateway" ? "      Balance requires the one-time monitor login · spend is from OmO records" : "      Provider balance not available · spend is from OmO records"));
        if (api.error)
            lines.push(theme.fg("error", `      ${api.error}`));
        return lines;
    }
    const balance = c?.balance !== undefined ? `${formatMoney(c.balance, c.currency)} left` : "";
    const month = api.spend?.monthly !== undefined ? ` · 30d ${formatMoney(api.spend.monthly)}` : api.localSpend ? ` · 30d ${formatMoney(api.localSpend.month)}` : "";
    const status = api.error ? theme.fg("error", api.error) : `${balance}${month}`;
    const lines = [`   ${pad(label, 20)} ${status}`];
    if (api.plan)
        lines.push(theme.fg("dim", `      ${api.plan}`));
    if (budget)
        lines.push(theme.fg("dim", `      Console: ${budget}`));
    if (api.refreshError)
        lines.push(theme.fg("dim", `      refresh failed (${api.refreshError}) · cached reading ${formatDuration(now - api.fetchedAt)} ago`));
    return lines;
}
function groupedApiLines(group, now, theme) {
    const spend = group.accounts[0]?.localSpend;
    const lines = [];
    if (spend) {
        const capPct = spend.monthlyCap !== undefined && spend.monthlyCap > 0 ? ` (${((spend.month / spend.monthlyCap) * 100).toFixed(1)}% used)` : "";
        lines.push(`   ${pad(group.title, 30)} today ${formatMoney(spend.today)} · 30d ${formatMoney(spend.month)}${spend.shared ? " · shared" : ""}`);
        lines.push(theme.fg("dim", `      Shared cap: daily ${spend.dailyCap === undefined ? "none" : formatMoney(spend.dailyCap)} · 30d ${spend.monthlyCap === undefined ? "none" : formatMoney(spend.monthlyCap)}${capPct}`));
    }
    else {
        lines.push(`   ${theme.bold(group.title)}`);
    }
    const commonError = group.accounts.every((account) => account.error === group.accounts[0]?.error) ? group.accounts[0]?.error : undefined;
    for (const account of group.accounts) {
        const budget = consoleBudgetText(account, now);
        const detail = budget || (account.error && account.error !== commonError ? account.error : "Console reading unavailable for this key");
        lines.push(`      ${pad(account.account, 12)} ${budget ? theme.fg("text", detail) : theme.fg("dim", detail)}`);
        if (account.plan)
            lines.push(theme.fg("dim", `        ${account.plan}`));
    }
    if (commonError)
        lines.push(theme.fg("error", `      ${commonError}`));
    return lines;
}
export function renderDashboard(state, width, theme, options = { keyHints: true, steeringNote: true }) {
    const now = state.generatedAt;
    const rule = theme.fg("borderMuted", "─".repeat(Math.max(10, width - 2)));
    const age = state.updatedAt ? (now - state.updatedAt < 60_000 ? "updated just now" : `updated ${formatDuration(now - state.updatedAt)} ago`) : "no data yet";
    const version = state.version.current ? `OmO ${state.version.current}${state.version.available ? ` (available ${state.version.available})` : ""}` : "";
    const mode = state.config.steering ? `routing: ${state.config.routing}` : "routing: observe only";
    const detail = [version, age, `poll ${formatDuration(state.pollSeconds * 1_000)}`, mode, `paid: ${state.config.paidPolicy}`].filter(Boolean).join(" · ");
    const lines = [
        ` ${theme.bold(theme.fg("accent", "◆ OmO Usage"))}  ${theme.fg("dim", detail)}`,
        rule,
    ];
    if (state.repairState !== undefined && state.repairState !== "patched" && state.repairState !== "fixed") {
        lines.push(theme.fg("warning", ` Account-routing repairs ${state.repairState}: priority order and session stickiness are not verified; native account behavior applies.`));
    }
    if (options.steeringNote && !state.steeringAvailable)
        lines.push(theme.fg("warning", " steering unavailable in this OmO build; showing usage only"));
    if (state.providerStatus.length > 0) {
        const troubled = state.providerStatus.filter((s) => !operational(s));
        lines.push(...(troubled.length
            ? troubled.map((s) => theme.fg(s.error ? "dim" : "warning", ` ⚠ ${statusSummary(s)}`))
            : [theme.fg("dim", ` provider status: ${state.providerStatus.map((s) => `${STATUS_PAGES[s.page].title} ✓`).join(" · ")}`)]));
    }
    for (const provider of state.providers) {
        const need = provider.needPercent === undefined ? "" : theme.fg("dim", `  next run needs ≥${provider.needPercent.toFixed(1)}%`);
        lines.push(` ${theme.bold(provider.title)}${need}`);
        if (provider.accounts.length > 1) {
            lines.push(theme.fg("dim", `    Last used: ${provider.lastUsed ?? "unknown"}`));
            lines.push(theme.fg("dim", `    ${provider.pin ? `${provider.pinObserved ? "Pinned next" : "Reported pin"}: ${provider.pin}` : provider.pinObserved ? "Next: automatic" : "Pin: unknown"} · /usage account to switch`));
        }
        for (const account of provider.accounts)
            lines.push(...accountLines(account, provider, now, theme));
        if (provider.pinReason)
            lines.push(theme.fg("dim", `    ↳ ${provider.pinReason}`));
        for (const note of provider.notes)
            lines.push(theme.fg("warning", `    ! ${note}`));
        lines.push("");
    }
    if (state.api.length > 0) {
        lines.push(` ${theme.bold("API credits")}`);
        for (const group of state.apiGroups ?? groupApiAccounts(state.api)) {
            if (group.accounts.length === 1) {
                const api = group.accounts[0];
                lines.push(...apiAccountLines(api, api.label, now, theme));
            }
            else {
                lines.push(...groupedApiLines(group, now, theme));
            }
        }
        lines.push("");
    }
    const t = state.tokens;
    const hit = (v) => (v === undefined ? "-" : `${Math.round(v * 100)}%`);
    lines.push(` ${theme.bold("Tokens")}  ${theme.fg("dim", "today · 7d · 30d")}`);
    lines.push(`   total   ${pad(formatTokens(t.today.total), 9)}${pad(formatTokens(t.week.total), 9)}${formatTokens(t.month.total)}`);
    lines.push(`   cache   ${pad(hit(t.cacheHit.today), 9)}${pad(hit(t.cacheHit.week), 9)}${hit(t.cacheHit.month)}`);
    lines.push(`   cost    ${pad(formatMoney(t.today.cost), 9)}${pad(formatMoney(t.week.cost), 9)}${formatMoney(t.month.cost)}`);
    for (const row of t.byModel.slice(0, 5)) {
        lines.push(theme.fg("dim", `   ${pad(row.bucket, 44)} ${pad(formatTokens(row.month.total), 8)} cache ${hit(cacheHitRate(row.month))}`));
    }
    lines.push("");
    lines.push(...insightLines(state, theme));
    const recent = state.models.recent.map((m) => `${m.provider}/${m.id}`).slice(0, 4);
    lines.push(` ${theme.bold("Models")}  ${state.models.available} available of ${state.models.total} known${recent.length ? theme.fg("dim", ` · new: ${recent.join(", ")}`) : ""}`);
    const events = state.events.slice(0, 4);
    if (events.length > 0) {
        lines.push("");
        lines.push(` ${theme.bold("Recent")}`);
        for (const event of events) {
            const when = new Date(event.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
            const route = event.from && event.to ? `${event.from}→${event.to}` : (event.to ?? "");
            lines.push(theme.fg("dim", `   ${when} ${event.kind} ${event.provider ?? ""} ${route} · ${event.reason}`));
        }
    }
    lines.push(rule);
    if (options.keyHints)
        lines.push(theme.fg("dim", " r refresh · p paid policy · s steering on/off · w open web dashboard · ↑↓ scroll · esc close"));
    return lines.map((line) => truncateToWidth(line, width));
}
