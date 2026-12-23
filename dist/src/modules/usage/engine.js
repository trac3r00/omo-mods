import { existsSync } from "node:fs";
import { neededPercent, noteRunStart, noteUsageReading, tightestUsed } from "./burn.js";
import { ANTHROPIC_PROVIDER, CODEX_PROVIDER, ROUTED_PROVIDERS } from "./pool.js";
import { fetchAnthropicResetGrants, fetchAnthropicUsage, parseAnthropicUsage } from "./providers/anthropic.js";
import { API_CREDIT_READERS } from "./providers/api-credits.js";
import { refreshConsoleCache } from "./providers/console.js";
import { fetchWhamUsage, parseWhamUsage } from "./providers/codex.js";
import { CPA_PROVIDER, cpaHub, readCpaUsage } from "./providers/cpa.js";
import { OpenGatewayBalanceError } from "./providers/opengateway.js";
import { routeProviders } from "./routing.js";
import { errorText, readJson, writeJsonAtomic } from "../../shared/data.js";
const FETCH_TIMEOUT_MS = 8_000;
/** A refresh still running past this is treated as hung; the next poll abandons it and reads again. */
const REFRESH_DEADLINE_MS = 120_000;
function processAlive(pid) {
    try {
        process.kill(pid, 0);
        return true;
    }
    catch {
        return false;
    }
}
export function compareVersions(a, b) {
    return a.localeCompare(b, undefined, { numeric: true });
}
function covers(running, wanted) {
    const reading = running.providers ?? ROUTED_PROVIDERS;
    return (wanted.providers ?? ROUTED_PROVIDERS).every((provider) => reading.includes(provider))
        && ((running.includeApi ?? true) || !(wanted.includeApi ?? true))
        && (running.forceConsole === true || wanted.forceConsole !== true);
}
export class UsageEngine {
    inflight;
    /** When the in-flight refresh stops counting; past it a poll starts a fresh read instead of joining a hung one. */
    inflightOptions = {};
    inflightUntil = 0;
    lastProviderRefresh = new Map();
    lastFull = 0;
    store;
    pool;
    now;
    constructor(store, pool, now = Date.now) {
        this.store = store;
        this.pool = pool;
        this.now = now;
    }
    /**
     * One poller per machine. A live, unexpired holder keeps the lease unless the
     * challenger is a human-facing TUI and the holder is not, or the challenger runs a
     * newer extension version - so long-lived background hosts never pin stale code
     * or starve the session the user is looking at.
     */
    holdPollLease(ttlMs, me) {
        const path = this.store.path("poll-lease.json");
        const now = this.now();
        const lease = readJson(path, {});
        const heldElsewhere = lease.pid !== undefined && lease.pid !== process.pid && (lease.until ?? 0) > now && processAlive(lease.pid);
        if (heldElsewhere) {
            const version = compareVersions(me.version, lease.version ?? "0");
            // Same version number is not same code: a window that has not reloaded keeps the old build (or a
            // checkout that has since moved). Newer code takes over so reloading any window fixes stale data.
            const newerBuild = version === 0 && me.build !== undefined && (lease.build === undefined || me.build > lease.build);
            const holderGone = lease.root !== undefined && !existsSync(lease.root);
            const outranks = (me.mode === "tui" && lease.mode !== "tui") || version > 0 || newerBuild || holderGone;
            if (!outranks)
                return false;
        }
        writeJsonAtomic(path, { pid: process.pid, until: now + ttlMs, mode: me.mode, version: me.version, ...(me.root ? { root: me.root } : {}), ...(me.build !== undefined ? { build: me.build } : {}) });
        return readJson(path, {}).pid === process.pid;
    }
    /**
     * Single-flight, but only until the deadline: one reader that never settles (a browser wedged past its
     * own deadline, a stuck fetch) would otherwise make every later refresh return the same promise and
     * freeze the quota HUD until the process restarts. An abandoned promise keeps running; its settle only
     * clears the in-flight slot when it is still the one on record.
     */
    refresh(options = {}) {
        if (this.inflight && this.now() < this.inflightUntil && covers(this.inflightOptions, options))
            return this.inflight;
        let started;
        started = this.doRefresh(options).finally(() => {
            if (this.inflight === started)
                this.inflight = undefined;
        });
        this.inflight = started;
        this.inflightOptions = options;
        this.inflightUntil = this.now() + REFRESH_DEADLINE_MS;
        return started;
    }
    async doRefresh(options) {
        const pool = this.pool;
        if (!pool)
            return this.store.snapshot();
        const providers = options.providers ?? ROUTED_PROVIDERS;
        const results = await Promise.all(providers.map((provider) => this.readSubscription(pool, provider)));
        const accounts = results.flat();
        // Each subscription provider read here and every API reader consulted is covered in full: what it no longer
        // returns (a logged-out account, a removed key) leaves the snapshot instead of lingering as stale.
        const replace = new Set(providers);
        if (options.includeApi ?? true) {
            if (options.forceConsole) {
                try {
                    const cache = await refreshConsoleCache(this.store.path("console-cache.json"), { force: true, now: this.now() });
                    if (cache.errors?.length) {
                        this.store.appendEvent({ at: this.now(), kind: "error", provider: "console", reason: cache.errors.join("; ").slice(0, 200) });
                    }
                }
                catch (error) {
                    this.store.appendEvent({ at: this.now(), kind: "error", reason: `console refresh failed: ${errorText(error)}` });
                }
            }
            accounts.push(...(await this.readApiCredits(pool)));
            for (const reader of API_CREDIT_READERS)
                replace.add(reader.provider);
            const hub = await this.readCpa();
            if (hub) {
                accounts.push(...hub);
                replace.add(CPA_PROVIDER);
            }
        }
        const now = this.now();
        for (const provider of providers)
            this.lastProviderRefresh.set(provider, now);
        if (!options.providers && (options.includeApi ?? true))
            this.lastFull = now;
        const snapshot = this.store.mergeAccounts(accounts, now, replace);
        const fresh = accounts.filter((account) => !account.refreshError);
        this.store.appendHistory(fresh);
        let burn = this.store.burn();
        for (const account of fresh) {
            if (account.source === "subscription" && !account.error) {
                burn = noteUsageReading(burn, `${account.provider}/${account.account}`, tightestUsed(account.windows));
            }
        }
        this.store.saveBurn(burn);
        return snapshot;
    }
    async readSubscription(pool, provider) {
        const previous = new Map(this.store.snapshot().accounts.filter((a) => a.provider === provider && !a.error).map((a) => [a.account, a]));
        let slots;
        try {
            slots = await pool.slots(provider);
        }
        catch (error) {
            // Could not list the accounts: keep the last reading (a reading without accounts is a logout, an error is not).
            return [...previous.values()].map((account) => ({ ...account, refreshError: errorText(error) }));
        }
        return Promise.all(slots.map(async (slot) => {
            const now = this.now();
            const label = slot.name;
            try {
                const token = await pool.token(provider, slot.name);
                if (!token)
                    throw new Error("no token for this account");
                const signal = AbortSignal.timeout(FETCH_TIMEOUT_MS);
                if (provider === CODEX_PROVIDER)
                    return parseWhamUsage(await fetchWhamUsage(token, signal), slot.name, label, now);
                const [body, grants] = await Promise.all([
                    fetchAnthropicUsage(token, signal),
                    this.readResetGrants(slot.name, token, signal),
                ]);
                return {
                    ...parseAnthropicUsage(body, slot.name, label, now),
                    ...(grants ? {
                        resetGrants: grants,
                        resetCredits: grants.reduce((sum, grant) => sum + grant.left, 0),
                        resetCreditsApplicable: grants.reduce((sum, grant) => sum + (grant.usableNow ? grant.left : 0), 0),
                    } : {}),
                };
            }
            catch (error) {
                const lastGood = previous.get(slot.name);
                if (lastGood)
                    return { ...lastGood, refreshError: errorText(error) };
                return {
                    provider,
                    account: slot.name,
                    label,
                    source: "subscription",
                    windows: [],
                    subLimits: [],
                    models: [],
                    tier: "unknown",
                    fetchedAt: now,
                    error: errorText(error),
                };
            }
        }));
    }
    /** The logins of a CLIProxyAPI hub; undefined when none is set up. A hub that cannot be read keeps its last reading. */
    async readCpa() {
        const hub = cpaHub(this.store.agentDir);
        if (!hub)
            return undefined;
        try {
            const read = await readCpaUsage(hub, this.store.path("cpa-hub.json"), this.now());
            // A login that failed this time (a 429 hold, an outage) keeps its last good reading, marked with the error.
            const lastGood = new Map(this.store.snapshot().accounts.filter((a) => a.provider === CPA_PROVIDER && !a.error).map((a) => [a.account, a]));
            return read.map((account) => {
                const previous = account.error ? lastGood.get(account.account) : undefined;
                return previous ? { ...previous, refreshError: account.error } : account;
            });
        }
        catch (error) {
            const previous = this.store.snapshot().accounts.filter((account) => account.provider === CPA_PROVIDER && !account.error);
            if (previous.length > 0)
                return previous.map((account) => ({ ...account, refreshError: errorText(error) }));
            return [{ provider: CPA_PROVIDER, account: "hub", label: "CLIProxyAPI", source: "subscription", windows: [], subLimits: [], models: [], tier: "unknown", fetchedAt: this.now(), error: errorText(error) }];
        }
    }
    async readResetGrants(account, token, signal) {
        const path = this.store.path(`anthropic-reset-grants-${encodeURIComponent(account)}.json`);
        const cached = readJson(path, {});
        const now = this.now();
        if (cached.attemptedAt !== undefined && now - cached.attemptedAt < 3_600_000)
            return cached.grants;
        // Record attempts before awaiting: failures are throttled too, across engine restarts.
        writeJsonAtomic(path, { ...cached, attemptedAt: now });
        try {
            const grants = await fetchAnthropicResetGrants(token, signal);
            writeJsonAtomic(path, { attemptedAt: now, grants });
            return grants;
        }
        catch (error) {
            this.store.appendEvent({ at: now, kind: "error", provider: ANTHROPIC_PROVIDER, reason: `reset grants: ${errorText(error)}` });
            return cached.grants;
        }
    }
    async readApiCredits(pool) {
        const out = [];
        const keepPrevious = (provider, error, label) => {
            for (const account of this.store.snapshot().accounts) {
                if (account.provider === provider) {
                    out.push({
                        ...account,
                        ...(provider === "opengateway" && label ? { label } : {}),
                        refreshError: errorText(error),
                    });
                }
            }
        };
        await Promise.all(API_CREDIT_READERS.map(async (reader) => {
            let accounts;
            try {
                if (reader.auth === "oauth") {
                    const token = await pool.oauthToken(reader.provider);
                    if (!token) {
                        if (this.store.snapshot().accounts.some((account) => account.provider === reader.provider))
                            keepPrevious(reader.provider, new Error(`${reader.label} token unavailable`), reader.label);
                        return;
                    }
                    accounts = [{ account: "default", label: reader.label, key: async () => token }];
                }
                else if (reader.source === "subscription") {
                    // Go is API-key authenticated, but each native slot owns a separate subscription quota.
                    accounts = (await pool.slots(reader.provider)).map((slot) => ({ account: slot.name, label: slot.name, key: () => pool.token(reader.provider, slot.name) }));
                }
                else {
                    const entries = await pool.apiAccounts(reader.provider);
                    accounts = entries.map((entry) => ({
                        account: entry.name,
                        label: entries.length > 1 && entry.label !== reader.label ? `${reader.label} · ${entry.label}` : entry.label === "default" ? reader.label : entry.label,
                        key: async () => entry.key,
                    }));
                }
                if (accounts.length === 0)
                    return;
            }
            catch (error) {
                // Key lookup failed (not missing): keep what was shown rather than dropping the provider.
                keepPrevious(reader.provider, error, reader.label);
                return;
            }
            await Promise.all(accounts.map(async ({ account, label, key: resolveKey }) => {
                const base = { provider: reader.provider, account, label, source: reader.source ?? "api" };
                const lastGood = this.store.snapshot().accounts.find((candidate) => candidate.provider === reader.provider && candidate.account === account && !candidate.error);
                try {
                    const key = await resolveKey();
                    if (!key)
                        return;
                    const parsed = await reader.read(key, AbortSignal.timeout(reader.timeoutMs ?? FETCH_TIMEOUT_MS), { cachePath: this.store.path("console-cache.json") });
                    // A plan or Console cache lookup can fail independently of quota usage; keep the last known value rather than blanking it.
                    const carriedConsole = parsed.console === undefined && lastGood?.console ? { console: lastGood.console } : {};
                    const carriedPlan = parsed.planSource !== "console" && lastGood?.planSource === "console" ? { plan: lastGood.plan, planSource: lastGood.planSource } : {};
                    out.push({ ...base, ...parsed, ...carriedConsole, ...carriedPlan, ...(parsed.plan === undefined && lastGood?.plan ? { plan: lastGood.plan } : {}), fetchedAt: this.now() });
                }
                catch (error) {
                    if (lastGood) {
                        const identity = { provider: base.provider, account: base.account, label: base.label, source: base.source };
                        if (error instanceof OpenGatewayBalanceError && error.reason === "login-required") {
                            const { credits: _credits, plan: _plan, refreshError: _refreshError, ...rest } = lastGood;
                            out.push({ ...rest, ...identity, tier: "unknown", error: errorText(error) });
                        }
                        else {
                            out.push({ ...lastGood, ...identity, refreshError: errorText(error) });
                        }
                        return;
                    }
                    out.push({ ...base, windows: [], subLimits: [], models: [], tier: "unknown", fetchedAt: this.now(), error: errorText(error) });
                }
            }));
        }));
        return out;
    }
    neededPercent(provider, account) {
        return neededPercent(this.store.burn(), provider, account, this.store.config().reservePercent);
    }
    async route(options) {
        if (!this.pool)
            return [];
        return routeProviders({ store: this.store, pool: this.pool, now: this.now, neededPercent: (provider, account) => this.neededPercent(provider, account) }, options);
    }
    async boundary(provider, options) {
        if (provider !== CODEX_PROVIDER && provider !== ANTHROPIC_PROVIDER)
            return undefined;
        const snapshot = this.store.snapshot();
        const newest = Math.max(0, ...snapshot.accounts.filter((a) => a.provider === provider).map((a) => a.fetchedAt));
        if (options.mayFetch && this.now() - newest > options.freshnessMs) {
            await Promise.race([
                this.refresh({ providers: [provider], includeApi: false }),
                new Promise((resolve) => setTimeout(resolve, FETCH_TIMEOUT_MS).unref?.()),
            ]);
        }
        const report = (await this.route({ allowPinChange: true })).find((r) => r.provider === provider);
        if (report?.pin) {
            const account = this.store.snapshot().accounts.find((a) => a.provider === provider && a.account === report.pin);
            if (account)
                this.store.saveBurn(noteRunStart(this.store.burn(), `${provider}/${report.pin}`, tightestUsed(account.windows)));
        }
        return report;
    }
    async releaseAll() {
        const pool = this.pool;
        if (!pool)
            return 0;
        const released = [];
        for (const block of this.store.owned()) {
            if (!Number.isFinite(block.blockedUntil))
                continue;
            try {
                await pool.apply({ kind: "clear", provider: block.provider, lane: block.lane, name: block.name, blockedUntil: block.blockedUntil, reason: "steering turned off" });
                released.push(block);
            }
            catch (error) {
                this.store.appendEvent({ at: this.now(), kind: "error", provider: block.provider, to: block.name, reason: `could not clear: ${errorText(error)}` });
            }
        }
        if (released.length) {
            this.store.saveOwned(this.store.owned().filter((current) => !released.some((block) => block.provider === current.provider && block.lane === current.lane && block.name === current.name &&
                block.blockedUntil === current.blockedUntil && block.setAt === current.setAt)));
        }
        return released.length;
    }
    clearManualOverride(provider) {
        const routing = this.store.routing();
        delete routing.manualOverride[provider];
        delete routing.pins[provider];
        this.store.saveRouting(routing);
    }
    lastRefreshed(provider) {
        return this.lastProviderRefresh.get(provider) ?? 0;
    }
    fullRefreshDue(pollMs, now = this.now()) {
        const readings = this.store.snapshot().accounts.map((a) => a.fetchedAt);
        const oldest = readings.length ? Math.min(...readings) : 0;
        return now - Math.max(this.lastFull, oldest) >= pollMs;
    }
}
