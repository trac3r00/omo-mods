import { dirname, join } from "node:path";
import { resolveAgentDir } from "../../shared/paths.js";
import { isRecord } from "../../shared/data.js";
import { safeLabel } from "./util.js";
import { refreshClaudeToken } from "./claude-token.js";
import { readClaudeCliToken } from "./claude-cli-token.js";
export const CODEX_PROVIDER = "chatgpt-subscription";
export const ANTHROPIC_PROVIDER = "anthropic-subscription";
export const ROUTED_PROVIDERS = [CODEX_PROVIDER, ANTHROPIC_PROVIDER];
function asRuntime(value) {
    if (!isRecord(value))
        return undefined;
    if (typeof value.loadCredentialPool !== "function" || typeof value.getAuth !== "function")
        return undefined;
    if (!isRecord(value.credentials) || typeof value.credentials.read !== "function")
        return undefined;
    return value;
}
function asAuthStorage(value) {
    return isRecord(value) && typeof value.modify === "function" ? value : undefined;
}
function asCredential(value) {
    return isRecord(value) ? value : undefined;
}
const requestSelections = new WeakMap();
/**
 * Steering is planned from a snapshot but applied later under the auth/pool lock, so the block found
 * there wins when the native pool wrote something the plan did not see: an auth or disabled lock is
 * never replaced, a later native cooldown is never shortened, and a clear removes only its own block.
 */
function steerable(current, action) {
    if (current.blockReason === "auth_error" || current.blockReason === "account_disabled")
        return false;
    if (action.kind === "clear")
        return action.blockedUntil === undefined || current.blockedUntil === action.blockedUntil;
    return current.blockedUntil === undefined || current.blockedUntil <= action.blockedUntil;
}
function withoutBlock(state) {
    if (!state)
        return undefined;
    const { stateVersion: _version, blockedUntil: _until, blockReason: _reason, ...rest } = state;
    return Object.keys(rest).length === 0 ? undefined : rest;
}
/**
 * The seam into the running engine. Everything here goes through the engine's own
 * pool repository and auth storage (file-locked, revision-aware), so every OmO
 * process - main session, subagents, title/compaction/memory runs - sees the same
 * steering on its next request. Missing seams degrade to observe-only.
 */
export class PoolAdapter {
    runtime;
    auth;
    registry;
    claudeCliToken;
    selections;
    constructor(runtime, auth, registry, claudeCliToken) {
        this.runtime = runtime;
        this.auth = auth;
        this.registry = registry;
        this.claudeCliToken = claudeCliToken;
        const observed = requestSelections.get(runtime);
        this.selections = observed ?? new Map();
        const prepareRequest = runtime.prepareRequest;
        if (observed || typeof prepareRequest !== "function" || typeof runtime.getActiveCredentialAccount === "function")
            return;
        requestSelections.set(runtime, this.selections);
        // OmO builds between the selection map and the native per-session record publish neither. Observe
        // the resolved slot only when its request reaches the payload hook; quota reads and request previews do not count.
        runtime.prepareRequest = async (model, options, slotAuth) => {
            const prepared = await prepareRequest.call(runtime, model, options, slotAuth);
            const onPayload = prepared.options.onPayload;
            if (model.provider !== CODEX_PROVIDER || !options?.sessionId || !onPayload)
                return prepared;
            const key = `${model.provider}\0${options.sessionId}`;
            const matches = slotAuth?.slotName === undefined && prepared.options.apiKey
                ? (await this.credential(model.provider))?.accounts?.filter((account) => account.access === prepared.options.apiKey) ?? []
                : [];
            const name = slotAuth?.slotName ?? (matches.length === 1 ? matches[0]?.name : undefined);
            return { ...prepared, options: { ...prepared.options, onPayload: (...args) => {
                        this.selections.set(key, name);
                        return onPayload(...args);
                    } } };
        };
    }
    static from(registry, claudeCliToken = readClaudeCliToken) {
        if (!registry)
            return { unavailable: "no model registry in this context" };
        const runtime = asRuntime(registry.modelRuntime);
        if (!runtime)
            return { unavailable: "this OmO build does not expose the credential pool runtime" };
        const auth = asAuthStorage(registry.authStorage);
        if (!auth)
            return { unavailable: "this OmO build does not expose auth storage" };
        return new PoolAdapter(runtime, auth, registry, claudeCliToken);
    }
    /**
     * senpi 2026.11.30+ ranks accounts by the credential's stored `order` and keeps a session on its own account
     * (the Claude lane's resident account; in the Codex pool a stable order plus the account a headroom skip
     * chose). It applies `pinned` to every session at once, so routing writes the order there and no pin. An
     * engine with the routing repair keeps its own per-session record (`credentialSelectionState`) and reads
     * `autoPin` and `accountPriority`; it, and every engine before the native record, is routed by pin.
     */
    get ordersNatively() {
        return typeof this.runtime.getActiveCredentialAccount === "function" && !(this.runtime.credentialSelectionState instanceof Map);
    }
    /** Auth storage re-reads auth.json when it changes; the runtime's view can hold a merged in-memory pool that misses a token rotated by another process. */
    async credential(provider) {
        const fresh = typeof this.auth.read === "function" ? await this.auth.read(provider) : undefined;
        return asCredential(fresh ?? (await this.runtime.credentials.read(provider)));
    }
    async slots(provider) {
        const credential = await this.credential(provider);
        if (provider === ANTHROPIC_PROVIDER) {
            const stored = (credential?.accounts ?? []).map((account) => ({
                provider,
                lane: "stored",
                name: account.name,
                ...(account.blockedUntil === undefined ? {} : { blockedUntil: account.blockedUntil }),
                ...(account.blockReason === undefined ? {} : { blockReason: account.blockReason }),
                pinned: credential?.pinned === account.name,
            }));
            const env = Array.from({ length: 16 }, (_, index) => {
                const name = index === 0 ? "env" : `env-${index + 1}`;
                const variable = index === 0 ? "CLAUDE_CODE_OAUTH_TOKEN" : `CLAUDE_CODE_OAUTH_TOKEN_${index + 1}`;
                const state = credential?.slotState?.[name];
                return process.env[variable] ? [{
                        provider, lane: "env", name, pinned: credential?.pinned === name,
                        ...(state?.blockedUntil === undefined ? {} : { blockedUntil: state.blockedUntil }),
                        ...(state?.blockReason === undefined ? {} : { blockReason: state.blockReason }),
                    }] : [];
            }).flat();
            return [...stored, ...env];
        }
        const pool = await this.runtime.loadCredentialPool();
        const raw = await pool.rotation.listRotationSlots({
            providerId: provider,
            credential,
            env: (name) => process.env[name],
            repository: pool.repository,
            policy: this.runtime.config?.getProvider?.(provider)?.credentials,
            now: Date.now,
        }, { acquireLeases: false });
        return raw.map((slot) => {
            const label = credential?.accounts?.find((account) => account.name === slot.name)?.displayName;
            return {
                provider,
                lane: slot.lane,
                name: slot.name,
                ...(typeof label === "string" && label ? { label } : {}),
                ...(slot.blockedUntil === undefined ? {} : { blockedUntil: slot.blockedUntil }),
                ...(slot.blockReason === undefined ? {} : { blockReason: slot.blockReason }),
                ...(slot.storedRevision === undefined ? {} : { revision: slot.storedRevision }),
                pinned: slot.pinned === true,
            };
        });
    }
    /** The last account selected for this session, if the native lane exposes a reliable record. */
    async lastUsed(provider, sessionId) {
        if (provider === CODEX_PROVIDER) {
            if (typeof this.runtime.getActiveCredentialAccount === "function")
                return this.runtime.getActiveCredentialAccount(provider, sessionId);
            const key = `${provider}\0${sessionId}`;
            const selected = this.selections.has(key) ? this.selections.get(key) : this.runtime.credentialSelectionState?.get(key);
            return typeof selected === "string" ? selected : undefined;
        }
        if (provider !== ANTHROPIC_PROVIDER)
            return undefined;
        const credential = await this.credential(provider);
        // The Claude lane writes sessionAccounts only for its automatic pin path.
        if (!credential?.pinned || credential.autoPin !== credential.pinned)
            return undefined;
        return credential.sessionAccounts?.[sessionId]?.name;
    }
    /** An explicit manual pin follows the native pool's next-request contract, not the extension's autoPin. */
    async pinManually(provider, name) {
        const slots = await this.slots(provider);
        if (!slots.some((slot) => slot.name === name && slot.lane === "stored"))
            throw new Error(`unknown stored account ${name}`);
        await this.auth.modify(provider, async (current) => {
            const credential = asCredential(current);
            if (!credential)
                throw new Error(`no stored credential for ${provider}`);
            const { autoPin: _automatic, ...rest } = credential;
            return { ...rest, pinned: name };
        });
    }
    async clearManualPin(provider) {
        await this.auth.modify(provider, async (current) => {
            const credential = asCredential(current);
            if (!credential || (credential.pinned === undefined && credential.autoPin === undefined))
                return undefined;
            const { pinned: _pin, autoPin: _automatic, ...rest } = credential;
            return rest;
        });
    }
    /**
     * Stored Codex tokens come from the runtime's refresh-safe accessor; env slots
     * use the native rotation inventory's current key. The Claude lane is
     * served by a built-in extension the core runtime cannot resolve. CLI stores
     * are read-only; legacy token accounts retain their native auth-lock refresh.
     */
    async token(provider, slotName) {
        if (provider === ANTHROPIC_PROVIDER) {
            if (slotName === "env")
                return process.env.CLAUDE_CODE_OAUTH_TOKEN;
            if (/^env-(?:[2-9]|1[0-6])$/.test(slotName))
                return process.env[`CLAUDE_CODE_OAUTH_TOKEN_${slotName.slice(4)}`];
            const account = (await this.credential(provider))?.accounts?.find((a) => a.name === slotName);
            if (account?.store === "claude-cli") {
                if (typeof account.dirId !== "string" || !/^[0-9a-f]{32}$/.test(account.dirId)) {
                    throw new Error("Invalid Claude account dir id");
                }
                const authPath = this.auth.getStoragePath?.();
                const agentDir = authPath ? dirname(authPath) : resolveAgentDir();
                return this.claudeCliToken(join(agentDir, "anthropic-subscription-claude", account.dirId));
            }
            if (!account?.access)
                return undefined;
            if (typeof account.expires === "number" && account.expires < Date.now() + 60_000)
                return refreshClaudeToken(this.auth, slotName);
            return account.access;
        }
        const credential = await this.credential(provider);
        const pool = await this.runtime.loadCredentialPool();
        const slots = await pool.rotation.listRotationSlots({
            providerId: provider,
            credential,
            env: (name) => process.env[name],
            repository: pool.repository,
            policy: this.runtime.config?.getProvider?.(provider)?.credentials,
            now: Date.now,
        }, { acquireLeases: false });
        const slot = slots.find((candidate) => candidate.name === slotName);
        if (slot?.lane === "env")
            return slot.envKey;
        const result = await this.runtime.getAuth(provider, { slotName });
        if (!isRecord(result))
            return undefined;
        if (isRecord(result.auth) && typeof result.auth.apiKey === "string")
            return result.auth.apiKey;
        return typeof result.apiKey === "string" ? result.apiKey : undefined;
    }
    async apiKey(provider) {
        return this.registry.getApiKeyForProvider?.(provider);
    }
    /**
     * Every stored API key for a provider. The model registry only resolves providers it knows, so
     * gateways and multi-key Anthropic accounts must be read from auth storage first.
     */
    async apiAccounts(provider) {
        const credential = await this.credential(provider);
        const stored = (credential?.accounts ?? []).flatMap((account) => {
            if (typeof account.key !== "string" || !account.key)
                return [];
            return [{ name: account.name, label: safeLabel(account.displayName, account.name), key: account.key }];
        });
        if (stored.length > 0)
            return stored;
        if (typeof credential?.key === "string" && credential.key)
            return [{ name: "default", label: "default", key: credential.key }];
        const key = await this.registry.getApiKeyForProvider?.(provider);
        return key ? [{ name: "default", label: "default", key }] : [];
    }
    /** A native OAuth provider refreshes through the engine; quota reads use the resolved access token. */
    async oauthToken(provider) {
        const result = await this.runtime.getAuth(provider);
        if (!isRecord(result))
            return undefined;
        const auth = isRecord(result.auth) ? result.auth : undefined;
        const access = typeof auth?.access === "string" ? auth.access : typeof result.access === "string" ? result.access : undefined;
        if (access)
            return access;
        return typeof auth?.apiKey === "string" ? auth.apiKey : typeof result.apiKey === "string" ? result.apiKey : undefined;
    }
    /**
     * Engines routed by pin. `autoPin` marks the pin as this extension's own: the repaired engine then moves
     * only new work to it and keeps a live session on its account (and prompt cache). A pin set any other
     * way no longer matches `autoPin`, so a manual pin still switches live sessions at once.
     */
    async setPin(provider, name) {
        await this.auth.modify(provider, async (current) => {
            const credential = asCredential(current);
            if (!credential || !(credential.accounts ?? []).some((account) => account.name === name))
                return current;
            return { ...credential, pinned: name, autoPin: name };
        });
    }
    /** The account order the native pool ranks by (`ordersNatively`); names it does not hold are ignored there. */
    async order(provider) {
        const stored = (await this.credential(provider))?.order;
        return Array.isArray(stored) ? stored.filter((name) => typeof name === "string") : [];
    }
    async setOrder(provider, names) {
        await this.auth.modify(provider, async (current) => {
            const credential = asCredential(current);
            if (!credential)
                return undefined;
            const stored = Array.isArray(credential.order) ? credential.order : [];
            if (stored.length === names.length && stored.every((name, i) => name === names[i]))
                return undefined;
            return { ...credential, order: [...names] };
        });
    }
    /**
     * Removes what only a pin-routed engine reads: `autoPin`, `accountPriority`, and the pin itself when it
     * is the automatic one, which a natively ranking pool would apply to every session. A manual pin stays.
     */
    async releaseLegacyRouting(provider) {
        const leftover = (credential) => credential?.autoPin !== undefined || credential?.accountPriority !== undefined;
        if (!leftover(await this.credential(provider)))
            return;
        await this.auth.modify(provider, async (current) => {
            const credential = asCredential(current);
            if (!credential || !leftover(credential))
                return undefined;
            const { autoPin, accountPriority: _priority, ...rest } = credential;
            if (autoPin === undefined || autoPin !== credential.pinned)
                return rest;
            const { pinned: _pin, ...unpinned } = rest;
            return unpinned;
        });
    }
    /** Engines routed by pin: records the user's order beside the pin, where the repaired engine ranks failover candidates by it. */
    async setPriority(provider, names) {
        await this.auth.modify(provider, async (current) => {
            const credential = asCredential(current);
            if (!credential)
                return undefined;
            const stored = Array.isArray(credential.accountPriority) ? credential.accountPriority : [];
            if (stored.length === names.length && stored.every((name, i) => name === names[i]))
                return undefined;
            return { ...credential, accountPriority: [...names] };
        });
    }
    async apply(action) {
        if (action.provider === ANTHROPIC_PROVIDER) {
            await this.auth.modify(action.provider, async (current) => {
                const credential = asCredential(current);
                if (action.lane === "env") {
                    if (!credential)
                        return current;
                    const { [action.name]: slot = {}, ...others } = credential.slotState ?? {};
                    if (!steerable(slot, action))
                        return current;
                    const { blockedUntil: _until, blockReason: _reason, ...kept } = slot;
                    const next = action.kind === "block" ? { ...kept, blockedUntil: action.blockedUntil, blockReason: "rate_limit" } : kept;
                    return { ...credential, slotState: Object.keys(next).length > 0 ? { ...others, [action.name]: next } : others };
                }
                if (!credential?.accounts)
                    return current;
                const accounts = credential.accounts.map((account) => {
                    if (account.name !== action.name || !steerable(account, action))
                        return account;
                    const { blockedUntil: _until, blockReason: _reason, ...rest } = account;
                    return action.kind === "block" ? { ...rest, blockedUntil: action.blockedUntil, blockReason: "rate_limit" } : rest;
                });
                return { ...credential, accounts };
            });
            return;
        }
        const pool = await this.runtime.loadCredentialPool();
        await pool.repository.mutateSlotState(action.provider, action.lane, action.name, (current) => {
            const { stateVersion: _version, ...rest } = current ?? {};
            if (current && !steerable(current, action))
                return rest;
            if (action.kind === "clear")
                return withoutBlock(current);
            return {
                ...rest,
                blockedUntil: action.blockedUntil,
                blockReason: "rate_limit",
                ...(action.revision === undefined ? {} : { credentialRevision: action.revision }),
            };
        });
    }
}
