export const recipe = {
    "engineVersion": "2026.10.27-1",
    "aiVersion": "2026.10.27-1",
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
            "beforeSha256": "b711bd77d8237e196b943f9fe5fc411275adad472ec5a801aa77a7183a3c2812",
            "afterSha256": "92d9a9ed56904aea37f5067a019a655ee2f1c749987ac7bc99ddb107def371fe",
            "edits": [
                {
                    "before": "ort { createHash, randomUUID } from \"node:crypto\";\nimport { applyAccountOrder, rendezvousOrder } from \"@earendil-works/pi-ai/auth/pool/select\";\n",
                    "after": "ort { createHash, randomUUID } from \"node:crypto\";\nimport { normalizeProviderId } from \"@earendil-works/pi-ai\";\nimport { emitAccountSwitch } from \"./account-notices.js\";\nimport { admitCodexQuota, preferredCodexQuotaTier } from \"./codex-quota.js\";\nimport { applyAccountOrder, rendezvousOrder } from \"@earendil-works/pi-ai/auth/pool/select\";\n"
                },
                {
                    "before": "export function streamWithCredentialRotation(options) {\n    const { sources, runAttempt } = options;\n    const hasher = options.hasher ?? sh",
                    "after": "export function streamWithCredentialRotation(options) {\n    return runRotation({\n        ...options,\n        isCommittedOutput: isCommittedRotationOutput,\n        isStreamStart: isRotationStreamStart,\n        errorFromEvent: rotationErrorFromEvent,\n    });\n}\n/** Non-streaming provider requests share the same admission, health, and notices. */\nexport async function requestWithCredentialRotation(options) {\n    let result;\n    for await (const event of runRotation({\n        ...options,\n        runAttempt: async function* (slot) {\n            yield { value: await options.runAttempt(slot) };\n        },\n        isCommittedOutput: () => true,\n        isStreamStart: () => false,\n    })) {\n        result = event;\n    }\n    if (!result)\n        throw new Error(\"Credential request completed without a result\");\n    return result.value;\n}\nasync function* runRotation(options) {\n    const { sources, runAttempt } = options;\n    const hasher = options.hasher ?? sh"
                },
                {
                    "before": "ity !== false;\n    const pooled = sources.credential;\n    const now = sources.now ?? Date.now;\n    return runCredentialFailover({\n        listSlots: () => listRotationSlots(sources, options.modelId === undefined ? {} : { modelId: options.modelId }),\n        select: (candidates) => {\n            const pinned = candidates.find((candidate) => candidate.pinned === true);\n            if (pinned)\n                return pinned;\n            const ranked = useAffinity ? rendezvousOrder(affinityKey, candidates, hasher) : candidates;\n            const ordered = applyAccountOrder(pooled?.order, ranked);\n            const winner = ordered[0];\n            if (!winner)\n                throw new Error(\"credential rotation selected from an empty candidate set\");\n            return winner;\n        },\n        runAttempt,\n        isCommittedOutput: isCommittedRotationOutput,\n        isStreamStart: isRotationStreamStart,\n        errorFromEvent: rotationErrorFromEvent,\n        classify: (error, context) => classif",
                    "after": "ity !== false;\n    const pooled = sources.credential;\n    const now = sources.now ?? Date.now;\n    const selectionKey = `${sources.providerId}\\0${sources.sessionId ?? affinityKey}`;\n    let previous = sources.selectionState?.get(selectionKey);\n    let previousFailure;\n    let admitted = [];\n    const codexProvider = normalizeProviderId(sources.providerId) === \"chatgpt-subscription\";\n    const ownedLeases = new Map();\n    try {\n    yield* runCredentialFailover({\n        listSlots: async () => {\n            const slots = await listRotationSlots(sources, { ...(options.modelId === undefined ? {} : { modelId: options.modelId }), ownedLeases });\n            // A different caller's probe lease hides a generation candidate, not\n            // its remaining normal quota. Assess the full inventory before filtering.\n            const inventory = codexProvider ? await listRotationSlots(sources, { acquireLeases: false }) : slots;\n            previous ??=\n                inventory.find((slot) => slot.pinned)?.name ??\n                    (useAffinity ? rendezvousOrder(affinityKey, inventory, hasher) : inventory)[0]?.name;\n            admitted = await admitCodexQuota(sources, inventory);\n            return admitted.filter((slot) => slots.some((candidate) => candidate.name === slot.name && candidate.lane === slot.lane));\n        },\n        select: (candidates) => {\n            candidates = preferredCodexQuotaTier(candidates);\n            const pinned = candidates.find((candidate) => candidate.pinned === true);\n            const rankedByAffinity = useAffinity ? rendezvousOrder(affinityKey, candidates, hasher) : candidates;\n            const ordered = applyAccountOrder(pooled?.order, rankedByAffinity);\n            const winner = pinned ?? ordered[0];\n            if (!winner)\n                throw new Error(\"credential rotation selected from an empty candidate set\");\n            if (codexProvider && previous && previous !== winner.name) {\n                const prior = admitted.find((slot) => slot.name === previous);\n                const reason = previousFailure ??\n                    (prior?.quotaUnavailable\n                        ? \"quota unavailable\"\n                        : prior?.blockReason === \"rate_limit\"\n                            ? \"cooldown\"\n                            : prior?.blockReason === \"account_disabled\"\n                                ? \"quota exhausted\"\n                                : (prior?.blockReason ?? \"account selection\"));\n                emitAccountSwitch({\n                    type: \"account_failover\",\n                    provider: sources.providerId,\n                    from: previous,\n                    to: winner.name,\n                    reason: winner.quotaTier === 1 ? `${reason}; using extra usage` : reason,\n                    sessionId: sources.sessionId,\n                    source: sources.source,\n                });\n            }\n            previous = winner.name;\n            previousFailure = undefined;\n            sources.selectionState?.set(selectionKey, winner.name);\n            return winner;\n        },\n        onRotate: ({ slot, block }) => {\n            previous = slot.name;\n            previousFailure = block.reason;\n        },\n        runAttempt,\n        isCommittedOutput: options.isCommittedOutput,\n        isStreamStart: options.isStreamStart,\n        errorFromEvent: options.errorFromEvent,\n        classify: (error, context) => classif"
                },
                {
                    "before": "tate(sources.providerId, slot.lane, slot.name, (current) => current\n                ? {\n                    ...current,\n                    last",
                    "after": "tate(sources.providerId, slot.lane, slot.name, (current) => {\n                if (current?.lease && current.lease.id !== ownedLeases.get(`${slot.lane}\\0${slot.name}`))\n                    return current;\n                return current\n                ? {\n                    ...current,\n                    last"
                },
                {
                    "before": ",\n                }\n                : undefined));\n        },\n        persistBlock: async (slot, block) => {",
                    "after": ",\n                }\n                : undefined;\n            }));\n        },\n        persistBlock: async (slot, block) => {"
                },
                {
                    "before": "tate(sources.providerId, slot.lane, slot.name, (current) => blockPatch(block, current, now(), revision, sources.policy, options.modelId)));\n        },\n        now,\n    });\n}\n//# sourceMappingURL=rotation-stream.js.map",
                    "after": "tate(sources.providerId, slot.lane, slot.name, (current) => {\n                if (current?.lease && current.lease.id !== ownedLeases.get(`${slot.lane}\\0${slot.name}`))\n                    return current;\n                return blockPatch(block, current, now(), revision, sources.policy, options.modelId);\n            }));\n        },\n        now,\n    });\n    }\n    finally {\n        for (const [key, leaseId] of ownedLeases) {\n            const [lane, name] = key.split(\"\\0\");\n            await writeHealthUnlessStoreBusy(`lease release on ${name}`, () => sources.repository.mutateSlotState(sources.providerId, lane, name, (current) => current?.lease?.id === leaseId ? { ...current, lease: undefined } : current));\n        }\n    }\n}\n//# sourceMappingURL=rotation-stream.js.map\n"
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
                },
                {
                    "before": "            admitted = await admitCodexQuota(sources, inventory);\n",
                    "after": "            admitted = await admitCodexQuota(sources, inventory);\n            // WHAM proved every account exhausted, rather than an unknown quota or a busy lease.\n            // Preserve that account-wide verdict for the native model-fallback controller.\n            if (admitted.length > 0 && admitted.every((slot) =>\n                slot.blockReason === \"account_disabled\" && slot.quotaUnavailable === false))\n                throw new Error(\"No credential slots available: ChatGPT usage limit has been reached\");\n"
                },
                {
                    "before": "return admitted.filter((slot) => slots.some((candidate) => candidate.name === slot.name && candidate.lane === slot.lane));",
                    "after": "const admittedBySlot = new Map(admitted.map((slot) => [`${slot.lane}\\0${slot.name}`, slot]));\n            return slots.flatMap((candidate) => {\n                const assessment = admittedBySlot.get(`${candidate.lane}\\0${candidate.name}`);\n                if (!assessment)\n                    return [];\n                return [{\n                    ...candidate,\n                    ...(assessment.quotaTier === undefined ? {} : { quotaTier: assessment.quotaTier }),\n                    ...(assessment.quotaUnavailable === undefined ? {} : { quotaUnavailable: assessment.quotaUnavailable }),\n                    ...(assessment.quotaAdmissionFailed === undefined ? {} : { quotaAdmissionFailed: assessment.quotaAdmissionFailed }),\n                    ...(assessment.blockReason === \"account_disabled\" ? { blockReason: assessment.blockReason } : {}),\n                }];\n            });"
                }
            ],
            "superseded": [
                {
                    "afterSha256": "3c062973085d9ed357516f4efe748c550f7c1dda5abf889215103a9215ece386",
                    "edits": [
                        {
                            "before": "return admitted.filter((slot) => slots.some((candidate) => candidate.name === slot.name && candidate.lane === slot.lane));",
                            "after": "const admittedBySlot = new Map(admitted.map((slot) => [`${slot.lane}\\0${slot.name}`, slot]));\n            return slots.flatMap((candidate) => {\n                const assessment = admittedBySlot.get(`${candidate.lane}\\0${candidate.name}`);\n                if (!assessment)\n                    return [];\n                return [{\n                    ...candidate,\n                    ...(assessment.quotaTier === undefined ? {} : { quotaTier: assessment.quotaTier }),\n                    ...(assessment.quotaUnavailable === undefined ? {} : { quotaUnavailable: assessment.quotaUnavailable }),\n                    ...(assessment.quotaAdmissionFailed === undefined ? {} : { quotaAdmissionFailed: assessment.quotaAdmissionFailed }),\n                    ...(assessment.blockReason === \"account_disabled\" ? { blockReason: assessment.blockReason } : {}),\n                }];\n            });"
                        }
                    ]
                }
            ]
        },
        {
            "path": "dist/core/credential-pool/classify.js",
            "beforeSha256": "4517872f453ee7b70d3890a53a195800db4a0a453123632fc75e2f8b9abf2cc8",
            "afterSha256": "157e85ab6188660f5628bc74b0f4a41476cccd53f22d5aae5507f42239056f14",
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
                    "before": "    if (status === 402 || (!providerFault && BILLING_TEXT.test(text))) {",
                    "after": "    // Entitlement is model-specific: try sibling accounts, but do not disable\n    // this credential for cheaper models served by the same provider.\n    if (/\\busage_not_included\\b/i.test(text))\n        return { kind: \"failover\", block: { reason: \"account_disabled\", scope: \"request\" } };\n    if (status === 402 || (!providerFault && BILLING_TEXT.test(text))) {"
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
                    "before": "    if (status === 401 || (!providerFault && status !== 429 && INVALID_KEY_TEXT.test(text))) {\n",
                    "after": "    if (status === 401 || (!providerFault && status !== 429 && (INVALID_KEY_TEXT.test(text) || REVOKED_TOKEN_TEXT.test(text)))) {\n"
                }
            ]
        },
        {
            "path": "dist/core/model-runtime.js",
            "beforeSha256": "93390b951a8282d42d0a7ab69c44b8180d1647bcd1e163d3961c76b884ad8463",
            "afterSha256": "1e60620e7529e9379489f0df93c727e4945b093d61b126486f8a11593ec17301",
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
                    "before": "        this.credentialOperations = new Map();",
                    "after": "        this.credentialOperations = new Map();\n        this.credentialSelectionState = new Map();"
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
            "afterSha256": "50ee4c5c39139ab4c8e7a13c74949a2d99df7d949dc9cdc2b72fcaa0a4ba5bcc",
            "edits": [],
            "content": "import { clampThinkingLevel, isContextOverflow, lazyStream, normalizeProviderId, } from \"@earendil-works/pi-ai\";\nimport { getAgentDir } from \"../config.js\";\nimport { RetryFallbackController } from \"./retry-fallback/controller.js\";\nimport { SelectorCooldowns } from \"./retry-fallback/cooldown.js\";\nimport { rungSelector } from \"./retry-fallback/chains.js\";\nimport { createFallbackLogger } from \"./retry-fallback/log.js\";\nimport { isCommittedRotationOutput, isRotationStreamStart } from \"./credential-pool/rotation-events.js\";\nimport { isServerSideFailure } from \"./credential-pool/classify.js\";\nconst cooldownsByRuntime = new WeakMap();\nconst recoveryByRuntime = new WeakMap();\nexport function clearInternalModelRecovery(runtime, sessionId) {\n    recoveryByRuntime.get(runtime)?.delete(sessionId);\n}\nexport function streamInternalModel(runtime, model, context, options = {}, config = {}) {\n    let effectiveOptions = options;\n    if (config.authOrigin === \"snapshot\" || (normalizeProviderId(model.provider) === \"chatgpt-subscription\" && runtime.isUsingOAuth(model.provider))) {\n        const { apiKey, ...neutral } = effectiveOptions;\n        effectiveOptions = neutral;\n    }\n    const settings = config.settings;\n    const recoveryPolicy = settings?.getRetryFallbackSettings().recoveryPolicy;\n    // Without a session fallback policy, preserve the native stream and its\n    // original rejection/cancellation semantics after removing the OAuth snapshot.\n    if (!settings?.getRetryFallbackSettings().modelFallback) {\n        return config.streamFn\n            ? config.streamFn(model, context, effectiveOptions)\n            : runtime.streamSimple(model, context, effectiveOptions);\n    }\n    const agentDir = config.agentDir ?? getAgentDir();\n    let cooldowns = config.cooldowns ?? cooldownsByRuntime.get(runtime);\n    if (!cooldowns) {\n        cooldowns = new SelectorCooldowns(Date.now);\n        cooldownsByRuntime.set(runtime, cooldowns);\n    }\n    const initialThinking = options.reasoning ?? options.reasoningEffort ?? \"off\";\n    let current = { model, thinkingLevel: initialThinking };\n    const needsImages = context.messages.some((message) => Array.isArray(message.content) && message.content.some((part) => part.type === \"image\"));\n    const affinity = options.affinitySessionId ?? options.sessionId;\n    let recovery;\n    if (recoveryPolicy?.preserveInternalFallback && affinity !== undefined) {\n        let sessions = recoveryByRuntime.get(runtime);\n        if (!sessions) {\n            sessions = new Map();\n            recoveryByRuntime.set(runtime, sessions);\n        }\n        recovery = sessions.get(affinity);\n        if (!recovery) {\n            recovery = new Map();\n            sessions.set(affinity, recovery);\n        }\n    }\n    const recoveryKey = JSON.stringify([options.purpose, model.provider, model.id, initialThinking, needsImages]);\n    const controller = new RetryFallbackController({\n        getSettings: () => settings.getRetryFallbackSettings(),\n        registry: {\n            find: (provider, id) => {\n                const candidate = runtime.getModel(provider, id);\n                return needsImages && !candidate?.input.includes(\"image\") ? undefined : candidate;\n            },\n            getAll: () => [...runtime.getModels()],\n            isUsingOAuth: (candidate) => runtime.isUsingOAuth(candidate.provider),\n            isFallbackEligible: (candidate) => runtime.isFallbackEligible(candidate.provider),\n        },\n        cooldowns,\n        logger: createFallbackLogger(agentDir),\n        getCurrentSelector: () => current,\n        isAuthAvailable: (provider) => runtime.hasConfiguredAuth(provider),\n        switchModel: async (next, thinkingLevel) => {\n            current = { model: next, thinkingLevel };\n        },\n        emit: (event) => {\n            if (event.type !== \"retry_fallback_applied\")\n                return;\n            config.notify?.({\n                ...event,\n                type: \"internal_model_fallback\",\n                source: effectiveOptions.purpose ?? \"internal\",\n            });\n        },\n    });\n    if (!controller.hasConfiguredChain()) {\n        return config.streamFn\n            ? config.streamFn(model, context, effectiveOptions)\n            : runtime.streamSimple(model, context, effectiveOptions);\n    }\n    const retained = recovery?.get(recoveryKey);\n    if (retained) {\n        const available = runtime.getModel(retained.current.model.provider, retained.current.model.id);\n        if (available && runtime.hasConfiguredAuth(available.provider)) {\n            current = { model: available, thinkingLevel: retained.current.thinkingLevel };\n            controller.state = retained.state;\n        }\n    }\n    return lazyStream(model, async () => (async function* () {\n        let emittedStart = false;\n        if (controller.isProviderSpent(current.model.provider) ||\n            cooldowns.isSuppressed(`${current.model.provider}/${current.model.id}`) ||\n            cooldowns.isSuppressed(rungSelector({ provider: current.model.provider, id: current.model.id,\n                thinkingLevel: clampThinkingLevel(current.model, current.thinkingLevel) }))) {\n            if (!(await controller.tryFallback(\"cooldown\", { errorMessage: \"Model is in cooldown\" }))) {\n                throw new Error(\"Internal model and its fallback chain are unavailable\");\n            }\n        }\n        while (true) {\n            effectiveOptions.signal?.throwIfAborted();\n            const changed = current.model.provider !== model.provider || current.model.id !== model.id ||\n                current.thinkingLevel !== initialThinking;\n            const { apiKey, headers, extraBody, env, reasoningEffort, reasoning, ...neutral } = effectiveOptions;\n            const requestOptions = changed\n                ? {\n                    ...neutral,\n                    reasoning: current.thinkingLevel,\n                    maxRetries: 0,\n                }\n                : effectiveOptions;\n            let committed = false;\n            let failure;\n            try {\n                const stream = changed || !config.streamFn\n                    ? runtime.streamSimple(current.model, context, requestOptions)\n                    : await config.streamFn(current.model, context, requestOptions);\n                for await (const event of stream) {\n                    if (event.type === \"error\") {\n                        failure = event;\n                        break;\n                    }\n                    committed ||= isCommittedRotationOutput(event);\n                    if (isRotationStreamStart(event)) {\n                        if (emittedStart)\n                            continue;\n                        emittedStart = true;\n                    }\n                    if (event.type === \"done\")\n                        recovery?.set(recoveryKey, { current, state: controller.activeState });\n                    yield event;\n                }\n            }\n            catch (error) {\n                if (!effectiveOptions.signal?.aborted && recoveryPolicy?.pauseOnServerError && isServerSideFailure(error))\n                    throw new Error(\"senpi:no-turn-retry: Paused on provider server error: \" + (error instanceof Error ? error.message : String(error)), { cause: error });\n                if (committed || effectiveOptions.signal?.aborted ||\n                    error?.name === \"AbortError\" ||\n                    (error instanceof Error ? error.message : String(error)).startsWith(\"senpi:no-turn-retry:\") ||\n                    (recoveryPolicy?.pauseOnServerError && isServerSideFailure(error)) ||\n                    !(await controller.tryFallback(\"hard-error\", { errorMessage: error instanceof Error ? error.message : String(error) })))\n                    throw error;\n                continue;\n            }\n            if (!failure)\n                return;\n            const error = failure.error;\n            if (recoveryPolicy?.pauseOnServerError && isServerSideFailure(error) &&\n                !error.errorMessage?.startsWith(\"senpi:no-turn-retry:\"))\n                error.errorMessage = \"senpi:no-turn-retry: Paused on provider server error: \" + (error.errorMessage ?? \"Unknown provider failure\");\n            if (committed ||\n                effectiveOptions.signal?.aborted ||\n                error.errorMessage?.startsWith(\"senpi:no-turn-retry:\") ||\n                (recoveryPolicy?.pauseOnServerError && isServerSideFailure(error)) ||\n                isContextOverflow(error, current.model.contextWindow) ||\n                !(await controller.tryFallback(\"hard-error\", { errorMessage: error.errorMessage }))) {\n                yield failure;\n                return;\n            }\n        }\n    })());\n}\n//# sourceMappingURL=internal-model-request.js.map\n"
        },
        {
            "path": "dist/core/agent-session.js",
            "beforeSha256": "6bc07b317862db56e6277767320673ac87cdc637751f365c00ad861df39f22e0",
            "afterSha256": "4763ec2b112171974f3ee043ba274ac060b4bfe1fca94a071f2c044e2fb63658",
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
                    "before": "        this._logSessionEvent(event);\n        if (event.type === \"entry_appended\") {",
                    "after": "        this._logSessionEvent(event);\n        if (event.type === \"account_failover\") {\n            emitAccountSwitch(event, this._eventListeners);\n            return;\n        }\n        if (event.type === \"entry_appended\") {"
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
                    "before": "            this._overflowRecoveryRungs = 0;\n            this._retryFallback.resetTurn();",
                    "after": "            this._overflowRecoveryRungs = 0;\n            this._retryFallback.resetTurn();\n            this._credentialRecoveryBudget = undefined;"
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
                    "before": "        else if (sameModelRemint) {\n",
                    "after": "        else if (credentialPoolRecoveryCount(message) > 0 && (this._credentialRecoveryBudget ?? credentialPoolRecoveryCount(message)) > 0) {\n            const remainingAccounts = credentialPoolRecoveryCount(message);\n            this._credentialRecoveryBudget = (this._credentialRecoveryBudget ?? remainingAccounts) - 1;\n            this._retryAttempt = 1;\n            sameModelNativeRecovery = true;\n            is429TierRouted = true;\n        }\n        else if (sameModelRemint) {\n"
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
                    "before": "    dispose() {\n        this._disposed = true;",
                    "after": "    dispose() {\n        this._modelRuntime.bindSessionRetrySettings(this.sessionId, undefined);\n        clearInternalModelRecovery(this._modelRuntime, this.sessionId);\n        this._disposed = true;"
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
                    "before": "import { joinUserTextBlocks, keepsTextBlocksVerbatim, userMessageText, userTextContent } from \"./user-text-blocks.js\";\n",
                    "after": "import { providerRecoveryRevision } from \"./retry-fallback/provider-recovery.js\";\nimport { joinUserTextBlocks, keepsTextBlocksVerbatim, userMessageText, userTextContent } from \"./user-text-blocks.js\";\n"
                },
                {
                    "before": "            isAuthAvailable: (provider) => this._modelRuntime.hasConfiguredAuth(provider),\n        });\n        this._probeBackScheduler = ",
                    "after": "            isAuthAvailable: (provider) => this._modelRuntime.hasConfiguredAuth(provider),\n            recoveryRevision: (provider) => providerRecoveryRevision(this._modelRuntime, provider),\n        });\n        this._probeBackScheduler = "
                }
            ]
        },
        {
            "path": "dist/core/extensions/builtin/btw/index.js",
            "beforeSha256": "aa4bbc290f3c46af2fa4ab729905583c00f59149cb3ce09ed3161a3583fba1d0",
            "afterSha256": "dcb16e86117b12ec7cb0db68ddd0f375a7104260eef4fd5a3e80f267d3de358d",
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
                    "before": "streamFn: (streamModel, streamContext, options) => ctx.modelRegistry.modelRuntime.streamSimple(streamModel, streamContext, {\n                        ...options,\n                        cwd: ctx.cwd,\n                    }),",
                    "after": "streamFn: (streamModel, streamContext, options) => streamInternalModel(ctx.modelRegistry.modelRuntime, streamModel, streamContext, {\n                        ...options,\n                        cwd: ctx.cwd,\n                        purpose: \"side query\",\n                        affinitySessionId: sessionId,\n                    }, {\n                        agentDir: ctx.agentDir,\n                        settings: ctx.sessionSettings,\n                        notify: (event) => ctx.ui.notify(`Side query model fallback: ${event.from} -> ${event.to}`, \"warning\"),\n                    }),"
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
            "beforeSha256": "a1453fb293e2eef6508b9809e1dcecc0ee243e4dcd7a4ce4cfa520e9cc7125ee",
            "afterSha256": "db3f29d5486e2db80316c70b54d8a543d27358df55fad804dc1c592a37cd066f",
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
                    "before": "_AT_SYSTEM_PROMPT, messages: [userMessage] }, {\n            cwd: ctx.cwd,",
                    "after": "_AT_SYSTEM_PROMPT, messages: [userMessage] }, {\n            cwd: ctx.cwd,\n            apiKey: auth.apiKey,\n            headers: auth.headers,\n            extraBody: auth.extraBody,"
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
            "beforeSha256": "7b03f8260171264b833cc7175232512e11f3fad6e93ca58544641c0403f580da",
            "afterSha256": "cc4f108b957af4890356c1b62a3a79259e2210c3623137804adf3d60c64669e4",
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
                    "before": "s }, request.sessionId);\n    if (!requestHeaders) {\n        emit?.({\n            version: 1,\n            act",
                    "after": "s }, request.sessionId);\n    if (!requestHeaders && !rotateCredentials) {\n        emit?.({\n            version: 1,\n            act"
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
                    "after": ",\n        }),\n        run: async (signal) => {\n            const execute = async (prepared) => {\n                const selectedModel = prepared?.model ?? requestModel;\n                const headers = prepared\n                    ? createOpenAiRemoteCompactionHeaders(selectedModel, { apiKey: prepared.options.apiKey, headers: prepared.options.headers }, request.sessionId)\n                    : requestHeaders;\n                if (!headers) {\n                    emit?.({\n                        version: 1,\n                        action: \"remote_fallback\",\n                        route: \"builtin.compaction.openai_remote\",\n                        requestId: event.requestId,\n                        modelId: requestModel.id,\n                        reason: \"missing-openai-auth\",\n                        transport: \"compact-endpoint\",\n                    });\n                    return undefined;\n                }\n                const resolvedOrigin = prepared ? openAiRemoteCompactionOrigin(selectedModel, headers) : origin;\n                if (!resolvedOrigin) {\n                    emit?.({\n                        version: 1,\n                        action: \"remote_fallback\",\n                        route: \"builtin.compaction.openai_remote\",\n                        requestId: event.requestId,\n                        modelId: requestModel.id,\n                        reason: MISSING_REMOTE_REPLAY_ORIGIN_REASON,\n                        transport: \"compact-endpoint\",\n                    });\n                    return undefined;\n                }\n                let selectedRequest = transformedRequest;\n                if (prepared) {\n                    const body = { ...request.body, ...prepared.options.extraBody, model: selectedModel.id };\n                    const payload = providerRequest ? await providerRequest.transformPayload(body) : body;\n                    if (!isOpenAiCompactBody(payload)) {\n                        emit?.({\n                            version: 1,\n                            action: \"remote_fallback\",\n                            route: \"builtin.compaction.openai_remote\",\n                            requestId: event.requestId,\n                            modelId: selectedModel.id,\n                            reason: INVALID_COMPACT_REQUEST_PAYLOAD_REASON,\n                            transport: \"compact-endpoint\",\n                        });\n                        return undefined;\n                    }\n                    selectedRequest = { ...request, body: payload };\n                }\n                let credentialFailure;\n                const result = await runOpenAiCompactEndpointCompaction({\n                    fetchImpl: async (...args) => {\n                        const response = await (dependencies.fetch ?? fetch)(...args);\n                        if (prepared && [401, 402, 403, 429].includes(response.status)) {\n                            const hint = response.headers.get(\"retry-after\");\n                            credentialFailure = Object.assign(new Error(`${response.status}: ${await response.clone().text()}${hint ? ` (retry-after: ${hint})` : \"\"}`), { status: response.status });\n                        }\n                        return response;\n                    },\n                    headers,\n                    model: selectedModel,\n                    request: selectedRequest,\n                    requestId: event.requestId,\n                    signal,\n                    firstKeptEntryId: event.preparation.firstKeptEntryId,\n                    now: dependencies.now ?? Date.now,\n                    emit,\n                    origin: resolvedOrigin,\n                });\n                if (credentialFailure)\n                    throw credentialFailure;\n                return result;\n            };\n            if (rotateCredentials) {\n                try {\n                    return await runtime.requestWithCredentialRotation(requestModel, {\n                        signal,\n                        sessionId: ctx.sessionManager.getSessionId(),\n                        purpose: \"remote compaction\",\n                        transformHeaders: providerRequest\n                            ? (headers) => providerRequest.transformHeaders(headers)\n                            : undefined,\n                    }, (prepared) => execute(prepared));\n                }\n                catch (error) {\n                    if (signal.aborted)\n                        throw error;\n                    emit?.({\n                        version: 1,\n                        action: \"remote_fallback\",\n                        route: \"builtin.compaction.openai_remote\",\n                        requestId: event.requestId,\n                        modelId: requestModel.id,\n                        reason: \"Codex account pool unavailable\",\n                    });\n                    return undefined;\n                }\n            }\n            return execute();\n        },\n    });\n}\nfunction latestRemoteCompaction(entries) {\n    for (let index = entries.l"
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
                    "after": "}\n/**\n * omo-extension repair: since senpi#2378 the ChatGPT subscription lane compacts only through responses v2.\n * A pooled lane sends that one request inside the Codex account rotation: the selected account's token and\n * headers drive it and derive its replay origin, and a credential rejection (401/402/403/429) rotates.\n */\nasync function runPooledResponsesV2Compaction(options) {\n    const { ctx, event, emit, dependencies, runtime, model, request, providerRequest, timeoutMs } = options;\n    const stream = resolveRemoteStreamRunner(ctx, dependencies);\n    try {\n        return await runtime.requestWithCredentialRotation(model, {\n            signal: event.signal,\n            sessionId: ctx.sessionManager.getSessionId(),\n            purpose: \"remote compaction\",\n            transformHeaders: providerRequest\n                ? (headers) => providerRequest.transformHeaders(headers)\n                : undefined,\n        }, async (prepared) => {\n            const selectedModel = prepared?.model ?? model;\n            const headers = createOpenAiRemoteCompactionHeaders(selectedModel, { apiKey: prepared.options.apiKey, headers: prepared.options.headers }, request.sessionId);\n            const origin = headers ? openAiRemoteCompactionOrigin(selectedModel, headers) : undefined;\n            if (!headers || !origin) {\n                emit?.({\n                    version: 1,\n                    action: \"remote_fallback\",\n                    route: \"builtin.compaction.openai_remote\",\n                    requestId: event.requestId,\n                    modelId: selectedModel.id,\n                    reason: headers ? MISSING_REMOTE_REPLAY_ORIGIN_REASON : \"missing-openai-auth\",\n                    transport: \"responses-v2\",\n                });\n                return undefined;\n            }\n            let rejection;\n            const result = await attemptOpenAiResponsesV2Compaction({\n                auth: { apiKey: prepared.options.apiKey, extraBody: prepared.options.extraBody },\n                emit,\n                event,\n                headers: selectedModel.api === \"openai-codex-responses\"\n                    ? { ...prepared.options.headers }\n                    : Object.fromEntries(headers.entries()),\n                model: selectedModel,\n                origin,\n                providerRequest,\n                request,\n                requestId: event.requestId,\n                sessionId: ctx.sessionManager.getSessionId(),\n                stream: (streamModel, context, streamOptions) => {\n                    let response;\n                    const output = stream(streamModel, context, {\n                        ...streamOptions,\n                        onResponse: async (info, responseModel) => {\n                            response = info;\n                            await streamOptions.onResponse?.(info, responseModel);\n                        },\n                    });\n                    output.result().then((message) => {\n                        if (message.stopReason !== \"error\" || ![401, 402, 403, 429].includes(response?.status))\n                            return;\n                        const hint = response.headers?.[\"retry-after\"];\n                        rejection = Object.assign(new Error(`${response.status}: ${message.errorMessage ?? \"remote compaction rejected\"}${hint ? ` (retry-after: ${hint})` : \"\"}`), { status: response.status });\n                    }, () => undefined);\n                    return output;\n                },\n                systemPrompt: ctx.getSystemPrompt(),\n                timeoutMs,\n            });\n            if (!result && rejection)\n                throw rejection;\n            return result;\n        });\n    }\n    catch (error) {\n        if (event.signal.aborted)\n            throw error;\n        emit?.({\n            version: 1,\n            action: \"remote_fallback\",\n            route: \"builtin.compaction.openai_remote\",\n            requestId: event.requestId,\n            modelId: model.id,\n            reason: \"Codex account pool unavailable\",\n            transport: \"responses-v2\",\n        });\n        return undefined;\n    }\n}\nfunction latestRemoteCompaction(entries) {\n"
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
            "beforeSha256": "55332e85de550ea1b3f0c25df4898897fbe646c468fe7bf82ddacb16742becc7",
            "afterSha256": "3a7ec283b92a017a082a073878a2d17335755b0bc90b65dc59f73392d9279d3f",
            "edits": [
                {
                    "before": "    let auth = await context.modelRegistry?.getApiKeyAndHeaders(selectedModel);\n    if (signal?.aborted)\n        return undefined;\n    // A configured summary model whose credentials could not be confirmed earlier (#830) must not\n    // disable compaction: without credentials at request time, summarize on the session model.\n    if (selectedModel !== snapshot.model && !authenticated(auth)) {",
                    "after": "    const runtime = context.modelRegistry?.modelRuntime;\n    let auth = runtime ? { ok: true } : await context.modelRegistry?.getApiKeyAndHeaders(selectedModel);\n    if (signal?.aborted)\n        return undefined;\n    // A configured summary model whose credentials could not be confirmed earlier (#830) must not\n    // disable compaction: without credentials at request time, summarize on the session model.\n    if (!runtime && selectedModel !== snapshot.model && !authenticated(auth)) {"
                },
                {
                    "before": "    if (!auth?.ok || !authenticated(auth)) {",
                    "after": "    if (!runtime && (!auth?.ok || !authenticated(auth))) {"
                },
                {
                    "before": "tion, compaction);\n}\n//# sourceMappingURL=speculative.js.map",
                    "after": "tion, compaction);\n}\n//# sourceMappingURL=speculative.js.map\n"
                }
            ]
        },
        {
            "path": "dist/core/extensions/builtin/compaction/index.js",
            "beforeSha256": "40c44a1c1646eaf6d77d7cc8595c73e8e941238e63be926812730c67379bd98b",
            "afterSha256": "2a992726b44d9c5b0a76edb52c453397111938ba20cff5346f9677d19020042b",
            "edits": [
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
            "beforeSha256": "b130dd55ddfd44600b55ddb54976e5c03ffd529696fec28b5798a3b3aa3ca304",
            "afterSha256": "b5d1bf1329fbad067053c0750b98fdae056ebbe0bf12b60f17600e0c9ab5a18c",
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
            "beforeSha256": "f2be416db000e131ab3fbd6324b5ab467ef2b2323642df3f1489b131beb2d524",
            "afterSha256": "cd8550d74fb70888dbb6d38f1f12299d873874fb78efa5fdabce7fa408600335",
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
                },
                {
                    "before": "import { AssistantEditError, assistantTextEquals } from \"../../core/edited-assistant-message.js\";",
                    "after": "import { AssistantEditError, assistantTextEquals } from \"../../core/edited-assistant-message.js\";\nimport { promptAccountDisplayName } from \"../../core/extensions/builtin/account-display-name.js\";"
                },
                {
                    "before": "            await this.loginProvider(dialog, providerId, \"api_key\");\n            restoreEditor();\n            await this.completeProviderAuthentication(providerId, providerName, \"api_key\", previousModel);",
                    "after": "            const receipt = await this.loginProvider(dialog, providerId, \"api_key\");\n            restoreEditor();\n            await this.completeProviderAuthentication(providerId, providerName, \"api_key\", previousModel);\n            if (providerId === \"anthropic\") {\n                await promptAccountDisplayName({\n                    ui: this.createExtensionUIContext(),\n                    modelRegistry: this.session.modelRegistry,\n                    signal: dialog.signal,\n                }, receipt);\n            }"
                },
                {
                    "before": "    async loginProvider(dialog, providerId, method) {",
                    "after": "    async loginProvider(dialog, providerId, method) {\n        let receipt;"
                },
                {
                    "before": "            notify: (event) => this.notifyAuthDialog(dialog, event),",
                    "after": "            notify: (event) => this.notifyAuthDialog(dialog, event),\n            onAccountCommitted: (committed) => {\n                receipt = committed;\n            },"
                },
                {
                    "before": "        if (replacement)\n            this.showWarning(describeCredentialReplacement(providerId, replacement));\n    }\n    async showLoginDialog(providerId, providerName) {",
                    "after": "        if (replacement)\n            this.showWarning(describeCredentialReplacement(providerId, replacement));\n        return receipt;\n    }\n    async showLoginDialog(providerId, providerName) {"
                }
            ]
        },
        {
            "path": "dist/bundle/chunks/chunk-ZXIAVLJV.js",
            "beforeSha256": "6ff2bad63554dd89f3d8368864c57efbd0b723405a88b0ea2e6c778861990903",
            "afterSha256": "b24949301f219335552ae18bbbfb6be348d66e84a5a3e20c209c17c90ab4ab31",
            "edits": [
                {
                    "before": "import{MissingSessionCwdError,",
                    "after": "import { emitAccountSwitch, subscribeAccountSwitch, formatAccountSwitchNotice } from \"../../core/credential-pool/account-notices.js\";\nimport { streamInternalModel } from \"../../core/internal-model-request.js\";\nimport restoredBtwExtension from \"../../core/extensions/builtin/btw/index.js\";\nimport { runLookAt as restoredRunLookAt } from \"../../core/extensions/builtin/look-at/runner.js\";\nimport { runOpenAiRemoteCompaction as restoredRunOpenAiRemoteCompaction } from \"../../core/extensions/builtin/compaction/openai-remote.js\";\nimport { listSlots as restoredListCredentialSlots } from \"@earendil-works/pi-ai/auth/pool/slots\";\nimport { extractChatGptSubscriptionAccountId as restoredExtractChatGptSubscriptionAccountId } from \"@earendil-works/pi-ai\";\n\nimport{MissingSessionCwdError,"
                },
                {
                    "before": "function withPayloadRequestMetadata(options,model){if(!options.onPayload)return options;let onPayload=options.onPayload;return{...options,onPayload:async(payload,providerModel)=>await onPayload(payload,providerModel,{model,headers:options.headers??{}})}}",
                    "after": "function withPayloadRequestMetadata(options, model) {\n    if (!options.onPayload)\n        return options;\n    const onPayload = options.onPayload;\n    const headers = { ...options.headers };\n    if (model.api === \"openai-codex-responses\" && options.apiKey) {\n        for (const name of Object.keys(headers)) {\n            if ([\"authorization\", \"chatgpt-account-id\"].includes(name.toLowerCase()))\n                delete headers[name];\n        }\n        headers.authorization = `Bearer ${options.apiKey}`;\n        const accountId = restoredExtractChatGptSubscriptionAccountId(options.apiKey);\n        if (accountId)\n            headers[\"chatgpt-account-id\"] = accountId;\n    }\n    return {\n        ...options,\n        onPayload: async (payload, providerModel) => await onPayload(payload, providerModel, {\n            model,\n            headers,\n        }),\n    };\n}"
                },
                {
                    "before": "this.credentialOperations=new Map,this.outerSlotStateRetired=new Set,",
                    "after": "this.credentialOperations=new Map,this.credentialSelectionState=new Map,this.outerSlotStateRetired=new Set,"
                },
                {
                    "before": "loadCredentialPool(){return this.credentialPoolModules??=(async()=>{let[rotation,stateStore]=await Promise.all([import(\"./rotation-stream-2PCZWNKF.js\"),import(\"./state-store-WGZUO4JK.js\")]);return{rotation,repository:new stateStore.CredentialSlotRepository(this.poolStatePath)}})(),this.credentialPoolModules}",
                    "after": "loadCredentialPool() {\n        this.credentialPoolModules ??= (async () => {\n            const [rotation, stateStore, quota] = await Promise.all([\n                import(\"../../core/credential-pool/rotation-stream.js\"),\n                import(\"../../core/credential-pool/state-store.js\"),\n                import(\"../../core/credential-pool/codex-quota.js\"),\n            ]);\n            return {\n                rotation,\n                quota,\n                repository: new stateStore.CredentialSlotRepository(this.poolStatePath),\n            };\n        })();\n        return this.credentialPoolModules;\n    }"
                },
                {
                    "before": "async credentialRotationSources(model,options){let env=name=>options?.env?.[name]??process.env[name],credential=await this.credentials.read(model.provider,{signal:options?.signal}),policy=this.config.getProvider(model.provider)?.credentials;if(!mightHoldCredentialPool(model.provider,credential,env,policy?.slots))return;let pool=await this.loadCredentialPool(),sources={providerId:model.provider,credential,env,repository:pool.repository,policy};return(await pool.rotation.listRotationSlots(sources,{acquireLeases:!1})).length>1?sources:void 0}",
                    "after": "async refreshRotationSlot(sources, slot) {\n        if (slot.lane !== \"stored\")\n            return;\n        sources.credential = await this.credentials.read(sources.providerId, { signal: sources.signal });\n        const current = restoredListCredentialSlots(sources.credential).find((entry) => entry.name === slot.name);\n        if (current)\n            slot.storedRevision = await sources.repository.storedCredentialRevision(sources.providerId, slot.name, {\n                key: current.key, access: current.access, refresh: current.refresh,\n            });\n    }\nasync prepareRotationRequest(model, options, slot, sources) {\n        const prepared = await this.prepareRequest(model, options,\n            slot.lane === \"env\" ? { apiKey: slot.envKey } : { slotName: slot.name });\n        await this.refreshRotationSlot(sources, slot);\n        return prepared;\n    }\nasync requestWithCredentialRotation(model, options, runAttempt) {\n        const sources = this.couldRotateCredentials(model, options)\n            ? await this.credentialRotationSources(model, options) : undefined;\n        if (!sources)\n            return runAttempt(await this.prepareRequest(model, options));\n        const { rotation } = await this.loadCredentialPool();\n        return rotation.requestWithCredentialRotation({\n            sources,\n            affinityKey: options?.affinityKey ?? options?.affinitySessionId ?? options?.sessionId,\n            runAttempt: async (slot) => runAttempt(await this.prepareRotationRequest(model, options, slot, sources)),\n        });\n    }async credentialRotationSources(model, options) {\n        const env = (name) => options?.env?.[name] ?? process.env[name];\n        const credential = await this.credentials.read(model.provider, {\n            signal: options?.signal,\n        });\n        const policy = this.config.getProvider(model.provider)?.credentials;\n        if (!mightHoldCredentialPool(model.provider, credential, env, policy?.slots))\n            return undefined;\n        const pool = await this.loadCredentialPool();\n        const sources = {\n            providerId: model.provider,\n            modelId: model.id,\n            signal: options?.signal,\n            sessionId: options?.affinitySessionId ?? options?.sessionId,\n            source: options?.purpose ??\n                (process.env.DREAM_TARGET_PATH ? \"memory dream\" :\n                    process.env.SENPI_MEMORY_FACTS === \"1\" ? \"memory facts\" :\n                        process.env.SENPI_MEMORY_REFLECTION === \"1\" ? \"memory reflection\" : undefined),\n            selectionState: this.credentialSelectionState,\n            getCodexUsage: async (slot) => {\n                if (slot.lane === \"env\")\n                    return pool.quota.fetchCodexUsage(slot.envKey, options?.signal);\n                const auth = await this.getAuth(model, { slotName: slot.name, signal: options?.signal, env: options?.env });\n                await this.refreshRotationSlot(sources, slot);\n                return pool.quota.fetchCodexUsage(auth?.auth?.apiKey, options?.signal);\n            },\n            credential,\n            env,\n            repository: pool.repository,\n            policy,\n        };\n        const slots = await pool.rotation.listRotationSlots(sources, { acquireLeases: false });\n        return slots.length > 1 ? sources : undefined;\n    }"
                },
                {
                    "before": ":streamOptions?.sessionId!==void 0?{affinityKey:streamOptions.sessionId}:{},runAttempt:slot2=>this.attemptWithTokenRecovery(",
                    "after": ":(streamOptions?.affinitySessionId??streamOptions?.sessionId)!==void 0?{affinityKey:streamOptions.affinitySessionId??streamOptions.sessionId}:{},runAttempt:slot2=>this.attemptWithTokenRecovery("
                },
                {
                    "before": "prepared=>prepared.provider.stream(prepared.model,transcript,withPayloadRequestMetadata(prepared.options,prepared.model)),transcript)})}return this.attemptWithTokenRecovery(",
                    "after": "prepared=>prepared.provider.stream(prepared.model,transcript,withPayloadRequestMetadata(prepared.options,prepared.model)),transcript,{slot:slot2,sources})})}return this.attemptWithTokenRecovery("
                },
                {
                    "before": "prepared=>prepared.provider.streamSimple(prepared.model,transcript,withPayloadRequestMetadata(prepared.options,prepared.model)),transcript)})}return this.attemptWithTokenRecovery(",
                    "after": "prepared=>prepared.provider.streamSimple(prepared.model,transcript,withPayloadRequestMetadata(prepared.options,prepared.model)),transcript,{slot:slot2,sources})})}return this.attemptWithTokenRecovery("
                },
                {
                    "before": "...streamOptions?.sessionId===void 0?{}:{affinityKey:streamOptions.sessionId},runAttempt:slot2=>this.attemptWithTokenRecovery(",
                    "after": "...(streamOptions?.affinitySessionId??streamOptions?.sessionId)===void 0?{}:{affinityKey:streamOptions.affinitySessionId??streamOptions.sessionId},runAttempt:slot2=>this.attemptWithTokenRecovery("
                },
                {
                    "before": "attemptWithTokenRecovery(model,options,slotAuth,send,transcript){return retryOnceOnRejectedToken(async rejectedAccess=>{let prepared=await this.prepareRequest(model,options,rejectedAccess===void 0?slotAuth:{...slotAuth,rejectedAccess}),",
                    "after": "attemptWithTokenRecovery(model,options,slotAuth,send,transcript,rotation){return retryOnceOnRejectedToken(async rejectedAccess=>{let prepared=await this.prepareRequest(model,options,rejectedAccess===void 0?slotAuth:{...slotAuth,rejectedAccess});rotation&&await this.refreshRotationSlot(rotation.sources,rotation.slot);let "
                },
                {
                    "before": "async function runOpenAiRemoteCompaction(ctx,event,emit2,dependencies={}){let model=ctx.model;if(!isOpenAiRemoteCompactionModel(model)||event.reason===\"branch\"){emit2?.({version:1,action:\"remote_fallback\",route:\"builtin.compaction.openai_remote\",requestId:event.requestId,modelId:model?.id,reason:event.reason===\"branch\"?\"branch-compaction\":\"not-openai-responses\"});return}let auth=await ctx.modelRegistry.getApiKeyAndHeaders(model);if(!auth.ok){emit2?.({version:1,action:\"remote_fallback\",route:\"builtin.compaction.openai_remote\",requestId:event.requestId,modelId:model.id,reason:auth.error});return}let requestModel=auth.upstreamModelId||auth.baseUrl?{...model,...auth.upstreamModelId?{id:auth.upstreamModelId}:{},...auth.baseUrl?{baseUrl:auth.baseUrl}:{}}:model,serviceTier=ctx.serviceTier??auth.serviceTier,providerRequest=await ctx.prepareProviderRequest?.(buildSessionContext(event.branchEntries).messages),request2=createOpenAiRemoteCompactionRequest({model:requestModel,systemPrompt:ctx.getSystemPrompt(),branchEntries:event.branchEntries,messages:providerRequest?.messages,tokensBefore:event.preparation.tokensBefore,sessionId:ctx.sessionManager.getSessionId(),serviceTier});if(!request2){emit2?.({version:1,action:\"remote_fallback\",route:\"builtin.compaction.openai_remote\",requestId:event.requestId,modelId:model.id,reason:\"empty-compaction-input\"});return}let remoteTimeoutMs=dependencies.remoteTimeoutMs??openAiRemoteCompactionTimeoutMs(requestModel,request2.tokensBefore),remoteDeadline=createRemoteCompactionDeadline(remoteTimeoutMs),timedOut=(waitedMs,next)=>({waitedMs,tokens:request2.tokensBefore,next:remoteDeadline.remainingMs()>0?next:\"local-summary\"}),remoteBudgetExhausted=transport=>remoteDeadline.remainingMs()>0?!1:(emit2?.({version:1,action:\"remote_fallback\",route:\"builtin.compaction.openai_remote\",requestId:event.requestId,modelId:requestModel.id,reason:REMOTE_COMPACTION_BUDGET_EXHAUSTED_REASON,transport}),!0),transformedHeaders=providerRequest?await providerRequest.transformHeaders(auth.headers??{}):auth.headers,requestHeaders2=createOpenAiRemoteCompactionHeaders(requestModel,{...auth,headers:transformedHeaders},request2.sessionId);if(!requestHeaders2){emit2?.({version:1,action:\"remote_fallback\",route:\"builtin.compaction.openai_remote\",requestId:event.requestId,modelId:model.id,reason:\"missing-openai-auth\"});return}let origin=openAiRemoteCompactionOrigin(requestModel,requestHeaders2);if(!origin){emit2?.({version:1,action:\"remote_fallback\",route:\"builtin.compaction.openai_remote\",requestId:event.requestId,modelId:requestModel.id,reason:MISSING_REMOTE_REPLAY_ORIGIN_REASON});return}if(supportsOpenAiResponsesRemoteCompactionV2(requestModel)){let result3=await attemptOpenAiResponsesV2Compaction({auth:{apiKey:auth.apiKey,extraBody:auth.extraBody},emit:emit2,event,headers:requestModel.api===\"openai-codex-responses\"?{...transformedHeaders}:Object.fromEntries(requestHeaders2.entries()),model:requestModel,origin,providerRequest,request:request2,requestId:event.requestId,sessionId:ctx.sessionManager.getSessionId(),stream:resolveRemoteStreamRunner(ctx,dependencies),systemPrompt:ctx.getSystemPrompt(),timeoutMs:remoteDeadline.nextAttemptMs(),describeTimeout:waitedMs=>timedOut(waitedMs,requestModel.api===\"openai-codex-responses\"?\"local-summary\":supportsOpenAiResponsesWebSocket(requestModel)?\"websocket\":\"compact-endpoint\")});if(result3||requestModel.api===\"openai-codex-responses\")return result3}if(supportsOpenAiResponsesWebSocket(requestModel)&&!remoteBudgetExhausted(\"websocket\")){let websocketHeaders=Object.fromEntries(requestHeaders2.entries());emit2?.({version:1,action:\"remote_started\",route:\"builtin.compaction.openai_remote\",requestId:event.requestId,modelId:requestModel.id,inputItemCount:request2.inputItemCount,transport:\"websocket\"});try{let result3=await runWithRemoteTimeout({signal:event.signal,timeoutMs:remoteDeadline.nextAttemptMs(),onTimeout:waitedMs=>emit2?.({version:1,action:\"remote_fallback\",route:\"builtin.compaction.openai_remote\",requestId:event.requestId,modelId:requestModel.id,reason:REMOTE_COMPACTION_TIMEOUT_REASON,transport:\"websocket\",timeout:timedOut(waitedMs,\"compact-endpoint\")}),run:signal=>runOpenAiResponsesStreamCompaction({model:requestModel,auth:{apiKey:auth.apiKey,extraBody:auth.extraBody},firstKeptEntryId:event.preparation.firstKeptEntryId,now:dependencies.now??Date.now,request:request2,signal,streamRunner:resolveRemoteStreamRunner(ctx,dependencies),systemPrompt:ctx.getSystemPrompt(),headers:websocketHeaders,providerRequest,origin})});if(result3)return emit2?.({version:1,action:\"remote_completed\",route:\"builtin.compaction.openai_remote\",requestId:event.requestId,modelId:requestModel.id,responseId:result3.details.responseId,retainedInputItemCount:result3.details.retainedInputItemCount,transport:\"websocket\"}),result3;emit2?.({version:1,action:\"remote_fallback\",route:\"builtin.compaction.openai_remote\",requestId:event.requestId,modelId:requestModel.id,reason:\"websocket-compaction-no-result\",transport:\"websocket\"})}catch(error2){if(event.signal.aborted)throw error2;emit2?.({version:1,action:\"remote_fallback\",route:\"builtin.compaction.openai_remote\",requestId:event.requestId,modelId:requestModel.id,reason:error2 instanceof Error?error2.message:String(error2),transport:\"websocket\"})}}let transformedPayload=providerRequest?await providerRequest.transformPayload(request2.body):request2.body;if(!isOpenAiCompactBody(transformedPayload)){emit2?.({version:1,action:\"remote_fallback\",route:\"builtin.compaction.openai_remote\",requestId:event.requestId,modelId:requestModel.id,reason:INVALID_COMPACT_REQUEST_PAYLOAD_REASON,transport:\"compact-endpoint\"});return}let transformedRequest={...request2,body:transformedPayload};if(!remoteBudgetExhausted(\"compact-endpoint\"))return runWithRemoteTimeout({signal:event.signal,timeoutMs:remoteDeadline.nextAttemptMs(),onTimeout:waitedMs=>emit2?.({version:1,action:\"remote_fallback\",route:\"builtin.compaction.openai_remote\",requestId:event.requestId,modelId:requestModel.id,reason:REMOTE_COMPACTION_TIMEOUT_REASON,transport:\"compact-endpoint\",timeout:timedOut(waitedMs,\"local-summary\")}),run:signal=>runOpenAiCompactEndpointCompaction({fetchImpl:dependencies.fetch??fetch,headers:requestHeaders2,model:requestModel,request:transformedRequest,requestId:event.requestId,signal,firstKeptEntryId:event.preparation.firstKeptEntryId,now:dependencies.now??Date.now,emit:emit2,origin})})}",
                    "after": "async function runOpenAiRemoteCompaction(ctx,event,emit,dependencies={}){return restoredRunOpenAiRemoteCompaction(ctx,event,emit,dependencies)}"
                },
                {
                    "before": "\"stopReason\"in message}function summarizationStream(context,model,requestContext,options){let runtime=context.modelRegistry?.modelRuntime;return runtime?runtime.stream(model,requestContext,options):stream(model,requestContext,options)}async function generateSummaryMessage(options){let requestC",
                    "after": "\"stopReason\"in message}function summarizationStream(context, model, requestContext, options) {\n    const runtime = context.modelRegistry?.modelRuntime;\n    return runtime\n        ? streamInternalModel(runtime, model, requestContext, {\n            ...options,\n            purpose: \"speculative compaction\",\n            affinitySessionId: context.sessionManager?.getSessionId(),\n        }, {\n            agentDir: context.agentDir,\n            settings: context.sessionSettings,\n            streamFn: (streamModel, streamContext, streamOptions) => runtime.stream(streamModel, streamContext, streamOptions),\n        })\n        : stream(model, requestContext, options);\n}async function generateSummaryMessage(options){let requestC"
                },
                {
                    "before": "async function runExtensionCompaction(context,snapshot,signal,onProgress){if(signal?.aborted)return;let authenticated=resolved=>resolved?.ok===!0&&!!(resolved.apiKey||hasCredentialHeaders(resolved.headers)||resolved.ambient),selectedModel=context.getCompactionModel?.()??snapshot.model,auth=await context.modelRegistry?.getApiKeyAndHeaders(selectedModel);if(signal?.aborted||selectedModel!==snapshot.model&&!authenticated(auth)&&(selectedModel=snapshot.model,auth=await context.modelRegistry?.getApiKeyAndHeaders(selectedModel),signal?.aborted))return;let selectedSnapshot=selectedModel===snapshot.model?snapshot:{...snapshot,model:selectedModel,contextWindow:selectedModel.contextWindow};if(!auth?.ok||!authenticated(auth)){let detail=auth&&!auth.ok?auth.error:`no credentials resolved for provider \"${selectedModel.provider}\"`;throw new SummaryGenerationError(\"auth\",`summarization credentials unavailable: ${detail}`)}",
                    "after": "async function runExtensionCompaction(context,snapshot,signal,onProgress){if(signal?.aborted)return;let restoredRuntime=context.modelRegistry?.modelRuntime;let authenticated=resolved=>resolved?.ok===!0&&!!(resolved.apiKey||hasCredentialHeaders(resolved.headers)||resolved.ambient),selectedModel=context.getCompactionModel?.()??snapshot.model,auth=restoredRuntime?{ok:true}:await context.modelRegistry?.getApiKeyAndHeaders(selectedModel);if(signal?.aborted||!restoredRuntime&&selectedModel!==snapshot.model&&!authenticated(auth)&&(selectedModel=snapshot.model,auth=await context.modelRegistry?.getApiKeyAndHeaders(selectedModel),signal?.aborted))return;let selectedSnapshot=selectedModel===snapshot.model?snapshot:{...snapshot,model:selectedModel,contextWindow:selectedModel.contextWindow};if(!restoredRuntime&&(!auth?.ok||!authenticated(auth))){let detail=auth&&!auth.ok?auth.error:`no credentials resolved for provider \"${selectedModel.provider}\"`;throw new SummaryGenerationError(\"auth\",`summarization credentials unavailable: ${detail}`)}"
                },
                {
                    "before": "remoteCompaction};let inheritedWarmFailure;if(claimedWarmJob){let unlinkAbort=linkAbortSignal(event.signal,claimedWarmJo",
                    "after": "remoteCompaction};let inheritedWarmFailure;if(claimedWarmJob&&claimedWarmJob.snapshot.model.provider===model.provider&&claimedWarmJob.snapshot.model.id===model.id){let unlinkAbort=linkAbortSignal(event.signal,claimedWarmJo"
                },
                {
                    "before": "function btwExtension(pi){let active;function dismiss(ctx,options){let current=active;current&&(active=void 0,options.abort&&current.controller.abort(),current.unsubscribeEscape?.(),current.panel&&ctx.ui.setWidget(WIDGET_KEY2,void 0))}pi.on(\"session_before_switch\",(_event,ctx)=>{dismiss(ctx,{abort:!0})}),pi.on(\"session_before_fork\",(_event,ctx)=>{dismiss(ctx,{abort:!0})}),pi.on(\"session_shutdown\",(_event,ctx)=>{dismiss(ctx,{abort:!0})}),pi.on(\"input\",(_event,ctx)=>{active?.settled&&dismiss(ctx,{abort:!1})}),pi.registerCommand(\"btw\",{description:\"Ask a side question in parallel without touching the main session\",argumentHint:\"<question>\",requiresArguments:!1,handler:async(args,ctx)=>{let question=args.trim();if(!question){if(active){dismiss(ctx,{abort:!0});return}ctx.ui.notify(\"Usage: /btw <question>\",\"warning\");return}let model=ctx.model;if(!model){ctx.ui.notify(\"No active model available for /btw.\",\"error\");return}let snapshot=buildSessionContext(ctx.sessionManager.getEntries(),ctx.sessionManager.getLeafId()),history=convertToLlm(snapshot.messages),systemPrompt=ctx.getSystemPrompt(),thinkingLevel=pi.getThinkingLevel(),sessionId=ctx.sessionManager.getSessionId();dismiss(ctx,{abort:!0});let controller=new AbortController,entry2={controller,panel:void 0,unsubscribeEscape:void 0,settled:!1};active=entry2,ctx.mode===\"tui\"&&ctx.hasUI&&(ctx.ui.setWidget(WIDGET_KEY2,(tui,theme2)=>{let panel=new BtwPanel(question,tui,theme2);return entry2.panel=panel,panel.component}),entry2.unsubscribeEscape=ctx.ui.onTerminalInput(data=>{active!==entry2||isKeyRelease(data)||!matchesKey(data,\"escape\")||dismiss(ctx,{abort:!0})}));let auth=await ctx.modelRegistry.getApiKeyAndHeaders(model);if(!auth.ok){if(active!==entry2)return;dismiss(ctx,{abort:!1}),ctx.ui.notify(`/btw: ${auth.error}`,\"error\");return}try{let context=buildSideQueryContext({systemPrompt,history,question,promptContextWindow:getSideQueryPromptContextWindow(model)}),{replyText}=await runSideQuery({model:auth.baseUrl?{...model,baseUrl:auth.baseUrl}:model,auth:{apiKey:auth.apiKey,headers:auth.headers,extraBody:auth.extraBody},sessionId,thinkingLevel:thinkingLevel===\"off\"?void 0:thinkingLevel,streamFn:(streamModel,streamContext,options)=>ctx.modelRegistry.modelRuntime.streamSimple(streamModel,streamContext,{...options,cwd:ctx.cwd})},context,{signal:controller.signal,onTextDelta:delta=>{active===entry2&&entry2.panel?.appendText(delta)}});if(active!==entry2)return;entry2.settled=!0,entry2.panel?entry2.panel.markDone():ctx.ui.notify(replyText,\"info\")}catch(error2){if(active!==entry2)return;entry2.settled=!0;let message=error2 instanceof Error?error2.message:String(error2);if(controller.signal.aborted){entry2.panel?.markAborted();return}entry2.panel?entry2.panel.markError(message):ctx.ui.notify(`/btw failed: ${message}`,\"error\")}}})}",
                    "after": "function btwExtension(pi){return restoredBtwExtension(pi)}"
                },
                {
                    "before": "async function runLookAt(args,signal,ctx,store,dependencies={}){throwIfAborted(signal);let inputs=await loadLookAtInputs(ctx,inputPaths(args),inputData(args)),resolved=resolveVisionModel(loadLookAtChain(ctx,store),ctx.modelRegistry.getAvailable());if(!resolved)throw new Error(\"No image-capable model is available. Configure a vision-capable provider and try look_at again.\");let auth=await ctx.modelRegistry.getApiKeyAndHeaders(resolved.model);if(!auth.ok)throw new Error(`look_at cannot use ${resolved.model.provider}/${resolved.model.id}: ${auth.error}. Configure credentials with /login ${resolved.model.provider} and try again.`);throwIfAborted(signal);let request2=createRequestSignal(signal);try{let userMessage2={role:\"user\",content:[...inputs.map(toImageBlock),{type:\"text\",text:buildLookAtUserMessage(args.goal,inputs.map(input=>input.label))}],timestamp:Date.now()},streamRunner=dependencies.streamRunner??((model,context,options)=>ctx.modelRegistry.modelRuntime.streamSimple(model,context,options)),reasoning=toStreamReasoning(resolved.thinkingLevel),response=await streamRunner(resolved.model,{systemPrompt:LOOK_AT_SYSTEM_PROMPT,messages:[userMessage2]},{cwd:ctx.cwd,...reasoning===void 0?{}:{reasoning},maxTokens:4096,signal:request2.signal}).result();return{model:`${resolved.model.provider}/${resolved.model.id}`,sources:inputs.map(input=>input.label),mimeTypes:inputs.map(input=>input.mimeType),text:responseText(response,request2.signal)}}catch(error2){throw request2.signal.aborted?new Error(\"look_at analysis was aborted.\"):error2}finally{request2.dispose()}}",
                    "after": "async function runLookAt(args,signal,ctx,store,dependencies={}){return restoredRunLookAt(args,signal,ctx,store,dependencies)}"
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
                    "before": "_emit(event,captureSource=event){",
                    "after": "_emit(event,captureSource=event){if(event.type===\"account_failover\"){this._logSessionEvent(event);emitAccountSwitch(event,this._eventListeners);return;}"
                },
                {
                    "before": "this._unsubscribeSettingsSource=void 0,this._unregisterMemoryReport(),",
                    "after": "this._unsubscribeSettingsSource=void 0,this._unsubscribeAccountSwitch?.(),this._unsubscribeAccountSwitch=void 0,this._unregisterMemoryReport(),"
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
                    "before": "case\"auto_retry_start\":{isRetryableProviderError(event.errorMessage)",
                    "after": "case\"account_failover\":{const notice=formatAccountSwitchNotice(event);this.showNoticeBox({title:notice.title,tone:\"warning\",why:notice.why});break}case\"internal_model_fallback\":this.showNoticeBox({title:`\\u21c6 Model fallback \\u00b7 ${event.source} \\u00b7 ${event.from} \\u2192 ${event.to}`,tone:\"warning\",why:`Internal ${event.source} request switched models (${event.reason}); the active session model is unchanged.`});break;case\"auto_retry_start\":{isRetryableProviderError(event.errorMessage)"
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
                    "before": "this._overflowRecoveryRungs=0,this._retryFallback.resetTurn();",
                    "after": "this._overflowRecoveryRungs=0,this._retryFallback.resetTurn();this._credentialRecoveryBudget=void 0;"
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
                    "before": "dispose(){this._disposed=!0,",
                    "after": "dispose(){this._modelRuntime.bindSessionRetrySettings(this.sessionId,void 0);clearInternalModelRecovery(this._modelRuntime,this.sessionId);this._disposed=!0,"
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
                    "before": "else if(sameModelRemint){",
                    "after": "else if(credentialPoolRecoveryCount(message)>0&&(this._credentialRecoveryBudget??credentialPoolRecoveryCount(message))>0){this._credentialRecoveryBudget=(this._credentialRecoveryBudget??credentialPoolRecoveryCount(message))-1;this._retryAttempt=1;sameModelNativeRecovery=!0;is429TierRouted=!0}else if(sameModelRemint){"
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
                    "before": "let state3=this.state,current=this.deps.getCurrentSelector();if(!state3||state3.pinned||!current)return!1;",
                    "after": "let state3=this.state,current=this.deps.getCurrentSelector();if(!state3||!current||(await releaseOnProviderRecovery(this,state3),state3.pinned))return!1;"
                },
                {
                    "before": "let from=formatSelector(current.model),to=formatSelector(candidate.model),prior=this.state;this.state={chainKey:candidate.chainKey,",
                    "after": "let from=formatSelector(current.model),to=formatSelector(candidate.model),prior=this.state,originalRevision=prior?prior.originalRevision:await this.deps.recoveryRevision?.(current.model.provider);this.state={originalRevision,chainKey:candidate.chainKey,"
                },
                {
                    "before": "isAuthAvailable:provider=>this._modelRuntime.hasConfiguredAuth(provider)}),this._probeBackScheduler=",
                    "after": "isAuthAvailable:provider=>this._modelRuntime.hasConfiguredAuth(provider),recoveryRevision:provider=>providerRecoveryRevision(this._modelRuntime,provider)}),this._probeBackScheduler="
                },
                {
                    "before": "reason===\"hard-error\"?rungSelector({provider:current.model.provider",
                    "after": "reason===\"hard-error\"&&limit!==\"account\"?rungSelector({provider:current.model.provider"
                },
                {
                    "before": "function accountExtension(pi){",
                    "after": "async function manageAnthropicAccounts(ctx){const storage=ctx.modelRegistry.authStorage;while(!0){const accounts=await getCredentialAccounts(storage,\"anthropic\");if(accounts.length===0){ctx.ui.notify(\"No Anthropic accounts found. Use /login to add an account.\",\"info\");return}const choices=accounts.map((account,index)=>`${index+1}. ${statusOf(account)}`),selected=await ctx.ui.select(\"Anthropic accounts\",[...choices,\"Back\"],{signal:ctx.signal});if(selected===void 0||selected===\"Back\")return;const index=choices.indexOf(selected);if(index===-1)return;const account=accounts[index];if(!account)return;const action=await ctx.ui.select(statusOf(account),[account.pinned?\"Unpin\":\"Pin\",\"Rename\",\"Remove\",\"Back\"],{signal:ctx.signal});if(action===void 0||action===\"Back\")continue;try{if(action===\"Pin\"||action===\"Unpin\"){await pinCredentialAccount(storage,\"anthropic\",action===\"Pin\"?account.name:null);ctx.ui.notify(`${action===\"Pin\"?\"Pinned\":\"Unpinned\"} Anthropic account.`,\"info\")}else if(action===\"Rename\"){const displayName=await ctx.ui.input(\"Display name\",account.displayName??account.name,{signal:ctx.signal});if(displayName===void 0)continue;await renameCredentialAccount(storage,\"anthropic\",account.name,displayName.trim()||null);ctx.ui.notify(\"Renamed Anthropic account.\",\"info\")}else if(action===\"Remove\"){if(!await ctx.ui.confirm(\"Remove Anthropic account\",`Remove ${account.displayName??account.name}? This cannot be undone.`,{signal:ctx.signal}))continue;await removeCredentialAccount(storage,\"anthropic\",account.name);ctx.ui.notify(\"Removed Anthropic account.\",\"info\")}}catch(error){ctx.ui.notify(error instanceof Error?error.message:String(error),\"error\")}}}\nfunction accountExtension(pi){"
                },
                {
                    "before": "argumentHint:\"<provider> [list | pin <id> | unpin | reset <id> | remove <id> | rename <id> <display name...> | clear-name <id>]\",handler:",
                    "after": "argumentHint:\"<provider> [list | pin <id> | unpin | reset <id> | remove <id> | rename <id> <display name...> | clear-name <id>]\",getArgumentCompletions:(prefix)=>{const match=/^(\\S+)\\s+(\\S*)$/.exec(prefix.trimStart());if(!match)return\"anthropic\".startsWith(prefix)?[{value:\"anthropic\",label:\"anthropic\"}]:null;const[,provider,actionPrefix]=match,items=[\"list\",\"pin\",\"unpin\",\"reset\",\"remove\",\"rename\",\"clear-name\"].filter((action)=>action.startsWith(actionPrefix??\"\")).map((action)=>({value:`${provider} ${action}`,label:action}));return items.length>0?items:null},handler:"
                },
                {
                    "before": "if(await accountDisplayNameCommand(ctx,provider,rawArgs.trim().replace(/^\\S+\\s*/,\"\")))",
                    "after": "if(provider===\"anthropic\"&&args.length===1&&ctx.hasUI&&ctx.mode===\"tui\"){await manageAnthropicAccounts(ctx);return}if(await accountDisplayNameCommand(ctx,provider,rawArgs.trim().replace(/^\\S+\\s*/,\"\")))"
                },
                {
                    "before": "await this.loginProvider(dialog,providerId,\"api_key\"),restoreEditor(),await this.completeProviderAuthentication(providerId,providerName,\"api_key\",previousModel)",
                    "after": "let receipt=await this.loginProvider(dialog,providerId,\"api_key\");restoreEditor();await this.completeProviderAuthentication(providerId,providerName,\"api_key\",previousModel);if(providerId===\"anthropic\")await promptAccountDisplayName({ui:this.createExtensionUIContext(),modelRegistry:this.session.modelRegistry,signal:dialog.signal},receipt)"
                },
                {
                    "before": "async loginProvider(dialog,providerId,method){",
                    "after": "async loginProvider(dialog,providerId,method){let receipt;"
                },
                {
                    "before": "notify:event=>this.notifyAuthDialog(dialog,event)},{getDeviceId:",
                    "after": "notify:event=>this.notifyAuthDialog(dialog,event),onAccountCommitted:committed=>{receipt=committed}},{getDeviceId:"
                },
                {
                    "before": "replacement&&this.showWarning(describeCredentialReplacement(providerId,replacement))}async showLoginDialog",
                    "after": "replacement&&this.showWarning(describeCredentialReplacement(providerId,replacement));return receipt}async showLoginDialog"
                }
            ]
        },
        {
            "path": "dist/bundle/chunks/session-worker.js",
            "beforeSha256": "c6fb05c88a2370a74e48f0fe4ce75712c00e7a2b891083f6b70cba586050abab",
            "afterSha256": "10eb29ccccf2e9c6a13fd5859a86dff4cb54a4aa8be3ef4869581f289fb8937f",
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
                    "before": "function withPayloadRequestMetadata(options,model){if(!options.onPayload)return options;let onPayload=options.onPayload;return{...options,onPayload:async(payload,providerModel)=>await onPayload(payload,providerModel,{model,headers:options.headers??{}})}}",
                    "after": "function withPayloadRequestMetadata(options, model) {\n    if (!options.onPayload)\n        return options;\n    const onPayload = options.onPayload;\n    const headers = { ...options.headers };\n    if (model.api === \"openai-codex-responses\" && options.apiKey) {\n        for (const name of Object.keys(headers)) {\n            if ([\"authorization\", \"chatgpt-account-id\"].includes(name.toLowerCase()))\n                delete headers[name];\n        }\n        headers.authorization = `Bearer ${options.apiKey}`;\n        const accountId = restoredExtractChatGptSubscriptionAccountId(options.apiKey);\n        if (accountId)\n            headers[\"chatgpt-account-id\"] = accountId;\n    }\n    return {\n        ...options,\n        onPayload: async (payload, providerModel) => await onPayload(payload, providerModel, {\n            model,\n            headers,\n        }),\n    };\n}"
                },
                {
                    "before": "this.credentialOperations=new Map,this.outerSlotStateRetired=new Set,",
                    "after": "this.credentialOperations=new Map,this.credentialSelectionState=new Map,this.outerSlotStateRetired=new Set,"
                },
                {
                    "before": "loadCredentialPool(){return this.credentialPoolModules??=(async()=>{let[rotation,stateStore]=await Promise.all([Promise.resolve().then(()=>(init_rotation_stream(),rotation_stream_exports)),Promise.resolve().then(()=>(init_state_store(),state_store_exports))]);return{rotation,repository:new stateStore.CredentialSlotRepository(this.poolStatePath)}})(),this.credentialPoolModules}",
                    "after": "loadCredentialPool() {\n        this.credentialPoolModules ??= (async () => {\n            const [rotation, stateStore, quota] = await Promise.all([\n                import(\"../../core/credential-pool/rotation-stream.js\"),\n                import(\"../../core/credential-pool/state-store.js\"),\n                import(\"../../core/credential-pool/codex-quota.js\"),\n            ]);\n            return {\n                rotation,\n                quota,\n                repository: new stateStore.CredentialSlotRepository(this.poolStatePath),\n            };\n        })();\n        return this.credentialPoolModules;\n    }"
                },
                {
                    "before": "async credentialRotationSources(model,options){let env3=name2=>options?.env?.[name2]??process.env[name2],credential=await this.credentials.read(model.provider,{signal:options?.signal}),policy=this.config.getProvider(model.provider)?.credentials;if(!mightHoldCredentialPool(model.provider,credential,env3,policy?.slots))return;let pool=await this.loadCredentialPool(),sources={providerId:model.provider,credential,env:env3,repository:pool.repository,policy};return(await pool.rotation.listRotationSlots(sources,{acquireLeases:!1})).length>1?sources:void 0}",
                    "after": "async refreshRotationSlot(sources, slot) {\n        if (slot.lane !== \"stored\")\n            return;\n        sources.credential = await this.credentials.read(sources.providerId, { signal: sources.signal });\n        const current = restoredListCredentialSlots(sources.credential).find((entry) => entry.name === slot.name);\n        if (current)\n            slot.storedRevision = await sources.repository.storedCredentialRevision(sources.providerId, slot.name, {\n                key: current.key, access: current.access, refresh: current.refresh,\n            });\n    }\nasync prepareRotationRequest(model, options, slot, sources) {\n        const prepared = await this.prepareRequest(model, options,\n            slot.lane === \"env\" ? { apiKey: slot.envKey } : { slotName: slot.name });\n        await this.refreshRotationSlot(sources, slot);\n        return prepared;\n    }\nasync requestWithCredentialRotation(model, options, runAttempt) {\n        const sources = this.couldRotateCredentials(model, options)\n            ? await this.credentialRotationSources(model, options) : undefined;\n        if (!sources)\n            return runAttempt(await this.prepareRequest(model, options));\n        const { rotation } = await this.loadCredentialPool();\n        return rotation.requestWithCredentialRotation({\n            sources,\n            affinityKey: options?.affinityKey ?? options?.affinitySessionId ?? options?.sessionId,\n            runAttempt: async (slot) => runAttempt(await this.prepareRotationRequest(model, options, slot, sources)),\n        });\n    }async credentialRotationSources(model, options) {\n        const env = (name) => options?.env?.[name] ?? process.env[name];\n        const credential = await this.credentials.read(model.provider, {\n            signal: options?.signal,\n        });\n        const policy = this.config.getProvider(model.provider)?.credentials;\n        if (!mightHoldCredentialPool(model.provider, credential, env, policy?.slots))\n            return undefined;\n        const pool = await this.loadCredentialPool();\n        const sources = {\n            providerId: model.provider,\n            modelId: model.id,\n            signal: options?.signal,\n            sessionId: options?.affinitySessionId ?? options?.sessionId,\n            source: options?.purpose ??\n                (process.env.DREAM_TARGET_PATH ? \"memory dream\" :\n                    process.env.SENPI_MEMORY_FACTS === \"1\" ? \"memory facts\" :\n                        process.env.SENPI_MEMORY_REFLECTION === \"1\" ? \"memory reflection\" : undefined),\n            selectionState: this.credentialSelectionState,\n            getCodexUsage: async (slot) => {\n                if (slot.lane === \"env\")\n                    return pool.quota.fetchCodexUsage(slot.envKey, options?.signal);\n                const auth = await this.getAuth(model, { slotName: slot.name, signal: options?.signal, env: options?.env });\n                await this.refreshRotationSlot(sources, slot);\n                return pool.quota.fetchCodexUsage(auth?.auth?.apiKey, options?.signal);\n            },\n            credential,\n            env,\n            repository: pool.repository,\n            policy,\n        };\n        const slots = await pool.rotation.listRotationSlots(sources, { acquireLeases: false });\n        return slots.length > 1 ? sources : undefined;\n    }"
                },
                {
                    "before": ":streamOptions?.sessionId!==void 0?{affinityKey:streamOptions.sessionId}:{},runAttempt:slot2=>this.attemptWithTokenRecovery(",
                    "after": ":(streamOptions?.affinitySessionId??streamOptions?.sessionId)!==void 0?{affinityKey:streamOptions.affinitySessionId??streamOptions.sessionId}:{},runAttempt:slot2=>this.attemptWithTokenRecovery("
                },
                {
                    "before": "prepared2=>prepared2.provider.stream(prepared2.model,transcript,withPayloadRequestMetadata(prepared2.options,prepared2.model)),transcript)})}return this.attemptWithTokenRecovery(",
                    "after": "prepared2=>prepared2.provider.stream(prepared2.model,transcript,withPayloadRequestMetadata(prepared2.options,prepared2.model)),transcript,{slot:slot2,sources})})}return this.attemptWithTokenRecovery("
                },
                {
                    "before": "prepared2=>prepared2.provider.streamSimple(prepared2.model,transcript,withPayloadRequestMetadata(prepared2.options,prepared2.model)),transcript)})}return this.attemptWithTokenRecovery(",
                    "after": "prepared2=>prepared2.provider.streamSimple(prepared2.model,transcript,withPayloadRequestMetadata(prepared2.options,prepared2.model)),transcript,{slot:slot2,sources})})}return this.attemptWithTokenRecovery("
                },
                {
                    "before": "...streamOptions?.sessionId===void 0?{}:{affinityKey:streamOptions.sessionId},runAttempt:slot2=>this.attemptWithTokenRecovery(",
                    "after": "...(streamOptions?.affinitySessionId??streamOptions?.sessionId)===void 0?{}:{affinityKey:streamOptions.affinitySessionId??streamOptions.sessionId},runAttempt:slot2=>this.attemptWithTokenRecovery("
                },
                {
                    "before": "attemptWithTokenRecovery(model,options,slotAuth,send3,transcript){return retryOnceOnRejectedToken(async rejectedAccess=>{let prepared2=await this.prepareRequest(model,options,rejectedAccess===void 0?slotAuth:{...slotAuth,rejectedAccess}),",
                    "after": "attemptWithTokenRecovery(model,options,slotAuth,send3,transcript,rotation){return retryOnceOnRejectedToken(async rejectedAccess=>{let prepared2=await this.prepareRequest(model,options,rejectedAccess===void 0?slotAuth:{...slotAuth,rejectedAccess});rotation&&await this.refreshRotationSlot(rotation.sources,rotation.slot);let "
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
                    "before": "_emit(event,captureSource=event){",
                    "after": "_emit(event,captureSource=event){if(event.type===\"account_failover\"){this._logSessionEvent(event);emitAccountSwitch(event,this._eventListeners);return;}"
                },
                {
                    "before": "this._unsubscribeSettingsSource=void 0,this._unregisterMemoryReport(),",
                    "after": "this._unsubscribeSettingsSource=void 0,this._unsubscribeAccountSwitch?.(),this._unsubscribeAccountSwitch=void 0,this._unregisterMemoryReport(),"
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
                    "before": "async function runOpenAiRemoteCompaction(ctx,event,emit5,dependencies={}){let model=ctx.model;if(!isOpenAiRemoteCompactionModel(model)||event.reason===\"branch\"){emit5?.({version:1,action:\"remote_fallback\",route:\"builtin.compaction.openai_remote\",requestId:event.requestId,modelId:model?.id,reason:event.reason===\"branch\"?\"branch-compaction\":\"not-openai-responses\"});return}let auth2=await ctx.modelRegistry.getApiKeyAndHeaders(model);if(!auth2.ok){emit5?.({version:1,action:\"remote_fallback\",route:\"builtin.compaction.openai_remote\",requestId:event.requestId,modelId:model.id,reason:auth2.error});return}let requestModel=auth2.upstreamModelId||auth2.baseUrl?{...model,...auth2.upstreamModelId?{id:auth2.upstreamModelId}:{},...auth2.baseUrl?{baseUrl:auth2.baseUrl}:{}}:model,serviceTier=ctx.serviceTier??auth2.serviceTier,providerRequest=await ctx.prepareProviderRequest?.(buildSessionContext(event.branchEntries).messages),request3=createOpenAiRemoteCompactionRequest({model:requestModel,systemPrompt:ctx.getSystemPrompt(),branchEntries:event.branchEntries,messages:providerRequest?.messages,tokensBefore:event.preparation.tokensBefore,sessionId:ctx.sessionManager.getSessionId(),serviceTier});if(!request3){emit5?.({version:1,action:\"remote_fallback\",route:\"builtin.compaction.openai_remote\",requestId:event.requestId,modelId:model.id,reason:\"empty-compaction-input\"});return}let remoteTimeoutMs=dependencies.remoteTimeoutMs??openAiRemoteCompactionTimeoutMs(requestModel,request3.tokensBefore),remoteDeadline=createRemoteCompactionDeadline(remoteTimeoutMs),timedOut=(waitedMs,next2)=>({waitedMs,tokens:request3.tokensBefore,next:remoteDeadline.remainingMs()>0?next2:\"local-summary\"}),remoteBudgetExhausted=transport3=>remoteDeadline.remainingMs()>0?!1:(emit5?.({version:1,action:\"remote_fallback\",route:\"builtin.compaction.openai_remote\",requestId:event.requestId,modelId:requestModel.id,reason:REMOTE_COMPACTION_BUDGET_EXHAUSTED_REASON,transport:transport3}),!0),transformedHeaders=providerRequest?await providerRequest.transformHeaders(auth2.headers??{}):auth2.headers,requestHeaders3=createOpenAiRemoteCompactionHeaders(requestModel,{...auth2,headers:transformedHeaders},request3.sessionId);if(!requestHeaders3){emit5?.({version:1,action:\"remote_fallback\",route:\"builtin.compaction.openai_remote\",requestId:event.requestId,modelId:model.id,reason:\"missing-openai-auth\"});return}let origin=openAiRemoteCompactionOrigin(requestModel,requestHeaders3);if(!origin){emit5?.({version:1,action:\"remote_fallback\",route:\"builtin.compaction.openai_remote\",requestId:event.requestId,modelId:requestModel.id,reason:MISSING_REMOTE_REPLAY_ORIGIN_REASON});return}if(supportsOpenAiResponsesRemoteCompactionV2(requestModel)){let result3=await attemptOpenAiResponsesV2Compaction({auth:{apiKey:auth2.apiKey,extraBody:auth2.extraBody},emit:emit5,event,headers:requestModel.api===\"openai-codex-responses\"?{...transformedHeaders}:Object.fromEntries(requestHeaders3.entries()),model:requestModel,origin,providerRequest,request:request3,requestId:event.requestId,sessionId:ctx.sessionManager.getSessionId(),stream:resolveRemoteStreamRunner(ctx,dependencies),systemPrompt:ctx.getSystemPrompt(),timeoutMs:remoteDeadline.nextAttemptMs(),describeTimeout:waitedMs=>timedOut(waitedMs,requestModel.api===\"openai-codex-responses\"?\"local-summary\":supportsOpenAiResponsesWebSocket(requestModel)?\"websocket\":\"compact-endpoint\")});if(result3||requestModel.api===\"openai-codex-responses\")return result3}if(supportsOpenAiResponsesWebSocket(requestModel)&&!remoteBudgetExhausted(\"websocket\")){let websocketHeaders=Object.fromEntries(requestHeaders3.entries());emit5?.({version:1,action:\"remote_started\",route:\"builtin.compaction.openai_remote\",requestId:event.requestId,modelId:requestModel.id,inputItemCount:request3.inputItemCount,transport:\"websocket\"});try{let result3=await runWithRemoteTimeout({signal:event.signal,timeoutMs:remoteDeadline.nextAttemptMs(),onTimeout:waitedMs=>emit5?.({version:1,action:\"remote_fallback\",route:\"builtin.compaction.openai_remote\",requestId:event.requestId,modelId:requestModel.id,reason:REMOTE_COMPACTION_TIMEOUT_REASON,transport:\"websocket\",timeout:timedOut(waitedMs,\"compact-endpoint\")}),run:signal=>runOpenAiResponsesStreamCompaction({model:requestModel,auth:{apiKey:auth2.apiKey,extraBody:auth2.extraBody},firstKeptEntryId:event.preparation.firstKeptEntryId,now:dependencies.now??Date.now,request:request3,signal,streamRunner:resolveRemoteStreamRunner(ctx,dependencies),systemPrompt:ctx.getSystemPrompt(),headers:websocketHeaders,providerRequest,origin})});if(result3)return emit5?.({version:1,action:\"remote_completed\",route:\"builtin.compaction.openai_remote\",requestId:event.requestId,modelId:requestModel.id,responseId:result3.details.responseId,retainedInputItemCount:result3.details.retainedInputItemCount,transport:\"websocket\"}),result3;emit5?.({version:1,action:\"remote_fallback\",route:\"builtin.compaction.openai_remote\",requestId:event.requestId,modelId:requestModel.id,reason:\"websocket-compaction-no-result\",transport:\"websocket\"})}catch(error65){if(event.signal.aborted)throw error65;emit5?.({version:1,action:\"remote_fallback\",route:\"builtin.compaction.openai_remote\",requestId:event.requestId,modelId:requestModel.id,reason:error65 instanceof Error?error65.message:String(error65),transport:\"websocket\"})}}let transformedPayload=providerRequest?await providerRequest.transformPayload(request3.body):request3.body;if(!isOpenAiCompactBody(transformedPayload)){emit5?.({version:1,action:\"remote_fallback\",route:\"builtin.compaction.openai_remote\",requestId:event.requestId,modelId:requestModel.id,reason:INVALID_COMPACT_REQUEST_PAYLOAD_REASON,transport:\"compact-endpoint\"});return}let transformedRequest={...request3,body:transformedPayload};if(!remoteBudgetExhausted(\"compact-endpoint\"))return runWithRemoteTimeout({signal:event.signal,timeoutMs:remoteDeadline.nextAttemptMs(),onTimeout:waitedMs=>emit5?.({version:1,action:\"remote_fallback\",route:\"builtin.compaction.openai_remote\",requestId:event.requestId,modelId:requestModel.id,reason:REMOTE_COMPACTION_TIMEOUT_REASON,transport:\"compact-endpoint\",timeout:timedOut(waitedMs,\"local-summary\")}),run:signal=>runOpenAiCompactEndpointCompaction({fetchImpl:dependencies.fetch??fetch,headers:requestHeaders3,model:requestModel,request:transformedRequest,requestId:event.requestId,signal,firstKeptEntryId:event.preparation.firstKeptEntryId,now:dependencies.now??Date.now,emit:emit5,origin})})}",
                    "after": "async function runOpenAiRemoteCompaction(ctx,event,emit,dependencies={}){return restoredRunOpenAiRemoteCompaction(ctx,event,emit,dependencies)}"
                },
                {
                    "before": "\"stopReason\"in message}function summarizationStream(context,model,requestContext,options){let runtime2=context.modelRegistry?.modelRuntime;return runtime2?runtime2.stream(model,requestContext,options):stream11(model,requestContext,options)}async function generateSummaryMessage(options){let requestC",
                    "after": "\"stopReason\"in message}function summarizationStream(context, model, requestContext, options) {\n    const runtime = context.modelRegistry?.modelRuntime;\n    return runtime\n        ? streamInternalModel(runtime, model, requestContext, {\n            ...options,\n            purpose: \"speculative compaction\",\n            affinitySessionId: context.sessionManager?.getSessionId(),\n        }, {\n            agentDir: context.agentDir,\n            settings: context.sessionSettings,\n            streamFn: (streamModel, streamContext, streamOptions) => runtime.stream(streamModel, streamContext, streamOptions),\n        })\n        : stream11(model, requestContext, options);\n}async function generateSummaryMessage(options){let requestC"
                },
                {
                    "before": "async function runExtensionCompaction(context,snapshot2,signal,onProgress){if(signal?.aborted)return;let authenticated=resolved2=>resolved2?.ok===!0&&!!(resolved2.apiKey||hasCredentialHeaders(resolved2.headers)||resolved2.ambient),selectedModel=context.getCompactionModel?.()??snapshot2.model,auth2=await context.modelRegistry?.getApiKeyAndHeaders(selectedModel);if(signal?.aborted||selectedModel!==snapshot2.model&&!authenticated(auth2)&&(selectedModel=snapshot2.model,auth2=await context.modelRegistry?.getApiKeyAndHeaders(selectedModel),signal?.aborted))return;let selectedSnapshot=selectedModel===snapshot2.model?snapshot2:{...snapshot2,model:selectedModel,contextWindow:selectedModel.contextWindow};if(!auth2?.ok||!authenticated(auth2)){let detail2=auth2&&!auth2.ok?auth2.error:`no credentials resolved for provider \"${selectedModel.provider}\"`;throw new SummaryGenerationError(\"auth\",`summarization credentials unavailable: ${detail2}`)}",
                    "after": "async function runExtensionCompaction(context,snapshot2,signal,onProgress){if(signal?.aborted)return;let restoredRuntime=context.modelRegistry?.modelRuntime;let authenticated=resolved2=>resolved2?.ok===!0&&!!(resolved2.apiKey||hasCredentialHeaders(resolved2.headers)||resolved2.ambient),selectedModel=context.getCompactionModel?.()??snapshot2.model,auth2=restoredRuntime?{ok:true}:await context.modelRegistry?.getApiKeyAndHeaders(selectedModel);if(signal?.aborted||!restoredRuntime&&selectedModel!==snapshot2.model&&!authenticated(auth2)&&(selectedModel=snapshot2.model,auth2=await context.modelRegistry?.getApiKeyAndHeaders(selectedModel),signal?.aborted))return;let selectedSnapshot=selectedModel===snapshot2.model?snapshot2:{...snapshot2,model:selectedModel,contextWindow:selectedModel.contextWindow};if(!restoredRuntime&&(!auth2?.ok||!authenticated(auth2))){let detail2=auth2&&!auth2.ok?auth2.error:`no credentials resolved for provider \"${selectedModel.provider}\"`;throw new SummaryGenerationError(\"auth\",`summarization credentials unavailable: ${detail2}`)}"
                },
                {
                    "before": "remoteCompaction};let inheritedWarmFailure;if(claimedWarmJob){let unlinkAbort=linkAbortSignal(event.signal,claimedWarmJo",
                    "after": "remoteCompaction};let inheritedWarmFailure;if(claimedWarmJob&&claimedWarmJob.snapshot.model.provider===model.provider&&claimedWarmJob.snapshot.model.id===model.id){let unlinkAbort=linkAbortSignal(event.signal,claimedWarmJo"
                },
                {
                    "before": "function btwExtension(pi2){let active;function dismiss(ctx,options){let current=active;current&&(active=void 0,options.abort&&current.controller.abort(),current.unsubscribeEscape?.(),current.panel&&ctx.ui.setWidget(WIDGET_KEY2,void 0))}pi2.on(\"session_before_switch\",(_event,ctx)=>{dismiss(ctx,{abort:!0})}),pi2.on(\"session_before_fork\",(_event,ctx)=>{dismiss(ctx,{abort:!0})}),pi2.on(\"session_shutdown\",(_event,ctx)=>{dismiss(ctx,{abort:!0})}),pi2.on(\"input\",(_event,ctx)=>{active?.settled&&dismiss(ctx,{abort:!1})}),pi2.registerCommand(\"btw\",{description:\"Ask a side question in parallel without touching the main session\",argumentHint:\"<question>\",requiresArguments:!1,handler:async(args2,ctx)=>{let question=args2.trim();if(!question){if(active){dismiss(ctx,{abort:!0});return}ctx.ui.notify(\"Usage: /btw <question>\",\"warning\");return}let model=ctx.model;if(!model){ctx.ui.notify(\"No active model available for /btw.\",\"error\");return}let snapshot2=buildSessionContext(ctx.sessionManager.getEntries(),ctx.sessionManager.getLeafId()),history=convertToLlm(snapshot2.messages),systemPrompt=ctx.getSystemPrompt(),thinkingLevel=pi2.getThinkingLevel(),sessionId=ctx.sessionManager.getSessionId();dismiss(ctx,{abort:!0});let controller=new AbortController,entry3={controller,panel:void 0,unsubscribeEscape:void 0,settled:!1};active=entry3,ctx.mode===\"tui\"&&ctx.hasUI&&(ctx.ui.setWidget(WIDGET_KEY2,(tui,theme2)=>{let panel=new BtwPanel(question,tui,theme2);return entry3.panel=panel,panel.component}),entry3.unsubscribeEscape=ctx.ui.onTerminalInput(data2=>{active!==entry3||isKeyRelease(data2)||!matchesKey(data2,\"escape\")||dismiss(ctx,{abort:!0})}));let auth2=await ctx.modelRegistry.getApiKeyAndHeaders(model);if(!auth2.ok){if(active!==entry3)return;dismiss(ctx,{abort:!1}),ctx.ui.notify(`/btw: ${auth2.error}`,\"error\");return}try{let context=buildSideQueryContext({systemPrompt,history,question,promptContextWindow:getSideQueryPromptContextWindow(model)}),{replyText}=await runSideQuery({model:auth2.baseUrl?{...model,baseUrl:auth2.baseUrl}:model,auth:{apiKey:auth2.apiKey,headers:auth2.headers,extraBody:auth2.extraBody},sessionId,thinkingLevel:thinkingLevel===\"off\"?void 0:thinkingLevel,streamFn:(streamModel,streamContext,options)=>ctx.modelRegistry.modelRuntime.streamSimple(streamModel,streamContext,{...options,cwd:ctx.cwd})},context,{signal:controller.signal,onTextDelta:delta=>{active===entry3&&entry3.panel?.appendText(delta)}});if(active!==entry3)return;entry3.settled=!0,entry3.panel?entry3.panel.markDone():ctx.ui.notify(replyText,\"info\")}catch(error65){if(active!==entry3)return;entry3.settled=!0;let message=error65 instanceof Error?error65.message:String(error65);if(controller.signal.aborted){entry3.panel?.markAborted();return}entry3.panel?entry3.panel.markError(message):ctx.ui.notify(`/btw failed: ${message}`,\"error\")}}})}",
                    "after": "function btwExtension(pi){return restoredBtwExtension(pi)}"
                },
                {
                    "before": "async function runLookAt(args2,signal,ctx,store3,dependencies={}){throwIfAborted(signal);let inputs=await loadLookAtInputs(ctx,inputPaths(args2),inputData(args2)),resolved2=resolveVisionModel(loadLookAtChain(ctx,store3),ctx.modelRegistry.getAvailable());if(!resolved2)throw new Error(\"No image-capable model is available. Configure a vision-capable provider and try look_at again.\");let auth2=await ctx.modelRegistry.getApiKeyAndHeaders(resolved2.model);if(!auth2.ok)throw new Error(`look_at cannot use ${resolved2.model.provider}/${resolved2.model.id}: ${auth2.error}. Configure credentials with /login ${resolved2.model.provider} and try again.`);throwIfAborted(signal);let request3=createRequestSignal(signal);try{let userMessage2={role:\"user\",content:[...inputs.map(toImageBlock),{type:\"text\",text:buildLookAtUserMessage(args2.goal,inputs.map(input2=>input2.label))}],timestamp:Date.now()},streamRunner=dependencies.streamRunner??((model,context,options)=>ctx.modelRegistry.modelRuntime.streamSimple(model,context,options)),reasoning=toStreamReasoning(resolved2.thinkingLevel),response=await streamRunner(resolved2.model,{systemPrompt:LOOK_AT_SYSTEM_PROMPT,messages:[userMessage2]},{cwd:ctx.cwd,...reasoning===void 0?{}:{reasoning},maxTokens:4096,signal:request3.signal}).result();return{model:`${resolved2.model.provider}/${resolved2.model.id}`,sources:inputs.map(input2=>input2.label),mimeTypes:inputs.map(input2=>input2.mimeType),text:responseText(response,request3.signal)}}catch(error65){throw request3.signal.aborted?new Error(\"look_at analysis was aborted.\"):error65}finally{request3.dispose()}}",
                    "after": "async function runLookAt(args,signal,ctx,store,dependencies={}){return restoredRunLookAt(args,signal,ctx,store,dependencies)}"
                },
                {
                    "before": "case\"auto_retry_start\":{isRetryableProviderError2(event.errorMessage)",
                    "after": "case\"account_failover\":{const notice=formatAccountSwitchNotice(event);this.showNoticeBox({title:notice.title,tone:\"warning\",why:notice.why});break}case\"internal_model_fallback\":this.showNoticeBox({title:`\\u21c6 Model fallback \\u00b7 ${event.source} \\u00b7 ${event.from} \\u2192 ${event.to}`,tone:\"warning\",why:`Internal ${event.source} request switched models (${event.reason}); the active session model is unchanged.`});break;case\"auto_retry_start\":{isRetryableProviderError2(event.errorMessage)"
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
                    "before": "return!candidate||!hasNewerMaterial(candidate,slot2)?slot2:",
                    "after": "return!candidate||!(candidate[Symbol.for(\"senpi.oauth.loginSlot\")]===true||hasNewerMaterial(candidate,slot2))?slot2:"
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
                    "before": "this._overflowRecoveryRungs=0,this._retryFallback.resetTurn();",
                    "after": "this._overflowRecoveryRungs=0,this._retryFallback.resetTurn();this._credentialRecoveryBudget=void 0;"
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
                    "before": "dispose(){this._disposed=!0,",
                    "after": "dispose(){this._modelRuntime.bindSessionRetrySettings(this.sessionId,void 0);clearInternalModelRecovery(this._modelRuntime,this.sessionId);this._disposed=!0,"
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
                    "before": "else if(sameModelRemint){",
                    "after": "else if(credentialPoolRecoveryCount(message)>0&&(this._credentialRecoveryBudget??credentialPoolRecoveryCount(message))>0){this._credentialRecoveryBudget=(this._credentialRecoveryBudget??credentialPoolRecoveryCount(message))-1;this._retryAttempt=1;sameModelNativeRecovery=!0;is429TierRouted=!0}else if(sameModelRemint){"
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
                    "before": "let state4=this.state,current=this.deps.getCurrentSelector();if(!state4||state4.pinned||!current)return!1;",
                    "after": "let state4=this.state,current=this.deps.getCurrentSelector();if(!state4||!current||(await releaseOnProviderRecovery(this,state4),state4.pinned))return!1;"
                },
                {
                    "before": "let from=formatSelector(current.model),to=formatSelector(candidate.model),prior=this.state;this.state={chainKey:candidate.chainKey,",
                    "after": "let from=formatSelector(current.model),to=formatSelector(candidate.model),prior=this.state,originalRevision=prior?prior.originalRevision:await this.deps.recoveryRevision?.(current.model.provider);this.state={originalRevision,chainKey:candidate.chainKey,"
                },
                {
                    "before": "isAuthAvailable:provider=>this._modelRuntime.hasConfiguredAuth(provider)}),this._probeBackScheduler=",
                    "after": "isAuthAvailable:provider=>this._modelRuntime.hasConfiguredAuth(provider),recoveryRevision:provider=>providerRecoveryRevision(this._modelRuntime,provider)}),this._probeBackScheduler="
                },
                {
                    "before": "if(rateLimitModelFamily(errorMessage13)!==void 0)return\"model\";",
                    "after": "if(/\\busage_not_included\\b/i.test(errorMessage13)||rateLimitModelFamily(errorMessage13)!==void 0)return\"model\";"
                },
                {
                    "before": "reason===\"hard-error\"?rungSelector({provider:current.model.provider",
                    "after": "reason===\"hard-error\"&&limit!==\"account\"?rungSelector({provider:current.model.provider"
                },
                {
                    "before": "mutation=this.credentials.modify(providerId,async current=>(mutationStarted=!0,markMutationStarted?.(),appendLoginSlot(current,credential,(name2,origin)=>{committedName=name2,committedOrigin=origin})),{signal})",
                    "after": "mutation=this.credentials.modify(providerId,async current=>{mutationStarted=!0;markMutationStarted?.();if(providerId===\"anthropic\"&&type2===\"api_key\"&&credential.type===\"api_key\"&&credential.key!==void 0&&current?.type===\"api_key\"&&(current.key===credential.key||listSlots(current).some(slot=>slot.key===credential.key)))throw new ModelsError(\"auth\",\"Anthropic API key is already added.\");return appendLoginSlot(current,credential,(name2,origin)=>{committedName=name2,committedOrigin=origin})},{signal})"
                },
                {
                    "before": "catch(error65){throw signal.throwIfAborted(),new ModelsError(\"auth\",`Credential store modify failed for ${providerId}`,{cause:error65})}",
                    "after": "catch(error65){signal.throwIfAborted();if(error65 instanceof ModelsError)throw error65;throw new ModelsError(\"auth\",`Credential store modify failed for ${providerId}`,{cause:error65})}"
                },
                {
                    "before": "function accountExtension(pi2){",
                    "after": "async function manageAnthropicAccounts(ctx){const storage=ctx.modelRegistry.authStorage;while(!0){const accounts=await getCredentialAccounts(storage,\"anthropic\");if(accounts.length===0){ctx.ui.notify(\"No Anthropic accounts found. Use /login to add an account.\",\"info\");return}const choices=accounts.map((account,index)=>`${index+1}. ${statusOf(account)}`),selected=await ctx.ui.select(\"Anthropic accounts\",[...choices,\"Back\"],{signal:ctx.signal});if(selected===void 0||selected===\"Back\")return;const index=choices.indexOf(selected);if(index===-1)return;const account=accounts[index];if(!account)return;const action=await ctx.ui.select(statusOf(account),[account.pinned?\"Unpin\":\"Pin\",\"Rename\",\"Remove\",\"Back\"],{signal:ctx.signal});if(action===void 0||action===\"Back\")continue;try{if(action===\"Pin\"||action===\"Unpin\"){await pinCredentialAccount(storage,\"anthropic\",action===\"Pin\"?account.name:null);ctx.ui.notify(`${action===\"Pin\"?\"Pinned\":\"Unpinned\"} Anthropic account.`,\"info\")}else if(action===\"Rename\"){const displayName=await ctx.ui.input(\"Display name\",account.displayName??account.name,{signal:ctx.signal});if(displayName===void 0)continue;await renameCredentialAccount(storage,\"anthropic\",account.name,displayName.trim()||null);ctx.ui.notify(\"Renamed Anthropic account.\",\"info\")}else if(action===\"Remove\"){if(!await ctx.ui.confirm(\"Remove Anthropic account\",`Remove ${account.displayName??account.name}? This cannot be undone.`,{signal:ctx.signal}))continue;await removeCredentialAccount(storage,\"anthropic\",account.name);ctx.ui.notify(\"Removed Anthropic account.\",\"info\")}}catch(error){ctx.ui.notify(error instanceof Error?error.message:String(error),\"error\")}}}\nfunction accountExtension(pi2){"
                },
                {
                    "before": "argumentHint:\"<provider> [list | pin <id> | unpin | reset <id> | remove <id> | rename <id> <display name...> | clear-name <id>]\",handler:",
                    "after": "argumentHint:\"<provider> [list | pin <id> | unpin | reset <id> | remove <id> | rename <id> <display name...> | clear-name <id>]\",getArgumentCompletions:(prefix)=>{const match=/^(\\S+)\\s+(\\S*)$/.exec(prefix.trimStart());if(!match)return\"anthropic\".startsWith(prefix)?[{value:\"anthropic\",label:\"anthropic\"}]:null;const[,provider,actionPrefix]=match,items=[\"list\",\"pin\",\"unpin\",\"reset\",\"remove\",\"rename\",\"clear-name\"].filter((action)=>action.startsWith(actionPrefix??\"\")).map((action)=>({value:`${provider} ${action}`,label:action}));return items.length>0?items:null},handler:"
                },
                {
                    "before": "if(await accountDisplayNameCommand(ctx,provider,rawArgs.trim().replace(/^\\S+\\s*/,\"\")))",
                    "after": "if(provider===\"anthropic\"&&args2.length===1&&ctx.hasUI&&ctx.mode===\"tui\"){await manageAnthropicAccounts(ctx);return}if(await accountDisplayNameCommand(ctx,provider,rawArgs.trim().replace(/^\\S+\\s*/,\"\")))"
                },
                {
                    "before": "await this.loginProvider(dialog,providerId,\"api_key\"),restoreEditor(),await this.completeProviderAuthentication(providerId,providerName,\"api_key\",previousModel)",
                    "after": "let receipt=await this.loginProvider(dialog,providerId,\"api_key\");restoreEditor();await this.completeProviderAuthentication(providerId,providerName,\"api_key\",previousModel);if(providerId===\"anthropic\")await promptAccountDisplayName({ui:this.createExtensionUIContext(),modelRegistry:this.session.modelRegistry,signal:dialog.signal},receipt)"
                },
                {
                    "before": "async loginProvider(dialog,providerId,method){",
                    "after": "async loginProvider(dialog,providerId,method){let receipt;"
                },
                {
                    "before": "notify:event=>this.notifyAuthDialog(dialog,event)},{getDeviceId:",
                    "after": "notify:event=>this.notifyAuthDialog(dialog,event),onAccountCommitted:committed=>{receipt=committed}},{getDeviceId:"
                },
                {
                    "before": "replacement&&this.showWarning(describeCredentialReplacement(providerId,replacement))}async showLoginDialog",
                    "after": "replacement&&this.showWarning(describeCredentialReplacement(providerId,replacement));return receipt}async showLoginDialog"
                }
            ]
        },
        {
            "path": "dist/bundle/chunks/chunk-RQ5JTXUC.js",
            "beforeSha256": "565769eb93afadbc1f0d8898d79e393bac11ba771c10fc7a64a0ba708b9859c2",
            "afterSha256": "f927b8e25232bdf976c8fddd49cd3f9c4a3771def9193ba7d9b8a2116422ebbf",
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
            "path": "dist/bundle/chunks/rotation-stream-2PCZWNKF.js",
            "beforeSha256": "70a84882dcca2db11badb5437f7407b1b27e4f580e1c7e55dd4fc67f10a37190",
            "afterSha256": "ec39db064578bd5747428677d96501f2f5fc45d3bbd376d5fff12b69268a6592",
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
            "beforeSha256": "80d5c0230229ad9f53ad66b89fba798c069c7b7c2571c234c036e439f5f132e5",
            "afterSha256": "4e3a3a62e40592c280f7108e4f50ee7d573c12045c48eee238a4dd54d388c950",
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
            "path": "dist/bundle/chunks/chunk-5W3DTM2J.js",
            "beforeSha256": "0ec8cf66e35bba17cf89e472595c73c8ba2aa6f6f175af7afe834259d5b62470",
            "afterSha256": "8d81b0fced6c57297fa85b966af186ab26fe3807beca9cc56a991dae3217fdea",
            "edits": [
                {
                    "before": "return!candidate||!hasNewerMaterial(candidate,slot)?slot:",
                    "after": "return!candidate||!(candidate[Symbol.for(\"senpi.oauth.loginSlot\")]===true||hasNewerMaterial(candidate,slot))?slot:"
                },
                {
                    "before": "mutation=this.credentials.modify(providerId,async current=>(mutationStarted=!0,markMutationStarted?.(),appendLoginSlot(current,credential,(name,origin)=>{committedName=name,committedOrigin=origin})),{signal})",
                    "after": "mutation=this.credentials.modify(providerId,async current=>{mutationStarted=!0;markMutationStarted?.();if(providerId===\"anthropic\"&&type===\"api_key\"&&credential.type===\"api_key\"&&credential.key!==void 0&&current?.type===\"api_key\"&&(current.key===credential.key||listSlots(current).some(slot=>slot.key===credential.key)))throw new ModelsError(\"auth\",\"Anthropic API key is already added.\");return appendLoginSlot(current,credential,(name,origin)=>{committedName=name,committedOrigin=origin})},{signal})"
                },
                {
                    "before": "catch(error){throw signal.throwIfAborted(),new ModelsError(\"auth\",`Credential store modify failed for ${providerId}`,{cause:error})}",
                    "after": "catch(error){signal.throwIfAborted();if(error instanceof ModelsError)throw error;throw new ModelsError(\"auth\",`Credential store modify failed for ${providerId}`,{cause:error})}"
                }
            ]
        },
        {
            "path": "dist/core/extensions/builtin/anthropic-subscription/accounts.js",
            "beforeSha256": "705ddb918bdad6858f2948c836cdec06cf8e475de1f598b8c569e966a9ba7f8c",
            "afterSha256": "3322c9eee1ad90e9e8e4701386e9193a108afc029926388a481ac0bc042a45c8",
            "edits": [
                {
                    "before": "        source: slot.source,\n    };",
                    "after": "        source: slot.source,\n        [Symbol.for(\"senpi.oauth.loginSlot\")]: true,\n    };"
                }
            ]
        },
        {
            "path": "dist/core/extensions/builtin/anthropic-subscription/affinity.js",
            "beforeSha256": "65ba4cdd5d9fd0e3790dfe05ea3990b48003db92ba1bb134fed473b8572b2dfd",
            "afterSha256": "e1d506ae1a958077090c95d67c7d30d97b0a42748818f671748d93c76c40ee7f",
            "edits": [
                {
                    "before": "function selectUnblocked(accounts, options, now) {\n    const pinned = options.pinnedAccount === undefined\n        ? undefined\n        : accounts.find((account) => account.name === options.pinnedAccount);\n    if (pinned && !isBlockedFor(pinned, now, options.model))\n        return pinned;\n    const preferred = options.preferredAccount === undefined\n        ? undefined\n        : accounts.find((account) => account.name === options.preferredAccount);\n    if (preferred && !isBlockedFor(preferred, now, options.model))\n        return preferred;\n    return applyAccountOrder(options.accountOrder, rendezvousOrder(getAffinityKey(options), accounts)).find((account) => !isBlockedFor(account, now, options.model));\n}",
                    "after": "function selectUnblocked(accounts, options, now) {\n    for (const name of [options.cliPinnedAccount, options.stickyAccount, options.pinnedAccount, options.preferredAccount]) {\n        const pinned = name === undefined ? undefined : accounts.find((account) => account.name === name);\n        if (pinned && !isBlockedFor(pinned, now, options.model))\n            return pinned;\n    }\n    const priority = options.accountPriority ?? [];\n    const listed = priority\n        .map((name) => accounts.find((account) => account.name === name))\n        .find((account) => account !== undefined && !isBlockedFor(account, now, options.model));\n    if (listed)\n        return listed;\n    const unlisted = accounts.filter((account) => !priority.includes(account.name));\n    return applyAccountOrder(options.accountOrder, rendezvousOrder(getAffinityKey(options), unlisted)).find((account) => !isBlockedFor(account, now, options.model));\n}"
                },
                {
                    "before": "        const name = options.pinnedAccount ??",
                    "after": "        const name = options.cliPinnedAccount ?? options.stickyAccount ?? options.pinnedAccount ??"
                }
            ]
        },
        {
            "path": "dist/core/extensions/builtin/anthropic-subscription/failover.js",
            "beforeSha256": "bcc9dbb3aaafbbd2840d95635c00d31d062ff1b61450ec039042873c71f8f51e",
            "afterSha256": "52ace35d13db6a13dac320ab11fab61f2c3badb5ec0da82e6ddc494fc2d43e0b",
            "edits": [
                {
                    "before": "        const accounts = (credential.accounts ?? []).map((existing) => existing.name === account.name\n            ? {",
                    "after": "        const accounts = (credential.accounts ?? []).map((existing) => existing.name === account.name &&\n            existing.access === account.access && existing.refresh === account.refresh\n            ? {"
                },
                {
                    "before": "    const retriedOnStoredMaterial = new Set();\n    let transientRetriesUsed = 0;\n    let longContextRetried = false;\n    let retryAccountName;\n    for (let attempt = 0; attempt < attemptLimit; attempt++) {\n        // Each attempt gets its own copy: prepareSlot refreshes the slot in place, and a concurrent\n        // attempt holding the same stored object must still report the token it actually sent.\n        const retrySlot = retryAccountName === undefined ? undefined : accounts.find((slot) => slot.name === retryAccountName);\n        retryAccountName = undefined;\n        const account = { ...(retrySlot ?? options.selectFn(accounts)) };\n",
                    "after": "    const retriedOnStoredMaterial = new Set();\n    const attempted = new Set();\n    let transientRetriesUsed = 0;\n    let longContextRetried = false;\n    let retryAccountName;\n    for (let attempt = 0; attempt < attemptLimit; attempt++) {\n        options.signal?.throwIfAborted();\n        // Each attempt gets its own copy: prepareSlot refreshes the slot in place, and a concurrent\n        // attempt holding the same stored object must still report the token it actually sent.\n        const retrySlot = retryAccountName === undefined ? undefined : accounts.find((slot) => slot.name === retryAccountName);\n        retryAccountName = undefined;\n        const account = { ...(retrySlot ?? options.selectFn(accounts.filter((candidate) => !attempted.has(candidate.name)))) };\n        attempted.add(account.name);\n"
                },
                {
                    "before": "                retriedOnStoredMaterial.add(account.name);\n",
                    "after": "                retriedOnStoredMaterial.add(account.name);\n                attempted.delete(account.name);\n"
                },
                {
                    "before": "            return;\n        }\n    }\n    throw lastError",
                    "after": "            await options.onSuccess?.(account);\n            return;\n        }\n    }\n    throw lastError"
                },
                {
                    "before": "        catch (error) {\n            const classification = options.classify(error);\n            const classified = new ClassifiedSdkError(classification, error, visibleDeltaEmitted);\n            lastError = classified;\n            if (!classification.retryable)\n                throw classified;",
                    "after": "        catch (error) {\n            options.signal?.throwIfAborted();\n            const classification = options.classify(error);\n            const accountScoped = classification.kind !== \"other\" && classification.kind !== \"overloaded\";\n            const suppressTurnRetry = visibleDeltaEmitted || (classification.retryable && !accountScoped);\n            const classified = new ClassifiedSdkError(classification, error, suppressTurnRetry);\n            lastError = classified;\n            if (!classification.retryable)\n                throw classified;"
                },
                {
                    "before": "            const blocked = blockedAccount(account, classification, now(), attempt, baseBlockMs, error, options.model);",
                    "after": "            if (!accountScoped)\n                throw classified;\n            const blocked = blockedAccount(account, classification, now(), attempt, baseBlockMs, error, options.model);"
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
                    "before": "function blockedAccount(account, classification, now, attempt, baseBlockMs, error, model) {\n    if (classification.kind === \"auth_error\") {\n        return { ...account, blockedUntil: now + AUTH_BLOCK_REPROBE_MS, blockReason: \"auth_error\", blockedAt: now };\n    }\n    const fallback = Math.min(MAX_RATE_LIMIT_BLOCK_MS, baseBlockMs * 2 ** attempt);\n    if (classification.modelFamily !== undefined && model !== undefined) {\n        // A model-scoped limit lasts until its own reset, which Claude Code states in\n        // the text (\"resets 8pm\"); the account itself keeps serving other models.\n        const resetMs = retryAfterMs(error) ?? usageLimitResetMs(errorText(error), now);\n        const duration = Math.min(MAX_RATE_LIMIT_BLOCK_MS, resetMs !== undefined && resetMs > 0 ? resetMs : fallback);\n        const key = modelBlockKey(classification.modelFamily, model);\n        return { ...account, modelBlocks: withModelBlock(account.modelBlocks, key, now + duration, now) };\n    }\n    // A spent account is out until its limit resets, capped at the limit's own window; a fixed\n    // short block sent a pinned account back to the same limit every minute (senpi#3462).\n    const hinted = retryAfterMs(error) ?? usageLimitBlockMs(errorText(error), account.name, now);\n    const duration = Math.min(MAX_RATE_LIMIT_BLOCK_MS, hinted ?? fallback);\n    return { ...account, blockedUntil: now + duration, blockReason: classification.kind, blockedAt: now };\n}",
                    "after": "function blockedAccount(account, classification, now, attempt, baseBlockMs, error, model) {\n    if (classification.kind === \"auth_error\") {\n        return { ...account, blockedUntil: now + AUTH_BLOCK_REPROBE_MS, blockReason: \"auth_error\", blockedAt: now };\n    }\n    const fallback = Math.min(MAX_RATE_LIMIT_BLOCK_MS, baseBlockMs * 2 ** attempt);\n    if (classification.modelFamily !== undefined && model !== undefined) {\n        // A model-scoped limit lasts until its own reset, which Claude Code states in\n        // the text (\"resets 8pm\"); the account itself keeps serving other models.\n        const resetMs = retryAfterMs(error, now) ?? usageLimitResetMs(errorText(error), now);\n        const duration = Math.min(MAX_RATE_LIMIT_BLOCK_MS, resetMs !== undefined && resetMs > 0 ? resetMs : fallback);\n        const key = modelBlockKey(classification.modelFamily, model);\n        return { ...account, modelBlocks: withModelBlock(account.modelBlocks, key, now + duration, now) };\n    }\n    // A spent account is out until its limit resets, capped at the limit's own window; a fixed\n    // short block sent a pinned account back to the same limit every minute (senpi#3462).\n    const hinted = retryAfterMs(error, now) ?? usageLimitBlockMs(errorText(error), account.name, now);\n    const duration = Math.min(MAX_RATE_LIMIT_BLOCK_MS, hinted ?? fallback);\n    return { ...account, blockedUntil: now + duration, blockReason: classification.kind, blockedAt: now };\n}"
                },
                {
                    "before": "([A-Za-z_+\\/-]+)",
                    "after": "([A-Za-z0-9_+\\/-]+)"
                }
            ]
        },
        {
            "path": "dist/core/extensions/builtin/anthropic-subscription/auth-lane.js",
            "beforeSha256": "c97754802bfeaf2f204caad0067dd0f84b43f8ff044ed9c302fe09b10292fa2b",
            "afterSha256": "fa09554cabccb3757c285d54038b53db8f2fcd1c36e6bbe40943cea0f20cc3d1",
            "edits": [
                {
                    "before": "        ...(stored?.order === undefined ? {} : { accountOrder: stored.order }),\n        store,",
                    "after": "        ...(stored?.order === undefined ? {} : { accountOrder: stored.order }),\n        automaticPin: settings.pinnedAccount === undefined && stored?.autoPin !== undefined && stored.autoPin === stored.pinned,\n        sessionAccounts: stored?.sessionAccounts !== null && typeof stored?.sessionAccounts === \"object\" && !Array.isArray(stored.sessionAccounts)\n            ? stored.sessionAccounts : {},\n        accountPriority: Array.isArray(stored?.accountPriority) ? stored.accountPriority : undefined,\n        store,"
                },
                {
                    "before": "return { env: { ...childEnvironment, CLAUDE_CONFIG_DIR: directory }, credentialDigest };",
                    "after": "return { env: { ...childEnvironment, CLAUDE_CONFIG_DIR: directory, CLAUDE_CODE_OAUTH_TOKEN: access }, credentialDigest };"
                },
                {
                    "before": "    yield* runFailover({\n        accounts: pool.accounts,\n        accountFallback: input.providerSettings.accountFallback,\n        selectFn: (accounts) => selectAccount(accounts, {\n            sessionId: input.sessionId,\n            pinnedAccount: input.pinnedAccount ?? pool.pinnedAccount,\n            ...(input.pinnedAccount !== undefined\n                ? { pinSource: \"cli\" }\n                : pool.pinSource === undefined\n                    ? {}\n                    : { pinSource: pool.pinSource }),\n            accountFallback: input.providerSettings.accountFallback,\n            ...(pool.accountOrder === undefined ? {} : { accountOrder: pool.accountOrder }),\n            ...(input.preferredAccount === undefined ? {} : { preferredAccount: input.preferredAccount }),\n",
                    "after": "    const sticky = input.sessionId === undefined ? undefined : pool.sessionAccounts[input.sessionId];\n    const stickyAccount = pool.automaticPin && sticky && typeof sticky.name === \"string\" && typeof sticky.at === \"number\" &&\n        sticky.at >= activeBoundary.now() - 7 * 24 * 60 * 60_000 ? sticky.name : undefined;\n    yield* runFailover({\n        accounts: pool.accounts,\n        accountFallback: input.providerSettings.accountFallback,\n        selectFn: (accounts) => selectAccount(accounts, {\n            sessionId: input.sessionId,\n            cliPinnedAccount: input.pinnedAccount,\n            stickyAccount,\n            accountPriority: pool.accountPriority,\n            pinnedAccount: input.pinnedAccount ?? pool.pinnedAccount,\n            ...(input.pinnedAccount !== undefined\n                ? { pinSource: \"cli\" }\n                : pool.pinSource === undefined\n                    ? {}\n                    : { pinSource: pool.pinSource }),\n            accountFallback: input.providerSettings.accountFallback,\n            ...(pool.accountOrder === undefined ? {} : { accountOrder: pool.accountOrder }),\n            ...(input.preferredAccount === undefined ? {} : { preferredAccount: input.preferredAccount }),\n"
                },
                {
                    "before": "        classify: (error) => classifyForRequest(error, askedLegacyLongContext),",
                    "after": "        onSuccess: async (slot) => {\n            if (!pool.automaticPin || input.pinnedAccount !== undefined || input.sessionId === undefined)\n                return;\n            const at = activeBoundary.now();\n            const cutoff = at - 7 * 24 * 60 * 60_000;\n            await pool.store.modify(ANTHROPIC_SUBSCRIPTION_PROVIDER_ID, async (current) => {\n                if (current?.type !== \"oauth\")\n                    return current;\n                const retained = Object.entries(current.sessionAccounts ?? {})\n                    .filter(([sessionId, entry]) => sessionId !== input.sessionId && entry && typeof entry.name === \"string\" && typeof entry.at === \"number\" && entry.at >= cutoff)\n                    .sort((left, right) => right[1].at - left[1].at)\n                    .slice(0, 199);\n                return { ...current, sessionAccounts: Object.fromEntries([[input.sessionId, { name: slot.name, at }], ...retained]) };\n            });\n        },\n        classify: (error) => classifyForRequest(error, askedLegacyLongContext),"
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
            "beforeSha256": "347aeae10d1c389221bef2ce24f349bd7e12842bec04431899af9228c81d4aeb",
            "afterSha256": "6c777a479296a7415ff7a0c7b0a9e311658c2cb0e685fe100829c589ba93e31e",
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
            "beforeSha256": "600dd50df1f34d7367636510a5e63106d674024454ac0c0501d97a266098c489",
            "afterSha256": "f831b5bb129306dd71393bf314d64f0e1cffb095b22003905e3b2b9dd8c026f5",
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
            "beforeSha256": "1a44a407d777af9f887c0adacc4e13fe17739c0f6976743d3f3a364689b8aed1",
            "afterSha256": "1facdbad534d39afc1a6945ca51821a81a62eb54381734866863a3a97b7f1e9f",
            "edits": [
                {
                    "before": "            if (committedOutput) {\n                if (terminalEvent !== undefined) {\n                    yield terminalEvent;\n                    return;\n                }\n                throw failure;\n            }",
                    "after": "            if (committedOutput) {\n                if (terminalEvent !== undefined) {\n                    const remaining = (await options.listSlots()).filter((candidate) =>\n                        !attempted.has(candidate.name) && isAvailable(candidate, now()));\n                    yield remaining.length === 0 ? terminalEvent : {\n                        ...terminalEvent,\n                        error: {\n                            ...terminalEvent.error,\n                            diagnostics: [\n                                ...(terminalEvent.error.diagnostics ?? []),\n                                { type: \"credential_pool_remaining\", details: { count: remaining.length } },\n                            ],\n                        },\n                    };\n                    return;\n                }\n                throw failure;\n            }"
                }
            ]
        },
        {
            "path": "dist/core/retry-fallback/settings.js",
            "beforeSha256": "5df3e5670b2c54d178cab6cddcd503bd3cf5bd6db00031ea5d4b6699ead22dc7",
            "afterSha256": "f5f2b14aec099d9231a049dec46d3bf3ab4d3f71332807b05e9d636d5e995263",
            "edits": [
                {
                    "before": "        revertPolicy: settings?.fallbackRevertPolicy === \"never\" ? \"never\" : \"cooldown-expiry\",",
                    "after": "        revertPolicy: settings?.fallbackRevertPolicy === \"never\" ? \"never\" : \"cooldown-expiry\",\n        // Real sessions carry an explicit policy. Older SDK policy objects without\n        // this field retain their historical internal-request recovery contract.\n        recoveryPolicy: {\n            pauseOnServerError: settings?.pauseOnServerError !== false,\n            preserveInternalFallback: settings?.fallbackRevertPolicy === \"never\",\n        },"
                }
            ]
        },
        {
            "path": "dist/core/settings-manager.js",
            "beforeSha256": "0aa2271ec504926aa91d3053c182b2958ea4bc52e8c27974fc404c577896bd15",
            "afterSha256": "357286d6477c5872a9653ea7e2689ec74917c5ff468a81aff9c5e6f63cb6c561",
            "edits": [
                {
                    "before": "    getRetryFallbackSettings() {",
                    "after": "    getRetryPolicySnapshot() {\n        const fallback = this.getRetryFallbackSettings();\n        return {\n            ...structuredClone(this.settings.retry ?? {}),\n            ...this.getRetrySettings(),\n            ...this.getHintPolicySettings(),\n            modelFallback: fallback.modelFallback,\n            fallbackRevertPolicy: fallback.revertPolicy,\n            abortServerSideFallback: this.getAbortServerSideFallback(),\n            pauseOnServerError: fallback.recoveryPolicy?.pauseOnServerError ?? true,\n        };\n    }\n    getRetryFallbackSettings() {"
                }
            ]
        },
        {
            "path": "dist/core/prompt-cache-prefix-request.js",
            "beforeSha256": "d9eb8ed1c0b3538376206925592a69ed6d90a3260d14a6762413ec653282bcda",
            "afterSha256": "de1d1e2ae91f177850c47619118620c7e778c1f029576b04b105b6b453d6a3b6",
            "edits": [
                {
                    "before": "sources.modelRuntime.prepareSimpleRequest(model, options)",
                    "after": "sources.modelRuntime.prepareSimpleRequest(model, { ...options, signal })"
                }
            ]
        },
        {
            "path": "dist/bundle/chunks/chunk-PDG4XWO2.js",
            "beforeSha256": "6e764d592b557f06b46f0e37774eb008fd09406fca4d0a97f6993a7c3000dd13",
            "afterSha256": "40f7aaadc1c3ec5993812b128c903ac972e6b01ae309663af428fb984a21e343",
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
            "beforeSha256": "f792a24abe6c01b105f7634a95848404af0d4df05d35c6f03fc0418d9e3bff43",
            "afterSha256": "1e498d7ca7a8ae4db72b89a9742e6cf2bb00e954421fce295a8e0f7e8f74b6df",
            "edits": [
                {
                    "before": "u=function(e,t,n,r){let{SettingsManager:i}=Ps(),o=i.create(e.cwd,e.agentDir,{projectTrusted:e.projectTrusted}),s={...void 0===r?.maxRetries?{}:{maxRetries:r.maxRetries},...void 0===r?.baseDelayMs?{}:{baseDelayMs:r.baseDelayMs}},a=void 0!==t&&void 0!==n&&n.length>0,d=DW(o.getGlobalSettings(),s),l=DW(o.getProjectSettings(),s),c={...d,retry:{...d.retry,modelFallback:a,...s,...a?{fallbackChains:{[t]:n.map(qW)}}:{}}};return i.fromStorage(new jW(c,l))}({cwd:t.cwd,agentDir:t.agentDir??Ps().getAgentDir(),projectTrusted:t.projectTrusted??!1},t.selectedModel,t.fallbackModels,t.retry)",
                    "after": "u=function(e,t,n,r,parentRetry){let{SettingsManager:i}=Ps(),o=i.create(e.cwd,e.agentDir,{projectTrusted:e.projectTrusted}),s={...parentRetry,...void 0===r?.maxRetries?{}:{maxRetries:r.maxRetries},...void 0===r?.baseDelayMs?{}:{baseDelayMs:r.baseDelayMs},...void 0===parentRetry?.provider&&void 0===r?.provider?{}:{provider:{...parentRetry?.provider,...r?.provider}}},a=s.modelFallback!==!1&&void 0!==t&&void 0!==n&&n.length>0,chains=void 0===t?{}:{[t]:(n??[]).map(qW)};for(let index=0;index<(n??[]).length;index++){let candidate=n[index];chains[candidate.provider+\"/\"+candidate.model_id]=n.slice(index+1).map(qW)}let d=DW(o.getGlobalSettings(),s),l=DW(o.getProjectSettings(),s),c={...d,retry:{...d.retry,...s,modelFallback:a,fallbackChains:chains}};return i.fromStorage(new jW(c,l))}({cwd:t.cwd,agentDir:t.agentDir??Ps().getAgentDir(),projectTrusted:t.projectTrusted??!1},t.selectedModel,t.fallbackModels,t.retry,t.modelRuntime?.getSessionRetrySettings(t.parentSessionId))"
                },
                {
                    "before": "if(this.workpools.ownsTask(e.taskId))return!1;if(\"error\"!==e.outcome.status",
                    "after": "if(this.workpools.ownsTask(e.taskId))return!1;if(e.outcome.failure?.message?.startsWith(\"senpi:no-turn-retry:\"))return!1;if(\"error\"!==e.outcome.status"
                }
            ]
        },
        {
            "path": "dist/bundle/cli.js",
            "beforeSha256": "b29d5b40744d5dda980593e15b7a63902130e3ec827e0812f845bae1e0e8eb53",
            "afterSha256": "fa1d86ae036cb181276a7557bc832314b21a4094ce5d7b5de29ef13ff03fe77b",
            "edits": [
                {
                    "before": "snapshot=isBundledNode?await prepareRuntimeSnapshot(entryPath,findNodePackageDir(dirname4(entryPath)),getAgentDir()):void 0;",
                    "after": "snapshot=void 0;/* omo-extension repair: run the repaired install in place; a runtime snapshot of this build taken before the repair would keep running the stock bundle */"
                }
            ]
        },
        {
            "path": "node_modules/@earendil-works/pi-tui/dist/terminal.js",
            "beforeSha256": "efb95d5bcaafacc9273f2a33dd389763b5c9945c7af349a2a60dc2cf2eb07c56",
            "afterSha256": "5ac5d2fbbf8c9c07648c07d122ee0c25fe1f8fa9e0a816f750c35f286cf71136",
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
            "beforeSha256": "dff6a8119bf9495c8b4f5ffd116d694567e728b51ef5140acd406c6232300039",
            "afterSha256": "c93a0262c894e173bd0281150a680fbb42ce0a5935299495f2f504322b48a3b6",
            "edits": [
                {
                    "before": "    acquireMouseCapture(reason) {\n        const token = Symbol(reason);\n        const first = this.mouseLeases.size === 0;\n        this.mouseLeases.set(token, reason);\n        if (first) {\n            this.mouseWriteUnsubscribe ??= this.terminal.observeExternalWrites?.(() => {\n                this.placementEpoch++;\n                this.mouseExternalWritePending = true;\n            });\n            this.applyMouseTracking(this.mouseCaptureEnabled);\n            this.calibrateMouseAnchor();\n        }\n        return () => {\n            if (!this.mouseLeases.delete(token))\n                return;\n            if (this.mouseLeases.size === 0)\n                this.applyMouseTracking(false);\n        };\n    }\n    resetMouseCaptureState()",
                    "after": "    acquireMouseCapture(reason) {\n        const token = Symbol(reason);\n        const lease = { reason, owner: this };\n        const first = this.mouseLeases.size === 0;\n        this.mouseLeases.set(token, lease);\n        if (first) {\n            this.syncMouseCaptureState();\n            this.calibrateMouseAnchor();\n        }\n        return () => {\n            const owner = lease.owner;\n            if (!owner.mouseLeases.delete(token))\n                return;\n            if (owner.mouseLeases.size === 0)\n                owner.applyMouseTracking(false);\n        };\n    }\n    transferMouseCaptureTo(nextUi) {\n        for (const [token, lease] of this.mouseLeases) {\n            nextUi.mouseLeases.set(token, lease);\n            lease.owner = nextUi;\n        }\n        this.mouseLeases.clear();\n    }\n    syncMouseCaptureState() {\n        if (!this.mouseCaptureEnabled || this.stopped)\n            return;\n        this.mouseWriteUnsubscribe ??= this.terminal.observeExternalWrites?.(() => {\n            this.placementEpoch++;\n            this.mouseExternalWritePending = true;\n        });\n        this.applyMouseTracking(this.mouseCaptureEnabled);\n    }\n    resetMouseCaptureState()"
                },
                {
                    "before": "        this.afterTerminalStart();\n        if (process.env.TMUX)",
                    "after": "        this.afterTerminalStart();\n        this.syncMouseCaptureState();\n        if (process.env.TMUX)"
                }
            ]
        },
        {
            "path": "dist/bundle/chunks/chunk-FDL4CF6F.js",
            "beforeSha256": "1b40a07222f4a3a7fe1f4545ed38a1974fc62fb0560c3c54e816afbfe15779bf",
            "afterSha256": "2f04070eb63afac25ead2e73ae09e2dddd62736adaec8f8db041d5752e0df124",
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
                    "before": "this.afterTerminalStart(),process.env.TMUX",
                    "after": "this.afterTerminalStart(),this.syncMouseCaptureState(),process.env.TMUX"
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
            "beforeSha256": "2f80ee97c81b864786f116181d2c32d219d24aec3ed485fffd8994ebe5a4248e",
            "afterSha256": "9cd3c8f94a96e44b8c3adbc04f588a0956a8a56f02676df72586e101c1333527",
            "edits": [
                {
                    "before": "function overlayModelBlock(slot, until) {",
                    "after": "async function acquireRotationLease(sources, lane, name, ownedLeases) {\n    const { repository, providerId } = sources;\n    const key = `${lane}\\0${name}`;\n    const leaseId = ownedLeases?.get(key);\n    const now = (sources.now ?? Date.now)();\n    let lease;\n    if (leaseId !== undefined) {\n        // Reuse only this request's live probe, atomically and without extending it.\n        await writeHealthUnlessStoreBusy(`owned probe on ${name}`, () => repository.mutateSlotState(providerId, lane, name, (current) => {\n            if (current?.blockedUntil !== undefined && current.blockedUntil <= now &&\n                current.lease?.id === leaseId && current.lease.expiresAt > now) {\n                lease = { leaseId, expiresAt: current.lease.expiresAt };\n            }\n            return current;\n        }));\n    }\n    lease ??= await probeLease(repository, providerId, lane, name, now);\n    if (lease && lease !== STORE_BUSY)\n        ownedLeases?.set(key, lease.leaseId);\n    return lease;\n}\nfunction overlayModelBlock(slot, until) {"
                },
                {
                    "before": "lease = await probeLease(repository, providerId, \"stored\", slot.name, now());",
                    "after": "lease = await acquireRotationLease(sources, \"stored\", slot.name, options.ownedLeases);"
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
                    "before": "const lease = await probeLease(repository, providerId, \"env\", slot.name, now());",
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
            "beforeSha256": "78c49464208f502e9fb9d91e19705ec063b81ca7805a42f7c46f3af2c9b0cd8b",
            "afterSha256": "fcf11f569e1ad0a1cf4ffd569992bad479b710f6a13aa88969a2fb624f50bf9c",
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
                },
                {
                    "before": "            const parked = reason === \"hard-error\"\n",
                    "after": "            const parked = reason === \"hard-error\" && limit !== \"account\"\n"
                }
            ]
        },
        {
            "path": "dist/core/retry-fallback/usage-limit.js",
            "beforeSha256": "c916b3629ab24a49d6280836b9c30b3bad645a994b92284437e382ee77f171ea",
            "afterSha256": "9efa98a2891abbd00437924d15e406de143b55901663120b31c67675dd350ed1",
            "edits": [
                {
                    "before": "    if (rateLimitModelFamily(errorMessage) !== undefined)\n        return \"model\";",
                    "after": "    if (/\\busage_not_included\\b/i.test(errorMessage) || rateLimitModelFamily(errorMessage) !== undefined)\n        return \"model\";"
                }
            ]
        },
        {
            "path": "dist/bundle/chunks/chunk-DNDZPKIQ.js",
            "beforeSha256": "402a4e140a86c44fffcdca9b6737a0117418cf7154a92174e8a33611702fb9b1",
            "afterSha256": "a1188337688d25bd42306bd4f421d9c06711aa9e77b3b6be576ff9fe30fc88a3",
            "edits": [
                {
                    "before": "if(rateLimitModelFamily(errorMessage)!==void 0)return\"model\";",
                    "after": "if(/\\busage_not_included\\b/i.test(errorMessage)||rateLimitModelFamily(errorMessage)!==void 0)return\"model\";"
                }
            ]
        },
        {
            "path": "node_modules/@earendil-works/pi-ai/dist/models.js",
            "beforeSha256": "88f3e7072ab2a8403c07d573c706bf557ba67a372ecc59be256f4adfb34af4a0",
            "afterSha256": "1a42b763c6fd020089ad8d276edca270c00c8189f0b70c40ce8b0317c8a0cfe2",
            "edits": [
                {
                    "before": "import { appendLoginSlot, assertLoginKeyPresent, removeSlot, withoutBlankKey } from \"./auth/pool/slots.js\";",
                    "after": "import { appendLoginSlot, assertLoginKeyPresent, listSlots, removeSlot, withoutBlankKey } from \"./auth/pool/slots.js\";"
                },
                {
                    "before": "            markMutationStarted?.();\n            return appendLoginSlot(current, credential, (name, origin) => {",
                    "after": "            markMutationStarted?.();\n            if (providerId === \"anthropic\" && type === \"api_key\" && credential.type === \"api_key\" && credential.key !== undefined && current?.type === \"api_key\" && (current.key === credential.key || listSlots(current).some((slot) => slot.key === credential.key))) {\n                throw new ModelsError(\"auth\", \"Anthropic API key is already added.\");\n            }\n            return appendLoginSlot(current, credential, (name, origin) => {"
                },
                {
                    "before": "            signal.throwIfAborted();\n            throw new ModelsError(\"auth\", `Credential store modify failed for ${providerId}`, { cause: error });",
                    "after": "            signal.throwIfAborted();\n            if (error instanceof ModelsError) throw error;\n            throw new ModelsError(\"auth\", `Credential store modify failed for ${providerId}`, { cause: error });"
                }
            ]
        },
        {
            "path": "dist/core/extensions/builtin/account/index.js",
            "beforeSha256": "1fc6d84971c0f72a20c0010f292f2b7ba8b84178cea504a7dc157fa306d507b9",
            "afterSha256": "b9c73e0cab977aabcdb076ee5d6b37a1a836164c2d5e87293517ccd4e9134e90",
            "edits": [
                {
                    "before": "import { getCredentialAccounts, pinCredentialAccount, removeCredentialAccount, } from \"../../../credential-accounts.js\";",
                    "after": "import { getCredentialAccounts, pinCredentialAccount, removeCredentialAccount, renameCredentialAccount, } from \"../../../credential-accounts.js\";"
                },
                {
                    "before": "export default function accountExtension(pi) {",
                    "after": "async function manageAnthropicAccounts(ctx) {\n  const storage = ctx.modelRegistry.authStorage;\n  while (!0) {\n    const accounts = await getCredentialAccounts(storage, \"anthropic\");\n    if (accounts.length === 0) {\n      ctx.ui.notify(\"No Anthropic accounts found. Use /login to add an account.\", \"info\");\n      return;\n    }\n    const choices = accounts.map((account, index) => `${index + 1}. ${statusOf(account)}`), selected = await ctx.ui.select(\"Anthropic accounts\", [...choices, \"Back\"], { signal: ctx.signal });\n    if (selected === void 0 || selected === \"Back\")\n      return;\n    const index = choices.indexOf(selected);\n    if (index === -1)\n      return;\n    const account = accounts[index];\n    if (!account)\n      return;\n    const action = await ctx.ui.select(statusOf(account), [account.pinned ? \"Unpin\" : \"Pin\", \"Rename\", \"Remove\", \"Back\"], { signal: ctx.signal });\n    if (action === void 0 || action === \"Back\")\n      continue;\n    try {\n      if (action === \"Pin\" || action === \"Unpin\") {\n        await pinCredentialAccount(storage, \"anthropic\", action === \"Pin\" ? account.name : null);\n        ctx.ui.notify(`${action === \"Pin\" ? \"Pinned\" : \"Unpinned\"} Anthropic account.`, \"info\");\n      } else if (action === \"Rename\") {\n        const displayName = await ctx.ui.input(\"Display name\", account.displayName ?? account.name, {\n          signal: ctx.signal\n        });\n        if (displayName === void 0)\n          continue;\n        await renameCredentialAccount(storage, \"anthropic\", account.name, displayName.trim() || null);\n        ctx.ui.notify(\"Renamed Anthropic account.\", \"info\");\n      } else if (action === \"Remove\") {\n        if (!await ctx.ui.confirm(\"Remove Anthropic account\", `Remove ${account.displayName ?? account.name}? This cannot be undone.`, { signal: ctx.signal }))\n          continue;\n        await removeCredentialAccount(storage, \"anthropic\", account.name);\n        ctx.ui.notify(\"Removed Anthropic account.\", \"info\");\n      }\n    } catch (error) {\n      ctx.ui.notify(error instanceof Error ? error.message : String(error), \"error\");\n    }\n  }\n}\n\nexport default function accountExtension(pi) {"
                },
                {
                    "before": "        handler: async (rawArgs, ctx) => {",
                    "after": "        getArgumentCompletions: (prefix) => {\n          const match = /^(\\S+)\\s+(\\S*)$/.exec(prefix.trimStart());\n          if (!match)\n            return \"anthropic\".startsWith(prefix) ? [{ value: \"anthropic\", label: \"anthropic\" }] : null;\n          const [, provider, actionPrefix] = match, items = [\"list\", \"pin\", \"unpin\", \"reset\", \"remove\", \"rename\", \"clear-name\"].filter((action) => action.startsWith(actionPrefix ?? \"\")).map((action) => ({ value: `${provider} ${action}`, label: action }));\n          return items.length > 0 ? items : null;\n        },\n        handler: async (rawArgs, ctx) => {"
                },
                {
                    "before": "            if (await accountDisplayNameCommand(ctx, provider, rawArgs.trim().replace(/^\\S+\\s*/, \"\")))",
                    "after": "            if (provider === \"anthropic\" && args.length === 1 && ctx.hasUI && ctx.mode === \"tui\") {\n                await manageAnthropicAccounts(ctx);\n                return;\n            }\n            if (await accountDisplayNameCommand(ctx, provider, rawArgs.trim().replace(/^\\S+\\s*/, \"\")))"
                }
            ]
        }
    ],
    "scope": "account-routing",
    "omoVersion": "5.1.51",
    "tuiVersion": "2026.10.27-1"
};
