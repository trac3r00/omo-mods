export const recipe = {
    "engineVersion": "2026.10.10-10",
    "aiVersion": "2026.10.10-10",
    "files": [
        {
            "path": "dist/core/credential-pool/codex-quota.js",
            "beforeSha256": null,
            "afterSha256": "04561fdb8bfda85a7c8a6d6090ad24cd2b33431d11ad79a6b0d1fedc449c7918",
            "edits": [],
            "content": "import { normalizeProviderId } from \"@earendil-works/pi-ai\";\nimport { z } from \"zod\";\nconst windowSchema = z.object({\n    used_percent: z.number().nonnegative(),\n    reset_at: z.number().nonnegative().optional(),\n});\nconst limitSchema = z.object({\n    allowed: z.boolean(),\n    limit_reached: z.boolean(),\n    primary_window: windowSchema.nullable(),\n    secondary_window: windowSchema.nullable().optional(),\n});\nconst usageSchema = z.object({\n    rate_limit: limitSchema,\n    additional_rate_limits: z\n        .array(z.object({\n        normal_model_slug: z.string().optional(),\n        rate_limit: limitSchema,\n    }))\n        .nullable()\n        .optional(),\n    credits: z\n        .object({\n        has_credits: z.boolean(),\n        unlimited: z.boolean().optional(),\n        overage_limit_reached: z.boolean().optional(),\n        balance: z.union([z.string(), z.number()]).nullable().optional(),\n    })\n        .nullable()\n        .optional(),\n});\n/**\n * Read-only quota admission. Token resolution remains owned by ModelRuntime,\n * including its file-locked OAuth refresh. Never persist a token or WHAM body.\n */\nexport async function fetchCodexUsage(token, signal) {\n    if (!token)\n        throw new Error(\"Codex quota admission unavailable: missing OAuth credential\");\n    const claims = z\n        .object({ \"https://api.openai.com/auth\": z.object({ chatgpt_account_id: z.string().optional() }).optional() })\n        .parse(JSON.parse(Buffer.from(token.split(\".\")[1] ?? \"\", \"base64url\").toString()));\n    const accountId = claims[\"https://api.openai.com/auth\"]?.chatgpt_account_id;\n    const response = await fetch(\"https://chatgpt.com/backend-api/wham/usage\", {\n        headers: {\n            Authorization: `Bearer ${token}`,\n            ...(accountId ? { \"chatgpt-account-id\": accountId } : {}),\n        },\n        signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(15_000)]) : AbortSignal.timeout(15_000),\n    });\n    if (!response.ok)\n        throw new Error(`Codex quota admission unavailable (HTTP ${response.status})`);\n    return response.json();\n}\n/** Annotate each candidate; selection must rank only after native health filtering. */\nexport async function admitCodexQuota(sources, slots) {\n    if (normalizeProviderId(sources.providerId) !== \"chatgpt-subscription\")\n        return slots;\n    const getUsage = sources.getCodexUsage;\n    if (!getUsage)\n        throw new Error(\"Codex quota admission unavailable: missing quota reader\");\n    const assessed = await Promise.all(slots.map(async (slot) => {\n        if (slot.blockReason === \"auth_error\" || slot.blockReason === \"account_disabled\")\n            return { ...slot, quotaUnavailable: true };\n        let parsed;\n        try {\n            parsed = usageSchema.safeParse(await getUsage(slot));\n        }\n        catch (error) {\n            if (sources.signal?.aborted)\n                throw sources.signal.reason;\n            if (error instanceof Error && error.name === \"AbortError\")\n                throw error;\n            return { ...slot, blockReason: \"account_disabled\", quotaUnavailable: true, quotaAdmissionFailed: true };\n        }\n        if (!parsed.success)\n            return { ...slot, blockReason: \"account_disabled\", quotaUnavailable: true, quotaAdmissionFailed: true };\n        const usage = parsed.data;\n        const limit = usage.rate_limit;\n        const limits = [\n            limit,\n            ...(usage.additional_rate_limits ?? [])\n                .filter((entry) => sources.modelId && entry.normal_model_slug === sources.modelId)\n                .map((entry) => entry.rate_limit),\n        ];\n        const included = limits.some((entry) => entry.allowed &&\n            !entry.limit_reached &&\n            [entry.primary_window, entry.secondary_window].every((window) => !window || window.used_percent < 100));\n        const exhausted = limits.every((entry) => entry.limit_reached ||\n            [entry.primary_window, entry.secondary_window].some((window) => window && window.used_percent >= 100));\n        const credits = usage.credits?.has_credits === true &&\n            usage.credits?.overage_limit_reached !== true &&\n            (usage.credits?.unlimited === true || Number(usage.credits?.balance) > 0);\n        // A credit-enabled account can still have included quota. Preserve pins\n        // and affinity within the included tier; paid-only accounts come last.\n        if (included)\n            return { ...slot, quotaTier: 0 };\n        if (credits && exhausted)\n            return { ...slot, quotaTier: 1 };\n        // This is an admission result, not a permanent credential-store block.\n        // The next request rechecks WHAM, so a reset/replenishment is seen immediately.\n        return { ...slot, blockReason: \"account_disabled\", quotaUnavailable: !exhausted };\n    }));\n    // Unknown is not exhausted: healthy included quota may proceed, but an\n    // unavailable quota response must never authorize spending paid credits.\n    if (assessed.some((slot) => slot.quotaUnavailable || slot.quotaTier === 0))\n        return assessed.map((slot) => (slot.quotaTier === 1 ? { ...slot, blockReason: \"account_disabled\" } : slot));\n    return assessed;\n}\nexport function preferredCodexQuotaTier(candidates) {\n    const tier = Math.min(...candidates.map((slot) => slot.quotaTier ?? 0));\n    return candidates.filter((slot) => (slot.quotaTier ?? 0) === tier);\n}\n//# sourceMappingURL=codex-quota.js.map\n"
        },
        {
            "path": "dist/core/credential-pool/account-notices.js",
            "beforeSha256": null,
            "afterSha256": "41b109a46f9dd663ab87347a2ac83710304d3ebb1e61fe1e30fc131d38d4a400",
            "edits": [],
            "content": "const listeners = new Set();\nfunction reportListenerFailure() {\n    console.error(\"Account-switch notice observer failed\");\n}\nfunction safeLabel(value) {\n    return String(value).replace(/[\\u0000-\\u001f\\u007f-\\u009f]/g, \"\")\n        .replace(/[^\\s/@]+@[^\\s/]+/g, \"[redacted]\")\n        .replace(/(?:Bearer\\s+\\S+|eyJ[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]+|sk-[A-Za-z0-9_-]+)/gi, \"[redacted]\")\n        .slice(0, 160);\n}\n/** Emit only safe routing fields; observers cannot mutate or interrupt delivery. */\nexport function emitAccountSwitch(event, observers = listeners) {\n    const notice = Object.freeze({\n        type: \"account_failover\",\n        provider: safeLabel(event.provider),\n        from: safeLabel(event.from),\n        to: safeLabel(event.to),\n        reason: safeLabel(event.reason),\n        ...(event.sessionId === undefined ? {} : { sessionId: safeLabel(event.sessionId) }),\n        ...(event.source === undefined ? {} : { source: safeLabel(event.source) }),\n    });\n    for (const listener of [...observers]) {\n        try {\n            const result = listener(notice);\n            if (result)\n                void Promise.resolve(result).catch(reportListenerFailure);\n        }\n        catch {\n            reportListenerFailure();\n        }\n    }\n}\nexport function subscribeAccountSwitch(listener) {\n    listeners.add(listener);\n    return () => { listeners.delete(listener); };\n}\nexport function formatAccountSwitchNotice({ provider, from, to, reason, source }) {\n    const why = [`Reason: ${safeLabel(reason)}`, source === undefined ? \"\" : `Source: ${safeLabel(source)}`].filter(Boolean).join(\" · \");\n    return { title: `Account fallback: ${safeLabel(provider)}/${safeLabel(from)} -> ${safeLabel(to)}`, why };\n}\n"
        },
        {
            "path": "dist/core/credential-pool/rotation-stream.js",
            "beforeSha256": "1ea1a60145a51ba5299ea0514b034d798aa62500efb2343e17adeb0da1b19c07",
            "afterSha256": "72d6da0120c7e8834c0593cce0bc645806603d31f9904e3322a3e29c4c915d73",
            "edits": [
                {
                    "before": "ort { createHash, randomUUID } from \"node:crypto\";\nimport { rendezvousOrder } from \"@earendil-works/pi-ai/auth/pool/select\";\n",
                    "after": "ort { createHash, randomUUID } from \"node:crypto\";\nimport { normalizeProviderId } from \"@earendil-works/pi-ai\";\nimport { emitAccountSwitch } from \"./account-notices.js\";\nimport { admitCodexQuota, preferredCodexQuotaTier } from \"./codex-quota.js\";\nimport { rendezvousOrder } from \"@earendil-works/pi-ai/auth/pool/select\";\n"
                },
                {
                    "before": "export function streamWithCredentialRotation(options) {\n    const { sources, runAttempt } = options;\n    const hasher = options.hasher ?? sh",
                    "after": "export function streamWithCredentialRotation(options) {\n    return runRotation({\n        ...options,\n        isCommittedOutput: isCommittedRotationOutput,\n        isStreamStart: isRotationStreamStart,\n        errorFromEvent: rotationErrorFromEvent,\n    });\n}\n/** Non-streaming provider requests share the same admission, health, and notices. */\nexport async function requestWithCredentialRotation(options) {\n    let result;\n    for await (const event of runRotation({\n        ...options,\n        runAttempt: async function* (slot) {\n            yield { value: await options.runAttempt(slot) };\n        },\n        isCommittedOutput: () => true,\n        isStreamStart: () => false,\n    })) {\n        result = event;\n    }\n    if (!result)\n        throw new Error(\"Credential request completed without a result\");\n    return result.value;\n}\nasync function* runRotation(options) {\n    const { sources, runAttempt } = options;\n    const hasher = options.hasher ?? sh"
                },
                {
                    "before": "ity !== false;\n    const now = sources.now ?? Date.now;\n    return runCredentialFailover({\n        listSlots: () => listRotationSlots(sources, options.modelId === undefined ? {} : { modelId: options.modelId }),\n        select: (candidates) => {\n            const pinned = candidates.find((candidate) => candidate.pinned === true);\n            if (pinned)\n                return pinned;\n            const ordered = useAffinity ? rendezvousOrder(affinityKey, candidates, hasher) : candidates;\n            const winner = ordered[0];\n            if (!winner)\n                throw new Error(\"credential rotation selected from an empty candidate set\");\n            return winner;\n        },\n        runAttempt,\n        isCommittedOutput: isCommittedRotationOutput,\n        isStreamStart: isRotationStreamStart,\n        errorFromEvent: rotationErrorFromEvent,\n        classify: (error, context) => classif",
                    "after": "ity !== false;\n    const now = sources.now ?? Date.now;\n    const selectionKey = `${sources.providerId}\\0${sources.sessionId ?? affinityKey}`;\n    let previous = sources.selectionState?.get(selectionKey);\n    let previousFailure;\n    let admitted = [];\n    const codexProvider = normalizeProviderId(sources.providerId) === \"chatgpt-subscription\";\n    const ownedLeases = new Map();\n    try {\n    yield* runCredentialFailover({\n        listSlots: async () => {\n            const slots = await listRotationSlots(sources, { ...(options.modelId === undefined ? {} : { modelId: options.modelId }), ownedLeases });\n            // A different caller's probe lease hides a generation candidate, not\n            // its remaining normal quota. Assess the full inventory before filtering.\n            const inventory = codexProvider ? await listRotationSlots(sources, { acquireLeases: false }) : slots;\n            previous ??=\n                inventory.find((slot) => slot.pinned)?.name ??\n                    (useAffinity ? rendezvousOrder(affinityKey, inventory, hasher) : inventory)[0]?.name;\n            admitted = await admitCodexQuota(sources, inventory);\n            return admitted.filter((slot) => slots.some((candidate) => candidate.name === slot.name && candidate.lane === slot.lane));\n        },\n        select: (candidates) => {\n            candidates = preferredCodexQuotaTier(candidates);\n            const pinned = candidates.find((candidate) => candidate.pinned === true);\n            const ordered = useAffinity ? rendezvousOrder(affinityKey, candidates, hasher) : candidates;\n            const winner = pinned ?? ordered[0];\n            if (!winner)\n                throw new Error(\"credential rotation selected from an empty candidate set\");\n            if (codexProvider && previous && previous !== winner.name) {\n                const prior = admitted.find((slot) => slot.name === previous);\n                const reason = previousFailure ??\n                    (prior?.quotaUnavailable\n                        ? \"quota unavailable\"\n                        : prior?.blockReason === \"rate_limit\"\n                            ? \"cooldown\"\n                            : prior?.blockReason === \"account_disabled\"\n                                ? \"quota exhausted\"\n                                : (prior?.blockReason ?? \"account selection\"));\n                emitAccountSwitch({\n                    type: \"account_failover\",\n                    provider: sources.providerId,\n                    from: previous,\n                    to: winner.name,\n                    reason: winner.quotaTier === 1 ? `${reason}; using extra usage` : reason,\n                    sessionId: sources.sessionId,\n                    source: sources.source,\n                });\n            }\n            previous = winner.name;\n            previousFailure = undefined;\n            sources.selectionState?.set(selectionKey, winner.name);\n            return winner;\n        },\n        onRotate: ({ slot, block }) => {\n            previous = slot.name;\n            previousFailure = block.reason;\n        },\n        runAttempt,\n        isCommittedOutput: options.isCommittedOutput,\n        isStreamStart: options.isStreamStart,\n        errorFromEvent: options.errorFromEvent,\n        classify: (error, context) => classif"
                },
                {
                    "before": "tate(sources.providerId, slot.lane, slot.name, (current) => current\n                ? {\n                    ...current,\n                    last",
                    "after": "tate(sources.providerId, slot.lane, slot.name, (current) => {\n                if (current?.lease && current.lease.id !== ownedLeases.get(`${slot.lane}\\0${slot.name}`))\n                    return current;\n                return current\n                ? {\n                    ...current,\n                    last"
                },
                {
                    "before": ",\n                }\n                : undefined);\n        },\n        persistBlock: async (slot, block) => {",
                    "after": ",\n                }\n                : undefined;\n            });\n        },\n        persistBlock: async (slot, block) => {"
                },
                {
                    "before": "tate(sources.providerId, slot.lane, slot.name, (current) => blockPatch(block, current, now(), revision, sources.policy, options.modelId));\n        },\n        now,\n    });\n}\n//# sourceMappingURL=rotation-stream.js.map",
                    "after": "tate(sources.providerId, slot.lane, slot.name, (current) => {\n                if (current?.lease && current.lease.id !== ownedLeases.get(`${slot.lane}\\0${slot.name}`))\n                    return current;\n                return blockPatch(block, current, now(), revision, sources.policy, options.modelId);\n            });\n        },\n        now,\n    });\n    }\n    finally {\n        for (const [key, leaseId] of ownedLeases) {\n            const [lane, name] = key.split(\"\\0\");\n            await sources.repository.mutateSlotState(sources.providerId, lane, name, (current) => current?.lease?.id === leaseId ? { ...current, lease: undefined } : current);\n        }\n    }\n}\n//# sourceMappingURL=rotation-stream.js.map\n"
                },
                {
                    "before": "            const winner = pinned ?? ordered[0];\n",
                    "after": "            // An automatic pin (omo-extension records it as autoPin) moves new work only: a session\n            // keeps the account it last used, and that account's prompt cache, while it stays usable.\n            const automaticPin = sources.credential?.autoPin !== undefined && sources.credential?.autoPin === sources.credential?.pinned;\n            const sticky = automaticPin ? candidates.find((candidate) => candidate.name === sources.selectionState?.get(selectionKey)) : undefined;\n            const winner = sticky ?? pinned ?? ordered[0];\n"
                },
                {
                    "before": "            const winner = sticky ?? pinned ?? ordered[0];\n",
                    "after": "            // After the pin, the user's order (omo-extension writes accountPriority); session affinity only ranks unlisted accounts.\n            const priority = Array.isArray(sources.credential?.accountPriority) ? sources.credential.accountPriority : [];\n            const rank = (candidate) => { const index = priority.indexOf(candidate.name); return index === -1 ? priority.length : index; };\n            const ranked = [...ordered].sort((left, right) => rank(left) - rank(right));\n            const winner = sticky ?? pinned ?? ranked[0];\n"
                },
                {
                    "before": "        persistBlock: async (slot, block) => {\n",
                    "after": "        persistBlock: async (slot, block) => {\n            if (block.scope === \"request\")\n                return;\n"
                },
                {
                    "before": "            admitted = await admitCodexQuota(sources, inventory);",
                    "after": "            admitted = await admitCodexQuota(sources, inventory);\n            const established = sources.selectionState?.get(selectionKey);\n            const explicitPinChange = sources.credential?.pinned !== undefined &&\n                sources.credential.pinned !== established &&\n                sources.credential.autoPin !== sources.credential.pinned;\n            if (sources.recoveryPolicy?.pauseOnServerError && established && !explicitPinChange &&\n                admitted.some((slot) => slot.name === established && slot.quotaAdmissionFailed)) {\n                throw new Error(\"senpi:no-turn-retry: Quota admission unavailable for the established session account; retry without switching account.\");\n            }"
                },
                {
                    "before": "        onSuccess: async (slot) => {\n",
                    "after": "        onSuccess: async (slot) => {\n            if (options.recordSuccess === false)\n                return;\n"
                },
                {
                    "before": "import { normalizeProviderId } from \"@earendil-works/pi-ai\";\n",
                    "after": "import { normalizeProviderId, resolvePromptCacheLifetime } from \"@earendil-works/pi-ai\";\n"
                },
                {
                    "before": "async function* runRotation(options) {\n",
                    "after": "/** Prompt-cache lifetime in ms after the last request: 0 when the lane caches nothing, undefined when it promises no expiry. */\nfunction promptCacheTtlMs(model) {\n    const lifetime = resolvePromptCacheLifetime(model);\n    return lifetime.kind === \"ttl\" ? lifetime.ttlSeconds * 1000 : lifetime.kind === \"none\" ? 0 : undefined;\n}\nasync function* runRotation(options) {\n"
                },
                {
                    "before": "            const sticky = automaticPin ? candidates.find((candidate) => candidate.name === sources.selectionState?.get(selectionKey)) : undefined;\n",
                    "after": "            // A cold cache costs nothing to leave: once the model's documented cache lifetime has passed\n            // since the session's last request, the session follows the automatic pin again.\n            const ttlMs = sources.model === undefined ? undefined : promptCacheTtlMs(sources.model);\n            const lastUse = sources.selectionState?.get(`${selectionKey}\\0at`);\n            const cold = ttlMs !== undefined && typeof lastUse === \"number\" && now() - lastUse >= ttlMs;\n            const sticky = automaticPin && !cold ? candidates.find((candidate) => candidate.name === sources.selectionState?.get(selectionKey)) : undefined;\n"
                },
                {
                    "before": "            sources.selectionState?.set(selectionKey, winner.name);\n",
                    "after": "            sources.selectionState?.set(selectionKey, winner.name);\n            sources.selectionState?.set(`${selectionKey}\\0at`, now());\n"
                },
                {
                    "before": "        onSuccess: async (slot) => {\n",
                    "after": "        onSuccess: async (slot) => {\n            sources.selectionState?.set(`${selectionKey}\\0at`, now());\n"
                }
            ]
        },
        {
            "path": "dist/core/credential-pool/classify.js",
            "beforeSha256": "38982e71d2de9fe4fa3819eabf16e5723f53773238e2d891bf9a1e1bbfc91b51",
            "afterSha256": "598e228120dbea5be12163fab93c0c2ce20ece3beb47ee64fde7d406d1cc554c",
            "edits": [
                {
                    "before": "nd: \"fail_request\" };\n}\n//# sourceMappingURL=classify.js.map",
                    "after": "nd: \"fail_request\" };\n}\n//# sourceMappingURL=classify.js.map\n"
                },
                {
                    "before": "    const status = normalized.status;",
                    "after": "    const statusText = /^(?:HTTP\\s+)?([45]\\d\\d)(?=\\b|:)/i.exec(normalized.message);\n    const status = normalized.status ?? (statusText ? Number(statusText[1]) : undefined);"
                },
                {
                    "before": "    if (status === 402 || BILLING_TEXT.test(text)) {",
                    "after": "    // Entitlement is model-specific: try sibling accounts, but do not disable\n    // this credential for cheaper models served by the same provider.\n    if (/\\busage_not_included\\b/i.test(text))\n        return { kind: \"failover\", block: { reason: \"account_disabled\", scope: \"request\" } };\n    if (status === 402 || BILLING_TEXT.test(text)) {"
                },
                {
                    "before": "//# sourceMappingURL=classify.js.map",
                    "after": "/** A pool may request a fresh same-model stream, never splice a visible stream. */\nexport function credentialPoolRecoveryCount(message) {\n    if (message.stopReason !== \"error\" || message.errorMessage?.startsWith(\"senpi:no-turn-retry:\") ||\n        message.content?.some((part) => part.type === \"toolCall\"))\n        return 0;\n    const count = message.diagnostics?.find((entry) => entry.type === \"credential_pool_remaining\")?.details?.count;\n    return Number.isSafeInteger(count) && count > 0 ? count : 0;\n}\n/** Shared classification for session and internal cache-preserving recovery. */\nexport function isServerSideFailure(failure) {\n    const text = typeof failure === \"string\" ? failure : failure?.errorMessage ?? failure?.message ?? \"\";\n    if (failure?.stopReason === \"aborted\" && failure?.abortSource !== \"provider\" &&\n        !/^Request timed out\\.?$/i.test(text))\n        return false;\n    const status = failure?.status ?? failure?.statusCode ??\n        Number(/^(?:HTTP\\s+)?([45]\\d\\d)(?=\\b|:)/i.exec(text)?.[1]);\n    if (status >= 500 && status < 600)\n        return true;\n    if (status >= 400 && status < 500 && status !== 408)\n        return false;\n    if (/websocket closed 100[89]\\b/i.test(text))\n        return false;\n    return status === 408 || /overloaded|internal server error|bad gateway|service unavailable|gateway time-?out|server[_ -]?error|temporarily unavailable|ECONNRESET|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN|ENOTFOUND|socket hang up|network error|fetch failed|connection (reset|closed|refused)|idle timeout waiting for provider stream|provider stream (start timed out|stalled)|websocket (closed|error|connect timeout|liveness timeout)|request timed out/i.test(text);\n}\n//# sourceMappingURL=classify.js.map"
                },
                {
                    "before": "const ACCOUNT_SCOPED_403_TEXT = ",
                    "after": "// A revoked or server-invalidated OAuth token often arrives as prose with no status\n// (Codex: \"Encountered invalidated oauth token for user, failing request\"); only a\n// re-login or a refreshed token can change that answer, so it is an auth fault.\nconst REVOKED_TOKEN_TEXT = /invalidated (?:oauth )?token|token[ _-](?:invalidated|revoked)|(?:token|session) (?:has been|was) (?:invalidated|revoked)/i;\nconst ACCOUNT_SCOPED_403_TEXT = "
                },
                {
                    "before": "    if (status === 401 || INVALID_KEY_TEXT.test(text)) {\n",
                    "after": "    if (status === 401 || INVALID_KEY_TEXT.test(text) || REVOKED_TOKEN_TEXT.test(text)) {\n"
                }
            ]
        },
        {
            "path": "dist/core/model-runtime.js",
            "beforeSha256": "43a928e0a9aace485c1fc86e5ebc9016686ef255412c3961c328134e2dc17561",
            "afterSha256": "74282a9f009851f18f4f3d98764191f32be3fb06d97906acdf50efbb89a880d3",
            "edits": [
                {
                    "before": "teModels, getCurrentTools, isModelType, lazyStream, ModelsError, normalizeContex",
                    "after": "teModels, getCurrentTools, isModelType, extractChatGptSubscriptionAccountId, lazyStream, ModelsError, normalizeContex"
                },
                {
                    "before": "import { discoverEnvSlots } from \"./credential-pool/env-slots.js\";\n",
                    "after": "import { discoverEnvSlots } from \"./credential-pool/env-slots.js\";\nimport { listSlots as listCredentialSlots } from \"@earendil-works/pi-ai/auth/pool/slots\";\n"
                },
                {
                    "before": "eturn options;\n    const onPayload = options.onPayload;\n    return {\n        ...options,\n        onPayload: async (payload, providerModel) => await onPayload(payload, providerModel, {\n            model,\n            headers: options.headers ?? {},\n        }),\n    };\n}\n/** Configured pi-ai Models collectio",
                    "after": "eturn options;\n    const onPayload = options.onPayload;\n    const headers = { ...options.headers };\n    if (model.api === \"openai-codex-responses\" && options.apiKey) {\n        for (const name of Object.keys(headers)) {\n            if ([\"authorization\", \"chatgpt-account-id\"].includes(name.toLowerCase()))\n                delete headers[name];\n        }\n        headers.authorization = `Bearer ${options.apiKey}`;\n        const accountId = extractChatGptSubscriptionAccountId(options.apiKey);\n        if (accountId)\n            headers[\"chatgpt-account-id\"] = accountId;\n    }\n    return {\n        ...options,\n        onPayload: async (payload, providerModel) => await onPayload(payload, providerModel, {\n            model,\n            headers,\n        }),\n    };\n}\n/** Configured pi-ai Models collectio"
                },
                {
                    "before": "is.credentialOperations = new Map();\n        this.credentials = credentials;\n        this.poolStatePath = poolStatePath;\n",
                    "after": "is.credentialOperations = new Map();\n        this.credentialSelectionState = new Map();\n        this.credentials = credentials;\n        this.poolStatePath = poolStatePath;\n"
                },
                {
                    "before": "s ??= (async () => {\n            const [rotation, stateStore] = await Promise.all([\n                import(\"./credential-pool/rotation-stream.js\"),\n                import(\"./credential-pool/state-store.js\"),\n            ]);\n            return {\n                rotation,\n                repository: new stateStore.CredentialSlotRepository(this.poo",
                    "after": "s ??= (async () => {\n            const [rotation, stateStore, quota] = await Promise.all([\n                import(\"./credential-pool/rotation-stream.js\"),\n                import(\"./credential-pool/state-store.js\"),\n                import(\"./credential-pool/codex-quota.js\"),\n            ]);\n            return {\n                rotation,\n                quota,\n                repository: new stateStore.CredentialSlotRepository(this.poo"
                },
                {
                    "before": "ces = {\n            providerId: model.provider,\n            credential,\n            env,\n            repository: pool.repository,\n            policy,\n        };\n        c",
                    "after": "ces = {\n            providerId: model.provider,\n            modelId: model.id,\n            signal: options?.signal,\n            sessionId: options?.affinitySessionId ?? options?.sessionId,\n            source: options?.purpose ??\n                (process.env.DREAM_TARGET_PATH ? \"memory dream\" :\n                    process.env.SENPI_MEMORY_FACTS === \"1\" ? \"memory facts\" :\n                        process.env.SENPI_MEMORY_REFLECTION === \"1\" ? \"memory reflection\" : undefined),\n            selectionState: this.credentialSelectionState,\n            getCodexUsage: async (slot) => {\n                if (slot.lane === \"env\")\n                    return pool.quota.fetchCodexUsage(slot.envKey, options?.signal);\n                const auth = await this.getAuth(model, { slotName: slot.name, signal: options?.signal, env: options?.env });\n                await this.refreshRotationSlot(sources, slot);\n                return pool.quota.fetchCodexUsage(auth?.auth?.apiKey, options?.signal);\n            },\n            credential,\n            env,\n            repository: pool.repository,\n            policy,\n        };\n        c"
                },
                {
                    "before": "   return slots.length > 1 ? sources : undefined;\n    }\n    stream(model, context, options) {\n        const transcript = normalizeContext(context);\n        return lazyStream(model, async () => ",
                    "after": "   return slots.length > 1 ? sources : undefined;\n    }\n    async refreshRotationSlot(sources, slot) {\n        if (slot.lane !== \"stored\")\n            return;\n        sources.credential = await this.credentials.read(sources.providerId, { signal: sources.signal });\n        const current = listCredentialSlots(sources.credential).find((entry) => entry.name === slot.name);\n        if (current)\n            slot.storedRevision = await sources.repository.storedCredentialRevision(sources.providerId, slot.name, {\n                key: current.key, access: current.access, refresh: current.refresh,\n            });\n    }\n    async prepareRotationRequest(model, options, slot, sources) {\n        const prepared = await this.prepareRequest(model, options,\n            slot.lane === \"env\" ? { apiKey: slot.envKey } : { slotName: slot.name });\n        await this.refreshRotationSlot(sources, slot);\n        return prepared;\n    }\n    async requestWithCredentialRotation(model, options, runAttempt) {\n        const sources = this.couldRotateCredentials(model, options)\n            ? await this.credentialRotationSources(model, options) : undefined;\n        if (!sources)\n            return runAttempt(await this.prepareRequest(model, options));\n        const { rotation } = await this.loadCredentialPool();\n        return rotation.requestWithCredentialRotation({\n            sources,\n            affinityKey: options?.affinityKey ?? options?.affinitySessionId ?? options?.sessionId,\n            runAttempt: async (slot) => runAttempt(await this.prepareRotationRequest(model, options, slot, sources)),\n        });\n    }\n    stream(model, context, options) {\n        const transcript = normalizeContext(context);\n        return lazyStream(model, async () => "
                },
                {
                    "before": ": streamOptions?.sessionId !== undefined\n                            ? { affinityKey: streamOptions.sessionId }\n                            : {}),\n                    runAttempt: (slot) => this.attemptWithTokenRecovery(",
                    "after": ": (streamOptions?.affinitySessionId ?? streamOptions?.sessionId) !== undefined\n                            ? { affinityKey: streamOptions.affinitySessionId ?? streamOptions.sessionId }\n                            : {}),\n                    runAttempt: (slot) => this.attemptWithTokenRecovery("
                },
                {
                    "before": "(prepared) => prepared.provider.stream(prepared.model, transcript, withPayloadRequestMetadata(prepared.options, prepared.model)), transcript),\n                });",
                    "after": "(prepared) => prepared.provider.stream(prepared.model, transcript, withPayloadRequestMetadata(prepared.options, prepared.model)), transcript, { slot, sources }),\n                });"
                },
                {
                    "before": "...(streamOptions?.sessionId === undefined ? {} : { affinityKey: streamOptions.sessionId }),\n                    runAttempt: (slot) => this.attemptWithTokenRecovery(",
                    "after": "...((streamOptions?.affinitySessionId ?? streamOptions?.sessionId) === undefined ? {} : { affinityKey: streamOptions.affinitySessionId ?? streamOptions.sessionId }),\n                    runAttempt: (slot) => this.attemptWithTokenRecovery("
                },
                {
                    "before": "(prepared) => prepared.provider.streamSimple(prepared.model, transcript, withPayloadRequestMetadata(prepared.options, prepared.model)), transcript),\n                });",
                    "after": "(prepared) => prepared.provider.streamSimple(prepared.model, transcript, withPayloadRequestMetadata(prepared.options, prepared.model)), transcript, { slot, sources }),\n                });"
                },
                {
                    "before": "attemptWithTokenRecovery(model, options, slotAuth, send, transcript) {\n        return retryOnceOnRejectedToken(async (rejectedAccess) => {\n            const prepared = await this.prepareRequest(model, options, rejectedAccess === undefined ? slotAuth : { ...slotAuth, rejectedAccess });\n",
                    "after": "attemptWithTokenRecovery(model, options, slotAuth, send, transcript, rotation) {\n        return retryOnceOnRejectedToken(async (rejectedAccess) => {\n            const prepared = await this.prepareRequest(model, options, rejectedAccess === undefined ? slotAuth : { ...slotAuth, rejectedAccess });\n            if (rotation)\n                await this.refreshRotationSlot(rotation.sources, rotation.slot);\n"
                },
                {
                    "before": "//# sourceMappingURL=model-runtime.js.map",
                    "after": "//# sourceMappingURL=model-runtime.js.map\n"
                },
                {
                    "before": "    setSettingsManager(settingsManager) {",
                    "after": "    bindSessionRetrySettings(sessionId, settings) {\n        if (settings === undefined) {\n            this.sessionRetrySettings?.delete(sessionId);\n            return;\n        }\n        this.sessionRetrySettings ??= new Map();\n        this.sessionRetrySettings.set(sessionId, settings);\n    }\n    getSessionRetrySettings(sessionId) {\n        return this.sessionRetrySettings?.get(sessionId)?.getRetryPolicySnapshot();\n    }\n    setSettingsManager(settingsManager) {"
                },
                {
                    "before": "            selectionState: this.credentialSelectionState,",
                    "after": "            recoveryPolicy: (this.sessionRetrySettings?.get(options?.affinitySessionId ?? options?.sessionId) ?? this.settingsManager)?.getRetryFallbackSettings().recoveryPolicy,\n            selectionState: this.credentialSelectionState,"
                },
                {
                    "before": "async requestWithCredentialRotation(model, options, runAttempt) {",
                    "after": "async requestWithCredentialRotation(model, options, runAttempt, rotationOptions = {}) {"
                },
                {
                    "before": "        return rotation.requestWithCredentialRotation({\n            sources,",
                    "after": "        return rotation.requestWithCredentialRotation({\n            recordSuccess: rotationOptions.recordSuccess,\n            sources,"
                },
                {
                    "before": "    async prepareSimpleRequest(model, options) {\n        const prepared = await this.prepareRequest(model, options);\n        return {\n            model: prepared.model,\n            options: withPayloadRequestMetadata(prepared.options, prepared.model),\n        };\n    }",
                    "after": "    async prepareSimpleRequest(model, options) {\n        return this.requestWithCredentialRotation(model, options, async (prepared) => ({\n            model: prepared.model,\n            options: withPayloadRequestMetadata(prepared.options, prepared.model),\n        }), { recordSuccess: false });\n    }"
                },
                {
                    "before": "            providerId: model.provider,\n            modelId: model.id,\n",
                    "after": "            providerId: model.provider,\n            modelId: model.id,\n            model,\n"
                }
            ]
        },
        {
            "path": "dist/core/internal-model-request.js",
            "beforeSha256": null,
            "afterSha256": "1a2bab791d042d824218a40ee61af8e7189a0361590aeadebb15d9d5952283de",
            "edits": [],
            "content": "import { isContextOverflow, lazyStream, normalizeProviderId, } from \"@earendil-works/pi-ai\";\nimport { getAgentDir } from \"../config.js\";\nimport { RetryFallbackController } from \"./retry-fallback/controller.js\";\nimport { SelectorCooldowns } from \"./retry-fallback/cooldown.js\";\nimport { createFallbackLogger } from \"./retry-fallback/log.js\";\nimport { isCommittedRotationOutput, isRotationStreamStart } from \"./credential-pool/rotation-events.js\";\nimport { isServerSideFailure } from \"./credential-pool/classify.js\";\nconst cooldownsByRuntime = new WeakMap();\nconst recoveryByRuntime = new WeakMap();\nexport function clearInternalModelRecovery(runtime, sessionId) {\n    recoveryByRuntime.get(runtime)?.delete(sessionId);\n}\nexport function streamInternalModel(runtime, model, context, options = {}, config = {}) {\n    let effectiveOptions = options;\n    if (config.authOrigin === \"snapshot\" || (normalizeProviderId(model.provider) === \"chatgpt-subscription\" && runtime.isUsingOAuth(model.provider))) {\n        const { apiKey, ...neutral } = effectiveOptions;\n        effectiveOptions = neutral;\n    }\n    const settings = config.settings;\n    const recoveryPolicy = settings?.getRetryFallbackSettings().recoveryPolicy;\n    // Without a session fallback policy, preserve the native stream and its\n    // original rejection/cancellation semantics after removing the OAuth snapshot.\n    if (!settings?.getRetryFallbackSettings().modelFallback) {\n        return config.streamFn\n            ? config.streamFn(model, context, effectiveOptions)\n            : runtime.streamSimple(model, context, effectiveOptions);\n    }\n    const agentDir = config.agentDir ?? getAgentDir();\n    let cooldowns = config.cooldowns ?? cooldownsByRuntime.get(runtime);\n    if (!cooldowns) {\n        cooldowns = new SelectorCooldowns(Date.now);\n        cooldownsByRuntime.set(runtime, cooldowns);\n    }\n    const initialThinking = options.reasoning ?? options.reasoningEffort ?? \"off\";\n    let current = { model, thinkingLevel: initialThinking };\n    const needsImages = context.messages.some((message) => Array.isArray(message.content) && message.content.some((part) => part.type === \"image\"));\n    const affinity = options.affinitySessionId ?? options.sessionId;\n    let recovery;\n    if (recoveryPolicy?.preserveInternalFallback && affinity !== undefined) {\n        let sessions = recoveryByRuntime.get(runtime);\n        if (!sessions) {\n            sessions = new Map();\n            recoveryByRuntime.set(runtime, sessions);\n        }\n        recovery = sessions.get(affinity);\n        if (!recovery) {\n            recovery = new Map();\n            sessions.set(affinity, recovery);\n        }\n    }\n    const recoveryKey = JSON.stringify([options.purpose, model.provider, model.id, initialThinking, needsImages]);\n    const controller = new RetryFallbackController({\n        getSettings: () => settings.getRetryFallbackSettings(),\n        registry: {\n            find: (provider, id) => {\n                const candidate = runtime.getModel(provider, id);\n                return needsImages && !candidate?.input.includes(\"image\") ? undefined : candidate;\n            },\n            getAll: () => [...runtime.getModels()],\n            isUsingOAuth: (candidate) => runtime.isUsingOAuth(candidate.provider),\n            isFallbackEligible: (candidate) => runtime.isFallbackEligible(candidate.provider),\n        },\n        cooldowns,\n        logger: createFallbackLogger(agentDir),\n        getCurrentSelector: () => current,\n        isAuthAvailable: (provider) => runtime.hasConfiguredAuth(provider),\n        switchModel: async (next, thinkingLevel) => {\n            current = { model: next, thinkingLevel };\n        },\n        emit: (event) => {\n            if (event.type !== \"retry_fallback_applied\")\n                return;\n            config.notify?.({\n                ...event,\n                type: \"internal_model_fallback\",\n                source: effectiveOptions.purpose ?? \"internal\",\n            });\n        },\n    });\n    if (!controller.hasConfiguredChain()) {\n        return config.streamFn\n            ? config.streamFn(model, context, effectiveOptions)\n            : runtime.streamSimple(model, context, effectiveOptions);\n    }\n    const retained = recovery?.get(recoveryKey);\n    if (retained) {\n        const available = runtime.getModel(retained.current.model.provider, retained.current.model.id);\n        if (available && runtime.hasConfiguredAuth(available.provider)) {\n            current = { model: available, thinkingLevel: retained.current.thinkingLevel };\n            controller.state = retained.state;\n        }\n    }\n    return lazyStream(model, async () => (async function* () {\n        let emittedStart = false;\n        if (cooldowns.isSuppressed(`${current.model.provider}/${current.model.id}`)) {\n            if (!(await controller.tryFallback(\"cooldown\", { errorMessage: \"Model is in cooldown\" }))) {\n                throw new Error(\"Internal model and its fallback chain are unavailable\");\n            }\n        }\n        while (true) {\n            effectiveOptions.signal?.throwIfAborted();\n            const changed = current.model.provider !== model.provider || current.model.id !== model.id;\n            const { apiKey, headers, extraBody, env, reasoningEffort, reasoning, ...neutral } = effectiveOptions;\n            const requestOptions = changed\n                ? {\n                    ...neutral,\n                    ...(current.thinkingLevel === \"off\" ? {} : { reasoning: current.thinkingLevel }),\n                    maxRetries: 0,\n                }\n                : effectiveOptions;\n            let committed = false;\n            let failure;\n            try {\n                const stream = changed || !config.streamFn\n                    ? runtime.streamSimple(current.model, context, requestOptions)\n                    : await config.streamFn(current.model, context, requestOptions);\n                for await (const event of stream) {\n                    if (event.type === \"error\") {\n                        failure = event;\n                        break;\n                    }\n                    committed ||= isCommittedRotationOutput(event);\n                    if (isRotationStreamStart(event)) {\n                        if (emittedStart)\n                            continue;\n                        emittedStart = true;\n                    }\n                    if (event.type === \"done\")\n                        recovery?.set(recoveryKey, { current, state: controller.activeState });\n                    yield event;\n                }\n            }\n            catch (error) {\n                if (!effectiveOptions.signal?.aborted && recoveryPolicy?.pauseOnServerError && isServerSideFailure(error))\n                    throw new Error(\"senpi:no-turn-retry: Paused on provider server error: \" + (error instanceof Error ? error.message : String(error)), { cause: error });\n                if (committed || effectiveOptions.signal?.aborted ||\n                    error?.name === \"AbortError\" ||\n                    (error instanceof Error ? error.message : String(error)).startsWith(\"senpi:no-turn-retry:\") ||\n                    (recoveryPolicy?.pauseOnServerError && isServerSideFailure(error)) ||\n                    !(await controller.tryFallback(\"hard-error\", { errorMessage: error instanceof Error ? error.message : String(error) })))\n                    throw error;\n                continue;\n            }\n            if (!failure)\n                return;\n            const error = failure.error;\n            if (recoveryPolicy?.pauseOnServerError && isServerSideFailure(error) &&\n                !error.errorMessage?.startsWith(\"senpi:no-turn-retry:\"))\n                error.errorMessage = \"senpi:no-turn-retry: Paused on provider server error: \" + (error.errorMessage ?? \"Unknown provider failure\");\n            if (committed ||\n                effectiveOptions.signal?.aborted ||\n                error.errorMessage?.startsWith(\"senpi:no-turn-retry:\") ||\n                (recoveryPolicy?.pauseOnServerError && isServerSideFailure(error)) ||\n                isContextOverflow(error, current.model.contextWindow) ||\n                !(await controller.tryFallback(\"hard-error\", { errorMessage: error.errorMessage }))) {\n                yield failure;\n                return;\n            }\n        }\n    })());\n}\n//# sourceMappingURL=internal-model-request.js.map\n"
        },
        {
            "path": "dist/core/agent-session.js",
            "beforeSha256": "8f8ac402273e30e7ac9101c8274c74ed79b043e03f85c2c3af8f8726640d41ff",
            "afterSha256": "a78f8dc9a92c6d969a1129480d230c190ce78de60255d40652b232399c95f7f5",
            "edits": [
                {
                    "before": "import { admitCursorHistory, cursorAdmissionBudgetBytes } from \"./cursor-history-admission.js\";",
                    "after": "import { emitAccountSwitch, subscribeAccountSwitch } from \"./credential-pool/account-notices.js\";\nimport { admitCursorHistory, cursorAdmissionBudgetBytes } from \"./cursor-history-admission.js\";"
                },
                {
                    "before": "ighReasoning } from \"./high-reasoning-warning.js\";\nimport { ",
                    "after": "ighReasoning } from \"./high-reasoning-warning.js\";\nimport { streamInternalModel } from \"./internal-model-request.js\";\nimport { "
                },
                {
                    "before": "ettings_source_selected\", ...source });\n        });\n        const noModelFallback = config.resourceLoader.getExtensions().runtim",
                    "after": "ettings_source_selected\", ...source });\n        });\n        this._unsubscribeAccountSwitch = subscribeAccountSwitch((event) => {\n            if (event.sessionId !== this.sessionId)\n                return;\n            this._emit({\n                type: \"account_failover\",\n                provider: event.provider,\n                from: event.from,\n                to: event.to,\n                reason: event.reason,\n                ...(event.sessionId === undefined ? {} : { sessionId: event.sessionId }),\n                ...(event.source === undefined ? {} : { source: event.source }),\n            });\n        });\n        const noModelFallback = config.resourceLoader.getExtensions().runtim"
                },
                {
                    "before": "        if (this.agent.streamFunction === streamSimple) {\n            return { ...(await this._getRequiredRequestAuth(model, signal)), thinkingLevel };\n        }\n",
                    "after": ""
                },
                {
                    "before": "emit(event) {\n        this._logSessionEvent(event);\n        for (const l of [...this._eventListeners]) {\n            l(event);\n   ",
                    "after": "emit(event) {\n        this._logSessionEvent(event);\n        if (event.type === \"account_failover\") {\n            emitAccountSwitch(event, this._eventListeners);\n            return;\n        }\n        for (const l of [...this._eventListeners]) {\n            l(event);\n   "
                },
                {
                    "before": "        this._unsubscribeSettingsSource = undefined;\n        this._unregisterMemoryReport();",
                    "after": "        this._unsubscribeSettingsSource = undefined;\n        this._unsubscribeAccountSwitch?.();\n        this._unsubscribeAccountSwitch = undefined;\n        this._unregisterMemoryReport();"
                },
                {
                    "before": "essionTitle(firstPrompt, model, abortController);\n    }\n    async _generateSessionTitle(firstPrompt, model, abortController) {\n        try {\n ",
                    "after": "essionTitle(firstPrompt, model, abortController);\n    }\n    _streamInternalModel(model, context, options = {}, purpose) {\n        return streamInternalModel(this._modelRuntime, model, context, {\n            ...options,\n            purpose,\n            affinitySessionId: this.sessionId,\n        }, {\n            settings: this.settingsManager,\n            cooldowns: this._selectorCooldowns,\n            streamFn: this.agent.streamFunction === streamSimple\n                ? (model, context, options) => this._modelRuntime.streamSimple(model, context, options)\n                : this.agent.streamFunction,\n            notify: (event) => this._emit(event),\n            agentDir: this._agentDir,\n        });\n    }\n    async _generateSessionTitle(firstPrompt, model, abortController) {\n        try {\n "
                },
                {
                    "before": "  signal: abortController.signal,\n                streamFn: this.agent.streamFunction,\n            });\n            if (abortController.signal.abor",
                    "after": "  signal: abortController.signal,\n                streamFn: (model, context, options) => this._streamInternalModel(model, context, options, \"title\"),\n            });\n            if (abortController.signal.abor"
                },
                {
                    "before": "thinkingLevel, this.agent.streamFunction, env, this.agent.transformContext, this.settingsManager.getRetrySettings()",
                    "after": "thinkingLevel, (model, context, options) => this._streamInternalModel(model, context, options, \"compaction\"), env, this.agent.transformContext, this.settingsManager.getRetrySettings()"
                },
                {
                    "before": "await this._modelRuntime.getAuth(this.model, { signal: autoCompactionController.signal });",
                    "after": "await this._modelRuntime.getAuth(this._resolveCompactionModel(this.model), { signal: autoCompactionController.signal });"
                },
                {
                    "before": "                // A failed auth is a compaction failure, reported like an execution error;\n                // only this controller's abort (not the error's name or text) marks it aborted.\n                this._emit({ type: \"compaction_start\", reason, requestId });\n                if (isSuperseded())\n                    return false;\n                throw new CompactionExecutionError(error, true, false);",
                    "after": "                // Let the policy-specific internal request select a healthy account\n                // or configured fallback instead of rejecting an auth snapshot."
                },
                {
                    "before": "ummarySettings.reserveTokens,\n                    streamFn: this.agent.streamFunction,\n                    retry: this.settingsManager.getRetrySet",
                    "after": "ummarySettings.reserveTokens,\n                    streamFn: (model, context, options) => this._streamInternalModel(model, context, options, \"branch summary\"),\n                    retry: this.settingsManager.getRetrySet"
                },
                {
                    "before": "import { streamInternalModel } from \"./internal-model-request.js\";",
                    "after": "import { streamInternalModel, clearInternalModelRecovery } from \"./internal-model-request.js\";\nimport { credentialPoolRecoveryCount, isServerSideFailure } from \"./credential-pool/classify.js\";"
                },
                {
                    "before": "            this._retryFallback.resetTurn();",
                    "after": "            this._retryFallback.resetTurn();\n            this._credentialRecoveryBudget = undefined;"
                },
                {
                    "before": "    _isRetryableError(message) {\n",
                    "after": "    _isRetryableError(message) {\n        if (this.settingsManager.getRetryFallbackSettings().recoveryPolicy?.pauseOnServerError && isServerSideFailure(message))\n            return false;\n        if (credentialPoolRecoveryCount(message) > 0 && (this._credentialRecoveryBudget ?? 1) > 0)\n            return true;\n"
                },
                {
                    "before": "        const retryableError = this._isRetryableError(lastAssistant);",
                    "after": "        if (credentialPoolRecoveryCount(lastAssistant) > 0 && (this._credentialRecoveryBudget ?? 1) > 0)\n            return true;\n        const retryableError = this._isRetryableError(lastAssistant);"
                },
                {
                    "before": "        if (sameModelRemint) {\n",
                    "after": "        const remainingAccounts = credentialPoolRecoveryCount(message);\n        if (remainingAccounts > 0 && (this._credentialRecoveryBudget ?? remainingAccounts) > 0) {\n            this._credentialRecoveryBudget = (this._credentialRecoveryBudget ?? remainingAccounts) - 1;\n            this._retryAttempt = 1;\n            sameModelNativeRecovery = true;\n            is429TierRouted = true;\n        }\n        else if (sameModelRemint) {\n"
                },
                {
                    "before": "const providerDelayMs = isRefusal || hardErrorFallback ? undefined : this._getProviderRetryDelayMs(errorMessage);",
                    "after": "const providerDelayMs = isRefusal || hardErrorFallback || sameModelNativeRecovery ? undefined : this._getProviderRetryDelayMs(errorMessage);"
                },
                {
                    "before": "    _isHardErrorFallbackEligible(message) {\n",
                    "after": "    _isHardErrorFallbackEligible(message) {\n        if (this.settingsManager.getRetryFallbackSettings().recoveryPolicy?.pauseOnServerError && isServerSideFailure(message))\n            return false;\n"
                },
                {
                    "before": "    _emitServerFallbackAborted(message) {\n",
                    "after": "    _emitServerFallbackAborted(message) {\n        if (this.settingsManager.getRetryFallbackSettings().recoveryPolicy?.pauseOnServerError &&\n            isServerSideFailure(message) && !message.errorMessage?.startsWith(\"senpi:no-turn-retry:\"))\n            message.errorMessage = \"senpi:no-turn-retry: Paused on provider server error: \" + (message.errorMessage ?? \"Unknown provider failure\");\n"
                },
                {
                    "before": "        this._modelRuntime = modelRuntime;",
                    "after": "        this._modelRuntime = modelRuntime;\n        this._modelRuntime.bindSessionRetrySettings(this.sessionId, this.settingsManager);"
                },
                {
                    "before": "    dispose() {\n        for (const dispose of this._toolContextDisposers)",
                    "after": "    dispose() {\n        this._modelRuntime.bindSessionRetrySettings(this.sessionId, undefined);\n        clearInternalModelRecovery(this._modelRuntime, this.sessionId);\n        for (const dispose of this._toolContextDisposers)"
                },
                {
                    "before": "this._retryFallback.clearForManualModelChange(model);",
                    "after": "this._retryFallback.clearForManualModelChange(model);\n        clearInternalModelRecovery(this._modelRuntime, this.sessionId);"
                },
                {
                    "before": "this._retryFallback.clearForManualModelChange(next.model);",
                    "after": "this._retryFallback.clearForManualModelChange(next.model);\n        clearInternalModelRecovery(this._modelRuntime, this.sessionId);"
                },
                {
                    "before": "            settings: this.settingsManager,",
                    "after": "            authOrigin: \"snapshot\",\n            settings: this.settingsManager,"
                },
                {
                    "before": "import { keepsTextBlocksVerbatim, userTextContent } from \"./user-text-blocks.js\";\n",
                    "after": "import { providerRecoveryRevision } from \"./retry-fallback/provider-recovery.js\";\nimport { keepsTextBlocksVerbatim, userTextContent } from \"./user-text-blocks.js\";\n"
                },
                {
                    "before": "            isAuthAvailable: (provider) => this._modelRuntime.hasConfiguredAuth(provider),\n        });\n        this._probeBackScheduler = ",
                    "after": "            isAuthAvailable: (provider) => this._modelRuntime.hasConfiguredAuth(provider),\n            recoveryRevision: (provider) => providerRecoveryRevision(this._modelRuntime, provider),\n        });\n        this._probeBackScheduler = "
                }
            ]
        },
        {
            "path": "dist/core/extensions/builtin/btw/index.js",
            "beforeSha256": "2552949e2d4a450d05d6aea8fe70c8b04a3338644a7d3e019967c2b4bb428096",
            "afterSha256": "aef3ac9540f0273d9fd6f609767486049cb7de7bec5587f1fb01ea93e62401f6",
            "edits": [
                {
                    "before": "lease, matchesKey } from \"@earendil-works/pi-tui\";\nimport { convertToLlm, filterContextExcludedMessages } from \"../../..",
                    "after": "lease, matchesKey } from \"@earendil-works/pi-tui\";\nimport { streamInternalModel } from \"../../../internal-model-request.js\";\nimport { convertToLlm, filterContextExcludedMessages } from \"../../.."
                },
                {
                    "before": "\n                });\n            }\n            const auth = await ctx.modelRegistry.getApiKeyAndHeaders(model);\n        ",
                    "after": "\n                });\n            }\n            const auth = ctx.modelRegistry.modelRuntime\n                ? { ok: true }\n                : await ctx.modelRegistry.getApiKeyAndHeaders(model);\n        "
                },
                {
                    "before": "         streamFn: (streamModel, streamContext, options) => ctx.modelRegistry.modelRuntime.streamSimple(streamModel, streamContext, options),\n                }, context, {\n                    signal: controller.signal,\n  ",
                    "after": "         streamFn: (streamModel, streamContext, options) => streamInternalModel(ctx.modelRegistry.modelRuntime, streamModel, streamContext, {\n                        ...options,\n                        purpose: \"side query\",\n                        affinitySessionId: sessionId,\n                    }, {\n                        agentDir: ctx.agentDir,\n                        settings: ctx.sessionSettings,\n                        notify: (event) => ctx.ui.notify(`Side query model fallback: ${event.from} -> ${event.to}`, \"warning\"),\n                    }),\n                }, context, {\n                    signal: controller.signal,\n  "
                },
                {
                    "before": "    }\n        },\n    });\n}\n//# sourceMappingURL=index.js.map",
                    "after": "    }\n        },\n    });\n}\n//# sourceMappingURL=index.js.map\n"
                },
                {
                    "before": "                        settings: ctx.sessionSettings,",
                    "after": "                        authOrigin: \"snapshot\",\n                        settings: ctx.sessionSettings,"
                }
            ]
        },
        {
            "path": "dist/core/extensions/builtin/look-at/runner.js",
            "beforeSha256": "6aa442b0af3dc3780d6d1924761dc15fbbf3c2ff8bd3017dc284307c62984b45",
            "afterSha256": "c6b0a8287239f55317e95e8bdd57a3d2a28512136d320dc940a03256df3b15db",
            "edits": [
                {
                    "before": "port { loadLookAtInputs } from \"./image-input.js\";\nimport { resolveVisionModel } from \"./model-selector.js\";\nimport { buildL",
                    "after": "port { loadLookAtInputs } from \"./image-input.js\";\nimport { streamInternalModel } from \"../../../internal-model-request.js\";\nimport { resolveVisionModel } from \"./model-selector.js\";\nimport { buildL"
                },
                {
                    "before": "e provider and try look_at again.\");\n    }\n    const auth = await ctx.modelRegistry.getApiKeyAndHeaders(resolved.model);",
                    "after": "e provider and try look_at again.\");\n    }\n    const auth = ctx.modelRegistry.modelRuntime\n        ? { ok: true }\n        : await ctx.modelRegistry.getApiKeyAndHeaders(resolved.model);"
                },
                {
                    "before": "s.streamRunner ??\n            ((model, context, options) => ctx.modelRegistry.modelRuntime.streamSimple(model, context, options));\n        const reasoning = toStreamReasoning(resolved.think",
                    "after": "s.streamRunner ??\n            ((model, context, options) => streamInternalModel(ctx.modelRegistry.modelRuntime, model, context, {\n                ...options,\n                purpose: \"vision analysis\",\n                affinitySessionId: ctx.sessionManager.getSessionId(),\n            }, {\n                agentDir: ctx.agentDir,\n                settings: ctx.sessionSettings,\n                notify: (event) => ctx.ui.notify(`Vision model fallback: ${event.from} -> ${event.to}`, \"warning\"),\n            }));\n        const reasoning = toStreamReasoning(resolved.think"
                },
                {
                    "before": "_AT_SYSTEM_PROMPT, messages: [userMessage] }, {\n            ...(reasoning === undefined ? {} : { reasoning }),\n            ",
                    "after": "_AT_SYSTEM_PROMPT, messages: [userMessage] }, {\n            apiKey: auth.apiKey,\n            headers: auth.headers,\n            extraBody: auth.extraBody,\n            ...(reasoning === undefined ? {} : { reasoning }),\n            "
                },
                {
                    "before": "     }).result();\n        return {\n            model: `${resolved.model.provider}/${resolved.model.id}`,\n            sources: inputs.map((input) => input.label),",
                    "after": "     }).result();\n        return {\n            model: `${response.provider}/${response.model}`,\n            sources: inputs.map((input) => input.label),"
                },
                {
                    "before": "ool);\n        },\n    };\n}\n//# sourceMappingURL=runner.js.map",
                    "after": "ool);\n        },\n    };\n}\n//# sourceMappingURL=runner.js.map\n"
                },
                {
                    "before": "                settings: ctx.sessionSettings,",
                    "after": "                authOrigin: \"snapshot\",\n                settings: ctx.sessionSettings,"
                }
            ]
        },
        {
            "path": "dist/core/extensions/builtin/compaction/speculative-summary.js",
            "beforeSha256": "25dc617e8b999f7b38e638287df81790768279aa78a607e692ccd2b108b88ada",
            "afterSha256": "c095d559819e4bf6ab840e3d486ce65c69adab40d96010188e2fb127f9e11ed1",
            "edits": [
                {
                    "before": "port { convertToLlm } from \"../../../messages.js\";\nimport { repairOrphanedToolResults } from \"./repair-tool-pairs.js\";\nimpo",
                    "after": "port { convertToLlm } from \"../../../messages.js\";\nimport { streamInternalModel } from \"../../../internal-model-request.js\";\nimport { repairOrphanedToolResults } from \"./repair-tool-pairs.js\";\nimpo"
                },
                {
                    "before": "   const runtime = context.modelRegistry?.modelRuntime;\n    return runtime ? runtime.stream(model, requestContext, options) : stream(model, requestContext, options);\n}\nexport async function generateSummaryMessage(options) {\n",
                    "after": "   const runtime = context.modelRegistry?.modelRuntime;\n    if (!runtime)\n        return stream(model, requestContext, options);\n    return streamInternalModel(runtime, model, requestContext, {\n        ...options,\n        purpose: \"speculative compaction\",\n        affinitySessionId: context.sessionManager?.getSessionId(),\n    }, {\n        agentDir: context.agentDir,\n        settings: context.sessionSettings,\n        streamFn: (streamModel, streamContext, streamOptions) => runtime.stream(streamModel, streamContext, streamOptions),\n        notify: (event) => context.ui?.notify(`Compaction model fallback: ${event.from} -> ${event.to}`, \"warning\"),\n    });\n}\nexport async function generateSummaryMessage(options) {\n"
                },
                {
                    "before": "rt);\n    }\n}\n//# sourceMappingURL=speculative-summary.js.map",
                    "after": "rt);\n    }\n}\n//# sourceMappingURL=speculative-summary.js.map\n"
                },
                {
                    "before": "        settings: context.sessionSettings,",
                    "after": "        authOrigin: \"snapshot\",\n        settings: context.sessionSettings,"
                }
            ]
        },
        {
            "path": "dist/core/extensions/builtin/compaction/openai-remote.js",
            "beforeSha256": "889de1c53e7fc891a099136866c831bd5dfe8ecc15b2dda8d354657e0ec1377b",
            "afterSha256": "dbeee835c857053e799958d80dcd0651214ca81754c2cc1fb3ad95c8da0dcb22",
            "edits": [
                {
                    "before": "ses\",\n        });\n        return undefined;\n    }\n    const auth = await ctx.modelRegistry.getApiKeyAndHeaders(model);\n    if (!",
                    "after": "ses\",\n        });\n        return undefined;\n    }\n    const runtime = ctx.modelRegistry?.modelRuntime;\n    const rotateCredentials = model.provider === \"chatgpt-subscription\" && !!runtime?.requestWithCredentialRotation;\n    const auth = rotateCredentials ? { ok: true } : await ctx.modelRegistry.getApiKeyAndHeaders(model);\n    if (!"
                },
                {
                    "before": "d provenance.\n    const transformedHeaders = providerRequest\n        ? await providerRequest.transformHeaders(auth.heade",
                    "after": "d provenance.\n    const transformedHeaders = providerRequest && !rotateCredentials\n        ? await providerRequest.transformHeaders(auth.heade"
                },
                {
                    "before": "s }, request.body.prompt_cache_key);\n    if (!requestHeaders) {\n        emit?.({\n            version: 1,\n            act",
                    "after": "s }, request.body.prompt_cache_key);\n    if (!requestHeaders && !rotateCredentials) {\n        emit?.({\n            version: 1,\n            act"
                },
                {
                    "before": "     });\n        return undefined;\n    }\n    const origin = openAiRemoteCompactionOrigin(requestModel, requestHeaders);\n    if (!origin) {\n        emit?.({\n            version: 1,\n            act",
                    "after": "     });\n        return undefined;\n    }\n    const origin = requestHeaders ? openAiRemoteCompactionOrigin(requestModel, requestHeaders) : undefined;\n    if (!origin && !rotateCredentials) {\n        emit?.({\n            version: 1,\n            act"
                },
                {
                    "before": "     }\n    }\n    const transformedPayload = providerRequest ? await providerRequest.transformPayload(request.body) : req",
                    "after": "     }\n    }\n    const transformedPayload = providerRequest && !rotateCredentials ? await providerRequest.transformPayload(request.body) : req"
                },
                {
                    "before": ",\n        }),\n        run: (signal) => runOpenAiCompactEndpointCompaction({\n            fetchImpl: dependencies.fetch ?? fetch,\n            headers: requestHeaders,\n            model: requestModel,\n            request: transformedRequest,\n            requestId: event.requestId,\n            signal,\n            firstKeptEntryId: event.preparation.firstKeptEntryId,\n            now: dependencies.now ?? Date.now,\n            emit,\n            origin,\n        }),\n    });\n}\nfunction latestRemoteCompaction(entries) {\n    for (let index = entries.l",
                    "after": ",\n        }),\n        run: async (signal) => {\n            const execute = async (prepared) => {\n                const selectedModel = prepared?.model ?? requestModel;\n                const headers = prepared\n                    ? createOpenAiRemoteCompactionHeaders(selectedModel, { apiKey: prepared.options.apiKey, headers: prepared.options.headers }, request.body.prompt_cache_key)\n                    : requestHeaders;\n                if (!headers) {\n                    emit?.({\n                        version: 1,\n                        action: \"remote_fallback\",\n                        route: \"builtin.compaction.openai_remote\",\n                        requestId: event.requestId,\n                        modelId: requestModel.id,\n                        reason: \"missing-openai-auth\",\n                        transport: \"compact-endpoint\",\n                    });\n                    return undefined;\n                }\n                const resolvedOrigin = prepared ? openAiRemoteCompactionOrigin(selectedModel, headers) : origin;\n                if (!resolvedOrigin) {\n                    emit?.({\n                        version: 1,\n                        action: \"remote_fallback\",\n                        route: \"builtin.compaction.openai_remote\",\n                        requestId: event.requestId,\n                        modelId: requestModel.id,\n                        reason: MISSING_REMOTE_REPLAY_ORIGIN_REASON,\n                        transport: \"compact-endpoint\",\n                    });\n                    return undefined;\n                }\n                let selectedRequest = transformedRequest;\n                if (prepared) {\n                    const body = { ...request.body, ...prepared.options.extraBody, model: selectedModel.id };\n                    const payload = providerRequest ? await providerRequest.transformPayload(body) : body;\n                    if (!isOpenAiCompactBody(payload)) {\n                        emit?.({\n                            version: 1,\n                            action: \"remote_fallback\",\n                            route: \"builtin.compaction.openai_remote\",\n                            requestId: event.requestId,\n                            modelId: selectedModel.id,\n                            reason: INVALID_COMPACT_REQUEST_PAYLOAD_REASON,\n                            transport: \"compact-endpoint\",\n                        });\n                        return undefined;\n                    }\n                    selectedRequest = { ...request, body: payload };\n                }\n                let credentialFailure;\n                const result = await runOpenAiCompactEndpointCompaction({\n                    fetchImpl: async (...args) => {\n                        const response = await (dependencies.fetch ?? fetch)(...args);\n                        if (prepared && [401, 402, 403, 429].includes(response.status)) {\n                            const hint = response.headers.get(\"retry-after\");\n                            credentialFailure = Object.assign(new Error(`${response.status}: ${await response.clone().text()}${hint ? ` (retry-after: ${hint})` : \"\"}`), { status: response.status });\n                        }\n                        return response;\n                    },\n                    headers,\n                    model: selectedModel,\n                    request: selectedRequest,\n                    requestId: event.requestId,\n                    signal,\n                    firstKeptEntryId: event.preparation.firstKeptEntryId,\n                    now: dependencies.now ?? Date.now,\n                    emit,\n                    origin: resolvedOrigin,\n                });\n                if (credentialFailure)\n                    throw credentialFailure;\n                return result;\n            };\n            if (rotateCredentials) {\n                try {\n                    return await runtime.requestWithCredentialRotation(requestModel, {\n                        signal,\n                        sessionId: ctx.sessionManager.getSessionId(),\n                        purpose: \"remote compaction\",\n                        transformHeaders: providerRequest\n                            ? (headers) => providerRequest.transformHeaders(headers)\n                            : undefined,\n                    }, (prepared) => execute(prepared));\n                }\n                catch (error) {\n                    if (signal.aborted)\n                        throw error;\n                    emit?.({\n                        version: 1,\n                        action: \"remote_fallback\",\n                        route: \"builtin.compaction.openai_remote\",\n                        requestId: event.requestId,\n                        modelId: requestModel.id,\n                        reason: \"Codex account pool unavailable\",\n                    });\n                    return undefined;\n                }\n            }\n            return execute();\n        },\n    });\n}\nfunction latestRemoteCompaction(entries) {\n    for (let index = entries.l"
                },
                {
                    "before": "ayload, input };\n}\n//# sourceMappingURL=openai-remote.js.map",
                    "after": "ayload, input };\n}\n//# sourceMappingURL=openai-remote.js.map\n"
                },
                {
                    "before": "    if (supportsOpenAiResponsesRemoteCompactionV2(requestModel)) {\n        // The v2 beta header is request-local",
                    "after": "    if (rotateCredentials && supportsOpenAiResponsesRemoteCompactionV2(requestModel)) {\n        const result = await runPooledResponsesV2Compaction({ ctx, event, emit, dependencies, runtime, model: requestModel, request, providerRequest, timeoutMs: remoteTimeoutMs });\n        if (result || requestModel.api === \"openai-codex-responses\")\n            return result;\n    }\n    else if (supportsOpenAiResponsesRemoteCompactionV2(requestModel)) {\n        // The v2 beta header is request-local"
                },
                {
                    "before": "}\nfunction latestRemoteCompaction(entries) {\n",
                    "after": "}\n/**\n * omo-extension repair: since senpi#2378 the ChatGPT subscription lane compacts only through responses v2.\n * A pooled lane sends that one request inside the Codex account rotation: the selected account's token and\n * headers drive it and derive its replay origin, and a credential rejection (401/402/403/429) rotates.\n */\nasync function runPooledResponsesV2Compaction(options) {\n    const { ctx, event, emit, dependencies, runtime, model, request, providerRequest, timeoutMs } = options;\n    const stream = resolveRemoteStreamRunner(ctx, dependencies);\n    try {\n        return await runtime.requestWithCredentialRotation(model, {\n            signal: event.signal,\n            sessionId: ctx.sessionManager.getSessionId(),\n            purpose: \"remote compaction\",\n            transformHeaders: providerRequest\n                ? (headers) => providerRequest.transformHeaders(headers)\n                : undefined,\n        }, async (prepared) => {\n            const selectedModel = prepared?.model ?? model;\n            const headers = createOpenAiRemoteCompactionHeaders(selectedModel, { apiKey: prepared.options.apiKey, headers: prepared.options.headers }, request.body.prompt_cache_key);\n            const origin = headers ? openAiRemoteCompactionOrigin(selectedModel, headers) : undefined;\n            if (!headers || !origin) {\n                emit?.({\n                    version: 1,\n                    action: \"remote_fallback\",\n                    route: \"builtin.compaction.openai_remote\",\n                    requestId: event.requestId,\n                    modelId: selectedModel.id,\n                    reason: headers ? MISSING_REMOTE_REPLAY_ORIGIN_REASON : \"missing-openai-auth\",\n                    transport: \"responses-v2\",\n                });\n                return undefined;\n            }\n            let rejection;\n            const result = await attemptOpenAiResponsesV2Compaction({\n                auth: { apiKey: prepared.options.apiKey, extraBody: prepared.options.extraBody },\n                emit,\n                event,\n                headers: selectedModel.api === \"openai-codex-responses\"\n                    ? { ...prepared.options.headers }\n                    : Object.fromEntries(headers.entries()),\n                model: selectedModel,\n                origin,\n                providerRequest,\n                request,\n                requestId: event.requestId,\n                sessionId: ctx.sessionManager.getSessionId(),\n                stream: (streamModel, context, streamOptions) => {\n                    let response;\n                    const output = stream(streamModel, context, {\n                        ...streamOptions,\n                        onResponse: async (info, responseModel) => {\n                            response = info;\n                            await streamOptions.onResponse?.(info, responseModel);\n                        },\n                    });\n                    output.result().then((message) => {\n                        if (message.stopReason !== \"error\" || ![401, 402, 403, 429].includes(response?.status))\n                            return;\n                        const hint = response.headers?.[\"retry-after\"];\n                        rejection = Object.assign(new Error(`${response.status}: ${message.errorMessage ?? \"remote compaction rejected\"}${hint ? ` (retry-after: ${hint})` : \"\"}`), { status: response.status });\n                    }, () => undefined);\n                    return output;\n                },\n                systemPrompt: ctx.getSystemPrompt(),\n                timeoutMs,\n            });\n            if (!result && rejection)\n                throw rejection;\n            return result;\n        });\n    }\n    catch (error) {\n        if (event.signal.aborted)\n            throw error;\n        emit?.({\n            version: 1,\n            action: \"remote_fallback\",\n            route: \"builtin.compaction.openai_remote\",\n            requestId: event.requestId,\n            modelId: model.id,\n            reason: \"Codex account pool unavailable\",\n            transport: \"responses-v2\",\n        });\n        return undefined;\n    }\n}\nfunction latestRemoteCompaction(entries) {\n"
                },
                {
                    "before": " } from \"./openai-remote-timeout.js\";\n",
                    "after": " } from \"./openai-remote-timeout.js\";\nimport { classifyCredentialFailure } from \"../../../credential-pool/classify.js\";\n"
                },
                {
                    "before": " * headers drive it and derive its replay origin, and a credential rejection (401/402/403/429) rotates.\n",
                    "after": " * headers drive it and derive its replay origin, and a credential rejection (401/402/403/429, or a quota or\n * account failure reported inside the stream) rotates.\n"
                },
                {
                    "before": "                    output.result().then((message) => {\n                        if (message.stopReason !== \"error\" || ![401, 402, 403, 429].includes(response?.status))\n                            return;\n                        const hint = response.headers?.[\"retry-after\"];\n                        rejection = Object.assign(new Error(`${response.status}: ${message.errorMessage ?? \"remote compaction rejected\"}${hint ? ` (retry-after: ${hint})` : \"\"}`), { status: response.status });\n                    }, () => undefined);",
                    "after": "                    output.result().then((message) => {\n                        if (message.stopReason !== \"error\")\n                            return;\n                        const text = message.errorMessage ?? \"remote compaction rejected\";\n                        if ([401, 402, 403, 429].includes(response?.status)) {\n                            const hint = response.headers?.[\"retry-after\"];\n                            rejection = Object.assign(new Error(`${response.status}: ${text}${hint ? ` (retry-after: ${hint})` : \"\"}`), { status: response.status });\n                            return;\n                        }\n                        // Codex also reports a usage limit inside a 200 stream, and a WebSocket has no HTTP\n                        // status at all: rotate whenever the pool's own classifier calls it a credential failure.\n                        const failure = new Error(text);\n                        if (classifyCredentialFailure(failure).kind === \"failover\")\n                            rejection = failure;\n                    }, () => undefined);"
                }
            ]
        },
        {
            "path": "dist/core/extensions/builtin/compaction/speculative.js",
            "beforeSha256": "d418ef50e981e1f5078aac278112409e4ac5780b7839780464855fe249a63830",
            "afterSha256": "e457bc120f61fc09144e5af77afa70bccdeaa1b0ae4b4b9c719d00344dc88dd5",
            "edits": [
                {
                    "before": "SpeculativeCompactionSnapshot(context, options) {\n    const model = context.model;\n    if (!model)\n        return undefined;\n    const expect",
                    "after": "SpeculativeCompactionSnapshot(context, options) {\n    const override = context.getCompactionSettings?.().model;\n    const slash = override?.indexOf(\"/\") ?? -1;\n    const model = slash > 0\n        ? context.modelRegistry?.modelRuntime?.getModel(override.slice(0, slash), override.slice(slash + 1)) ?? context.model\n        : context.model;\n    if (!model)\n        return undefined;\n    const expect"
                },
                {
                    "before": "   if (signal?.aborted)\n        return undefined;\n    const auth = await context.modelRegistry?.getApiKeyAndHeaders(snapshot.mo",
                    "after": "   if (signal?.aborted)\n        return undefined;\n    const runtime = context.modelRegistry?.modelRuntime;\n    const auth = runtime ? { ok: true } : await context.modelRegistry?.getApiKeyAndHeaders(snapshot.mo"
                },
                {
                    "before": "    if (!auth?.ok || !(auth.apiKey || hasCredentialHeaders(auth.headers) || auth.ambient)) {",
                    "after": "    if (!runtime && (!auth?.ok || !(auth.apiKey || hasCredentialHeaders(auth.headers) || auth.ambient))) {"
                },
                {
                    "before": "tion, compaction);\n}\n//# sourceMappingURL=speculative.js.map",
                    "after": "tion, compaction);\n}\n//# sourceMappingURL=speculative.js.map\n"
                }
            ]
        },
        {
            "path": "dist/core/extensions/builtin/compaction/index.js",
            "beforeSha256": "076561dc3ff3e74bdc8d25bb8608e8ef15cefcd13c61e569d0d71d4bf2ed843b",
            "afterSha256": "e7f52dab9040d738ddab8ec75fc27b3f2143212fa13a3eee8f83e0dad77d2c07",
            "edits": [
                {
                    "before": "urePendingMetadata(event.requestId, ctx);\n            const model = ctx.model;\n            if (!model) {\n                return undefined",
                    "after": "urePendingMetadata(event.requestId, ctx);\n            const override = ctx.getCompactionSettings?.().model;\n            const slash = override?.indexOf(\"/\") ?? -1;\n            const model = slash > 0\n                ? ctx.modelRegistry?.modelRuntime?.getModel(override.slice(0, slash), override.slice(slash + 1)) ?? ctx.model\n                : ctx.model;\n            if (!model) {\n                return undefined"
                },
                {
                    "before": "                remoteCompaction = await runOpenAiRemoteCompaction(ctx, event, (data) => {\n                    reportRemoteCompactionTimeout(ctx, event.reason, event.signal, data);\n                    pi.events.emit(SENPI_COMPACTION_EVENT, data);\n                }, remoteCompactionDependencies);\n",
                    "after": "                remoteCompaction = model === ctx.model\n                    ? await runOpenAiRemoteCompaction(ctx, event, (data) => {\n                    reportRemoteCompactionTimeout(ctx, event.reason, event.signal, data);\n                    pi.events.emit(SENPI_COMPACTION_EVENT, data);\n                }, remoteCompactionDependencies)\n                    : undefined;\n"
                },
                {
                    "before": "    let inheritedWarmFailure;\n            if (claimedWarmJob) {\n                const unlinkAbort = linkAbortSignal(even",
                    "after": "    let inheritedWarmFailure;\n            if (claimedWarmJob && claimedWarmJob.snapshot.model.provider === model.provider && claimedWarmJob.snapshot.model.id === model.id) {\n                const unlinkAbort = linkAbortSignal(even"
                },
                {
                    "before": "Job = undefined;\n    });\n}\n//# sourceMappingURL=index.js.map",
                    "after": "Job = undefined;\n    });\n}\n//# sourceMappingURL=index.js.map\n"
                }
            ]
        },
        {
            "path": "dist/modes/print-mode.js",
            "beforeSha256": "e4d3d0131b35784265f493f21300e52fa66bbd4c466cb9d55a370fe80eb59aa7",
            "afterSha256": "bc6d036a8340650fa974cd9f92a78ad83e3855e1353c28602302041aa777fdc1",
            "edits": [
                {
                    "before": "import { flushRawStdout, waitForRawStdoutBackpressure, writeRawStdout } f",
                    "after": "import { formatAccountSwitchNotice } from \"../core/credential-pool/account-notices.js\";\nimport { flushRawStdout, waitForRawStdoutBackpressure, writeRawStdout } f"
                },
                {
                    "before": ": ${event.from} -> ${event.to}${cause}`);\n            }\n            if (mode === \"json\") {\n                writeRawStdout(`${JSON.stringi",
                    "after": ": ${event.from} -> ${event.to}${cause}`);\n            }\n            else if (event.type === \"account_failover\") {\n                const notice = formatAccountSwitchNotice(event);\n                console.error(notice.why ? `${notice.title} — ${notice.why}` : notice.title);\n            }\n            else if (event.type === \"internal_model_fallback\") {\n                console.error(`Model fallback (${event.source}): ${event.from} -> ${event.to} (${event.reason})`);\n            }\n            if (mode === \"json\") {\n                writeRawStdout(`${JSON.stringi"
                },
                {
                    "before": "hRawStdout();\n    }\n}\n//# sourceMappingURL=print-mode.js.map",
                    "after": "hRawStdout();\n    }\n}\n//# sourceMappingURL=print-mode.js.map\n"
                }
            ]
        },
        {
            "path": "dist/modes/interactive/interactive-mode.js",
            "beforeSha256": "a86a4becbfdb45194148c5bbc087bf4ef26db095f633a39c53c2f81994954869",
            "afterSha256": "ddc7c067a16fd6b38a2ea382119c4b415d82d669a5630ac0e27205726a2c49ff",
            "edits": [
                {
                    "before": "ion/branch-summarization.js\";\nimport { findExtensionStackMatches } from \"../../c",
                    "after": "ion/branch-summarization.js\";\nimport { formatAccountSwitchNotice } from \"../../core/credential-pool/account-notices.js\";\nimport { findExtensionStackMatches } from \"../../c"
                },
                {
                    "before": "            case \"retry_fallback_applied\": {\n                if (this.pendingZeroDelayRetryInd",
                    "after": "            case \"account_failover\": {\n                const notice = formatAccountSwitchNotice(event);\n                this.showNoticeBox({\n                    title: notice.title,\n                    tone: \"warning\",\n                    why: notice.why,\n                });\n                break;\n            }\n            case \"internal_model_fallback\":\n                this.showNoticeBox({\n                    title: `⇆ Model fallback · ${event.source} · ${event.from} → ${event.to}`,\n                    tone: \"warning\",\n                    why: `Internal ${event.source} request switched models (${event.reason}); the active session model is unchanged.`,\n                });\n                break;\n            case \"retry_fallback_applied\": {\n                if (this.pendingZeroDelayRetryInd"
                },
                {
                    "before": "lers();\n    }\n}\n//# sourceMappingURL=interactive-mode.js.map",
                    "after": "lers();\n    }\n}\n//# sourceMappingURL=interactive-mode.js.map\n"
                },
                {
                    "before": "        this.pauseQuestionMouseCapture();\n        previousUi.stop({ preserveScreen: true });",
                    "after": "        const nextUi = createInteractiveTui({\n            tuiMode: mode,\n            showHardwareCursor,\n            logDirectory: getAgentDir(),\n            terminal,\n            onRightClickPaste: this.onRightClickPaste,\n            fullscreenCopyOnSelect: this.runtimeHost?.session?.settingsManager?.getFullscreenCopyOnSelect?.() ?? true,\n            fullscreenWheelScrollLines: this.runtimeHost?.session?.settingsManager?.getFullscreenWheelScrollLines?.() ?? \"auto\",\n            mouse: this.terminalMouseMode !== \"off\",\n        });\n        this.pauseQuestionMouseCapture();\n        previousUi.transferMouseCaptureTo(nextUi);\n        previousUi.stop({ preserveScreen: true });"
                },
                {
                    "before": "        if (TuiLayouts.isViewportTUI(previousUi))\n            previousUi.setLayoutRoot(undefined);\n        const nextUi = createInteractiveTui({\n            tuiMode: mode,\n            showHardwareCursor,\n            logDirectory: getAgentDir(),\n            terminal,\n            onRightClickPaste: this.onRightClickPaste,\n            fullscreenCopyOnSelect: this.runtimeHost?.session?.settingsManager?.getFullscreenCopyOnSelect?.() ?? true,\n            fullscreenWheelScrollLines: this.runtimeHost?.session?.settingsManager?.getFullscreenWheelScrollLines?.() ?? \"auto\",\n            mouse: this.terminalMouseMode !== \"off\",\n        });\n        nextUi.setClearOnShrink(clearOnShrink);",
                    "after": "        if (TuiLayouts.isViewportTUI(previousUi))\n            previousUi.setLayoutRoot(undefined);\n        nextUi.setClearOnShrink(clearOnShrink);"
                },
                {
                    "before": "    renderWidgetContainer(container, widgets, spacerWhenEmpty, leadingSpacer) {\n        container.clear();",
                    "after": "    renderWidgetContainer(container, widgets, spacerWhenEmpty, leadingSpacer) {\n        container.detachAll();"
                }
            ]
        },
        {
            "path": "dist/bundle/chunks/chunk-O6YOQUVX.js",
            "beforeSha256": "8804624ac772d9bb9a20a2ab17af93976660bf3fa8b4146b5cd8c91294a8621e",
            "afterSha256": "20c968ddbcca625da8512809301e05488d8dc71d6e327326fa04b7b02a47da94",
            "edits": [
                {
                    "before": "markAsUncloneable = () => {}; } }\nimport{ANTHROPIC_SUBSCRIPTION_PROVIDER_ID,Assi",
                    "after": "markAsUncloneable = () => {}; } }\nimport { emitAccountSwitch, subscribeAccountSwitch, formatAccountSwitchNotice } from \"../../core/credential-pool/account-notices.js\";\nimport { streamInternalModel } from \"../../core/internal-model-request.js\";\nimport restoredBtwExtension from \"../../core/extensions/builtin/btw/index.js\";\nimport { runLookAt as restoredRunLookAt } from \"../../core/extensions/builtin/look-at/runner.js\";\nimport { runOpenAiRemoteCompaction as restoredRunOpenAiRemoteCompaction } from \"../../core/extensions/builtin/compaction/openai-remote.js\";\nimport { listSlots as restoredListCredentialSlots } from \"@earendil-works/pi-ai/auth/pool/slots\";\nimport { extractChatGptSubscriptionAccountId as restoredExtractChatGptSubscriptionAccountId } from \"@earendil-works/pi-ai\";\n\nimport{ANTHROPIC_SUBSCRIPTION_PROVIDER_ID,Assi"
                },
                {
                    "before": "2}return merged}function withPayloadRequestMetadata(options,model){if(!options.onPayload)return options;let onPayload=options.onPayload;return{...options,onPayload:async(payload,providerModel)=>await onPayload(payload,providerModel,{model,headers:options.headers??{}})}}var ModelRuntime=class _ModelRuntime{setSettingsManager(set",
                    "after": "2}return merged}function withPayloadRequestMetadata(options, model) {\n    if (!options.onPayload)\n        return options;\n    const onPayload = options.onPayload;\n    const headers = { ...options.headers };\n    if (model.api === \"openai-codex-responses\" && options.apiKey) {\n        for (const name of Object.keys(headers)) {\n            if ([\"authorization\", \"chatgpt-account-id\"].includes(name.toLowerCase()))\n                delete headers[name];\n        }\n        headers.authorization = `Bearer ${options.apiKey}`;\n        const accountId = restoredExtractChatGptSubscriptionAccountId(options.apiKey);\n        if (accountId)\n            headers[\"chatgpt-account-id\"] = accountId;\n    }\n    return {\n        ...options,\n        onPayload: async (payload, providerModel) => await onPayload(payload, providerModel, {\n            model,\n            headers,\n        }),\n    };\n}var ModelRuntime=class _ModelRuntime{setSettingsManager(set"
                },
                {
                    "before": "eq=new Map,this.credentialOperations=new Map,this.credentials=credentials,this.poolStatePath=poolStatePath,this.config=co",
                    "after": "eq=new Map,this.credentialOperations=new Map,this.credentialSelectionState=new Map,this.credentials=credentials,this.poolStatePath=poolStatePath,this.config=co"
                },
                {
                    "before": "loadCredentialPool(){return this.credentialPoolModules??=(async()=>{let[rotation,stateStore]=await Promise.all([import(\"./rotation-stream-FQH63DMY.js\"),import(\"./state-store-SCMTDYE2.js\")]);return{rotation,repository:new stateStore.CredentialSlotRepository(this.poolStatePath)}})(),this.credentialPoolModules}",
                    "after": "loadCredentialPool() {\n        this.credentialPoolModules ??= (async () => {\n            const [rotation, stateStore, quota] = await Promise.all([\n                import(\"../../core/credential-pool/rotation-stream.js\"),\n                import(\"../../core/credential-pool/state-store.js\"),\n                import(\"../../core/credential-pool/codex-quota.js\"),\n            ]);\n            return {\n                rotation,\n                quota,\n                repository: new stateStore.CredentialSlotRepository(this.poolStatePath),\n            };\n        })();\n        return this.credentialPoolModules;\n    }"
                },
                {
                    "before": ".provider,env).length+Object.keys(policySlots??{}).length>1}async credentialRotationSources(model,options){let env=name=>options?.env?.[name]??process.env[name],credential=await this.credentials.read(model.provider,{signal:options?.signal}),policy=this.config.getProvider(model.provider)?.credentials;if(!mightHoldCredentialPool(model.provider,credential,env,policy?.slots))return;let pool=await this.loadCredentialPool(),sources={providerId:model.provider,credential,env,repository:pool.repository,policy};return(await pool.rotation.listRotationSlots(sources,{acquireLeases:!1})).length>1?sources:void 0}stream(model,context,options){let transcript=normalizeContext(context);return lazyStream(model,async",
                    "after": ".provider,env).length+Object.keys(policySlots??{}).length>1}\nasync refreshRotationSlot(sources, slot) {\n        if (slot.lane !== \"stored\")\n            return;\n        sources.credential = await this.credentials.read(sources.providerId, { signal: sources.signal });\n        const current = restoredListCredentialSlots(sources.credential).find((entry) => entry.name === slot.name);\n        if (current)\n            slot.storedRevision = await sources.repository.storedCredentialRevision(sources.providerId, slot.name, {\n                key: current.key, access: current.access, refresh: current.refresh,\n            });\n    }\nasync prepareRotationRequest(model, options, slot, sources) {\n        const prepared = await this.prepareRequest(model, options,\n            slot.lane === \"env\" ? { apiKey: slot.envKey } : { slotName: slot.name });\n        await this.refreshRotationSlot(sources, slot);\n        return prepared;\n    }\nasync requestWithCredentialRotation(model, options, runAttempt) {\n        const sources = this.couldRotateCredentials(model, options)\n            ? await this.credentialRotationSources(model, options) : undefined;\n        if (!sources)\n            return runAttempt(await this.prepareRequest(model, options));\n        const { rotation } = await this.loadCredentialPool();\n        return rotation.requestWithCredentialRotation({\n            sources,\n            affinityKey: options?.affinityKey ?? options?.affinitySessionId ?? options?.sessionId,\n            runAttempt: async (slot) => runAttempt(await this.prepareRotationRequest(model, options, slot, sources)),\n        });\n    }async credentialRotationSources(model, options) {\n        const env = (name) => options?.env?.[name] ?? process.env[name];\n        const credential = await this.credentials.read(model.provider, {\n            signal: options?.signal,\n        });\n        const policy = this.config.getProvider(model.provider)?.credentials;\n        if (!mightHoldCredentialPool(model.provider, credential, env, policy?.slots))\n            return undefined;\n        const pool = await this.loadCredentialPool();\n        const sources = {\n            providerId: model.provider,\n            modelId: model.id,\n            signal: options?.signal,\n            sessionId: options?.affinitySessionId ?? options?.sessionId,\n            source: options?.purpose ??\n                (process.env.DREAM_TARGET_PATH ? \"memory dream\" :\n                    process.env.SENPI_MEMORY_FACTS === \"1\" ? \"memory facts\" :\n                        process.env.SENPI_MEMORY_REFLECTION === \"1\" ? \"memory reflection\" : undefined),\n            selectionState: this.credentialSelectionState,\n            getCodexUsage: async (slot) => {\n                if (slot.lane === \"env\")\n                    return pool.quota.fetchCodexUsage(slot.envKey, options?.signal);\n                const auth = await this.getAuth(model, { slotName: slot.name, signal: options?.signal, env: options?.env });\n                await this.refreshRotationSlot(sources, slot);\n                return pool.quota.fetchCodexUsage(auth?.auth?.apiKey, options?.signal);\n            },\n            credential,\n            env,\n            repository: pool.repository,\n            policy,\n        };\n        const slots = await pool.rotation.listRotationSlots(sources, { acquireLeases: false });\n        return slots.length > 1 ? sources : undefined;\n    }stream(model,context,options){let transcript=normalizeContext(context);return lazyStream(model,async"
                },
                {
                    "before": ":streamOptions?.sessionId!==void 0?{affinityKey:streamOptions.sessionId}:{},runAttempt:slot=>this.attemptWithTokenRecovery(",
                    "after": ":(streamOptions?.affinitySessionId??streamOptions?.sessionId)!==void 0?{affinityKey:streamOptions.affinitySessionId??streamOptions.sessionId}:{},runAttempt:slot=>this.attemptWithTokenRecovery("
                },
                {
                    "before": "prepared=>prepared.provider.stream(prepared.model,transcript,withPayloadRequestMetadata(prepared.options,prepared.model)),transcript)})}return this.attemptWithTokenRecovery(",
                    "after": "prepared=>prepared.provider.stream(prepared.model,transcript,withPayloadRequestMetadata(prepared.options,prepared.model)),transcript,{slot,sources})})}return this.attemptWithTokenRecovery("
                },
                {
                    "before": "prepared=>prepared.provider.streamSimple(prepared.model,transcript,withPayloadRequestMetadata(prepared.options,prepared.model)),transcript)})}return this.attemptWithTokenRecovery(",
                    "after": "prepared=>prepared.provider.streamSimple(prepared.model,transcript,withPayloadRequestMetadata(prepared.options,prepared.model)),transcript,{slot,sources})})}return this.attemptWithTokenRecovery("
                },
                {
                    "before": "...streamOptions?.sessionId===void 0?{}:{affinityKey:streamOptions.sessionId},runAttempt:slot=>this.attemptWithTokenRecovery(",
                    "after": "...(streamOptions?.affinitySessionId??streamOptions?.sessionId)===void 0?{}:{affinityKey:streamOptions.affinitySessionId??streamOptions.sessionId},runAttempt:slot=>this.attemptWithTokenRecovery("
                },
                {
                    "before": "attemptWithTokenRecovery(model,options,slotAuth,send,transcript){return retryOnceOnRejectedToken(async rejectedAccess=>{let prepared=await this.prepareRequest(model,options,rejectedAccess===void 0?slotAuth:{...slotAuth,rejectedAccess}),inner=",
                    "after": "attemptWithTokenRecovery(model,options,slotAuth,send,transcript,rotation){return retryOnceOnRejectedToken(async rejectedAccess=>{let prepared=await this.prepareRequest(model,options,rejectedAccess===void 0?slotAuth:{...slotAuth,rejectedAccess});rotation&&await this.refreshRotationSlot(rotation.sources,rotation.slot);let inner="
                },
                {
                    "before": "async function runOpenAiRemoteCompaction(ctx,event,emit,dependencies={}){let model=ctx.model;if(!isOpenAiRemoteCompactionModel(model)||event.reason===\"branch\"){emit?.({version:1,action:\"remote_fallback\",route:\"builtin.compaction.openai_remote\",requestId:event.requestId,modelId:model?.id,reason:event.reason===\"branch\"?\"branch-compaction\":\"not-openai-responses\"});return}let auth=await ctx.modelRegistry.getApiKeyAndHeaders(model);if(!auth.ok){emit?.({version:1,action:\"remote_fallback\",route:\"builtin.compaction.openai_remote\",requestId:event.requestId,modelId:model.id,reason:auth.error});return}let requestModel=auth.upstreamModelId||auth.baseUrl?{...model,...auth.upstreamModelId?{id:auth.upstreamModelId}:{},...auth.baseUrl?{baseUrl:auth.baseUrl}:{}}:model,serviceTier=ctx.serviceTier??auth.serviceTier,providerRequest=await ctx.prepareProviderRequest?.(buildSessionContext(event.branchEntries).messages),request2=createOpenAiRemoteCompactionRequest({model:requestModel,systemPrompt:ctx.getSystemPrompt(),branchEntries:event.branchEntries,messages:providerRequest?.messages,tokensBefore:event.preparation.tokensBefore,promptCacheKey:ctx.sessionManager.getSessionId(),serviceTier});if(!request2){emit?.({version:1,action:\"remote_fallback\",route:\"builtin.compaction.openai_remote\",requestId:event.requestId,modelId:model.id,reason:\"empty-compaction-input\"});return}let remoteTimeoutMs=dependencies.remoteTimeoutMs??openAiRemoteCompactionTimeoutMs(requestModel,request2.tokensBefore),remoteDeadline=createRemoteCompactionDeadline(remoteTimeoutMs),timedOut=(waitedMs,next)=>({waitedMs,tokens:request2.tokensBefore,next:remoteDeadline.remainingMs()>0?next:\"local-summary\"}),remoteBudgetExhausted=transport=>remoteDeadline.remainingMs()>0?!1:(emit?.({version:1,action:\"remote_fallback\",route:\"builtin.compaction.openai_remote\",requestId:event.requestId,modelId:requestModel.id,reason:REMOTE_COMPACTION_BUDGET_EXHAUSTED_REASON,transport}),!0),transformedHeaders=providerRequest?await providerRequest.transformHeaders(auth.headers??{}):auth.headers,requestHeaders2=createOpenAiRemoteCompactionHeaders(requestModel,{...auth,headers:transformedHeaders},request2.body.prompt_cache_key);if(!requestHeaders2){emit?.({version:1,action:\"remote_fallback\",route:\"builtin.compaction.openai_remote\",requestId:event.requestId,modelId:model.id,reason:\"missing-openai-auth\"});return}let origin=openAiRemoteCompactionOrigin(requestModel,requestHeaders2);if(!origin){emit?.({version:1,action:\"remote_fallback\",route:\"builtin.compaction.openai_remote\",requestId:event.requestId,modelId:requestModel.id,reason:MISSING_REMOTE_REPLAY_ORIGIN_REASON});return}if(supportsOpenAiResponsesRemoteCompactionV2(requestModel)){let result3=await attemptOpenAiResponsesV2Compaction({auth:{apiKey:auth.apiKey,extraBody:auth.extraBody},emit,event,headers:requestModel.api===\"openai-codex-responses\"?{...transformedHeaders}:Object.fromEntries(requestHeaders2.entries()),model:requestModel,origin,providerRequest,request:request2,requestId:event.requestId,sessionId:ctx.sessionManager.getSessionId(),stream:resolveRemoteStreamRunner(ctx,dependencies),systemPrompt:ctx.getSystemPrompt(),timeoutMs:remoteDeadline.nextAttemptMs(),describeTimeout:waitedMs=>timedOut(waitedMs,requestModel.api===\"openai-codex-responses\"?\"local-summary\":supportsOpenAiResponsesWebSocket(requestModel)?\"websocket\":\"compact-endpoint\")});if(result3||requestModel.api===\"openai-codex-responses\")return result3}if(supportsOpenAiResponsesWebSocket(requestModel)&&!remoteBudgetExhausted(\"websocket\")){let websocketHeaders=Object.fromEntries(requestHeaders2.entries());emit?.({version:1,action:\"remote_started\",route:\"builtin.compaction.openai_remote\",requestId:event.requestId,modelId:requestModel.id,inputItemCount:request2.inputItemCount,transport:\"websocket\"});try{let result3=await runWithRemoteTimeout({signal:event.signal,timeoutMs:remoteDeadline.nextAttemptMs(),onTimeout:waitedMs=>emit?.({version:1,action:\"remote_fallback\",route:\"builtin.compaction.openai_remote\",requestId:event.requestId,modelId:requestModel.id,reason:REMOTE_COMPACTION_TIMEOUT_REASON,transport:\"websocket\",timeout:timedOut(waitedMs,\"compact-endpoint\")}),run:signal=>runOpenAiResponsesStreamCompaction({model:requestModel,auth:{apiKey:auth.apiKey,extraBody:auth.extraBody},firstKeptEntryId:event.preparation.firstKeptEntryId,now:dependencies.now??Date.now,request:request2,signal,streamRunner:resolveRemoteStreamRunner(ctx,dependencies),systemPrompt:ctx.getSystemPrompt(),headers:websocketHeaders,providerRequest,origin})});if(result3)return emit?.({version:1,action:\"remote_completed\",route:\"builtin.compaction.openai_remote\",requestId:event.requestId,modelId:requestModel.id,responseId:result3.details.responseId,retainedInputItemCount:result3.details.retainedInputItemCount,transport:\"websocket\"}),result3;emit?.({version:1,action:\"remote_fallback\",route:\"builtin.compaction.openai_remote\",requestId:event.requestId,modelId:requestModel.id,reason:\"websocket-compaction-no-result\",transport:\"websocket\"})}catch(error2){if(event.signal.aborted)throw error2;emit?.({version:1,action:\"remote_fallback\",route:\"builtin.compaction.openai_remote\",requestId:event.requestId,modelId:requestModel.id,reason:error2 instanceof Error?error2.message:String(error2),transport:\"websocket\"})}}let transformedPayload=providerRequest?await providerRequest.transformPayload(request2.body):request2.body;if(!isOpenAiCompactBody(transformedPayload)){emit?.({version:1,action:\"remote_fallback\",route:\"builtin.compaction.openai_remote\",requestId:event.requestId,modelId:requestModel.id,reason:INVALID_COMPACT_REQUEST_PAYLOAD_REASON,transport:\"compact-endpoint\"});return}let transformedRequest={...request2,body:transformedPayload};if(!remoteBudgetExhausted(\"compact-endpoint\"))return runWithRemoteTimeout({signal:event.signal,timeoutMs:remoteDeadline.nextAttemptMs(),onTimeout:waitedMs=>emit?.({version:1,action:\"remote_fallback\",route:\"builtin.compaction.openai_remote\",requestId:event.requestId,modelId:requestModel.id,reason:REMOTE_COMPACTION_TIMEOUT_REASON,transport:\"compact-endpoint\",timeout:timedOut(waitedMs,\"local-summary\")}),run:signal=>runOpenAiCompactEndpointCompaction({fetchImpl:dependencies.fetch??fetch,headers:requestHeaders2,model:requestModel,request:transformedRequest,requestId:event.requestId,signal,firstKeptEntryId:event.preparation.firstKeptEntryId,now:dependencies.now??Date.now,emit,origin})})}",
                    "after": "async function runOpenAiRemoteCompaction(ctx,event,emit,dependencies={}){return restoredRunOpenAiRemoteCompaction(ctx,event,emit,dependencies)}"
                },
                {
                    "before": "\"stopReason\"in message}function summarizationStream(context,model,requestContext,options){let runtime=context.modelRegistry?.modelRuntime;return runtime?runtime.stream(model,requestContext,options):stream(model,requestContext,options)}async function generateSummaryMessage(options){let requestC",
                    "after": "\"stopReason\"in message}function summarizationStream(context, model, requestContext, options) {\n    const runtime = context.modelRegistry?.modelRuntime;\n    return runtime\n        ? streamInternalModel(runtime, model, requestContext, {\n            ...options,\n            purpose: \"speculative compaction\",\n            affinitySessionId: context.sessionManager?.getSessionId(),\n        }, {\n            agentDir: context.agentDir,\n            settings: context.sessionSettings,\n            streamFn: (streamModel, streamContext, streamOptions) => runtime.stream(streamModel, streamContext, streamOptions),\n        })\n        : stream(model, requestContext, options);\n}async function generateSummaryMessage(options){let requestC"
                },
                {
                    "before": "on createSpeculativeCompactionSnapshot(context,options){let model=context.model;if(!model)return;let expectedRevision=context.getMessageRev",
                    "after": "on createSpeculativeCompactionSnapshot(context,options){let override=context.getCompactionSettings?.().model,slash=override?.indexOf(\"/\")??-1,model=slash>0?context.modelRegistry?.modelRuntime?.getModel(override.slice(0,slash),override.slice(slash+1))??context.model:context.model;if(!model)return;let expectedRevision=context.getMessageRev"
                },
                {
                    "before": "async function runExtensionCompaction(context,snapshot,signal,onProgress){if(signal?.aborted)return;let auth=await context.modelRegistry?.getApiKeyAndHeaders(snapshot.model);if(signal?.aborted)return;if(!auth?.ok||!(auth.apiKey||hasCredentialHeaders(auth.headers)||auth.ambient)){",
                    "after": "async function runExtensionCompaction(context,snapshot,signal,onProgress){if(signal?.aborted)return;let restoredRuntime=context.modelRegistry?.modelRuntime,auth=restoredRuntime?{ok:true}:await context.modelRegistry?.getApiKeyAndHeaders(snapshot.model);if(signal?.aborted)return;if(!restoredRuntime&&(!auth?.ok||!(auth.apiKey||hasCredentialHeaders(auth.headers)||auth.ambient))){"
                },
                {
                    "before": ")}s left)`}}capturePendingMetadata(event.requestId,ctx);let model=ctx.model;if(!model)return;let remoteCompaction;try{remoteCompaction=await runOpenAiRemoteCompaction(ctx,event,data=>{reportRemoteCompactionTimeout(ctx,event.reason,event.signal,data),pi.events.emit(SENPI_COMPACTION_EVENT,data)},remoteCompactionDependencies)}catch(error2){if(!event.signal.aborted)throw error2;getLogg",
                    "after": ")}s left)`}}capturePendingMetadata(event.requestId,ctx);let override=ctx.getCompactionSettings?.().model,slash=override?.indexOf(\"/\")??-1,model=slash>0?ctx.modelRegistry?.modelRuntime?.getModel(override.slice(0,slash),override.slice(slash+1))??ctx.model:ctx.model;if(!model)return;let remoteCompaction;try{remoteCompaction=model===ctx.model?await runOpenAiRemoteCompaction(ctx,event,data=>{reportRemoteCompactionTimeout(ctx,event.reason,event.signal,data),pi.events.emit(SENPI_COMPACTION_EVENT,data)},remoteCompactionDependencies):undefined}catch(error2){if(!event.signal.aborted)throw error2;getLogg"
                },
                {
                    "before": "remoteCompaction};let inheritedWarmFailure;if(claimedWarmJob){let unlinkAbort=linkAbortSignal(event.signal,claimedWarmJo",
                    "after": "remoteCompaction};let inheritedWarmFailure;if(claimedWarmJob&&claimedWarmJob.snapshot.model.provider===model.provider&&claimedWarmJob.snapshot.model.id===model.id){let unlinkAbort=linkAbortSignal(event.signal,claimedWarmJo"
                },
                {
                    "before": "function btwExtension(pi){let active;function dismiss(ctx,options){let current=active;current&&(active=void 0,options.abort&&current.controller.abort(),current.unsubscribeEscape?.(),current.panel&&ctx.ui.setWidget(WIDGET_KEY2,void 0))}pi.on(\"session_before_switch\",(_event,ctx)=>{dismiss(ctx,{abort:!0})}),pi.on(\"session_before_fork\",(_event,ctx)=>{dismiss(ctx,{abort:!0})}),pi.on(\"session_shutdown\",(_event,ctx)=>{dismiss(ctx,{abort:!0})}),pi.on(\"input\",(_event,ctx)=>{active?.settled&&dismiss(ctx,{abort:!1})}),pi.registerCommand(\"btw\",{description:\"Ask a side question in parallel without touching the main session\",argumentHint:\"<question>\",requiresArguments:!1,handler:async(args,ctx)=>{let question=args.trim();if(!question){if(active){dismiss(ctx,{abort:!0});return}ctx.ui.notify(\"Usage: /btw <question>\",\"warning\");return}let model=ctx.model;if(!model){ctx.ui.notify(\"No active model available for /btw.\",\"error\");return}let snapshot=buildSessionContext(ctx.sessionManager.getEntries(),ctx.sessionManager.getLeafId()),history=convertToLlm(snapshot.messages),systemPrompt=ctx.getSystemPrompt(),thinkingLevel=pi.getThinkingLevel(),sessionId=ctx.sessionManager.getSessionId();dismiss(ctx,{abort:!0});let controller=new AbortController,entry={controller,panel:void 0,unsubscribeEscape:void 0,settled:!1};active=entry,ctx.mode===\"tui\"&&ctx.hasUI&&(ctx.ui.setWidget(WIDGET_KEY2,(tui,theme2)=>{let panel=new BtwPanel(question,tui,theme2);return entry.panel=panel,panel.component}),entry.unsubscribeEscape=ctx.ui.onTerminalInput(data=>{active!==entry||isKeyRelease(data)||!matchesKey(data,\"escape\")||dismiss(ctx,{abort:!0})}));let auth=await ctx.modelRegistry.getApiKeyAndHeaders(model);if(!auth.ok){if(active!==entry)return;dismiss(ctx,{abort:!1}),ctx.ui.notify(`/btw: ${auth.error}`,\"error\");return}try{let context=buildSideQueryContext({systemPrompt,history,question,promptContextWindow:getSideQueryPromptContextWindow(model)}),{replyText}=await runSideQuery({model:auth.baseUrl?{...model,baseUrl:auth.baseUrl}:model,auth:{apiKey:auth.apiKey,headers:auth.headers,extraBody:auth.extraBody},sessionId,thinkingLevel:thinkingLevel===\"off\"?void 0:thinkingLevel,streamFn:(streamModel,streamContext,options)=>ctx.modelRegistry.modelRuntime.streamSimple(streamModel,streamContext,options)},context,{signal:controller.signal,onTextDelta:delta=>{active===entry&&entry.panel?.appendText(delta)}});if(active!==entry)return;entry.settled=!0,entry.panel?entry.panel.markDone():ctx.ui.notify(replyText,\"info\")}catch(error2){if(active!==entry)return;entry.settled=!0;let message=error2 instanceof Error?error2.message:String(error2);if(controller.signal.aborted){entry.panel?.markAborted();return}entry.panel?entry.panel.markError(message):ctx.ui.notify(`/btw failed: ${message}`,\"error\")}}})}",
                    "after": "function btwExtension(pi){return restoredBtwExtension(pi)}"
                },
                {
                    "before": "c function runLookAt(args,signal,ctx,store,dependencies={}){throwIfAborted(signal);let inputs=await loadLookAtInputs(ctx,inputPaths(args),inputData(args)),resolved=resolveVisionModel(loadLookAtChain(ctx,store),ctx.modelRegistry.getAvailable());if(!resolved)throw new Error(\"No image-capable model is available. Configure a vision-capable provider and try look_at again.\");let auth=await ctx.modelRegistry.getApiKeyAndHeaders(resolved.model);if(!auth.ok)throw new Error(`look_at cannot use ${resolved.model.provider}/${resolved.model.id}: ${auth.error}. Configure credentials with /login ${resolved.model.provider} and try again.`);throwIfAborted(signal);let request2=createRequestSignal(signal);try{let userMessage2={role:\"user\",content:[...inputs.map(toImageBlock),{type:\"text\",text:buildLookAtUserMessage(args.goal,inputs.map(input=>input.label))}],timestamp:Date.now()},streamRunner=dependencies.streamRunner??((model,context,options)=>ctx.modelRegistry.modelRuntime.streamSimple(model,context,options)),reasoning=toStreamReasoning(resolved.thinkingLevel),response=await streamRunner(resolved.model,{systemPrompt:LOOK_AT_SYSTEM_PROMPT,messages:[userMessage2]},{...reasoning===void 0?{}:{reasoning},maxTokens:4096,signal:request2.signal}).result();return{model:`${resolved.model.provider}/${resolved.model.id}`,sources:inputs.map(input=>input.label),mimeTypes:inputs.map(input=>input.mimeType),text:responseText(response,request2.signal)}}catch(error2){throw request2.signal.aborted?new Error(\"look_at analysis was aborted.\"):error2}finally{request2.dispose()}}function inputPaths(args){return args.file_paths??(args.file_p",
                    "after": "c function runLookAt(args,signal,ctx,store,dependencies={}){return restoredRunLookAt(args,signal,ctx,store,dependencies)}function inputPaths(args){return args.file_paths??(args.file_p"
                },
                {
                    "before": "console.error(`Model fallback reverted: ${event.from} -> ${event.to}${cause}`)}mode===\"json\"&&writeRawStdout(`${JSON.stringify(toJsonEvent",
                    "after": "console.error(`Model fallback reverted: ${event.from} -> ${event.to}${cause}`)}else if(event.type===\"account_failover\"){const notice=formatAccountSwitchNotice(event);console.error(notice.why?`${notice.title} — ${notice.why}`:notice.title)}else if(event.type===\"internal_model_fallback\")console.error(`Model fallback (${event.source}): ${event.from} -> ${event.to} (${event.reason})`);mode===\"json\"&&writeRawStdout(`${JSON.stringify(toJsonEvent"
                },
                {
                    "before": ">{this._emit({type:\"settings_source_selected\",...source2})}),(config.resourceLoader.getExtensions().runtime.flagValues.get",
                    "after": ">{this._emit({type:\"settings_source_selected\",...source2})}),this._unsubscribeAccountSwitch=subscribeAccountSwitch(event=>{if(event.sessionId===this.sessionId)this._emit(event)}),(config.resourceLoader.getExtensions().runtime.flagValues.get"
                },
                {
                    "before": "if(this.agent.streamFunction===streamSimple)return{...await this._getRequiredRequestAuth(model,signal),thinkingLevel};",
                    "after": ""
                },
                {
                    "before": "ppended(entry.id)}_emit(event){this._logSessionEvent(event);for(let l of[...this._eventListeners])l(event)}async _emitSessionCompactFailed(event){this._extensi",
                    "after": "ppended(entry.id)}_emit(event){this._logSessionEvent(event);if(event.type===\"account_failover\"){emitAccountSwitch(event,this._eventListeners);return;}for(let l of[...this._eventListeners])l(event)}async _emitSessionCompactFailed(event){this._extensi"
                },
                {
                    "before": ".(),this._unsubscribeSettingsSource=void 0,this._unregisterMemoryReport(),this._unsubscribeWakeSources?.(),this._unsubscribeWakeSources=void 0,this._ev",
                    "after": ".(),this._unsubscribeSettingsSource=void 0,this._unsubscribeAccountSwitch?.(),this._unsubscribeAccountSwitch=void 0,this._unregisterMemoryReport(),this._unsubscribeWakeSources?.(),this._unsubscribeWakeSources=void 0,this._ev"
                },
                {
                    "before": "is._generateSessionTitle(firstPrompt,model,abortController)}async _generateSessionTitle(firstPrompt,model,abortController){try{let auth=await ",
                    "after": "is._generateSessionTitle(firstPrompt,model,abortController)}_streamInternalModel(model, context, options = {}, purpose) {\n        return streamInternalModel(this._modelRuntime, model, context, { ...options, purpose, affinitySessionId: this.sessionId }, {\n            settings: this.settingsManager,\n            cooldowns: this._selectorCooldowns,\n            streamFn: this.agent.streamFunction === streamSimple ? (model,context,options)=>this._modelRuntime.streamSimple(model,context,options) : this.agent.streamFunction,\n            notify: (event) => this._emit(event),\n            agentDir: this._agentDir,\n        });\n    }\nasync _generateSessionTitle(firstPrompt,model,abortController){try{let auth=await "
                },
                {
                    "before": ".getRetrySettings()),signal:abortController.signal,streamFn:this.agent.streamFunction});if(abortController.signal.aborted)return;title&&!this.ses",
                    "after": ".getRetrySettings()),signal:abortController.signal,streamFn:(model,context,options)=>this._streamInternalModel(model,context,options,\"title\")});if(abortController.signal.aborted)return;title&&!this.ses"
                },
                {
                    "before": "thinkingLevel,this.agent.streamFunction,env,this.agent.transformContext",
                    "after": "thinkingLevel,(model,context,options)=>this._streamInternalModel(model,context,options,\"compaction\"),env,this.agent.transformContext"
                },
                {
                    "before": "BeforeExecution();try{await this._modelRuntime.getAuth(this.model,{signal:autoCompactionController.signal})}catch(error2){if(isSuperseded())return!1;if(autoCompactionController.signal.aborted)return endBeforeExecution();if(this._emit({type:\"compaction_start\",reason,requestId}),isSuperseded())return!1;throw new CompactionExecutionError(error2,!0,!1)}",
                    "after": "BeforeExecution();try{await this._modelRuntime.getAuth(this._resolveCompactionModel(this.model),{signal:autoCompactionController.signal})}catch(error2){if(isSuperseded())return!1;if(autoCompactionController.signal.aborted)return endBeforeExecution();}"
                },
                {
                    "before": ",reserveTokens:branchSummarySettings.reserveTokens,streamFn:this.agent.streamFunction,retry:this.settingsManager.getRetrySettings(),callbacks:this.",
                    "after": ",reserveTokens:branchSummarySettings.reserveTokens,streamFn:(model,context,options)=>this._streamInternalModel(model,context,options,\"branch summary\"),retry:this.settingsManager.getRetrySettings(),callbacks:this."
                },
                {
                    "before": "in configured \\u2014 set one with /fallback.\"});break;case\"auto_retry_start\":{isRetryableProviderError(event.errorMessage)&&this.get",
                    "after": "in configured \\u2014 set one with /fallback.\"});break;case\"account_failover\":{const notice=formatAccountSwitchNotice(event);this.showNoticeBox({title:notice.title,tone:\"warning\",why:notice.why});break}case\"internal_model_fallback\":this.showNoticeBox({title:`\\u21c6 Model fallback \\u00b7 ${event.source} \\u00b7 ${event.from} \\u2192 ${event.to}`,tone:\"warning\",why:`Internal ${event.source} request switched models (${event.reason}); the active session model is unchanged.`});break;case\"auto_retry_start\":{isRetryableProviderError(event.errorMessage)&&this.get"
                },
                {
                    "before": "function anthropicSubscriptionExtension(pi){registerAnthropicSubscriptionExtension(pi)}",
                    "after": "import claudeAuditBuiltin from \"../../core/extensions/builtin/anthropic-subscription/index.js\";function anthropicSubscriptionExtension(pi){claudeAuditBuiltin(pi)}"
                },
                {
                    "before": "setSettingsManager(settingsManager){",
                    "after": "bindSessionRetrySettings(sessionId, settings) {\n        if (settings === undefined) {\n            this.sessionRetrySettings?.delete(sessionId);\n            return;\n        }\n        this.sessionRetrySettings ??= new Map();\n        this.sessionRetrySettings.set(sessionId, settings);\n    }\n    getSessionRetrySettings(sessionId) {\n        return this.sessionRetrySettings?.get(sessionId)?.getRetryPolicySnapshot();\n    }\n    setSettingsManager(settingsManager){"
                },
                {
                    "before": "            selectionState: this.credentialSelectionState,",
                    "after": "            recoveryPolicy: (this.sessionRetrySettings?.get(options?.affinitySessionId ?? options?.sessionId) ?? this.settingsManager)?.getRetryFallbackSettings().recoveryPolicy,\n            selectionState: this.credentialSelectionState,"
                },
                {
                    "before": "import { createRequire as __piCreateRequire } from \"node:module\"; const require = __piCreateRequire(import.meta.url); { const __piWorkerThreads = require(\"node:worker_threads\"); if (typeof __piWorkerThreads.markAsUncloneable !== \"function\") { __piWorkerThreads.markAsUncloneable = () => {}; } }\n",
                    "after": "import { credentialPoolRecoveryCount, isServerSideFailure } from \"../../core/credential-pool/classify.js\";\nimport { createRequire as __piCreateRequire } from \"node:module\"; const require = __piCreateRequire(import.meta.url); { const __piWorkerThreads = require(\"node:worker_threads\"); if (typeof __piWorkerThreads.markAsUncloneable !== \"function\") { __piWorkerThreads.markAsUncloneable = () => {}; } }\n"
                },
                {
                    "before": "import { streamInternalModel } from \"../../core/internal-model-request.js\";",
                    "after": "import { streamInternalModel, clearInternalModelRecovery } from \"../../core/internal-model-request.js\";"
                },
                {
                    "before": "this._retryFallback.resetTurn();",
                    "after": "this._retryFallback.resetTurn();this._credentialRecoveryBudget=void 0;"
                },
                {
                    "before": "_isRetryableError(message){",
                    "after": "_isRetryableError(message){if(this.settingsManager.getRetryFallbackSettings().recoveryPolicy?.pauseOnServerError&&isServerSideFailure(message))return!1;if(credentialPoolRecoveryCount(message)>0&&(this._credentialRecoveryBudget??1)>0)return!0;"
                },
                {
                    "before": "_isHardErrorFallbackEligible(message){",
                    "after": "_isHardErrorFallbackEligible(message){if(this.settingsManager.getRetryFallbackSettings().recoveryPolicy?.pauseOnServerError&&isServerSideFailure(message))return!1;"
                },
                {
                    "before": "_emitServerFallbackAborted(message){",
                    "after": "_emitServerFallbackAborted(message){if(this.settingsManager.getRetryFallbackSettings().recoveryPolicy?.pauseOnServerError&&isServerSideFailure(message)&&!message.errorMessage?.startsWith(\"senpi:no-turn-retry:\"))message.errorMessage=\"senpi:no-turn-retry: Paused on provider server error: \"+(message.errorMessage??\"Unknown provider failure\");"
                },
                {
                    "before": "this._modelRuntime=modelRuntime,",
                    "after": "this._modelRuntime=modelRuntime,this._modelRuntime.bindSessionRetrySettings(this.sessionId,this.settingsManager),"
                },
                {
                    "before": "dispose(){for(let dispose of this._toolContextDisposers)",
                    "after": "dispose(){this._modelRuntime.bindSessionRetrySettings(this.sessionId,void 0);clearInternalModelRecovery(this._modelRuntime,this.sessionId);for(let dispose of this._toolContextDisposers)"
                },
                {
                    "before": "this._retryFallback.clearForManualModelChange(model)",
                    "after": "(clearInternalModelRecovery(this._modelRuntime,this.sessionId),this._retryFallback.clearForManualModelChange(model))"
                },
                {
                    "before": "this._retryFallback.clearForManualModelChange(next.model)",
                    "after": "(clearInternalModelRecovery(this._modelRuntime,this.sessionId),this._retryFallback.clearForManualModelChange(next.model))"
                },
                {
                    "before": "retryableError=this._isRetryableError(lastAssistant)",
                    "after": "retryableError=credentialPoolRecoveryCount(lastAssistant)>0&&(this._credentialRecoveryBudget??1)>0||this._isRetryableError(lastAssistant)"
                },
                {
                    "before": "if(this._retryAttempt+1>turnMaxRetries)return this._retryFallback.canTryFallback();",
                    "after": "if(credentialPoolRecoveryCount(lastAssistant)>0&&(this._credentialRecoveryBudget??1)>0)return!0;if(this._retryAttempt+1>turnMaxRetries)return this._retryFallback.canTryFallback();"
                },
                {
                    "before": "if(sameModelRemint){",
                    "after": "let remainingAccounts=credentialPoolRecoveryCount(message);if(remainingAccounts>0&&(this._credentialRecoveryBudget??remainingAccounts)>0){this._credentialRecoveryBudget=(this._credentialRecoveryBudget??remainingAccounts)-1;this._retryAttempt=1;sameModelNativeRecovery=!0;is429TierRouted=!0}else if(sameModelRemint){"
                },
                {
                    "before": "isRefusal||hardErrorFallback?void 0:this._getProviderRetryDelayMs(",
                    "after": "isRefusal||hardErrorFallback||sameModelNativeRecovery?void 0:this._getProviderRetryDelayMs("
                },
                {
                    "before": "            settings: this.settingsManager,",
                    "after": "            authOrigin: \"snapshot\",\n            settings: this.settingsManager,"
                },
                {
                    "before": "            settings: context.sessionSettings,",
                    "after": "            authOrigin: \"snapshot\",\n            settings: context.sessionSettings,"
                },
                {
                    "before": "sources.modelRuntime.prepareSimpleRequest(model,options)",
                    "after": "sources.modelRuntime.prepareSimpleRequest(model,{...options,signal})"
                },
                {
                    "before": "async requestWithCredentialRotation(model, options, runAttempt) {",
                    "after": "async requestWithCredentialRotation(model, options, runAttempt, rotationOptions = {}) {"
                },
                {
                    "before": "        return rotation.requestWithCredentialRotation({\n            sources,",
                    "after": "        return rotation.requestWithCredentialRotation({\n            recordSuccess: rotationOptions.recordSuccess,\n            sources,"
                },
                {
                    "before": "async prepareSimpleRequest(model,options){let prepared=await this.prepareRequest(model,options);return{model:prepared.model,options:withPayloadRequestMetadata(prepared.options,prepared.model)}}",
                    "after": "async prepareSimpleRequest(model,options){return this.requestWithCredentialRotation(model,options,async prepared=>({model:prepared.model,options:withPayloadRequestMetadata(prepared.options,prepared.model)}),{recordSuccess:false})}"
                },
                {
                    "before": "            providerId: model.provider,\n            modelId: model.id,\n",
                    "after": "            providerId: model.provider,\n            modelId: model.id,\n            model,\n"
                },
                {
                    "before": "previousUi instanceof TuiMainScreen&&(this.mainScreenRenderState=previousUi.captureRenderState()),this.pauseQuestionMouseCapture(),previousUi.stop({preserveScreen:!0}),previousUi.setFocus(null),previousUi.detachAll(),isViewportTUI(previousUi)&&previousUi.setLayoutRoot(void 0);let nextUi=createInteractiveTui({tuiMode:mode,showHardwareCursor,logDirectory:getAgentDir(),terminal:terminal2,onRightClickPaste:this.onRightClickPaste,fullscreenCopyOnSelect:this.runtimeHost?.session?.settingsManager?.getFullscreenCopyOnSelect?.()??!0,fullscreenWheelScrollLines:this.runtimeHost?.session?.settingsManager?.getFullscreenWheelScrollLines?.()??\"auto\",mouse:this.terminalMouseMode!==\"off\"})",
                    "after": "previousUi instanceof TuiMainScreen&&(this.mainScreenRenderState=previousUi.captureRenderState());let nextUi=createInteractiveTui({tuiMode:mode,showHardwareCursor,logDirectory:getAgentDir(),terminal:terminal2,onRightClickPaste:this.onRightClickPaste,fullscreenCopyOnSelect:this.runtimeHost?.session?.settingsManager?.getFullscreenCopyOnSelect?.()??!0,fullscreenWheelScrollLines:this.runtimeHost?.session?.settingsManager?.getFullscreenWheelScrollLines?.()??\"auto\",mouse:this.terminalMouseMode!==\"off\"});this.pauseQuestionMouseCapture(),previousUi.transferMouseCaptureTo(nextUi),previousUi.stop({preserveScreen:!0}),previousUi.setFocus(null),previousUi.detachAll(),isViewportTUI(previousUi)&&previousUi.setLayoutRoot(void 0)"
                },
                {
                    "before": "renderWidgetContainer(container,widgets,spacerWhenEmpty,leadingSpacer){if(container.clear(),widgets.size===0){spacerWhenEmpty&&container.addChild(new Spacer(1));return}leadingSpacer&&container.addChild(new Spacer(1));for(let component of widgets.values())container.addChild(component)}",
                    "after": "renderWidgetContainer(container,widgets,spacerWhenEmpty,leadingSpacer){if(container.detachAll(),widgets.size===0){spacerWhenEmpty&&container.addChild(new Spacer(1));return}leadingSpacer&&container.addChild(new Spacer(1));for(let component of widgets.values())container.addChild(component)}"
                },
                {
                    "before": "import { credentialPoolRecoveryCount, isServerSideFailure } from \"../../core/credential-pool/classify.js\";\n",
                    "after": "import { providerRecoveryRevision, releaseOnProviderRecovery } from \"../../core/retry-fallback/provider-recovery.js\";\nimport { credentialPoolRecoveryCount, isServerSideFailure } from \"../../core/credential-pool/classify.js\";\n"
                },
                {
                    "before": "let state=this.state,current=this.deps.getCurrentSelector();if(!state||state.pinned||!current)return!1;",
                    "after": "let state=this.state,current=this.deps.getCurrentSelector();if(!state||!current||(await releaseOnProviderRecovery(this,state),state.pinned))return!1;"
                },
                {
                    "before": "let from=formatSelector(current.model),to=formatSelector(candidate.model),prior=this.state;this.state={chainKey:candidate.chainKey,",
                    "after": "let from=formatSelector(current.model),to=formatSelector(candidate.model),prior=this.state,originalRevision=prior?prior.originalRevision:await this.deps.recoveryRevision?.(current.model.provider);this.state={originalRevision,chainKey:candidate.chainKey,"
                },
                {
                    "before": "isAuthAvailable:provider=>this._modelRuntime.hasConfiguredAuth(provider)}),this._probeBackScheduler=",
                    "after": "isAuthAvailable:provider=>this._modelRuntime.hasConfiguredAuth(provider),recoveryRevision:provider=>providerRecoveryRevision(this._modelRuntime,provider)}),this._probeBackScheduler="
                }
            ]
        },
        {
            "path": "dist/bundle/chunks/session-worker.js",
            "beforeSha256": "89fecaa6eef6c37a8d45089368ef3c9abdd8344d449b647bdb2bd9f6239ab0e8",
            "afterSha256": "dd51faa12c6fe3d1e339dd86df42f546d51905d1e3f64cca5c02ee1815754008",
            "edits": [
                {
                    "before": "ion\") { __piWorkerThreads.markAsUncloneable = () => {}; } }\nvar __create=Object.create;var __defProp=Object.defineProper",
                    "after": "ion\") { __piWorkerThreads.markAsUncloneable = () => {}; } }\nimport { emitAccountSwitch, subscribeAccountSwitch, formatAccountSwitchNotice } from \"../../core/credential-pool/account-notices.js\";\nimport { streamInternalModel } from \"../../core/internal-model-request.js\";\nimport restoredBtwExtension from \"../../core/extensions/builtin/btw/index.js\";\nimport { runLookAt as restoredRunLookAt } from \"../../core/extensions/builtin/look-at/runner.js\";\nimport { runOpenAiRemoteCompaction as restoredRunOpenAiRemoteCompaction } from \"../../core/extensions/builtin/compaction/openai-remote.js\";\nimport { listSlots as restoredListCredentialSlots } from \"@earendil-works/pi-ai/auth/pool/slots\";\nimport { extractChatGptSubscriptionAccountId as restoredExtractChatGptSubscriptionAccountId } from \"@earendil-works/pi-ai\";\n\nvar __create=Object.create;var __defProp=Object.defineProper"
                },
                {
                    "before": "T_TEXT=/rate[ _-]?limit|too many requests|resource_exhausted/i,BILLING_TEXT=/billing|credits?[ _-]?(?:required|exhausted",
                    "after": "T_TEXT=/rate[ _-]?limit|too many requests|resource_exhausted|(?:chatgpt )?usage[ _-]?limit/i,BILLING_TEXT=/billing|credits?[ _-]?(?:required|exhausted"
                },
                {
                    "before": "2}return merged}function withPayloadRequestMetadata(options,model){if(!options.onPayload)return options;let onPayload=options.onPayload;return{...options,onPayload:async(payload,providerModel)=>await onPayload(payload,providerModel,{model,headers:options.headers??{}})}}var CredentialSynchronizationError,ModelRuntime,init_model_",
                    "after": "2}return merged}function withPayloadRequestMetadata(options, model) {\n    if (!options.onPayload)\n        return options;\n    const onPayload = options.onPayload;\n    const headers = { ...options.headers };\n    if (model.api === \"openai-codex-responses\" && options.apiKey) {\n        for (const name of Object.keys(headers)) {\n            if ([\"authorization\", \"chatgpt-account-id\"].includes(name.toLowerCase()))\n                delete headers[name];\n        }\n        headers.authorization = `Bearer ${options.apiKey}`;\n        const accountId = restoredExtractChatGptSubscriptionAccountId(options.apiKey);\n        if (accountId)\n            headers[\"chatgpt-account-id\"] = accountId;\n    }\n    return {\n        ...options,\n        onPayload: async (payload, providerModel) => await onPayload(payload, providerModel, {\n            model,\n            headers,\n        }),\n    };\n}var CredentialSynchronizationError,ModelRuntime,init_model_"
                },
                {
                    "before": "eq=new Map,this.credentialOperations=new Map,this.credentials=credentials,this.poolStatePath=poolStatePath,this.config=co",
                    "after": "eq=new Map,this.credentialOperations=new Map,this.credentialSelectionState=new Map,this.credentials=credentials,this.poolStatePath=poolStatePath,this.config=co"
                },
                {
                    "before": "uth.apiKey,headers,extraBody,env:env3}}}loadCredentialPool(){return this.credentialPoolModules??=(async()=>{let[rotation,stateStore]=await Promise.all([Promise.resolve().then(()=>(init_rotation_stream(),rotation_stream_exports)),Promise.resolve().then(()=>(init_state_store(),state_store_exports))]);return{rotation,repository:new stateStore.CredentialSlotRepository(this.poolStatePath)}})(),this.credentialPoolModules}couldRotateCredentials(model,options){if(options?.apiKey!==",
                    "after": "uth.apiKey,headers,extraBody,env:env3}}}loadCredentialPool() {\n        this.credentialPoolModules ??= (async () => {\n            const [rotation, stateStore, quota] = await Promise.all([\n                import(\"../../core/credential-pool/rotation-stream.js\"),\n                import(\"../../core/credential-pool/state-store.js\"),\n                import(\"../../core/credential-pool/codex-quota.js\"),\n            ]);\n            return {\n                rotation,\n                quota,\n                repository: new stateStore.CredentialSlotRepository(this.poolStatePath),\n            };\n        })();\n        return this.credentialPoolModules;\n    }couldRotateCredentials(model,options){if(options?.apiKey!=="
                },
                {
                    "before": "provider,env3).length+Object.keys(policySlots??{}).length>1}async credentialRotationSources(model,options){let env3=name2=>options?.env?.[name2]??process.env[name2],credential=await this.credentials.read(model.provider,{signal:options?.signal}),policy=this.config.getProvider(model.provider)?.credentials;if(!mightHoldCredentialPool(model.provider,credential,env3,policy?.slots))return;let pool=await this.loadCredentialPool(),sources={providerId:model.provider,credential,env:env3,repository:pool.repository,policy};return(await pool.rotation.listRotationSlots(sources,{acquireLeases:!1})).length>1?sources:void 0}stream(model,context,options){let transcript=normalizeContext(context);return lazyStream(model,async",
                    "after": "provider,env3).length+Object.keys(policySlots??{}).length>1}\nasync refreshRotationSlot(sources, slot) {\n        if (slot.lane !== \"stored\")\n            return;\n        sources.credential = await this.credentials.read(sources.providerId, { signal: sources.signal });\n        const current = restoredListCredentialSlots(sources.credential).find((entry) => entry.name === slot.name);\n        if (current)\n            slot.storedRevision = await sources.repository.storedCredentialRevision(sources.providerId, slot.name, {\n                key: current.key, access: current.access, refresh: current.refresh,\n            });\n    }\nasync prepareRotationRequest(model, options, slot, sources) {\n        const prepared = await this.prepareRequest(model, options,\n            slot.lane === \"env\" ? { apiKey: slot.envKey } : { slotName: slot.name });\n        await this.refreshRotationSlot(sources, slot);\n        return prepared;\n    }\nasync requestWithCredentialRotation(model, options, runAttempt) {\n        const sources = this.couldRotateCredentials(model, options)\n            ? await this.credentialRotationSources(model, options) : undefined;\n        if (!sources)\n            return runAttempt(await this.prepareRequest(model, options));\n        const { rotation } = await this.loadCredentialPool();\n        return rotation.requestWithCredentialRotation({\n            sources,\n            affinityKey: options?.affinityKey ?? options?.affinitySessionId ?? options?.sessionId,\n            runAttempt: async (slot) => runAttempt(await this.prepareRotationRequest(model, options, slot, sources)),\n        });\n    }async credentialRotationSources(model, options) {\n        const env = (name) => options?.env?.[name] ?? process.env[name];\n        const credential = await this.credentials.read(model.provider, {\n            signal: options?.signal,\n        });\n        const policy = this.config.getProvider(model.provider)?.credentials;\n        if (!mightHoldCredentialPool(model.provider, credential, env, policy?.slots))\n            return undefined;\n        const pool = await this.loadCredentialPool();\n        const sources = {\n            providerId: model.provider,\n            modelId: model.id,\n            signal: options?.signal,\n            sessionId: options?.affinitySessionId ?? options?.sessionId,\n            source: options?.purpose ??\n                (process.env.DREAM_TARGET_PATH ? \"memory dream\" :\n                    process.env.SENPI_MEMORY_FACTS === \"1\" ? \"memory facts\" :\n                        process.env.SENPI_MEMORY_REFLECTION === \"1\" ? \"memory reflection\" : undefined),\n            selectionState: this.credentialSelectionState,\n            getCodexUsage: async (slot) => {\n                if (slot.lane === \"env\")\n                    return pool.quota.fetchCodexUsage(slot.envKey, options?.signal);\n                const auth = await this.getAuth(model, { slotName: slot.name, signal: options?.signal, env: options?.env });\n                await this.refreshRotationSlot(sources, slot);\n                return pool.quota.fetchCodexUsage(auth?.auth?.apiKey, options?.signal);\n            },\n            credential,\n            env,\n            repository: pool.repository,\n            policy,\n        };\n        const slots = await pool.rotation.listRotationSlots(sources, { acquireLeases: false });\n        return slots.length > 1 ? sources : undefined;\n    }stream(model,context,options){let transcript=normalizeContext(context);return lazyStream(model,async"
                },
                {
                    "before": ":streamOptions?.sessionId!==void 0?{affinityKey:streamOptions.sessionId}:{},runAttempt:slot=>this.attemptWithTokenRecovery(",
                    "after": ":(streamOptions?.affinitySessionId??streamOptions?.sessionId)!==void 0?{affinityKey:streamOptions.affinitySessionId??streamOptions.sessionId}:{},runAttempt:slot=>this.attemptWithTokenRecovery("
                },
                {
                    "before": "prepared2=>prepared2.provider.stream(prepared2.model,transcript,withPayloadRequestMetadata(prepared2.options,prepared2.model)),transcript)})}return this.attemptWithTokenRecovery(",
                    "after": "prepared2=>prepared2.provider.stream(prepared2.model,transcript,withPayloadRequestMetadata(prepared2.options,prepared2.model)),transcript,{slot,sources})})}return this.attemptWithTokenRecovery("
                },
                {
                    "before": "prepared2=>prepared2.provider.streamSimple(prepared2.model,transcript,withPayloadRequestMetadata(prepared2.options,prepared2.model)),transcript)})}return this.attemptWithTokenRecovery(",
                    "after": "prepared2=>prepared2.provider.streamSimple(prepared2.model,transcript,withPayloadRequestMetadata(prepared2.options,prepared2.model)),transcript,{slot,sources})})}return this.attemptWithTokenRecovery("
                },
                {
                    "before": "...streamOptions?.sessionId===void 0?{}:{affinityKey:streamOptions.sessionId},runAttempt:slot=>this.attemptWithTokenRecovery(",
                    "after": "...(streamOptions?.affinitySessionId??streamOptions?.sessionId)===void 0?{}:{affinityKey:streamOptions.affinitySessionId??streamOptions.sessionId},runAttempt:slot=>this.attemptWithTokenRecovery("
                },
                {
                    "before": "attemptWithTokenRecovery(model,options,slotAuth,send2,transcript){return retryOnceOnRejectedToken(async rejectedAccess=>{let prepared2=await this.prepareRequest(model,options,rejectedAccess===void 0?slotAuth:{...slotAuth,rejectedAccess}),inner=",
                    "after": "attemptWithTokenRecovery(model,options,slotAuth,send2,transcript,rotation){return retryOnceOnRejectedToken(async rejectedAccess=>{let prepared2=await this.prepareRequest(model,options,rejectedAccess===void 0?slotAuth:{...slotAuth,rejectedAccess});rotation&&await this.refreshRotationSlot(rotation.sources,rotation.slot);let inner="
                },
                {
                    "before": "{this._emit({type:\"settings_source_selected\",...source3})}),(config3.resourceLoader.getExtensions().runtime.flagValues.ge",
                    "after": "{this._emit({type:\"settings_source_selected\",...source3})}),this._unsubscribeAccountSwitch=subscribeAccountSwitch(event=>{if(event.sessionId===this.sessionId)this._emit(event)}),(config3.resourceLoader.getExtensions().runtime.flagValues.ge"
                },
                {
                    "before": "if(this.agent.streamFunction===streamSimple10)return{...await this._getRequiredRequestAuth(model,signal),thinkingLevel};",
                    "after": ""
                },
                {
                    "before": "pended(entry2.id)}_emit(event){this._logSessionEvent(event);for(let l11 of[...this._eventListeners])l11(event)}async _emitSessionCompactFailed(event){this._extensi",
                    "after": "pended(entry2.id)}_emit(event){this._logSessionEvent(event);if(event.type===\"account_failover\"){emitAccountSwitch(event,this._eventListeners);return;}for(let l11 of[...this._eventListeners])l11(event)}async _emitSessionCompactFailed(event){this._extensi"
                },
                {
                    "before": ".(),this._unsubscribeSettingsSource=void 0,this._unregisterMemoryReport(),this._unsubscribeWakeSources?.(),this._unsubscribeWakeSources=void 0,this._ev",
                    "after": ".(),this._unsubscribeSettingsSource=void 0,this._unsubscribeAccountSwitch?.(),this._unsubscribeAccountSwitch=void 0,this._unregisterMemoryReport(),this._unsubscribeWakeSources?.(),this._unsubscribeWakeSources=void 0,this._ev"
                },
                {
                    "before": "is._generateSessionTitle(firstPrompt,model,abortController)}async _generateSessionTitle(firstPrompt,model,abortController){try{let auth2=await",
                    "after": "is._generateSessionTitle(firstPrompt,model,abortController)}_streamInternalModel(model, context, options = {}, purpose) {\n        return streamInternalModel(this._modelRuntime, model, context, { ...options, purpose, affinitySessionId: this.sessionId }, {\n            settings: this.settingsManager,\n            cooldowns: this._selectorCooldowns,\n            streamFn: this.agent.streamFunction === streamSimple10 ? (model,context,options)=>this._modelRuntime.streamSimple(model,context,options) : this.agent.streamFunction,\n            notify: (event) => this._emit(event),\n            agentDir: this._agentDir,\n        });\n    }\nasync _generateSessionTitle(firstPrompt,model,abortController){try{let auth2=await"
                },
                {
                    "before": ".getRetrySettings()),signal:abortController.signal,streamFn:this.agent.streamFunction});if(abortController.signal.aborted)return;title&&!this.ses",
                    "after": ".getRetrySettings()),signal:abortController.signal,streamFn:(model,context,options)=>this._streamInternalModel(model,context,options,\"title\")});if(abortController.signal.aborted)return;title&&!this.ses"
                },
                {
                    "before": "thinkingLevel,this.agent.streamFunction,env3,this.agent.transformContext",
                    "after": "thinkingLevel,(model,context,options)=>this._streamInternalModel(model,context,options,\"compaction\"),env3,this.agent.transformContext"
                },
                {
                    "before": "BeforeExecution();try{await this._modelRuntime.getAuth(this.model,{signal:autoCompactionController.signal})}catch(error65){if(isSuperseded())return!1;if(autoCompactionController.signal.aborted)return endBeforeExecution();if(this._emit({type:\"compaction_start\",reason,requestId}),isSuperseded())return!1;throw new CompactionExecutionError(error65,!0,!1)}",
                    "after": "BeforeExecution();try{await this._modelRuntime.getAuth(this._resolveCompactionModel(this.model),{signal:autoCompactionController.signal})}catch(error65){if(isSuperseded())return!1;if(autoCompactionController.signal.aborted)return endBeforeExecution();}"
                },
                {
                    "before": ",reserveTokens:branchSummarySettings.reserveTokens,streamFn:this.agent.streamFunction,retry:this.settingsManager.getRetrySettings(),callbacks:this.",
                    "after": ",reserveTokens:branchSummarySettings.reserveTokens,streamFn:(model,context,options)=>this._streamInternalModel(model,context,options,\"branch summary\"),retry:this.settingsManager.getRetrySettings(),callbacks:this."
                },
                {
                    "before": "ons)}async function runOpenAiRemoteCompaction(ctx,event,emit5,dependencies={}){let model=ctx.model;if(!isOpenAiRemoteCompactionModel(model)||event.reason===\"branch\"){emit5?.({version:1,action:\"remote_fallback\",route:\"builtin.compaction.openai_remote\",requestId:event.requestId,modelId:model?.id,reason:event.reason===\"branch\"?\"branch-compaction\":\"not-openai-responses\"});return}let auth2=await ctx.modelRegistry.getApiKeyAndHeaders(model);if(!auth2.ok){emit5?.({version:1,action:\"remote_fallback\",route:\"builtin.compaction.openai_remote\",requestId:event.requestId,modelId:model.id,reason:auth2.error});return}let requestModel=auth2.upstreamModelId||auth2.baseUrl?{...model,...auth2.upstreamModelId?{id:auth2.upstreamModelId}:{},...auth2.baseUrl?{baseUrl:auth2.baseUrl}:{}}:model,serviceTier=ctx.serviceTier??auth2.serviceTier,providerRequest=await ctx.prepareProviderRequest?.(buildSessionContext(event.branchEntries).messages),request2=createOpenAiRemoteCompactionRequest({model:requestModel,systemPrompt:ctx.getSystemPrompt(),branchEntries:event.branchEntries,messages:providerRequest?.messages,tokensBefore:event.preparation.tokensBefore,promptCacheKey:ctx.sessionManager.getSessionId(),serviceTier});if(!request2){emit5?.({version:1,action:\"remote_fallback\",route:\"builtin.compaction.openai_remote\",requestId:event.requestId,modelId:model.id,reason:\"empty-compaction-input\"});return}let remoteTimeoutMs=dependencies.remoteTimeoutMs??openAiRemoteCompactionTimeoutMs(requestModel,request2.tokensBefore),remoteDeadline=createRemoteCompactionDeadline(remoteTimeoutMs),timedOut=(waitedMs,next2)=>({waitedMs,tokens:request2.tokensBefore,next:remoteDeadline.remainingMs()>0?next2:\"local-summary\"}),remoteBudgetExhausted=transport3=>remoteDeadline.remainingMs()>0?!1:(emit5?.({version:1,action:\"remote_fallback\",route:\"builtin.compaction.openai_remote\",requestId:event.requestId,modelId:requestModel.id,reason:REMOTE_COMPACTION_BUDGET_EXHAUSTED_REASON,transport:transport3}),!0),transformedHeaders=providerRequest?await providerRequest.transformHeaders(auth2.headers??{}):auth2.headers,requestHeaders3=createOpenAiRemoteCompactionHeaders(requestModel,{...auth2,headers:transformedHeaders},request2.body.prompt_cache_key);if(!requestHeaders3){emit5?.({version:1,action:\"remote_fallback\",route:\"builtin.compaction.openai_remote\",requestId:event.requestId,modelId:model.id,reason:\"missing-openai-auth\"});return}let origin=openAiRemoteCompactionOrigin(requestModel,requestHeaders3);if(!origin){emit5?.({version:1,action:\"remote_fallback\",route:\"builtin.compaction.openai_remote\",requestId:event.requestId,modelId:requestModel.id,reason:MISSING_REMOTE_REPLAY_ORIGIN_REASON});return}if(supportsOpenAiResponsesRemoteCompactionV2(requestModel)){let result3=await attemptOpenAiResponsesV2Compaction({auth:{apiKey:auth2.apiKey,extraBody:auth2.extraBody},emit:emit5,event,headers:requestModel.api===\"openai-codex-responses\"?{...transformedHeaders}:Object.fromEntries(requestHeaders3.entries()),model:requestModel,origin,providerRequest,request:request2,requestId:event.requestId,sessionId:ctx.sessionManager.getSessionId(),stream:resolveRemoteStreamRunner(ctx,dependencies),systemPrompt:ctx.getSystemPrompt(),timeoutMs:remoteDeadline.nextAttemptMs(),describeTimeout:waitedMs=>timedOut(waitedMs,requestModel.api===\"openai-codex-responses\"?\"local-summary\":supportsOpenAiResponsesWebSocket(requestModel)?\"websocket\":\"compact-endpoint\")});if(result3||requestModel.api===\"openai-codex-responses\")return result3}if(supportsOpenAiResponsesWebSocket(requestModel)&&!remoteBudgetExhausted(\"websocket\")){let websocketHeaders=Object.fromEntries(requestHeaders3.entries());emit5?.({version:1,action:\"remote_started\",route:\"builtin.compaction.openai_remote\",requestId:event.requestId,modelId:requestModel.id,inputItemCount:request2.inputItemCount,transport:\"websocket\"});try{let result3=await runWithRemoteTimeout({signal:event.signal,timeoutMs:remoteDeadline.nextAttemptMs(),onTimeout:waitedMs=>emit5?.({version:1,action:\"remote_fallback\",route:\"builtin.compaction.openai_remote\",requestId:event.requestId,modelId:requestModel.id,reason:REMOTE_COMPACTION_TIMEOUT_REASON,transport:\"websocket\",timeout:timedOut(waitedMs,\"compact-endpoint\")}),run:signal=>runOpenAiResponsesStreamCompaction({model:requestModel,auth:{apiKey:auth2.apiKey,extraBody:auth2.extraBody},firstKeptEntryId:event.preparation.firstKeptEntryId,now:dependencies.now??Date.now,request:request2,signal,streamRunner:resolveRemoteStreamRunner(ctx,dependencies),systemPrompt:ctx.getSystemPrompt(),headers:websocketHeaders,providerRequest,origin})});if(result3)return emit5?.({version:1,action:\"remote_completed\",route:\"builtin.compaction.openai_remote\",requestId:event.requestId,modelId:requestModel.id,responseId:result3.details.responseId,retainedInputItemCount:result3.details.retainedInputItemCount,transport:\"websocket\"}),result3;emit5?.({version:1,action:\"remote_fallback\",route:\"builtin.compaction.openai_remote\",requestId:event.requestId,modelId:requestModel.id,reason:\"websocket-compaction-no-result\",transport:\"websocket\"})}catch(error65){if(event.signal.aborted)throw error65;emit5?.({version:1,action:\"remote_fallback\",route:\"builtin.compaction.openai_remote\",requestId:event.requestId,modelId:requestModel.id,reason:error65 instanceof Error?error65.message:String(error65),transport:\"websocket\"})}}let transformedPayload=providerRequest?await providerRequest.transformPayload(request2.body):request2.body;if(!isOpenAiCompactBody(transformedPayload)){emit5?.({version:1,action:\"remote_fallback\",route:\"builtin.compaction.openai_remote\",requestId:event.requestId,modelId:requestModel.id,reason:INVALID_COMPACT_REQUEST_PAYLOAD_REASON,transport:\"compact-endpoint\"});return}let transformedRequest={...request2,body:transformedPayload};if(!remoteBudgetExhausted(\"compact-endpoint\"))return runWithRemoteTimeout({signal:event.signal,timeoutMs:remoteDeadline.nextAttemptMs(),onTimeout:waitedMs=>emit5?.({version:1,action:\"remote_fallback\",route:\"builtin.compaction.openai_remote\",requestId:event.requestId,modelId:requestModel.id,reason:REMOTE_COMPACTION_TIMEOUT_REASON,transport:\"compact-endpoint\",timeout:timedOut(waitedMs,\"local-summary\")}),run:signal=>runOpenAiCompactEndpointCompaction({fetchImpl:dependencies.fetch??fetch,headers:requestHeaders3,model:requestModel,request:transformedRequest,requestId:event.requestId,signal,firstKeptEntryId:event.preparation.firstKeptEntryId,now:dependencies.now??Date.now,emit:emit5,origin})})}function latestRemoteCompaction(entries2){for(let index3=entries2.length-1;index3>=0;index3--){let entry2=entries2[index3];if(entry2",
                    "after": "ons)}async function runOpenAiRemoteCompaction(ctx,event,emit,dependencies={}){return restoredRunOpenAiRemoteCompaction(ctx,event,emit,dependencies)}function latestRemoteCompaction(entries2){for(let index3=entries2.length-1;index3>=0;index3--){let entry2=entries2[index3];if(entry2"
                },
                {
                    "before": "\"stopReason\"in message}function summarizationStream(context,model,requestContext,options){let runtime2=context.modelRegistry?.modelRuntime;return runtime2?runtime2.stream(model,requestContext,options):stream11(model,requestContext,options)}async function generateSummaryMessage(options){let requestC",
                    "after": "\"stopReason\"in message}function summarizationStream(context, model, requestContext, options) {\n    const runtime = context.modelRegistry?.modelRuntime;\n    return runtime\n        ? streamInternalModel(runtime, model, requestContext, {\n            ...options,\n            purpose: \"speculative compaction\",\n            affinitySessionId: context.sessionManager?.getSessionId(),\n        }, {\n            agentDir: context.agentDir,\n            settings: context.sessionSettings,\n            streamFn: (streamModel, streamContext, streamOptions) => runtime.stream(streamModel, streamContext, streamOptions),\n        })\n        : stream11(model, requestContext, options);\n}async function generateSummaryMessage(options){let requestC"
                },
                {
                    "before": "on createSpeculativeCompactionSnapshot(context,options){let model=context.model;if(!model)return;let expectedRevision=context.getMessageRev",
                    "after": "on createSpeculativeCompactionSnapshot(context,options){let override=context.getCompactionSettings?.().model,slash=override?.indexOf(\"/\")??-1,model=slash>0?context.modelRegistry?.modelRuntime?.getModel(override.slice(0,slash),override.slice(slash+1))??context.model:context.model;if(!model)return;let expectedRevision=context.getMessageRev"
                },
                {
                    "before": "async function runExtensionCompaction(context,snapshot2,signal,onProgress){if(signal?.aborted)return;let auth2=await context.modelRegistry?.getApiKeyAndHeaders(snapshot2.model);if(signal?.aborted)return;if(!auth2?.ok||!(auth2.apiKey||hasCredentialHeaders(auth2.headers)||auth2.ambient)){",
                    "after": "async function runExtensionCompaction(context,snapshot2,signal,onProgress){if(signal?.aborted)return;let restoredRuntime=context.modelRegistry?.modelRuntime,auth2=restoredRuntime?{ok:true}:await context.modelRegistry?.getApiKeyAndHeaders(snapshot2.model);if(signal?.aborted)return;if(!restoredRuntime&&(!auth2?.ok||!(auth2.apiKey||hasCredentialHeaders(auth2.headers)||auth2.ambient))){"
                },
                {
                    "before": ")}s left)`}}capturePendingMetadata(event.requestId,ctx);let model=ctx.model;if(!model)return;let remoteCompaction;try{remoteCompaction=await runOpenAiRemoteCompaction(ctx,event,data=>{reportRemoteCompactionTimeout(ctx,event.reason,event.signal,data),pi2.events.emit(SENPI_COMPACTION_EVENT,data)},remoteCompactionDependencies)}catch(error65){if(!event.signal.aborted)throw error65;getLo",
                    "after": ")}s left)`}}capturePendingMetadata(event.requestId,ctx);let override=ctx.getCompactionSettings?.().model,slash=override?.indexOf(\"/\")??-1,model=slash>0?ctx.modelRegistry?.modelRuntime?.getModel(override.slice(0,slash),override.slice(slash+1))??ctx.model:ctx.model;if(!model)return;let remoteCompaction;try{remoteCompaction=model===ctx.model?await runOpenAiRemoteCompaction(ctx,event,data=>{reportRemoteCompactionTimeout(ctx,event.reason,event.signal,data),pi2.events.emit(SENPI_COMPACTION_EVENT,data)},remoteCompactionDependencies):undefined}catch(error65){if(!event.signal.aborted)throw error65;getLo"
                },
                {
                    "before": "remoteCompaction};let inheritedWarmFailure;if(claimedWarmJob){let unlinkAbort=linkAbortSignal(event.signal,claimedWarmJo",
                    "after": "remoteCompaction};let inheritedWarmFailure;if(claimedWarmJob&&claimedWarmJob.snapshot.model.provider===model.provider&&claimedWarmJob.snapshot.model.id===model.id){let unlinkAbort=linkAbortSignal(event.signal,claimedWarmJo"
                },
                {
                    "before": "T_ESTABLISHMENT_TIMEOUT_MS=3e4}});function btwExtension(pi2){let active;function dismiss(ctx,options){let current=active;current&&(active=void 0,options.abort&&current.controller.abort(),current.unsubscribeEscape?.(),current.panel&&ctx.ui.setWidget(WIDGET_KEY2,void 0))}pi2.on(\"session_before_switch\",(_event,ctx)=>{dismiss(ctx,{abort:!0})}),pi2.on(\"session_before_fork\",(_event,ctx)=>{dismiss(ctx,{abort:!0})}),pi2.on(\"session_shutdown\",(_event,ctx)=>{dismiss(ctx,{abort:!0})}),pi2.on(\"input\",(_event,ctx)=>{active?.settled&&dismiss(ctx,{abort:!1})}),pi2.registerCommand(\"btw\",{description:\"Ask a side question in parallel without touching the main session\",argumentHint:\"<question>\",requiresArguments:!1,handler:async(args2,ctx)=>{let question=args2.trim();if(!question){if(active){dismiss(ctx,{abort:!0});return}ctx.ui.notify(\"Usage: /btw <question>\",\"warning\");return}let model=ctx.model;if(!model){ctx.ui.notify(\"No active model available for /btw.\",\"error\");return}let snapshot2=buildSessionContext(ctx.sessionManager.getEntries(),ctx.sessionManager.getLeafId()),history=convertToLlm(snapshot2.messages),systemPrompt=ctx.getSystemPrompt(),thinkingLevel=pi2.getThinkingLevel(),sessionId=ctx.sessionManager.getSessionId();dismiss(ctx,{abort:!0});let controller=new AbortController,entry2={controller,panel:void 0,unsubscribeEscape:void 0,settled:!1};active=entry2,ctx.mode===\"tui\"&&ctx.hasUI&&(ctx.ui.setWidget(WIDGET_KEY2,(tui,theme2)=>{let panel=new BtwPanel(question,tui,theme2);return entry2.panel=panel,panel.component}),entry2.unsubscribeEscape=ctx.ui.onTerminalInput(data=>{active!==entry2||isKeyRelease(data)||!matchesKey(data,\"escape\")||dismiss(ctx,{abort:!0})}));let auth2=await ctx.modelRegistry.getApiKeyAndHeaders(model);if(!auth2.ok){if(active!==entry2)return;dismiss(ctx,{abort:!1}),ctx.ui.notify(`/btw: ${auth2.error}`,\"error\");return}try{let context=buildSideQueryContext({systemPrompt,history,question,promptContextWindow:getSideQueryPromptContextWindow(model)}),{replyText}=await runSideQuery({model:auth2.baseUrl?{...model,baseUrl:auth2.baseUrl}:model,auth:{apiKey:auth2.apiKey,headers:auth2.headers,extraBody:auth2.extraBody},sessionId,thinkingLevel:thinkingLevel===\"off\"?void 0:thinkingLevel,streamFn:(streamModel,streamContext,options)=>ctx.modelRegistry.modelRuntime.streamSimple(streamModel,streamContext,options)},context,{signal:controller.signal,onTextDelta:delta=>{active===entry2&&entry2.panel?.appendText(delta)}});if(active!==entry2)return;entry2.settled=!0,entry2.panel?entry2.panel.markDone():ctx.ui.notify(replyText,\"info\")}catch(error65){if(active!==entry2)return;entry2.settled=!0;let message=error65 instanceof Error?error65.message:String(error65);if(controller.signal.aborted){entry2.panel?.markAborted();return}entry2.panel?entry2.panel.markError(message):ctx.ui.notify(`/btw failed: ${message}`,\"error\")}}})}var WIDGET_KEY2,init_btw=__esm({\"packages/coding-agent/dis",
                    "after": "T_ESTABLISHMENT_TIMEOUT_MS=3e4}});function btwExtension(pi){return restoredBtwExtension(pi)}var WIDGET_KEY2,init_btw=__esm({\"packages/coding-agent/dis"
                },
                {
                    "before": "async function runLookAt(args2,signal,ctx,store3,dependencies={}){throwIfAborted(signal);let inputs=await loadLookAtInputs(ctx,inputPaths(args2),inputData(args2)),resolved2=resolveVisionModel(loadLookAtChain(ctx,store3),ctx.modelRegistry.getAvailable());if(!resolved2)throw new Error(\"No image-capable model is available. Configure a vision-capable provider and try look_at again.\");let auth2=await ctx.modelRegistry.getApiKeyAndHeaders(resolved2.model);if(!auth2.ok)throw new Error(`look_at cannot use ${resolved2.model.provider}/${resolved2.model.id}: ${auth2.error}. Configure credentials with /login ${resolved2.model.provider} and try again.`);throwIfAborted(signal);let request2=createRequestSignal(signal);try{let userMessage2={role:\"user\",content:[...inputs.map(toImageBlock),{type:\"text\",text:buildLookAtUserMessage(args2.goal,inputs.map(input2=>input2.label))}],timestamp:Date.now()},streamRunner=dependencies.streamRunner??((model,context,options)=>ctx.modelRegistry.modelRuntime.streamSimple(model,context,options)),reasoning=toStreamReasoning(resolved2.thinkingLevel),response=await streamRunner(resolved2.model,{systemPrompt:LOOK_AT_SYSTEM_PROMPT,messages:[userMessage2]},{...reasoning===void 0?{}:{reasoning},maxTokens:4096,signal:request2.signal}).result();return{model:`${resolved2.model.provider}/${resolved2.model.id}`,sources:inputs.map(input2=>input2.label),mimeTypes:inputs.map(input2=>input2.mimeType),text:responseText(response,request2.signal)}}catch(error65){throw request2.signal.aborted?new Error(\"look_at analysis was aborted.\"):error65}finally{request2.dispose()}}",
                    "after": "async function runLookAt(args2,signal,ctx,store3,dependencies={}){return restoredRunLookAt(args2,signal,ctx,store3,dependencies)}"
                },
                {
                    "before": "in configured \\u2014 set one with /fallback.\"});break;case\"auto_retry_start\":{isRetryableProviderError2(event.errorMessage)&&this.get",
                    "after": "in configured \\u2014 set one with /fallback.\"});break;case\"account_failover\":{const notice=formatAccountSwitchNotice(event);this.showNoticeBox({title:notice.title,tone:\"warning\",why:notice.why});break}case\"internal_model_fallback\":this.showNoticeBox({title:`\\u21c6 Model fallback \\u00b7 ${event.source} \\u00b7 ${event.from} \\u2192 ${event.to}`,tone:\"warning\",why:`Internal ${event.source} request switched models (${event.reason}); the active session model is unchanged.`});break;case\"auto_retry_start\":{isRetryableProviderError2(event.errorMessage)&&this.get"
                },
                {
                    "before": "console.error(`Model fallback reverted: ${event.from} -> ${event.to}${cause}`)}mode===\"json\"&&writeRawStdout(`${JSON.stringify(toJsonEvent",
                    "after": "console.error(`Model fallback reverted: ${event.from} -> ${event.to}${cause}`)}else if(event.type===\"account_failover\"){const notice=formatAccountSwitchNotice(event);console.error(notice.why?`${notice.title} — ${notice.why}`:notice.title)}else if(event.type===\"internal_model_fallback\")console.error(`Model fallback (${event.source}): ${event.from} -> ${event.to} (${event.reason})`);mode===\"json\"&&writeRawStdout(`${JSON.stringify(toJsonEvent"
                },
                {
                    "before": "function anthropicSubscriptionExtension(pi2){registerAnthropicSubscriptionExtension(pi2)}",
                    "after": "import claudeAuditBuiltin from \"../../core/extensions/builtin/anthropic-subscription/index.js\";function anthropicSubscriptionExtension(pi2){claudeAuditBuiltin(pi2)}"
                },
                {
                    "before": "return!candidate||!hasNewerMaterial(candidate,slot)?slot:",
                    "after": "return!candidate||!(candidate[Symbol.for(\"senpi.oauth.loginSlot\")]===true||hasNewerMaterial(candidate,slot))?slot:"
                },
                {
                    "before": "getRetryFallbackSettings(){",
                    "after": "getRetryPolicySnapshot() {\n        const fallback = this.getRetryFallbackSettings();\n        return {\n            ...structuredClone(this.settings.retry ?? {}),\n            ...this.getRetrySettings(),\n            ...this.getHintPolicySettings(),\n            modelFallback: fallback.modelFallback,\n            fallbackRevertPolicy: fallback.revertPolicy,\n            abortServerSideFallback: this.getAbortServerSideFallback(),\n            pauseOnServerError: fallback.recoveryPolicy?.pauseOnServerError ?? true,\n        };\n    }\n    getRetryFallbackSettings(){"
                },
                {
                    "before": "setSettingsManager(settingsManager){",
                    "after": "bindSessionRetrySettings(sessionId, settings) {\n        if (settings === undefined) {\n            this.sessionRetrySettings?.delete(sessionId);\n            return;\n        }\n        this.sessionRetrySettings ??= new Map();\n        this.sessionRetrySettings.set(sessionId, settings);\n    }\n    getSessionRetrySettings(sessionId) {\n        return this.sessionRetrySettings?.get(sessionId)?.getRetryPolicySnapshot();\n    }\n    setSettingsManager(settingsManager){"
                },
                {
                    "before": "function resolveRetryFallbackSettings(",
                    "after": "function unusedOriginalResolveRetryFallbackSettings("
                },
                {
                    "before": "import { createRequire as __piCreateRequire } from \"node:module\"; const require = __piCreateRequire(import.meta.url); { const __piWorkerThreads = require(\"node:worker_threads\"); if (typeof __piWorkerThreads.markAsUncloneable !== \"function\") { __piWorkerThreads.markAsUncloneable = () => {}; } }\n",
                    "after": "import { resolveRetryFallbackSettings } from \"../../core/retry-fallback/settings.js\";\nimport { createRequire as __piCreateRequire } from \"node:module\"; const require = __piCreateRequire(import.meta.url); { const __piWorkerThreads = require(\"node:worker_threads\"); if (typeof __piWorkerThreads.markAsUncloneable !== \"function\") { __piWorkerThreads.markAsUncloneable = () => {}; } }\n"
                },
                {
                    "before": "function classifyCredentialFailure(",
                    "after": "function unusedOriginalClassifyCredentialFailure("
                },
                {
                    "before": "import { resolveRetryFallbackSettings } from \"../../core/retry-fallback/settings.js\";\n",
                    "after": "import { classifyCredentialFailure } from \"../../core/credential-pool/classify.js\";\nimport { resolveRetryFallbackSettings } from \"../../core/retry-fallback/settings.js\";\n"
                },
                {
                    "before": "async function*runCredentialFailover(",
                    "after": "async function*unusedOriginalRunCredentialFailover("
                },
                {
                    "before": "CredentialFailoverError=class",
                    "after": "unusedOriginalCredentialFailoverError=class"
                },
                {
                    "before": "var CredentialFailoverError,",
                    "after": "var unusedOriginalCredentialFailoverError,"
                },
                {
                    "before": "import { classifyCredentialFailure } from \"../../core/credential-pool/classify.js\";\n",
                    "after": "import { runCredentialFailover, CredentialFailoverError } from \"../../core/credential-pool/failover.js\";\nimport { classifyCredentialFailure } from \"../../core/credential-pool/classify.js\";\n"
                },
                {
                    "before": "function listRotationSlots(",
                    "after": "function unusedOriginalListRotationSlots("
                },
                {
                    "before": "import { runCredentialFailover, CredentialFailoverError } from \"../../core/credential-pool/failover.js\";\n",
                    "after": "import { listRotationSlots } from \"../../core/credential-pool/rotation-stream.js\";\nimport { runCredentialFailover, CredentialFailoverError } from \"../../core/credential-pool/failover.js\";\n"
                },
                {
                    "before": "function streamWithCredentialRotation(",
                    "after": "function unusedOriginalStreamWithCredentialRotation("
                },
                {
                    "before": "import { listRotationSlots } from \"../../core/credential-pool/rotation-stream.js\";\n",
                    "after": "import { streamWithCredentialRotation } from \"../../core/credential-pool/rotation-stream.js\";\nimport { listRotationSlots } from \"../../core/credential-pool/rotation-stream.js\";\n"
                },
                {
                    "before": "            selectionState: this.credentialSelectionState,",
                    "after": "            recoveryPolicy: (this.sessionRetrySettings?.get(options?.affinitySessionId ?? options?.sessionId) ?? this.settingsManager)?.getRetryFallbackSettings().recoveryPolicy,\n            selectionState: this.credentialSelectionState,"
                },
                {
                    "before": "import { streamWithCredentialRotation } from \"../../core/credential-pool/rotation-stream.js\";\n",
                    "after": "import { credentialPoolRecoveryCount, isServerSideFailure } from \"../../core/credential-pool/classify.js\";\nimport { streamWithCredentialRotation } from \"../../core/credential-pool/rotation-stream.js\";\n"
                },
                {
                    "before": "import { streamInternalModel } from \"../../core/internal-model-request.js\";",
                    "after": "import { streamInternalModel, clearInternalModelRecovery } from \"../../core/internal-model-request.js\";"
                },
                {
                    "before": "this._retryFallback.resetTurn();",
                    "after": "this._retryFallback.resetTurn();this._credentialRecoveryBudget=void 0;"
                },
                {
                    "before": "_isRetryableError(message){",
                    "after": "_isRetryableError(message){if(this.settingsManager.getRetryFallbackSettings().recoveryPolicy?.pauseOnServerError&&isServerSideFailure(message))return!1;if(credentialPoolRecoveryCount(message)>0&&(this._credentialRecoveryBudget??1)>0)return!0;"
                },
                {
                    "before": "_isHardErrorFallbackEligible(message){",
                    "after": "_isHardErrorFallbackEligible(message){if(this.settingsManager.getRetryFallbackSettings().recoveryPolicy?.pauseOnServerError&&isServerSideFailure(message))return!1;"
                },
                {
                    "before": "_emitServerFallbackAborted(message){",
                    "after": "_emitServerFallbackAborted(message){if(this.settingsManager.getRetryFallbackSettings().recoveryPolicy?.pauseOnServerError&&isServerSideFailure(message)&&!message.errorMessage?.startsWith(\"senpi:no-turn-retry:\"))message.errorMessage=\"senpi:no-turn-retry: Paused on provider server error: \"+(message.errorMessage??\"Unknown provider failure\");"
                },
                {
                    "before": "this._modelRuntime=modelRuntime,",
                    "after": "this._modelRuntime=modelRuntime,this._modelRuntime.bindSessionRetrySettings(this.sessionId,this.settingsManager),"
                },
                {
                    "before": "dispose(){for(let dispose of this._toolContextDisposers)",
                    "after": "dispose(){this._modelRuntime.bindSessionRetrySettings(this.sessionId,void 0);clearInternalModelRecovery(this._modelRuntime,this.sessionId);for(let dispose of this._toolContextDisposers)"
                },
                {
                    "before": "this._retryFallback.clearForManualModelChange(model)",
                    "after": "(clearInternalModelRecovery(this._modelRuntime,this.sessionId),this._retryFallback.clearForManualModelChange(model))"
                },
                {
                    "before": "this._retryFallback.clearForManualModelChange(next2.model)",
                    "after": "(clearInternalModelRecovery(this._modelRuntime,this.sessionId),this._retryFallback.clearForManualModelChange(next2.model))"
                },
                {
                    "before": "retryableError=this._isRetryableError(lastAssistant)",
                    "after": "retryableError=credentialPoolRecoveryCount(lastAssistant)>0&&(this._credentialRecoveryBudget??1)>0||this._isRetryableError(lastAssistant)"
                },
                {
                    "before": "if(this._retryAttempt+1>turnMaxRetries)return this._retryFallback.canTryFallback();",
                    "after": "if(credentialPoolRecoveryCount(lastAssistant)>0&&(this._credentialRecoveryBudget??1)>0)return!0;if(this._retryAttempt+1>turnMaxRetries)return this._retryFallback.canTryFallback();"
                },
                {
                    "before": "if(sameModelRemint){",
                    "after": "let remainingAccounts=credentialPoolRecoveryCount(message);if(remainingAccounts>0&&(this._credentialRecoveryBudget??remainingAccounts)>0){this._credentialRecoveryBudget=(this._credentialRecoveryBudget??remainingAccounts)-1;this._retryAttempt=1;sameModelNativeRecovery=!0;is429TierRouted=!0}else if(sameModelRemint){"
                },
                {
                    "before": "isRefusal||hardErrorFallback?void 0:this._getProviderRetryDelayMs(",
                    "after": "isRefusal||hardErrorFallback||sameModelNativeRecovery?void 0:this._getProviderRetryDelayMs("
                },
                {
                    "before": "            settings: this.settingsManager,",
                    "after": "            authOrigin: \"snapshot\",\n            settings: this.settingsManager,"
                },
                {
                    "before": "            settings: context.sessionSettings,",
                    "after": "            authOrigin: \"snapshot\",\n            settings: context.sessionSettings,"
                },
                {
                    "before": "sources.modelRuntime.prepareSimpleRequest(model,options)",
                    "after": "sources.modelRuntime.prepareSimpleRequest(model,{...options,signal})"
                },
                {
                    "before": "async requestWithCredentialRotation(model, options, runAttempt) {",
                    "after": "async requestWithCredentialRotation(model, options, runAttempt, rotationOptions = {}) {"
                },
                {
                    "before": "        return rotation.requestWithCredentialRotation({\n            sources,",
                    "after": "        return rotation.requestWithCredentialRotation({\n            recordSuccess: rotationOptions.recordSuccess,\n            sources,"
                },
                {
                    "before": "async prepareSimpleRequest(model,options){let prepared2=await this.prepareRequest(model,options);return{model:prepared2.model,options:withPayloadRequestMetadata(prepared2.options,prepared2.model)}}",
                    "after": "async prepareSimpleRequest(model,options){return this.requestWithCredentialRotation(model,options,async prepared=>({model:prepared.model,options:withPayloadRequestMetadata(prepared.options,prepared.model)}),{recordSuccess:false})}"
                },
                {
                    "before": "            providerId: model.provider,\n            modelId: model.id,\n",
                    "after": "            providerId: model.provider,\n            modelId: model.id,\n            model,\n"
                },
                {
                    "before": "import { credentialPoolRecoveryCount, isServerSideFailure } from \"../../core/credential-pool/classify.js\";\n",
                    "after": "import { providerRecoveryRevision, releaseOnProviderRecovery } from \"../../core/retry-fallback/provider-recovery.js\";\nimport { credentialPoolRecoveryCount, isServerSideFailure } from \"../../core/credential-pool/classify.js\";\n"
                },
                {
                    "before": "let state3=this.state,current=this.deps.getCurrentSelector();if(!state3||state3.pinned||!current)return!1;",
                    "after": "let state3=this.state,current=this.deps.getCurrentSelector();if(!state3||!current||(await releaseOnProviderRecovery(this,state3),state3.pinned))return!1;"
                },
                {
                    "before": "let from=formatSelector(current.model),to2=formatSelector(candidate.model),prior=this.state;this.state={chainKey:candidate.chainKey,",
                    "after": "let from=formatSelector(current.model),to2=formatSelector(candidate.model),prior=this.state,originalRevision=prior?prior.originalRevision:await this.deps.recoveryRevision?.(current.model.provider);this.state={originalRevision,chainKey:candidate.chainKey,"
                },
                {
                    "before": "isAuthAvailable:provider=>this._modelRuntime.hasConfiguredAuth(provider)}),this._probeBackScheduler=",
                    "after": "isAuthAvailable:provider=>this._modelRuntime.hasConfiguredAuth(provider),recoveryRevision:provider=>providerRecoveryRevision(this._modelRuntime,provider)}),this._probeBackScheduler="
                }
            ]
        },
        {
            "path": "dist/bundle/chunks/chunk-ZCYTYHDN.js",
            "beforeSha256": "64dd59c534ec989263104377ba272d0ad199ce9f3c4a4b06452e41c2a332f4c6",
            "afterSha256": "bdc5031c43232318d459ed9c19e9e78b3cd84ff23cb19d15f8d0f7c0fe23b2e6",
            "edits": [
                {
                    "before": "T_TEXT=/rate[ _-]?limit|too many requests|resource_exhausted/i,BILLING_TEXT=/billing|credits?[ _-]?(?:required|exhausted",
                    "after": "T_TEXT=/rate[ _-]?limit|too many requests|resource_exhausted|(?:chatgpt )?usage[ _-]?limit/i,BILLING_TEXT=/billing|credits?[ _-]?(?:required|exhausted"
                },
                {
                    "before": "function classifyCredentialFailure(",
                    "after": "function unusedOriginalClassifyCredentialFailure("
                },
                {
                    "before": "import { createRequire as __piCreateRequire } from \"node:module\"; const require = __piCreateRequire(import.meta.url); { const __piWorkerThreads = require(\"node:worker_threads\"); if (typeof __piWorkerThreads.markAsUncloneable !== \"function\") { __piWorkerThreads.markAsUncloneable = () => {}; } }\n",
                    "after": "import { classifyCredentialFailure } from \"../../core/credential-pool/classify.js\";\nimport { createRequire as __piCreateRequire } from \"node:module\"; const require = __piCreateRequire(import.meta.url); { const __piWorkerThreads = require(\"node:worker_threads\"); if (typeof __piWorkerThreads.markAsUncloneable !== \"function\") { __piWorkerThreads.markAsUncloneable = () => {}; } }\n"
                },
                {
                    "before": "async function*runCredentialFailover(",
                    "after": "async function*unusedOriginalRunCredentialFailover("
                },
                {
                    "before": "CredentialFailoverError=class",
                    "after": "unusedOriginalCredentialFailoverError=class"
                },
                {
                    "before": "import { classifyCredentialFailure } from \"../../core/credential-pool/classify.js\";\n",
                    "after": "import { runCredentialFailover, CredentialFailoverError } from \"../../core/credential-pool/failover.js\";\nimport { classifyCredentialFailure } from \"../../core/credential-pool/classify.js\";\n"
                }
            ]
        },
        {
            "path": "dist/bundle/chunks/rotation-stream-FQH63DMY.js",
            "beforeSha256": "09ec90c461206427d84d65f3e9544a2c99aef504ac60e1165a22b787fabba5ae",
            "afterSha256": "daac267c9d2a951f1c9f24438d5f315ab9b82202a7b90f76ac3f96aa31cafa2c",
            "edits": [
                {
                    "before": "))},now})}export{listRotationSlots,sha256SlotHasher,streamWithCredentialRotation};\n",
                    "after": "))},now})}export { listRotationSlots, sha256SlotHasher, streamWithCredentialRotation } from \"../../core/credential-pool/rotation-stream.js\";\n"
                },
                {
                    "before": "function listRotationSlots(",
                    "after": "function unusedOriginalListRotationSlots("
                },
                {
                    "before": "import { createRequire as __piCreateRequire } from \"node:module\"; const require = __piCreateRequire(import.meta.url); { const __piWorkerThreads = require(\"node:worker_threads\"); if (typeof __piWorkerThreads.markAsUncloneable !== \"function\") { __piWorkerThreads.markAsUncloneable = () => {}; } }\n",
                    "after": "import { listRotationSlots } from \"../../core/credential-pool/rotation-stream.js\";\nimport { createRequire as __piCreateRequire } from \"node:module\"; const require = __piCreateRequire(import.meta.url); { const __piWorkerThreads = require(\"node:worker_threads\"); if (typeof __piWorkerThreads.markAsUncloneable !== \"function\") { __piWorkerThreads.markAsUncloneable = () => {}; } }\n"
                },
                {
                    "before": "function streamWithCredentialRotation(",
                    "after": "function unusedOriginalStreamWithCredentialRotation("
                },
                {
                    "before": "import { listRotationSlots } from \"../../core/credential-pool/rotation-stream.js\";\n",
                    "after": "import { streamWithCredentialRotation } from \"../../core/credential-pool/rotation-stream.js\";\nimport { listRotationSlots } from \"../../core/credential-pool/rotation-stream.js\";\n"
                }
            ]
        },
        {
            "path": "node_modules/@earendil-works/pi-ai/dist/auth/pool/slots.js",
            "beforeSha256": "c1951cb65a51971dd5b5d49ab13aed4201dab4d72e63b3e0e8f3d258a463cb3a",
            "afterSha256": "2e4bf3d128c6107ce18edfd2d4316250a7c4ab4e2c94a48e76e7a814fbee1232",
            "edits": [
                {
                    "before": " ...rotated, accounts };\n}\n//# sourceMappingURL=slots.js.map",
                    "after": " ...rotated, accounts };\n}\n//# sourceMappingURL=slots.js.map\n"
                },
                {
                    "before": "        if (!candidate || !hasNewerMaterial(candidate, slot))\n            return slot;",
                    "after": "        if (!candidate || !(candidate[Symbol.for(\"senpi.oauth.loginSlot\")] === true || hasNewerMaterial(candidate, slot)))\n            return slot;"
                }
            ]
        },
        {
            "path": "dist/bundle/chunks/chunk-L4HVJWIF.js",
            "beforeSha256": "ce03b92512027d4a33f1b8dc9a669253d7b5bc3c989f77f0a7378e2658a1dee0",
            "afterSha256": "0f6cc9abbf36df6ddd705f0d10bc9c268b733bc4e06eb4dc4548cb3b3d8002bf",
            "edits": [
                {
                    "before": "return!candidate||!hasNewerMaterial(candidate,slot)?slot:",
                    "after": "return!candidate||!(candidate[Symbol.for(\"senpi.oauth.loginSlot\")]===true||hasNewerMaterial(candidate,slot))?slot:"
                }
            ]
        },
        {
            "path": "dist/core/extensions/builtin/anthropic-subscription/accounts.js",
            "beforeSha256": "a027d6284f31304aa805c816ce7f1263e009229c492c2e4b01ddb53aef4e34d1",
            "afterSha256": "3054425ca25cc0385690b34a9f0bddb6bbe880422af29bddbcec4990c0632dc2",
            "edits": [
                {
                    "before": "        source: slot.source,\n    };",
                    "after": "        source: slot.source,\n        [Symbol.for(\"senpi.oauth.loginSlot\")]: true,\n    };"
                }
            ]
        },
        {
            "path": "dist/core/extensions/builtin/anthropic-subscription/affinity.js",
            "beforeSha256": "700b8f6d572fa8a65d940e0ea6fb333d6dfddbb2a2880336d405bbeb58776575",
            "afterSha256": "ecdaf9b6e8dcc0ba4501db57474a96acfc0c296fe289c55c81ccc097248d148c",
            "edits": [
                {
                    "before": "function selectUnblocked(accounts, options, now) {\n    const pinned = options.pinnedAccount === undefined\n        ? undefined\n        : accounts.find((account) => account.name === options.pinnedAccount);\n    if (pinned && !isBlockedFor(pinned, now, options.model))\n        return pinned;\n    const preferred = options.preferredAccount === undefined\n        ? undefined\n        : accounts.find((account) => account.name === options.preferredAccount);\n    if (preferred && !isBlockedFor(preferred, now, options.model))\n        return preferred;\n    return rendezvousOrder(getAffinityKey(options), accounts).find((account) => !isBlockedFor(account, now, options.model));\n}\n",
                    "after": "function selectUnblocked(accounts, options, now) {\n    for (const name of [options.cliPinnedAccount, options.stickyAccount, options.pinnedAccount, options.preferredAccount]) {\n        const pinned = name === undefined ? undefined : accounts.find((account) => account.name === name);\n        if (pinned && !isBlockedFor(pinned, now, options.model))\n            return pinned;\n    }\n    const priority = options.accountPriority ?? [];\n    const listed = priority\n        .map((name) => accounts.find((account) => account.name === name))\n        .find((account) => account !== undefined && !isBlockedFor(account, now, options.model));\n    if (listed)\n        return listed;\n    const unlisted = accounts.filter((account) => !priority.includes(account.name));\n    return rendezvousOrder(getAffinityKey(options), unlisted).find((account) => !isBlockedFor(account, now, options.model));\n}\n"
                }
            ]
        },
        {
            "path": "dist/core/extensions/builtin/anthropic-subscription/failover.js",
            "beforeSha256": "e24fa5ebfab2d72a5ff83cdd35f82ce0d2e8b7fb31807ec6f0ed5f2c270f9eff",
            "afterSha256": "199cc5064b294b7b8f4b54217427f0a468d5d8f8eb90ae2be8287fc2e48e256b",
            "edits": [
                {
                    "before": "        const accounts = (credential.accounts ?? []).map((existing) => existing.name === account.name\n            ? {",
                    "after": "        const accounts = (credential.accounts ?? []).map((existing) => existing.name === account.name &&\n            existing.access === account.access && existing.refresh === account.refresh\n            ? {"
                },
                {
                    "before": "    const retriedOnStoredMaterial = new Set();\n    let transientRetriesUsed = 0;\n    let retryAccountName;\n    for (let attempt = 0; attempt < accounts.length; attempt++) {\n        // Each attempt gets its own copy: prepareSlot refreshes the slot in place, and a concurrent\n        // attempt holding the same stored object must still report the token it actually sent.\n        const retrySlot = retryAccountName === undefined ? undefined : accounts.find((slot) => slot.name === retryAccountName);\n        retryAccountName = undefined;\n        const account = { ...(retrySlot ?? options.selectFn(accounts)) };\n",
                    "after": "    const retriedOnStoredMaterial = new Set();\n    const attempted = new Set();\n    let transientRetriesUsed = 0;\n    let retryAccountName;\n    for (let attempt = 0; attempt < accounts.length; attempt++) {\n        options.signal?.throwIfAborted();\n        // Each attempt gets its own copy: prepareSlot refreshes the slot in place, and a concurrent\n        // attempt holding the same stored object must still report the token it actually sent.\n        const retrySlot = retryAccountName === undefined ? undefined : accounts.find((slot) => slot.name === retryAccountName);\n        retryAccountName = undefined;\n        const account = { ...(retrySlot ?? options.selectFn(accounts.filter((candidate) => !attempted.has(candidate.name)))) };\n        attempted.add(account.name);\n"
                },
                {
                    "before": "                retriedOnStoredMaterial.add(account.name);\n",
                    "after": "                retriedOnStoredMaterial.add(account.name);\n                attempted.delete(account.name);\n"
                },
                {
                    "before": "            return;\n        }\n        catch (error) {",
                    "after": "            await options.onSuccess?.(account);\n            return;\n        }\n        catch (error) {"
                },
                {
                    "before": "        catch (error) {\n            const classification = options.classify(error);\n            const classified = new ClassifiedSdkError(classification, error, visibleDeltaEmitted);\n            lastError = classified;\n            if (!classification.retryable)\n                throw classified;",
                    "after": "        catch (error) {\n            options.signal?.throwIfAborted();\n            const classification = options.classify(error);\n            const accountScoped = classification.kind !== \"other\" && classification.kind !== \"overloaded\";\n            const suppressTurnRetry = visibleDeltaEmitted || (classification.retryable && !accountScoped);\n            const classified = new ClassifiedSdkError(classification, error, suppressTurnRetry);\n            lastError = classified;\n            if (!classification.retryable)\n                throw classified;"
                },
                {
                    "before": "                retryAccountName = account.name;\n                attempt--;\n                continue;\n            }\n",
                    "after": "                retryAccountName = account.name;\n                attempt--;\n                continue;\n            }\n            if (!accountScoped)\n                throw classified;\n"
                },
                {
                    "before": "event.nextAccount = options.selectFn(accounts);",
                    "after": "event.nextAccount = options.selectFn(accounts.filter((candidate) => !attempted.has(candidate.name)));"
                },
                {
                    "before": "function retryAfterMs(error) {\n    const value = record(error);\n    const explicit = value?.retryAfterMs;\n    if (typeof explicit === \"number\" && Number.isFinite(explicit) && explicit > 0)\n        return Math.ceil(explicit);\n    const text = errorText(error);\n    const milliseconds = text.match(/\\bretry[-_ ]?after[-_ ]?ms\\s*[:=]\\s*(\\d+(?:\\.\\d+)?)/i);\n    if (milliseconds)\n        return Math.ceil(Number(milliseconds[1]));\n    const seconds = text.match(/\\bretry[-_ ]?after\\s*[:=]\\s*(\\d+(?:\\.\\d+)?)/i);\n    return seconds ? Math.ceil(Number(seconds[1]) * 1_000) : undefined;\n}\n",
                    "after": "function sessionResetAfterMs(text, now) {\n    if (!/session limit/i.test(text)) return undefined;\n    const reset = /\\bresets?\\s+(\\d{1,2}):(\\d{2})\\s*(am|pm)\\s*\\(([A-Za-z_+\\/-]+)\\)/i.exec(text);\n    if (!reset) return undefined;\n    const hour = Number(reset[1]) % 12 + (reset[3].toLowerCase() === \"pm\" ? 12 : 0);\n    const minute = Number(reset[2]);\n    if (Number(reset[1]) < 1 || Number(reset[1]) > 12 || minute > 59) return undefined;\n    let formatter;\n    try {\n        formatter = new Intl.DateTimeFormat(\"en-US\", { timeZone: reset[4], year: \"numeric\", month: \"2-digit\", day: \"2-digit\", hour: \"2-digit\", minute: \"2-digit\", hourCycle: \"h23\" });\n    } catch { return undefined; }\n    const parts = (time) => Object.fromEntries(formatter.formatToParts(time).filter((part) => part.type !== \"literal\").map((part) => [part.type, Number(part.value)]));\n    const localEpoch = (value) => Date.UTC(value.year, value.month - 1, value.day, value.hour, value.minute);\n    const today = parts(now);\n    let localTarget = Date.UTC(today.year, today.month - 1, today.day, hour, minute);\n    for (let day = 0; day < 2; day++, localTarget += 86_400_000) {\n        // Solve the local wall time through the IANA zone; a DST boundary may change its UTC offset.\n        let candidate = localTarget;\n        for (let pass = 0; pass < 3; pass++) candidate += localTarget - localEpoch(parts(candidate));\n        if (candidate > now && localEpoch(parts(candidate)) === localTarget) return candidate - now;\n    }\n    return undefined;\n}\nfunction retryAfterMs(error, now) {\n    const value = record(error);\n    const explicit = value?.retryAfterMs;\n    const text = errorText(error);\n    const milliseconds = text.match(/\\bretry[-_ ]?after[-_ ]?ms\\s*[:=]\\s*(\\d+(?:\\.\\d+)?)/i);\n    const seconds = text.match(/\\bretry[-_ ]?after\\s*[:=]\\s*(\\d+(?:\\.\\d+)?)/i);\n    const numeric = typeof explicit === \"number\" && Number.isFinite(explicit) && explicit > 0 ? Math.ceil(explicit)\n        : milliseconds ? Math.ceil(Number(milliseconds[1])) : seconds ? Math.ceil(Number(seconds[1]) * 1_000) : undefined;\n    const reset = sessionResetAfterMs(text, now);\n    return reset === undefined ? numeric : Math.max(numeric ?? 0, reset);\n}\n"
                },
                {
                    "before": "retryAfterMs(error) ?? fallback",
                    "after": "retryAfterMs(error, now) ?? fallback"
                },
                {
                    "before": "([A-Za-z_+\\/-]+)",
                    "after": "([A-Za-z0-9_+\\/-]+)"
                }
            ]
        },
        {
            "path": "dist/core/extensions/builtin/anthropic-subscription/auth-lane.js",
            "beforeSha256": "dd06aa93a65b4e48ef3165f98cd212b692d67f3b877bf57c1949de96e74d8901",
            "afterSha256": "bd588c154dd7513c6d81f08254c16991cec874c7c98a825a7102668b36fa334b",
            "edits": [
                {
                    "before": "    return { accounts, environment, lane, pinnedAccount: settings.pinnedAccount ?? stored?.pinned, store };",
                    "after": "    return {\n        accounts,\n        environment,\n        lane,\n        store,\n        pinnedAccount: settings.pinnedAccount ?? stored?.pinned,\n        automaticPin: settings.pinnedAccount === undefined && stored?.autoPin !== undefined && stored.autoPin === stored.pinned,\n        sessionAccounts: stored?.sessionAccounts !== null && typeof stored?.sessionAccounts === \"object\" && !Array.isArray(stored.sessionAccounts)\n            ? stored.sessionAccounts\n            : {},\n        accountPriority: Array.isArray(stored?.accountPriority) ? stored.accountPriority : undefined,\n    };"
                },
                {
                    "before": "return { env: { ...childEnvironment, CLAUDE_CONFIG_DIR: directory }, credentialDigest };",
                    "after": "return { env: { ...childEnvironment, CLAUDE_CONFIG_DIR: directory, CLAUDE_CODE_OAUTH_TOKEN: access }, credentialDigest };"
                },
                {
                    "before": "    yield* runFailover({\n        accounts: pool.accounts,\n        selectFn: (accounts) => selectAccount(accounts, {\n            sessionId: input.sessionId,\n            pinnedAccount: input.pinnedAccount ?? pool.pinnedAccount,\n            ...(input.preferredAccount === undefined ? {} : { preferredAccount: input.preferredAccount }),\n            now: activeBoundary.now(),\n        ",
                    "after": "    const sticky = input.sessionId === undefined ? undefined : pool.sessionAccounts[input.sessionId];\n    const stickyAccount = pool.automaticPin && sticky && typeof sticky.name === \"string\" && typeof sticky.at === \"number\" &&\n        sticky.at >= activeBoundary.now() - 7 * 24 * 60 * 60_000 ? sticky.name : undefined;\n    yield* runFailover({\n        accounts: pool.accounts,\n        signal,\n        selectFn: (accounts) => selectAccount(accounts, {\n            sessionId: input.sessionId,\n            cliPinnedAccount: input.pinnedAccount,\n            stickyAccount,\n            pinnedAccount: pool.pinnedAccount,\n            accountPriority: pool.accountPriority,\n            ...(input.preferredAccount === undefined ? {} : { preferredAccount: input.preferredAccount }),\n            now: activeBoundary.now(),\n        "
                },
                {
                    "before": "        classify: classifySdkError,\n        store: pool.store,",
                    "after": "        onSuccess: async (slot) => {\n            if (!pool.automaticPin || input.pinnedAccount !== undefined || input.sessionId === undefined)\n                return;\n            const at = activeBoundary.now();\n            const cutoff = at - 7 * 24 * 60 * 60_000;\n            await pool.store.modify(ANTHROPIC_SUBSCRIPTION_PROVIDER_ID, async (current) => {\n                if (current?.type !== \"oauth\")\n                    return current;\n                const retained = Object.entries(current.sessionAccounts ?? {})\n                    .filter(([sessionId, entry]) => sessionId !== input.sessionId && entry && typeof entry.name === \"string\" && typeof entry.at === \"number\" && entry.at >= cutoff)\n                    .sort((left, right) => right[1].at - left[1].at)\n                    .slice(0, 199);\n                return { ...current, sessionAccounts: Object.fromEntries([[input.sessionId, { name: slot.name, at }], ...retained]) };\n            });\n        },\n        classify: classifySdkError,\n        store: pool.store,"
                },
                {
                    "before": "import { isBlockedFor, selectAccount } from \"./affinity.js\";\n",
                    "after": "import { isBlockedFor, selectAccount } from \"./affinity.js\";\nimport { resolvePromptCacheTtlSeconds } from \"@earendil-works/pi-ai\";\nimport { CLAUDE_SDK_OAUTH_API_ID } from \"./api-id.js\";\n"
                },
                {
                    "before": "        sticky.at >= activeBoundary.now() - 7 * 24 * 60 * 60_000 ? sticky.name : undefined;\n",
                    "after": "        sticky.at > activeBoundary.now() - claudeCacheWarmMs() ? sticky.name : undefined;\n"
                },
                {
                    "before": "export async function* queryWithAuthLane(input) {\n",
                    "after": "/** The Claude SDK owns this lane's prompt cache; past its lifetime a session has nothing warm to keep. */\nfunction claudeCacheWarmMs() {\n    const ttlSeconds = resolvePromptCacheTtlSeconds({ api: CLAUDE_SDK_OAUTH_API_ID });\n    return ttlSeconds === undefined ? 7 * 24 * 60 * 60_000 : ttlSeconds * 1000;\n}\nexport async function* queryWithAuthLane(input) {\n"
                }
            ]
        },
        {
            "path": "dist/core/extensions/builtin/anthropic-subscription/config-dir-credentials.js",
            "beforeSha256": "4c1379a948180c225243b5be5aa1fad813731251756fb1f5fa3470772c245636",
            "afterSha256": "5432df03afc57a6ccdff92649cd05adfb3c1f8f4bb9accacc7bdef34ff4c3096",
            "edits": [
                {
                    "before": "            refreshToken: slot.refresh,\n",
                    "after": ""
                }
            ]
        },
        {
            "path": "dist/core/extensions/builtin/anthropic-subscription/session-sync.js",
            "beforeSha256": "75b552c5c7dff85da95e6b1302f17c78113d1880357236bd624127295400c1e8",
            "afterSha256": "bd111b022393b1a38d805bbe6b58a2d8bbe090ad3e1f0afe1db434eb0cc81590",
            "edits": [
                {
                    "before": "export function configFingerprint(options, context, authLane, accountName) {\n    return {\n        systemPromptHash: digest(options.systemPrompt ?? null),",
                    "after": "const GENERATED_DATE_LINE = /\\nCurrent date: \\d{4}-\\d{2}-\\d{2}(?=\\nCurrent working directory: [^\\n]*)/;\nfunction fingerprintSystemPrompt(systemPrompt) {\n    if (typeof systemPrompt !== \"string\")\n        return systemPrompt ?? null;\n    return systemPrompt.replace(GENERATED_DATE_LINE, \"\\nCurrent date: <session-date>\");\n}\nexport function configFingerprint(options, context, authLane, accountName) {\n    return {\n        systemPromptHash: digest(fingerprintSystemPrompt(options.systemPrompt)),"
                },
                {
                    "before": "            accountName,\n            permissionMode: options.permissionMode,",
                    "after": "            accountName,\n            accessToken: options.env?.CLAUDE_CODE_OAUTH_TOKEN,\n            permissionMode: options.permissionMode,"
                }
            ]
        },
        {
            "path": "dist/core/extensions/builtin/anthropic-subscription/stream.js",
            "beforeSha256": "477ec59462bd11ab89b5fcbe018e8f505b7a79a2550aa23f76d0b04e48026d22",
            "afterSha256": "168c16fe2de1bbf9d83b5c4a0d0acec8614b129b78978f2084bb2e3dbfe5d43a",
            "edits": [
                {
                    "before": "pinnedAccount: getSessionClaudeAccountPin(options.sessionId),",
                    "after": "pinnedAccount: getSessionClaudeAccountPin(options.affinitySessionId ?? options.sessionId),"
                },
                {
                    "before": "pinnedAccount: getSessionClaudeAccountPin(options?.sessionId),",
                    "after": "pinnedAccount: getSessionClaudeAccountPin(options?.affinitySessionId ?? options?.sessionId),"
                }
            ]
        },
        {
            "path": "dist/core/credential-pool/failover.js",
            "beforeSha256": "662b223b838244a878f0584c855ad96d7b1f2b5489d4f540c15eb757089073fc",
            "afterSha256": "014a79a2d34e21786930d167aa622d8c8c4ae0f52dd6f3752c739886f8bc29e7",
            "edits": [
                {
                    "before": "            if (committedOutput) {\n                if (terminalEvent !== undefined) {\n                    yield terminalEvent;\n                    return;\n                }\n                throw failure;\n            }",
                    "after": "            if (committedOutput) {\n                if (terminalEvent !== undefined) {\n                    const remaining = (await options.listSlots()).filter((candidate) =>\n                        !attempted.has(candidate.name) && isAvailable(candidate, now()));\n                    yield remaining.length === 0 ? terminalEvent : {\n                        ...terminalEvent,\n                        error: {\n                            ...terminalEvent.error,\n                            diagnostics: [\n                                ...(terminalEvent.error.diagnostics ?? []),\n                                { type: \"credential_pool_remaining\", details: { count: remaining.length } },\n                            ],\n                        },\n                    };\n                    return;\n                }\n                throw failure;\n            }"
                }
            ]
        },
        {
            "path": "dist/core/retry-fallback/settings.js",
            "beforeSha256": "63292c61d7b21c6443baae91b56ec6e517ed0b7fd026b5b7f0912128aecaf23e",
            "afterSha256": "ccf66e0a061fe620838300a25f5428d884e7d908db8083e5fe6a73ed79d9e8fc",
            "edits": [
                {
                    "before": "        revertPolicy: settings?.fallbackRevertPolicy === \"never\" ? \"never\" : \"cooldown-expiry\",",
                    "after": "        revertPolicy: settings?.fallbackRevertPolicy === \"never\" ? \"never\" : \"cooldown-expiry\",\n        // Real sessions carry an explicit policy. Older SDK policy objects without\n        // this field retain their historical internal-request recovery contract.\n        recoveryPolicy: {\n            pauseOnServerError: settings?.pauseOnServerError !== false,\n            preserveInternalFallback: settings?.fallbackRevertPolicy === \"never\",\n        },"
                }
            ]
        },
        {
            "path": "dist/core/settings-manager.js",
            "beforeSha256": "200cb6aa6085edc94a2391677c65327469edefba833e343b2b3aa3a5d796bb9c",
            "afterSha256": "fa6ee50034d1597c65eea8fbf01f6eeff66f1eb0ff3b6cd67a39f57d07d3c5a4",
            "edits": [
                {
                    "before": "    getRetryFallbackSettings() {",
                    "after": "    getRetryPolicySnapshot() {\n        const fallback = this.getRetryFallbackSettings();\n        return {\n            ...structuredClone(this.settings.retry ?? {}),\n            ...this.getRetrySettings(),\n            ...this.getHintPolicySettings(),\n            modelFallback: fallback.modelFallback,\n            fallbackRevertPolicy: fallback.revertPolicy,\n            abortServerSideFallback: this.getAbortServerSideFallback(),\n            pauseOnServerError: fallback.recoveryPolicy?.pauseOnServerError ?? true,\n        };\n    }\n    getRetryFallbackSettings() {"
                }
            ]
        },
        {
            "path": "dist/core/prompt-cache-prefix-request.js",
            "beforeSha256": "94acd969abb17c047df3329152ae9c201f2502df77cfdacf9f14147d7a4c4b5d",
            "afterSha256": "0578b572521500ef2b175f2d9f810acc43448d908ea5286f580e15e38a8c7a0f",
            "edits": [
                {
                    "before": "sources.modelRuntime.prepareSimpleRequest(model, options)",
                    "after": "sources.modelRuntime.prepareSimpleRequest(model, { ...options, signal })"
                }
            ]
        },
        {
            "path": "dist/bundle/chunks/chunk-NTH33AXY.js",
            "beforeSha256": "c173d7b8045d59bdb243151b891e922a2834b580c49a4dc7328b219e084f0d85",
            "afterSha256": "9d656c78b39517ba5fa1e40d1545420696ee828e2ebc066fb87e7dcc6b0106cc",
            "edits": [
                {
                    "before": "getRetryFallbackSettings(){",
                    "after": "getRetryPolicySnapshot() {\n        const fallback = this.getRetryFallbackSettings();\n        return {\n            ...structuredClone(this.settings.retry ?? {}),\n            ...this.getRetrySettings(),\n            ...this.getHintPolicySettings(),\n            modelFallback: fallback.modelFallback,\n            fallbackRevertPolicy: fallback.revertPolicy,\n            abortServerSideFallback: this.getAbortServerSideFallback(),\n            pauseOnServerError: fallback.recoveryPolicy?.pauseOnServerError ?? true,\n        };\n    }\n    getRetryFallbackSettings(){"
                },
                {
                    "before": "function resolveRetryFallbackSettings(",
                    "after": "function unusedOriginalResolveRetryFallbackSettings("
                },
                {
                    "before": "import { createRequire as __piCreateRequire } from \"node:module\"; const require = __piCreateRequire(import.meta.url); { const __piWorkerThreads = require(\"node:worker_threads\"); if (typeof __piWorkerThreads.markAsUncloneable !== \"function\") { __piWorkerThreads.markAsUncloneable = () => {}; } }\n",
                    "after": "import { resolveRetryFallbackSettings } from \"../../core/retry-fallback/settings.js\";\nimport { createRequire as __piCreateRequire } from \"node:module\"; const require = __piCreateRequire(import.meta.url); { const __piWorkerThreads = require(\"node:worker_threads\"); if (typeof __piWorkerThreads.markAsUncloneable !== \"function\") { __piWorkerThreads.markAsUncloneable = () => {}; } }\n"
                }
            ]
        },
        {
            "path": "plugin/extensions/omo-task.js",
            "beforeSha256": "19d132fd11ab51b41fb283358b596e5dc82620938f9e147d20dd1735b82b57e3",
            "afterSha256": "98d361d5fb68a216fbd87fa9af48e3977ee520e93dddf625a1a435a618a98a2c",
            "edits": [
                {
                    "before": "u=function(e,t,n,r){let{SettingsManager:i}=Ps(),o=i.create(e.cwd,e.agentDir,{projectTrusted:e.projectTrusted}),s={...void 0===r?.maxRetries?{}:{maxRetries:r.maxRetries},...void 0===r?.baseDelayMs?{}:{baseDelayMs:r.baseDelayMs}},a=void 0!==t&&void 0!==n&&n.length>0,d=GL(o.getGlobalSettings(),s),l=GL(o.getProjectSettings(),s),c={...d,retry:{...d.retry,modelFallback:a,...s,...a?{fallbackChains:{[t]:n.map(JL)}}:{}}};return i.fromStorage(new KL(c,l))}({cwd:t.cwd,agentDir:t.agentDir??Ps().getAgentDir(),projectTrusted:t.projectTrusted??!1},t.selectedModel,t.fallbackModels,t.retry)",
                    "after": "u=function(e,t,n,r,parentRetry){let{SettingsManager:i}=Ps(),o=i.create(e.cwd,e.agentDir,{projectTrusted:e.projectTrusted}),s={...parentRetry,...void 0===r?.maxRetries?{}:{maxRetries:r.maxRetries},...void 0===r?.baseDelayMs?{}:{baseDelayMs:r.baseDelayMs},...void 0===parentRetry?.provider&&void 0===r?.provider?{}:{provider:{...parentRetry?.provider,...r?.provider}}},a=s.modelFallback!==!1&&void 0!==t&&void 0!==n&&n.length>0,chains=void 0===t?{}:{[t]:(n??[]).map(JL)};for(let index=0;index<(n??[]).length;index++){let candidate=n[index];chains[candidate.provider+\"/\"+candidate.model_id]=n.slice(index+1).map(JL)}let d=GL(o.getGlobalSettings(),s),l=GL(o.getProjectSettings(),s),c={...d,retry:{...d.retry,...s,modelFallback:a,fallbackChains:chains}};return i.fromStorage(new KL(c,l))}({cwd:t.cwd,agentDir:t.agentDir??Ps().getAgentDir(),projectTrusted:t.projectTrusted??!1},t.selectedModel,t.fallbackModels,t.retry,t.modelRuntime?.getSessionRetrySettings(t.parentSessionId))"
                },
                {
                    "before": "if(this.workpools.ownsTask(e.taskId))return!1;if(\"error\"!==e.outcome.status",
                    "after": "if(this.workpools.ownsTask(e.taskId))return!1;if(e.outcome.failure?.message?.startsWith(\"senpi:no-turn-retry:\"))return!1;if(\"error\"!==e.outcome.status"
                }
            ]
        },
        {
            "path": "dist/bundle/cli.js",
            "beforeSha256": "94656f5329073701d2877db5389870dc6720fdbe9674ab538dbf35fcc6ca1679",
            "afterSha256": "e7b8e469f5ad5955cf2e221ba97ec9e8a0ce9c7c697f38b5161b69993a1126ab",
            "edits": [
                {
                    "before": "snapshot=isBundledNode?await prepareRuntimeSnapshot(entryPath,findNodePackageDir(dirname3(entryPath)),getAgentDir()):void 0;",
                    "after": "snapshot=void 0;/* omo-extension repair: run the repaired install in place; a runtime snapshot of this build taken before the repair would keep running the stock bundle */"
                }
            ]
        },
        {
            "path": "node_modules/@earendil-works/pi-tui/dist/terminal.js",
            "beforeSha256": "6a76df4ae1cf7cd6fd4f33f19881a1090907186ee7e38da250163156ea397b54",
            "afterSha256": "c88035ba488a194c741baedf2320c0c630afcbb8261b5588d8ed3e9f165ab204",
            "edits": [
                {
                    "before": "export function parseCursorPositionResponse(sequence) {\n    const match = /^\\x1b\\[\\?(\\d+);(\\d+)(?:;(\\d+))?R$/.exec(sequence);\n    return match\n        ? {\n            row: Number(match[1]),\n            column: Number(match[2]),\n            ...(match[3] === undefined ? {} : { page: Number(match[3]) }),\n        }\n        : undefined;\n}",
                    "after": "export function parseCursorPositionResponse(sequence) {\n    const match = /^\\x1b\\[(?:\\?)?(\\d+);(\\d+)(?:;(\\d+))?R$/.exec(sequence);\n    return match\n        ? {\n            row: Number(match[1]),\n            column: Number(match[2]),\n            ...(match[3] === undefined ? {} : { page: Number(match[3]) }),\n        }\n        : undefined;\n}"
                },
                {
                    "before": "    issueCursorQuery() {\n        if (!this.keyboardNegotiationSettled || !this.cursorQuery || this.cursorQuery.issued)\n            return;\n        this.cursorQuery.issued = true;\n        this.rawWrite(\"\\x1b[?6n\");\n        const pending = this.cursorQuery;\n        if (pending?.tmuxPane !== undefined) {\n            void queryTmuxCursorPosition(pending.tmuxPane, pending.deadline, this.tmuxExecFile).then((position) => {\n                if (this.cursorQuery !== pending)\n                    return;\n                if (Date.now() >= pending.deadline)\n                    this.cursorQueryTimedOut = true;\n                this.settleCursorQuery(this.cursorQueryTimedOut ? undefined : position);\n            });\n        }\n    }",
                    "after": "    issueCursorQuery() {\n        if (!this.keyboardNegotiationSettled || !this.cursorQuery || this.cursorQuery.issued)\n            return;\n        this.cursorQuery.issued = true;\n        this.rawWrite(\"\\x1b[6n\");\n        const pending = this.cursorQuery;\n        if (pending?.tmuxPane !== undefined) {\n            void queryTmuxCursorPosition(pending.tmuxPane, pending.deadline, this.tmuxExecFile).then((position) => {\n                if (this.cursorQuery !== pending)\n                    return;\n                if (Date.now() >= pending.deadline)\n                    this.cursorQueryTimedOut = true;\n                this.settleCursorQuery(this.cursorQueryTimedOut ? undefined : position);\n            });\n        }\n    }"
                }
            ]
        },
        {
            "path": "node_modules/@earendil-works/pi-tui/dist/tui.js",
            "beforeSha256": "9f445fc702adf9bdc3e0fbe33e0a55954c03e2cfa98dbf04d75a10b524cd2267",
            "afterSha256": "d29769e53253f35459c915fc742eb0441bc6a4693faaa073e06ddcdc795273b7",
            "edits": [
                {
                    "before": "    acquireMouseCapture(reason) {\n        const token = Symbol(reason);\n        const first = this.mouseLeases.size === 0;\n        this.mouseLeases.set(token, reason);\n        if (first) {\n            this.mouseWriteUnsubscribe ??= this.terminal.observeExternalWrites?.(() => {\n                this.placementEpoch++;\n                this.mouseExternalWritePending = true;\n            });\n            this.applyMouseTracking(this.mouseCaptureEnabled);\n            this.calibrateMouseAnchor();\n        }\n        return () => {\n            if (!this.mouseLeases.delete(token))\n                return;\n            if (this.mouseLeases.size === 0)\n                this.applyMouseTracking(false);\n        };\n    }\n    resetMouseCaptureState()",
                    "after": "    acquireMouseCapture(reason) {\n        const token = Symbol(reason);\n        const lease = { reason, owner: this };\n        const first = this.mouseLeases.size === 0;\n        this.mouseLeases.set(token, lease);\n        if (first) {\n            this.syncMouseCaptureState();\n            this.calibrateMouseAnchor();\n        }\n        return () => {\n            const owner = lease.owner;\n            if (!owner.mouseLeases.delete(token))\n                return;\n            if (owner.mouseLeases.size === 0)\n                owner.applyMouseTracking(false);\n        };\n    }\n    transferMouseCaptureTo(nextUi) {\n        for (const [token, lease] of this.mouseLeases) {\n            nextUi.mouseLeases.set(token, lease);\n            lease.owner = nextUi;\n        }\n        this.mouseLeases.clear();\n    }\n    syncMouseCaptureState() {\n        if (!this.mouseCaptureEnabled || this.stopped)\n            return;\n        this.mouseWriteUnsubscribe ??= this.terminal.observeExternalWrites?.(() => {\n            this.placementEpoch++;\n            this.mouseExternalWritePending = true;\n        });\n        this.applyMouseTracking(this.mouseCaptureEnabled);\n    }\n    resetMouseCaptureState()"
                },
                {
                    "before": "    start() {\n        this.stopped = false;\n        this.renderRequested = false;\n        this.inputRenderPending = false;\n        this.#lastCursorVisibility = undefined;\n        this.beforeTerminalStart();\n        this.terminal.start((data) => this.handleTerminalInput(data), () => this.requestRender());\n        this.afterTerminalStart();\n        if (process.env.TMUX)\n            this.terminal.write(ENABLE_FOCUS_REPORTING);\n        this.#setCursorVisibility(false);\n        if (this.terminalColorSchemeNotificationsEnabled) {\n            this.terminal.write(\"\\x1b[?2031h\");\n        }\n        this.queryCellSize();\n        this.requestRender();\n    }",
                    "after": "    start() {\n        this.stopped = false;\n        this.renderRequested = false;\n        this.inputRenderPending = false;\n        this.#lastCursorVisibility = undefined;\n        this.beforeTerminalStart();\n        this.terminal.start((data) => this.handleTerminalInput(data), () => this.requestRender());\n        this.afterTerminalStart();\n        this.syncMouseCaptureState();\n        if (process.env.TMUX)\n            this.terminal.write(ENABLE_FOCUS_REPORTING);\n        this.#setCursorVisibility(false);\n        if (this.terminalColorSchemeNotificationsEnabled) {\n            this.terminal.write(\"\\x1b[?2031h\");\n        }\n        this.queryCellSize();\n        this.requestRender();\n    }"
                }
            ]
        },
        {
            "path": "dist/bundle/chunks/chunk-KCVSSFOV.js",
            "beforeSha256": "624601c0c310cac1015b6a367dff4edb187fa6746ca55d4926794928d28b03f2",
            "afterSha256": "46792d1db20bfc723d9d34cdafcc0548b323a57d69c4f7a4957716a189dd3a13",
            "edits": [
                {
                    "before": "function parseCursorPositionResponse(sequence){let match=/^\\x1b\\[\\?(\\d+);(\\d+)(?:;(\\d+))?R$/.exec(sequence);return match?{row:Number(match[1]),column:Number(match[2]),...match[3]===void 0?{}:{page:Number(match[3])}}:void 0}",
                    "after": "function parseCursorPositionResponse(sequence){let match=/^\\x1b\\[(?:\\?)?(\\d+);(\\d+)(?:;(\\d+))?R$/.exec(sequence);return match?{row:Number(match[1]),column:Number(match[2]),...match[3]===void 0?{}:{page:Number(match[3])}}:void 0}"
                },
                {
                    "before": "function isKeyboardProtocolNegotiationSequencePrefix(sequence){return sequence===\"\\x1B[\"||/^\\x1b\\[\\?[\\d;]*$/.test(sequence)}",
                    "after": "function isKeyboardProtocolNegotiationSequencePrefix(sequence){return sequence===\"\\x1B[\"||/^\\x1b\\[(?:\\?)?[\\d;]*$/.test(sequence)}"
                },
                {
                    "before": "issueCursorQuery(){if(!this.keyboardNegotiationSettled||!this.cursorQuery||this.cursorQuery.issued)return;this.cursorQuery.issued=!0,this.rawWrite(\"\\x1B[?6n\");let pending=this.cursorQuery;pending?.tmuxPane!==void 0&&queryTmuxCursorPosition(pending.tmuxPane,pending.deadline,this.tmuxExecFile).then(position=>{this.cursorQuery===pending&&(Date.now()>=pending.deadline&&(this.cursorQueryTimedOut=!0),this.settleCursorQuery(this.cursorQueryTimedOut?void 0:position))})}",
                    "after": "issueCursorQuery(){if(!this.keyboardNegotiationSettled||!this.cursorQuery||this.cursorQuery.issued)return;this.cursorQuery.issued=!0,this.rawWrite(\"\\x1B[6n\");let pending=this.cursorQuery;pending?.tmuxPane!==void 0&&queryTmuxCursorPosition(pending.tmuxPane,pending.deadline,this.tmuxExecFile).then(position=>{this.cursorQuery===pending&&(Date.now()>=pending.deadline&&(this.cursorQueryTimedOut=!0),this.settleCursorQuery(this.cursorQueryTimedOut?void 0:position))})}"
                },
                {
                    "before": "acquireMouseCapture(reason){let token=Symbol(reason),first=this.mouseLeases.size===0;return this.mouseLeases.set(token,reason),first&&(this.mouseWriteUnsubscribe??=this.terminal.observeExternalWrites?.(()=>{this.placementEpoch++,this.mouseExternalWritePending=!0}),this.applyMouseTracking(this.mouseCaptureEnabled),this.calibrateMouseAnchor()),()=>{this.mouseLeases.delete(token)&&this.mouseLeases.size===0&&this.applyMouseTracking(!1)}}",
                    "after": "    acquireMouseCapture(reason) {\n        const token = Symbol(reason);\n        const lease = { reason, owner: this };\n        const first = this.mouseLeases.size === 0;\n        this.mouseLeases.set(token, lease);\n        if (first) {\n            this.syncMouseCaptureState();\n            this.calibrateMouseAnchor();\n        }\n        return () => {\n            const owner = lease.owner;\n            if (!owner.mouseLeases.delete(token))\n                return;\n            if (owner.mouseLeases.size === 0)\n                owner.applyMouseTracking(false);\n        };\n    }\n    transferMouseCaptureTo(nextUi) {\n        for (const [token, lease] of this.mouseLeases) {\n            nextUi.mouseLeases.set(token, lease);\n            lease.owner = nextUi;\n        }\n        this.mouseLeases.clear();\n    }\n    syncMouseCaptureState() {\n        if (!this.mouseCaptureEnabled || this.stopped)\n            return;\n        this.mouseWriteUnsubscribe ??= this.terminal.observeExternalWrites?.(() => {\n            this.placementEpoch++;\n            this.mouseExternalWritePending = true;\n        });\n        this.applyMouseTracking(this.mouseCaptureEnabled);\n    }\n\n"
                },
                {
                    "before": "start(){this.stopped=!1,this.renderRequested=!1,this.inputRenderPending=!1,this.#lastCursorVisibility=void 0,this.beforeTerminalStart(),this.terminal.start(data=>this.handleTerminalInput(data),()=>this.requestRender()),this.afterTerminalStart(),process.env.TMUX&&this.terminal.write(ENABLE_FOCUS_REPORTING),this.#setCursorVisibility(!1),this.terminalColorSchemeNotificationsEnabled&&this.terminal.write(\"\\x1B[?2031h\"),this.queryCellSize(),this.requestRender()}",
                    "after": "start(){this.stopped=!1,this.renderRequested=!1,this.inputRenderPending=!1,this.#lastCursorVisibility=void 0,this.beforeTerminalStart(),this.terminal.start(data=>this.handleTerminalInput(data),()=>this.requestRender()),this.afterTerminalStart(),this.syncMouseCaptureState(),process.env.TMUX&&this.terminal.write(ENABLE_FOCUS_REPORTING),this.#setCursorVisibility(!1),this.terminalColorSchemeNotificationsEnabled&&this.terminal.write(\"\\x1B[?2031h\"),this.queryCellSize(),this.requestRender()}"
                },
                {
                    "before": "resetMouseCaptureState(){this.mouseLeases.clear(),",
                    "after": "resetMouseCaptureState(preserveLeases=!1){preserveLeases||this.mouseLeases.clear(),"
                },
                {
                    "before": "this.beforeTerminalStop(options),this.resetMouseCaptureState(),",
                    "after": "this.beforeTerminalStop(options),this.resetMouseCaptureState(!0),"
                }
            ]
        },
        {
            "path": "dist/core/credential-pool/rotation-slots.js",
            "beforeSha256": "e18dd1ec9523122679896bc38a0363e0d42da9dcb0e4b6be424687db647b3416",
            "afterSha256": "cf4d111400d99a0189bc96bc2b4ca73d033bc81eab23f5870bc21bb2e864035f",
            "edits": [
                {
                    "before": "function overlayModelBlock(slot, until) {",
                    "after": "async function acquireRotationLease(sources, lane, name, ownedLeases) {\n    const { repository, providerId } = sources;\n    const key = `${lane}\\0${name}`;\n    const leaseId = ownedLeases?.get(key);\n    const now = (sources.now ?? Date.now)();\n    let lease;\n    if (leaseId !== undefined) {\n        // Reuse only this request's live probe, atomically and without extending it.\n        await repository.mutateSlotState(providerId, lane, name, (current) => {\n            if (current?.blockedUntil !== undefined && current.blockedUntil <= now &&\n                current.lease?.id === leaseId && current.lease.expiresAt > now &&\n                current.blockReason !== \"auth_error\") {\n                lease = { leaseId, expiresAt: current.lease.expiresAt };\n            }\n            return current;\n        });\n    }\n    lease ??= await acquireHalfOpenLease(repository, providerId, lane, name, { now });\n    if (lease)\n        ownedLeases?.set(key, lease.leaseId);\n    return lease;\n}\nfunction overlayModelBlock(slot, until) {"
                },
                {
                    "before": "const lease = await acquireHalfOpenLease(repository, providerId, \"stored\", slot.name, {\n                    now: (sources.now ?? Date.now)(),\n                });",
                    "after": "const lease = await acquireRotationLease(sources, \"stored\", slot.name, options.ownedLeases);"
                },
                {
                    "before": "const namedSlots = await listEnvRotationSlots(namedSources, policySlots, acquireLeases, modelId);",
                    "after": "const namedSlots = await listEnvRotationSlots(namedSources, policySlots, acquireLeases, modelId, options.ownedLeases);"
                },
                {
                    "before": "return listEnvRotationSlots(sources, envSlots, acquireLeases, modelId);\n}\nasync function listEnvRotationSlots(sources, envSlots, acquireLeases, modelId) {",
                    "after": "return listEnvRotationSlots(sources, envSlots, acquireLeases, modelId, options.ownedLeases);\n}\nasync function listEnvRotationSlots(sources, envSlots, acquireLeases, modelId, ownedLeases) {"
                },
                {
                    "before": "const lease = await acquireHalfOpenLease(repository, providerId, \"env\", slot.name, {\n                now: (sources.now ?? Date.now)(),\n            });",
                    "after": "const lease = await acquireRotationLease(sources, \"env\", slot.name, ownedLeases);"
                }
            ]
        },
        {
            "path": "dist/core/retry-fallback/provider-recovery.js",
            "beforeSha256": null,
            "afterSha256": "53c1b1e828dd42b86b35d90ad4da7f98a14d0b7581eee70ffd6fb7ed16b2fd7f",
            "edits": [],
            "content": "import { createHash } from \"node:crypto\";\n/**\n * Fingerprint of what can bring a provider back after it refused to serve: its stored\n * credentials (a re-login, an added account, a pin change) and which of its pool slots\n * are blocked right now (a block cleared early, or one that simply expired).\n */\nexport async function providerRecoveryRevision(runtime, provider) {\n    try {\n        const credential = await runtime?.credentials?.read?.(provider);\n        const pool = await runtime?.loadCredentialPool?.();\n        const slots = pool ? await pool.repository.listSlots(provider, \"stored\") : {};\n        const now = Date.now();\n        const blocked = Object.entries(slots ?? {})\n            .filter(([, slot]) => typeof slot?.blockedUntil === \"number\" && slot.blockedUntil > now)\n            .map(([name]) => name)\n            .sort();\n        return createHash(\"sha256\").update(JSON.stringify({ credential: credential ?? null, blocked })).digest(\"hex\");\n    }\n    catch {\n        return undefined;\n    }\n}\n/**\n * Session fallback state outlives the failure that created it: a billing pin never\n * releases and a usage-limit suppression lasts until the reported reset. When the\n * original provider has changed since the switch, release both so the turn boundary\n * can revert to it. A refusal pin concerns the conversation, not the provider.\n */\nexport async function releaseOnProviderRecovery(controller, state) {\n    if (state.pinnedByRefusal || state.originalRevision === undefined || !controller.deps.recoveryRevision)\n        return false;\n    const slash = state.originalSelector.indexOf(\"/\");\n    if (slash <= 0)\n        return false;\n    const provider = state.originalSelector.slice(0, slash);\n    const revision = await controller.deps.recoveryRevision(provider);\n    if (revision === undefined || revision === state.originalRevision)\n        return false;\n    state.originalRevision = revision;\n    state.pinnedByBilling = false;\n    state.pinned = false;\n    controller.deps.cooldowns.clear(state.originalSelector);\n    const model = controller.deps.registry.find(provider, state.originalSelector.slice(slash + 1));\n    if (model)\n        controller.unusable.clear(model);\n    controller.deps.circuits?.close(state.originalSelector);\n    controller.deps.logger.info(\"fallback_original_recovered\", { originalSelector: state.originalSelector, provider });\n    return true;\n}\n"
        },
        {
            "path": "dist/core/retry-fallback/controller.js",
            "beforeSha256": "42df51954274247ada18cb0d72539197ca590d32042ef4f1a8ffb47666fa5e09",
            "afterSha256": "0042503660c9369846293d9d812e18198e3d3504a827516e99a09af6ea47b88f",
            "edits": [
                {
                    "before": "import { pinAfterSwitch } from \"./pin.js\";\n",
                    "after": "import { pinAfterSwitch } from \"./pin.js\";\nimport { releaseOnProviderRecovery } from \"./provider-recovery.js\";\n"
                },
                {
                    "before": "        if (!state || state.pinned || !current)\n            return false;\n        const selector = parseFallbackSelector(state.originalSelector, this.deps.registry);",
                    "after": "        if (!state || !current)\n            return false;\n        // A re-login or a quota reset makes a billing pin or usage-limit suppression stale.\n        await releaseOnProviderRecovery(this, state);\n        if (state.pinned)\n            return false;\n        const selector = parseFallbackSelector(state.originalSelector, this.deps.registry);"
                },
                {
                    "before": "        const prior = this.state;\n        this.state = {\n            chainKey: candidate.chainKey,\n",
                    "after": "        const prior = this.state;\n        const originalRevision = prior ? prior.originalRevision : await this.deps.recoveryRevision?.(current.model.provider);\n        this.state = {\n            originalRevision,\n            chainKey: candidate.chainKey,\n"
                }
            ]
        }
    ],
    "omoVersion": "5.1.28",
    "tuiVersion": "2026.10.10-10",
    "scope": "account-routing"
};
