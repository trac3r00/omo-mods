import { openInBrowser } from "../../shared/open.js";
import { accountChoices } from "./account-choices.js";
import { classifyFailure, compilePattern } from "./classify.js";
import { CODEX_PROVIDER, ROUTED_PROVIDERS } from "./pool.js";
import { finishOpenGatewayLogin, openOpenGatewayLogin } from "./providers/opengateway.js";
import { createPriceCache } from "../proxy/pricing.js";
import { proxyAlive, readProxyState } from "../proxy/state.js";
import { formatOpenGatewayPrices, formatOpenGatewayStatus, openGatewayWindowLines } from "./opengateway-status.js";
import { shortProvider } from "./runtime.js";
import { statusLine } from "./view.js";
const SUBCOMMANDS = ["refresh", "web", "paid", "steering", "routing", "account", "pin", "auto", "priority", "status", "cap", "snapshot", "errors", "opengateway", "api-fallback"];
const openGatewayPriceCache = createPriceCache({ ttlMs: 60_000 });
export function parseCap(words, current) {
    const [period, amount] = words;
    if (period === "off")
        return {};
    if (period !== "daily" && period !== "monthly")
        throw new Error("usage: /usage cap daily <usd> | monthly <usd> | off");
    const key = period === "daily" ? "dailyUsd" : "monthlyUsd";
    if (amount === "off") {
        const { [key]: _removed, ...rest } = current;
        return rest;
    }
    const value = Number((amount ?? "").replace(/^\$/, ""));
    if (!Number.isFinite(value) || value <= 0)
        throw new Error(`usage: /usage cap ${period} <usd>  (a positive amount, e.g. 5 or $12.50)`);
    return { ...current, [key]: value };
}
async function openWeb(hub, ctx) {
    const url = await hub.open("usage");
    openInBrowser(url);
    ctx.ui.notify(`Dashboard: ${url}`, "info");
}
async function openOverlay(ctx, rt, run, hub) {
    const onAction = async (action) => {
        const current = rt.ready().store.config();
        if (action === "refresh")
            return run("refresh", {});
        if (action === "toggle-paid")
            return run("paid", { value: current.paidPolicy === "never" ? "last-resort" : "never" });
        if (action === "toggle-steering")
            return run("steering", { value: !current.steering });
        if (action === "web")
            await openWeb(hub, ctx);
        return rt.dashboard();
    };
    await rt.refreshIdentity(ctx);
    const state = rt.dashboard();
    const { DashboardPanel } = await import("./tui.js");
    await ctx.ui.custom((tui, theme, _keybindings, done) => new DashboardPanel(tui, theme, state, onAction, done), {
        overlay: true,
        overlayOptions: { width: "90%", maxHeight: "90%", anchor: "center" },
    });
}
async function runSubcommand(sub, rest, ctx, rt, run, hub, pi) {
    const { store } = rt.ready();
    const modelProvider = ctx.model?.provider;
    const provider = modelProvider && ROUTED_PROVIDERS.includes(modelProvider) ? modelProvider : CODEX_PROVIDER;
    switch (sub) {
        case "api-fallback": {
            const value = rest[0];
            if (value !== "on" && value !== "off" && value !== undefined)
                throw new Error("usage: /usage api-fallback on|off");
            if (value === "on" && store.config().spendCap.dailyUsd === undefined && store.config().spendCap.monthlyUsd === undefined)
                throw new Error("Set /usage cap before enabling API fallback");
            if (value !== undefined)
                store.saveConfig({ anthropicApiFallback: value === "on" });
            return ctx.ui.notify(`Anthropic quota-only API fallback: ${store.config().anthropicApiFallback ? "on" : "off"}`, "info");
        }
        case "":
            if (ctx.mode !== "tui")
                return ctx.ui.notify(rt.renderPlain(), "info");
            if (Date.now() - store.snapshot().updatedAt > 60_000)
                await run("refresh", {});
            return openOverlay(ctx, rt, run, hub);
        case "status":
            {
                const summary = rt.dashboard().anthropicRequests;
                const metrics = summary
                    ? `\nAnthropic API: ${summary.requests} requests · ${summary.httpAttempts} HTTP attempts · ${summary.successes} success · ${summary.errors} errors · ${summary.aborted} aborted · ${summary.blocked} blocked · ${summary.inputTokens + summary.cacheReadTokens + summary.cacheWriteTokens} input/cache tokens · ${summary.outputTokens} output tokens · ${summary.cacheWrite1hTokens} 1h cache-write tokens · ${summary.averageDurationMs.toFixed(0)} ms avg · ${summary.averageFirstOutputMs === null ? "n/a" : `${summary.averageFirstOutputMs.toFixed(0)} ms`} first output · $${summary.costUSD.toFixed(4)}`
                    : "";
                return ctx.ui.notify(`${rt.renderPlain()}${metrics}`, "info");
            }
        case "refresh":
            await run("refresh", {});
            return ctx.ui.notify(statusLine(rt.dashboard()) ?? "usage refreshed", "info");
        case "web":
            return openWeb(hub, ctx);
        case "opengateway":
            if (rest[0] === "login") {
                if (ctx.mode !== "tui")
                    throw new Error("usage: /usage opengateway login (in the TUI)");
                await openOpenGatewayLogin();
                if (!(await ctx.ui.confirm("OpenGateway monitor login", "Sign in in the separate Chrome window and select the team used by your API key. Choose Yes when done to close that window and resume headless monitoring.")))
                    return;
                await finishOpenGatewayLogin();
                await run("refresh", {});
                return ctx.ui.notify(rt.renderPlain(), "info");
            }
            if (rest[0] === "proxy") {
                const state = readProxyState();
                return ctx.ui.notify(state && proxyAlive(state)
                    ? `OpenGateway proxy: running at ${state.url}`
                    : "OpenGateway proxy: not running (omo-mods proxy start)", "info");
            }
            if (rest[0] !== undefined && rest[0] !== "status" && rest[0] !== "prices") {
                throw new Error("usage: /usage opengateway login | status | prices [filter] | proxy");
            }
            {
                let prices;
                try {
                    prices = await openGatewayPriceCache.get();
                }
                catch (error) {
                    ctx.ui.notify(`OpenGateway prices unavailable: ${error instanceof Error ? error.message : String(error)}`, "warning");
                    return;
                }
                if (rest[0] === "prices")
                    return ctx.ui.notify(formatOpenGatewayPrices(prices, rest[1]), "info");
                const dashboard = rt.dashboard().api.find((entry) => entry.provider === "opengateway");
                const credits = dashboard?.credits;
                const state = readProxyState();
                return ctx.ui.notify(formatOpenGatewayStatus({
                    lines: openGatewayWindowLines(prices),
                    balance: dashboard && credits?.balance !== undefined && credits.currency ? {
                        balance: credits.balance,
                        currency: credits.currency,
                        plan: dashboard.plan,
                        ...((dashboard.refreshError) ? { stale: true } : {}),
                    } : undefined,
                    proxy: { running: Boolean(state && proxyAlive(state)), url: state?.url },
                }), "info");
            }
        case "paid":
            await run("paid", { value: rest[0] });
            return ctx.ui.notify(`Paid credits / extra usage: ${store.config().paidPolicy}`, "info");
        case "steering":
            await run("steering", { value: rest[0] !== "off" });
            return ctx.ui.notify(`Steering ${store.config().steering ? "on" : "off (observe only)"}`, "info");
        case "routing":
            await run("routing", { value: rest[0] });
            return ctx.ui.notify(`Routing: ${store.config().routing}`, "info");
        case "account": {
            const targetProvider = rest[0] ?? (modelProvider && ROUTED_PROVIDERS.includes(modelProvider) ? modelProvider : undefined);
            if (!targetProvider || !ROUTED_PROVIDERS.includes(targetProvider))
                throw new Error("select a Codex or Claude model, or use /usage account <provider>");
            if (ctx.mode !== "tui")
                throw new Error("account picker needs the TUI; use /usage pin <account> [provider]");
            const pool = rt.ready().engine.pool;
            if (!pool)
                throw new Error("native account routing unavailable");
            await rt.refreshIdentity(ctx);
            const current = rt.dashboard().providers.find((entry) => entry.id === targetProvider);
            const choices = accountChoices(await pool.slots(targetProvider), current?.lastUsed);
            if (choices.length === 1)
                throw new Error(`no stored accounts for ${shortProvider(targetProvider)}`);
            const picked = await ctx.ui.select(`${shortProvider(targetProvider)} account · last used: ${current?.lastUsed ?? "unknown"}`, choices.map((choice) => choice.label));
            const choice = choices.find((entry) => entry.label === picked);
            if (!choice)
                return;
            if (choice.name === undefined) {
                await run("auto", { provider: targetProvider });
                return ctx.ui.notify(`${shortProvider(targetProvider)}: priority routing resumed`, "info");
            }
            await run("pin", { provider: targetProvider, name: choice.name });
            return ctx.ui.notify(`${shortProvider(targetProvider)}: ${choice.name} pinned for the next request`, "info");
        }
        case "pin": {
            const [target, targetProvider = provider] = rest;
            if (!target)
                throw new Error("usage: /usage pin <account> [provider]");
            await run("pin", { provider: targetProvider, name: target });
            return ctx.ui.notify(`${shortProvider(targetProvider)}: ${target} pinned for the next request (/usage auto to resume priority routing)`, "info");
        }
        case "auto":
            await run("auto", { provider: rest[0] ?? provider });
            return ctx.ui.notify("Priority routing resumed", "info");
        case "priority": {
            const order = (rest[0] ?? "").split(",").map((s) => s.trim()).filter(Boolean);
            await run("priority", { provider: rest[1] ?? provider, order });
            return ctx.ui.notify(`Priority: ${order.join(" → ")}`, "info");
        }
        case "cap": {
            if (rest.length === 0) {
                const spend = rt.dashboard().spend;
                const cap = spend.cap;
                const limits = [cap.dailyUsd !== undefined ? `daily $${cap.dailyUsd}` : "", cap.monthlyUsd !== undefined ? `30-day $${cap.monthlyUsd}` : ""].filter(Boolean).join(" · ") || "none";
                return ctx.ui.notify(`API spend cap: ${limits}\nAPI spend: today $${spend.today.toFixed(2)} · 30 days $${spend.month.toFixed(2)}${spend.capReached ? `\n${spend.capReached}` : ""}`, "info");
            }
            const next = parseCap(rest, store.config().spendCap ?? {});
            store.saveConfig({ spendCap: next });
            const text = [next.dailyUsd !== undefined ? `daily $${next.dailyUsd}` : "", next.monthlyUsd !== undefined ? `30-day $${next.monthlyUsd}` : ""].filter(Boolean).join(" · ");
            return ctx.ui.notify(text ? `API spend cap set: ${text}. Subscriptions are never capped.` : "API spend cap off", "info");
        }
        case "errors": {
            const patterns = store.config().errorPatterns ?? { server: [], account: [] };
            const [kind, verb, ...value] = rest;
            if (!kind) {
                const list = (name) => (patterns[name].length ? patterns[name].map((p, i) => `  ${i + 1}. ${p}`).join("\n") : "  (none)");
                return ctx.ui.notify(`Your error patterns (checked before the built-in lists)\nserver → pause:\n${list("server")}\naccount → switch account/model:\n${list("account")}\n/usage errors <server|account> add <regex> · remove <n> · /usage errors test <message>`, "info");
            }
            if (kind === "test") {
                const message = [verb, ...value].filter(Boolean).join(" ");
                if (!message)
                    throw new Error("usage: /usage errors test <error message>");
                const verdict = classifyFailure(message, patterns);
                const effect = verdict === "server" ? "pause (no account or model switch)" : verdict === "timeout" ? "retry or fallback chain (no pause)" : verdict === "account" ? "switch account, then fallback chain" : verdict === "context" ? "context handling" : "left to OmO";
                return ctx.ui.notify(`${verdict} → ${effect}`, "info");
            }
            if (kind !== "server" && kind !== "account")
                throw new Error("usage: /usage errors <server|account> add <regex> | remove <n> | test <message>");
            let next;
            if (verb === "add") {
                const source = value.join(" ");
                if (!source)
                    throw new Error(`usage: /usage errors ${kind} add <regex>`);
                compilePattern(source);
                next = [...patterns[kind], source];
            }
            else if (verb === "remove") {
                const index = Number(value[0]) - 1;
                if (!Number.isInteger(index) || index < 0 || index >= patterns[kind].length)
                    throw new Error(`usage: /usage errors ${kind} remove <1-${patterns[kind].length}>`);
                next = patterns[kind].filter((_, i) => i !== index);
            }
            else {
                throw new Error(`usage: /usage errors ${kind} add <regex> | remove <n>`);
            }
            store.saveConfig({ errorPatterns: { ...patterns, [kind]: next } });
            return ctx.ui.notify(`${kind} patterns: ${next.length ? next.join(" | ") : "none"}`, "info");
        }
        case "snapshot": {
            rt.writePublicSnapshot();
            return ctx.ui.notify(`Wrote ${store.path("state.json")} (schema omo-mods.usage/v1)`, "info");
        }
        default:
            return ctx.ui.notify(`Unknown subcommand "${sub}". Try: ${SUBCOMMANDS.join(", ")}`, "warning");
    }
}
export function registerUsageCommand(pi, rt, run, hub) {
    pi.registerCommand("usage", {
        description: "Quota, usage and account routing dashboard (omo-mods)",
        argumentHint: "[refresh|web|paid <last-resort|never>|steering <on|off>|routing <priority|native>|account [provider]|pin <account>|auto|priority <a,b,c>|status|cap <daily|monthly> <usd>|cap off|snapshot|opengateway login|status|prices [filter]|proxy]",
        getArgumentCompletions: (prefix) => SUBCOMMANDS.filter((command) => command.startsWith(prefix.trim())).map((command) => ({ value: command, label: command })),
        handler: async (args, ctx) => {
            rt.init(ctx);
            const [sub = "", ...rest] = args.trim().split(/\s+/).filter(Boolean);
            try {
                await runSubcommand(sub, rest, ctx, rt, run, hub, pi);
            }
            catch (error) {
                ctx.ui.notify(error instanceof Error ? error.message : String(error), "error");
            }
        },
    });
}
