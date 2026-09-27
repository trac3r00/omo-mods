export const recipe = {
    "engineVersion": "2026.9.24-3",
    "aiVersion": "2026.9.24-3",
    "files": [
        {
            "path": "dist/core/credential-pool/codex-quota.js",
            "beforeSha256": null,
            "afterSha256": "04561fdb8bfda85a7c8a6d6090ad24cd2b33431d11ad79a6b0d1fedc449c7918",
            "edits": [],
            "content": "import { normalizeProviderId } from \"@earendil-works/pi-ai\";\nimport { z } from \"zod\";\nconst windowSchema = z.object({\n    used_percent: z.number().nonnegative(),\n    reset_at: z.number().nonnegative().optional(),\n});\nconst limitSchema = z.object({\n    allowed: z.boolean(),\n    limit_reached: z.boolean(),\n    primary_window: windowSchema.nullable(),\n    secondary_window: windowSchema.nullable().optional(),\n});\nconst usageSchema = z.object({\n    rate_limit: limitSchema,\n    additional_rate_limits: z\n        .array(z.object({\n        normal_model_slug: z.string().optional(),\n        rate_limit: limitSchema,\n    }))\n        .nullable()\n        .optional(),\n    credits: z\n        .object({\n        has_credits: z.boolean(),\n        unlimited: z.boolean().optional(),\n        overage_limit_reached: z.boolean().optional(),\n        balance: z.union([z.string(), z.number()]).nullable().optional(),\n    })\n        .nullable()\n        .optional(),\n});\n/**\n * Read-only quota admission. Token resolution remains owned by ModelRuntime,\n * including its file-locked OAuth refresh. Never persist a token or WHAM body.\n */\nexport async function fetchCodexUsage(token, signal) {\n    if (!token)\n        throw new Error(\"Codex quota admission unavailable: missing OAuth credential\");\n    const claims = z\n        .object({ \"https://api.openai.com/auth\": z.object({ chatgpt_account_id: z.string().optional() }).optional() })\n        .parse(JSON.parse(Buffer.from(token.split(\".\")[1] ?? \"\", \"base64url\").toString()));\n    const accountId = claims[\"https://api.openai.com/auth\"]?.chatgpt_account_id;\n    const response = await fetch(\"https://chatgpt.com/backend-api/wham/usage\", {\n        headers: {\n            Authorization: `Bearer ${token}`,\n            ...(accountId ? { \"chatgpt-account-id\": accountId } : {}),\n        },\n        signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(15_000)]) : AbortSignal.timeout(15_000),\n    });\n    if (!response.ok)\n        throw new Error(`Codex quota admission unavailable (HTTP ${response.status})`);\n    return response.json();\n}\n/** Annotate each candidate; selection must rank only after native health filtering. */\nexport async function admitCodexQuota(sources, slots) {\n    if (normalizeProviderId(sources.providerId) !== \"chatgpt-subscription\")\n        return slots;\n    const getUsage = sources.getCodexUsage;\n    if (!getUsage)\n        throw new Error(\"Codex quota admission unavailable: missing quota reader\");\n    const assessed = await Promise.all(slots.map(async (slot) => {\n        if (slot.blockReason === \"auth_error\" || slot.blockReason === \"account_disabled\")\n            return { ...slot, quotaUnavailable: true };\n        let parsed;\n        try {\n            parsed = usageSchema.safeParse(await getUsage(slot));\n        }\n        catch (error) {\n            if (sources.signal?.aborted)\n                throw sources.signal.reason;\n            if (error instanceof Error && error.name === \"AbortError\")\n                throw error;\n            return { ...slot, blockReason: \"account_disabled\", quotaUnavailable: true, quotaAdmissionFailed: true };\n        }\n        if (!parsed.success)\n            return { ...slot, blockReason: \"account_disabled\", quotaUnavailable: true, quotaAdmissionFailed: true };\n        const usage = parsed.data;\n        const limit = usage.rate_limit;\n        const limits = [\n            limit,\n            ...(usage.additional_rate_limits ?? [])\n                .filter((entry) => sources.modelId && entry.normal_model_slug === sources.modelId)\n                .map((entry) => entry.rate_limit),\n        ];\n        const included = limits.some((entry) => entry.allowed &&\n            !entry.limit_reached &&\n            [entry.primary_window, entry.secondary_window].every((window) => !window || window.used_percent < 100));\n        const exhausted = limits.every((entry) => entry.limit_reached ||\n            [entry.primary_window, entry.secondary_window].some((window) => window && window.used_percent >= 100));\n        const credits = usage.credits?.has_credits === true &&\n            usage.credits?.overage_limit_reached !== true &&\n            (usage.credits?.unlimited === true || Number(usage.credits?.balance) > 0);\n        // A credit-enabled account can still have included quota. Preserve pins\n        // and affinity within the included tier; paid-only accounts come last.\n        if (included)\n            return { ...slot, quotaTier: 0 };\n        if (credits && exhausted)\n            return { ...slot, quotaTier: 1 };\n        // This is an admission result, not a permanent credential-store block.\n        // The next request rechecks WHAM, so a reset/replenishment is seen immediately.\n        return { ...slot, blockReason: \"account_disabled\", quotaUnavailable: !exhausted };\n    }));\n    // Unknown is not exhausted: healthy included quota may proceed, but an\n    // unavailable quota response must never authorize spending paid credits.\n    if (assessed.some((slot) => slot.quotaUnavailable || slot.quotaTier === 0))\n        return assessed.map((slot) => (slot.quotaTier === 1 ? { ...slot, blockReason: \"account_disabled\" } : slot));\n    return assessed;\n}\nexport function preferredCodexQuotaTier(candidates) {\n    const tier = Math.min(...candidates.map((slot) => slot.quotaTier ?? 0));\n    return candidates.filter((slot) => (slot.quotaTier ?? 0) === tier);\n}\n//# sourceMappingURL=codex-quota.js.map\n",
            "superseded": [
                {
                    "afterSha256": "797331309444f5b8338af89f6deee8e7cd83772bb33ef37ce2ba5400ac0a6446",
                    "edits": [
                        {
                            "before": "import { normalizeProviderId } from \"@earendil-works/pi-ai\";\nimport { z } from \"zod\";\nconst windowSchema = z.object({\n    used_percent: z.number().nonnegative(),\n    reset_at: z.number().nonnegative().optional(),\n});\nconst limitSchema = z.object({\n    allowed: z.boolean(),\n    limit_reached: z.boolean(),\n    primary_window: windowSchema.nullable(),\n    secondary_window: windowSchema.nullable().optional(),\n});\nconst usageSchema = z.object({\n    rate_limit: limitSchema,\n    additional_rate_limits: z\n        .array(z.object({\n        normal_model_slug: z.string().optional(),\n        rate_limit: limitSchema,\n    }))\n        .nullable()\n        .optional(),\n    credits: z\n        .object({\n        has_credits: z.boolean(),\n        unlimited: z.boolean().optional(),\n        overage_limit_reached: z.boolean().optional(),\n        balance: z.union([z.string(), z.number()]).nullable().optional(),\n    })\n        .nullable()\n        .optional(),\n});\n/**\n * Read-only quota admission. Token resolution remains owned by ModelRuntime,\n * including its file-locked OAuth refresh. Never persist a token or WHAM body.\n */\nexport async function fetchCodexUsage(token, signal) {\n    if (!token)\n        throw new Error(\"Codex quota admission unavailable: missing OAuth credential\");\n    const claims = z\n        .object({ \"https://api.openai.com/auth\": z.object({ chatgpt_account_id: z.string().optional() }).optional() })\n        .parse(JSON.parse(Buffer.from(token.split(\".\")[1] ?? \"\", \"base64url\").toString()));\n    const accountId = claims[\"https://api.openai.com/auth\"]?.chatgpt_account_id;\n    const response = await fetch(\"https://chatgpt.com/backend-api/wham/usage\", {\n        headers: {\n            Authorization: `Bearer ${token}`,\n            ...(accountId ? { \"chatgpt-account-id\": accountId } : {}),\n        },\n        signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(15_000)]) : AbortSignal.timeout(15_000),\n    });\n    if (!response.ok)\n        throw new Error(`Codex quota admission unavailable (HTTP ${response.status})`);\n    return response.json();\n}\n/** Annotate each candidate; selection must rank only after native health filtering. */\nexport async function admitCodexQuota(sources, slots) {\n    if (normalizeProviderId(sources.providerId) !== \"chatgpt-subscription\")\n        return slots;\n    const getUsage = sources.getCodexUsage;\n    if (!getUsage)\n        throw new Error(\"Codex quota admission unavailable: missing quota reader\");\n    const assessed = await Promise.all(slots.map(async (slot) => {\n        if (slot.blockReason === \"auth_error\" || slot.blockReason === \"account_disabled\")\n            return { ...slot, quotaUnavailable: true };\n        let parsed;\n        try {\n            parsed = usageSchema.safeParse(await getUsage(slot));\n        }\n        catch (error) {\n            if (sources.signal?.aborted)\n                throw sources.signal.reason;\n            if (error instanceof Error && error.name === \"AbortError\")\n                throw error;\n            return { ...slot, blockReason: \"account_disabled\", quotaUnavailable: true };\n        }\n        if (!parsed.success)\n            return { ...slot, blockReason: \"account_disabled\", quotaUnavailable: true };\n        const usage = parsed.data;\n        const limit = usage.rate_limit;\n        const limits = [\n            limit,\n            ...(usage.additional_rate_limits ?? [])\n                .filter((entry) => sources.modelId && entry.normal_model_slug === sources.modelId)\n                .map((entry) => entry.rate_limit),\n        ];\n        const included = limits.some((entry) => entry.allowed &&\n            !entry.limit_reached &&\n            [entry.primary_window, entry.secondary_window].every((window) => !window || window.used_percent < 100));\n        const exhausted = limits.every((entry) => entry.limit_reached ||\n            [entry.primary_window, entry.secondary_window].some((window) => window && window.used_percent >= 100));\n        const credits = usage.credits?.has_credits === true &&\n            usage.credits?.overage_limit_reached !== true &&\n            (usage.credits?.unlimited === true || Number(usage.credits?.balance) > 0);\n        // A credit-enabled account can still have included quota. Preserve pins\n        // and affinity within the included tier; paid-only accounts come last.\n        if (included)\n            return { ...slot, quotaTier: 0 };\n        if (credits && exhausted)\n            return { ...slot, quotaTier: 1 };\n        // This is an admission result, not a permanent credential-store block.\n        // The next request rechecks WHAM, so a reset/replenishment is seen immediately.\n        return { ...slot, blockReason: \"account_disabled\", quotaUnavailable: !exhausted };\n    }));\n    // Unknown is not exhausted: healthy included quota may proceed, but an\n    // unavailable quota response must never authorize spending paid credits.\n    if (assessed.some((slot) => slot.quotaUnavailable || slot.quotaTier === 0))\n        return assessed.map((slot) => (slot.quotaTier === 1 ? { ...slot, blockReason: \"account_disabled\" } : slot));\n    return assessed;\n}\nexport function preferredCodexQuotaTier(candidates) {\n    const tier = Math.min(...candidates.map((slot) => slot.quotaTier ?? 0));\n    return candidates.filter((slot) => (slot.quotaTier ?? 0) === tier);\n}\n//# sourceMappingURL=codex-quota.js.map\n",
                            "after": "import { normalizeProviderId } from \"@earendil-works/pi-ai\";\nimport { z } from \"zod\";\nconst windowSchema = z.object({\n    used_percent: z.number().nonnegative(),\n    reset_at: z.number().nonnegative().optional(),\n});\nconst limitSchema = z.object({\n    allowed: z.boolean(),\n    limit_reached: z.boolean(),\n    primary_window: windowSchema.nullable(),\n    secondary_window: windowSchema.nullable().optional(),\n});\nconst usageSchema = z.object({\n    rate_limit: limitSchema,\n    additional_rate_limits: z\n        .array(z.object({\n        normal_model_slug: z.string().optional(),\n        rate_limit: limitSchema,\n    }))\n        .nullable()\n        .optional(),\n    credits: z\n        .object({\n        has_credits: z.boolean(),\n        unlimited: z.boolean().optional(),\n        overage_limit_reached: z.boolean().optional(),\n        balance: z.union([z.string(), z.number()]).nullable().optional(),\n    })\n        .nullable()\n        .optional(),\n});\n/**\n * Read-only quota admission. Token resolution remains owned by ModelRuntime,\n * including its file-locked OAuth refresh. Never persist a token or WHAM body.\n */\nexport async function fetchCodexUsage(token, signal) {\n    if (!token)\n        throw new Error(\"Codex quota admission unavailable: missing OAuth credential\");\n    const claims = z\n        .object({ \"https://api.openai.com/auth\": z.object({ chatgpt_account_id: z.string().optional() }).optional() })\n        .parse(JSON.parse(Buffer.from(token.split(\".\")[1] ?? \"\", \"base64url\").toString()));\n    const accountId = claims[\"https://api.openai.com/auth\"]?.chatgpt_account_id;\n    const response = await fetch(\"https://chatgpt.com/backend-api/wham/usage\", {\n        headers: {\n            Authorization: `Bearer ${token}`,\n            ...(accountId ? { \"chatgpt-account-id\": accountId } : {}),\n        },\n        signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(15_000)]) : AbortSignal.timeout(15_000),\n    });\n    if (!response.ok)\n        throw new Error(`Codex quota admission unavailable (HTTP ${response.status})`);\n    return response.json();\n}\n/** Annotate each candidate; selection must rank only after native health filtering. */\nexport async function admitCodexQuota(sources, slots) {\n    if (normalizeProviderId(sources.providerId) !== \"chatgpt-subscription\")\n        return slots;\n    const getUsage = sources.getCodexUsage;\n    if (!getUsage)\n        throw new Error(\"Codex quota admission unavailable: missing quota reader\");\n    const assessed = await Promise.all(slots.map(async (slot) => {\n        if (slot.blockReason === \"auth_error\" || slot.blockReason === \"account_disabled\")\n            return { ...slot, quotaUnavailable: true };\n        let parsed;\n        try {\n            parsed = usageSchema.safeParse(await getUsage(slot));\n        }\n        catch (error) {\n            if (sources.signal?.aborted)\n                throw sources.signal.reason;\n            if (error instanceof Error && error.name === \"AbortError\")\n                throw error;\n            return { ...slot, blockReason: \"account_disabled\", quotaUnavailable: true, quotaAdmissionFailed: true };\n        }\n        if (!parsed.success)\n            return { ...slot, blockReason: \"account_disabled\", quotaUnavailable: true, quotaAdmissionFailed: true };\n        const usage = parsed.data;\n        const limit = usage.rate_limit;\n        const limits = [\n            limit,\n            ...(usage.additional_rate_limits ?? [])\n                .filter((entry) => sources.modelId && entry.normal_model_slug === sources.modelId)\n                .map((entry) => entry.rate_limit),\n        ];\n        const included = limits.some((entry) => entry.allowed &&\n            !entry.limit_reached &&\n            [entry.primary_window, entry.secondary_window].every((window) => !window || window.used_percent < 100));\n        const exhausted = limits.every((entry) => entry.limit_reached ||\n            [entry.primary_window, entry.secondary_window].some((window) => window && window.used_percent >= 100));\n        const credits = usage.credits?.has_credits === true &&\n            usage.credits?.overage_limit_reached !== true &&\n            (usage.credits?.unlimited === true || Number(usage.credits?.balance) > 0);\n        // A credit-enabled account can still have included quota. Preserve pins\n        // and affinity within the included tier; paid-only accounts come last.\n        if (included)\n            return { ...slot, quotaTier: 0 };\n        if (credits && exhausted)\n            return { ...slot, quotaTier: 1 };\n        // This is an admission result, not a permanent credential-store block.\n        // The next request rechecks WHAM, so a reset/replenishment is seen immediately.\n        return { ...slot, blockReason: \"account_disabled\", quotaUnavailable: !exhausted };\n    }));\n    // Unknown is not exhausted: healthy included quota may proceed, but an\n    // unavailable quota response must never authorize spending paid credits.\n    if (assessed.some((slot) => slot.quotaUnavailable || slot.quotaTier === 0))\n        return assessed.map((slot) => (slot.quotaTier === 1 ? { ...slot, blockReason: \"account_disabled\" } : slot));\n    return assessed;\n}\nexport function preferredCodexQuotaTier(candidates) {\n    const tier = Math.min(...candidates.map((slot) => slot.quotaTier ?? 0));\n    return candidates.filter((slot) => (slot.quotaTier ?? 0) === tier);\n}\n//# sourceMappingURL=codex-quota.js.map\n"
                        }
                    ]
                }
            ]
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
            "beforeSha256": "d969ce30af35d228779d02abc5874c997a8ebee49816b10c9d902522d613d07a",
            "afterSha256": "c00a82ef2d5e7c4a923915b57df389f4c81756ae59976ee466bcf39b9da6f71b",
            "edits": [
                {
                    "before": "ort { createHash, randomUUID } from \"node:crypto\";\nimport { rendezvousOrder } from \"@earendil-works/pi-ai/auth/pool/select\";\n",
                    "after": "ort { createHash, randomUUID } from \"node:crypto\";\nimport { normalizeProviderId } from \"@earendil-works/pi-ai\";\nimport { emitAccountSwitch } from \"./account-notices.js\";\nimport { admitCodexQuota, preferredCodexQuotaTier } from \"./codex-quota.js\";\nimport { rendezvousOrder } from \"@earendil-works/pi-ai/auth/pool/select\";\n"
                },
                {
                    "before": "ease === undefined ? {} : { lease: state.lease }),\n    };\n}\n/**\n * Lists the provider's rotation slots with sidecar healt",
                    "after": "ease === undefined ? {} : { lease: state.lease }),\n    };\n}\nasync function acquireRotationLease(sources, lane, name, ownedLeases) {\n    const { repository, providerId } = sources;\n    const key = `${lane}\\0${name}`;\n    const leaseId = ownedLeases?.get(key);\n    const now = (sources.now ?? Date.now)();\n    let lease;\n    if (leaseId !== undefined) {\n        // Reuse only this request's live probe, atomically and without extending it.\n        await repository.mutateSlotState(providerId, lane, name, (current) => {\n            if (current?.blockedUntil !== undefined && current.blockedUntil <= now &&\n                current.lease?.id === leaseId && current.lease.expiresAt > now &&\n                current.blockReason !== \"auth_error\") {\n                lease = { leaseId, expiresAt: current.lease.expiresAt };\n            }\n            return current;\n        });\n    }\n    lease ??= await acquireHalfOpenLease(repository, providerId, lane, name, { now });\n    if (lease)\n        ownedLeases?.set(key, lease.leaseId);\n    return lease;\n}\n/**\n * Lists the provider's rotation slots with sidecar healt"
                },
                {
                    "before": "? Date.now)()) {\n                const lease = await acquireHalfOpenLease(repository, providerId, \"stored\", slot.name, {\n                    now: (sources.now ?? Date.now)(),\n                });\n                if (!lease)\n                    continue;\n",
                    "after": "? Date.now)()) {\n                const lease = await acquireRotationLease(sources, \"stored\", slot.name, options.ownedLeases);\n                if (!lease)\n                    continue;\n"
                },
                {
                    "before": "istEnvRotationSlots(namedSources, policySlots, acquireLeases);\n        return [...slots, ...namedSlots];\n    }\n    const",
                    "after": "istEnvRotationSlots(namedSources, policySlots, acquireLeases, options.ownedLeases);\n        return [...slots, ...namedSlots];\n    }\n    const"
                },
                {
                    "before": "return listEnvRotationSlots(sources, envSlots, acquireLeases);\n}\nasync function listEnvRotationSlots(sources, envSlots, acquireLeases = true) {\n    if (envSlots.length === 0)\n        return [];\n    co",
                    "after": "return listEnvRotationSlots(sources, envSlots, acquireLeases, options.ownedLeases);\n}\nasync function listEnvRotationSlots(sources, envSlots, acquireLeases = true, ownedLeases) {\n    if (envSlots.length === 0)\n        return [];\n    co"
                },
                {
                    "before": "ow ?? Date.now)()) {\n            const lease = await acquireHalfOpenLease(repository, providerId, \"env\", slot.name, {\n                now: (sources.now ?? Date.now)(),\n            });\n            if (!lease)\n                continue;\n        ",
                    "after": "ow ?? Date.now)()) {\n            const lease = await acquireRotationLease(sources, \"env\", slot.name, ownedLeases);\n            if (!lease)\n                continue;\n        "
                },
                {
                    "before": "export function streamWithCredentialRotation(options) {\n    const { sources, runAttempt } = options;\n    const hasher = options.hasher ?? sh",
                    "after": "export function streamWithCredentialRotation(options) {\n    return runRotation({\n        ...options,\n        isCommittedOutput: isCommittedRotationOutput,\n        isStreamStart: isRotationStreamStart,\n        errorFromEvent: rotationErrorFromEvent,\n    });\n}\n/** Non-streaming provider requests share the same admission, health, and notices. */\nexport async function requestWithCredentialRotation(options) {\n    let result;\n    for await (const event of runRotation({\n        ...options,\n        runAttempt: async function* (slot) {\n            yield { value: await options.runAttempt(slot) };\n        },\n        isCommittedOutput: () => true,\n        isStreamStart: () => false,\n    })) {\n        result = event;\n    }\n    if (!result)\n        throw new Error(\"Credential request completed without a result\");\n    return result.value;\n}\nasync function* runRotation(options) {\n    const { sources, runAttempt } = options;\n    const hasher = options.hasher ?? sh"
                },
                {
                    "before": "ity !== false;\n    const now = sources.now ?? Date.now;\n    return runCredentialFailover({\n        listSlots: () => listRotationSlots(sources),\n        select: (candidates) => {\n            const pinned = candidates.find((candidate) => candidate.pinned === true);\n            if (pinned)\n                return pinned;\n            const ordered = useAffinity ? rendezvousOrder(affinityKey, candidates, hasher) : candidates;\n            const winner = ordered[0];\n            if (!winner)\n                throw new Error(\"credential rotation selected from an empty candidate set\");\n            return winner;\n        },\n        runAttempt,\n        isCommittedOutput: isCommittedRotationOutput,\n        isStreamStart: isRotationStreamStart,\n        errorFromEvent: rotationErrorFromEvent,\n        classify: (error, context) => classif",
                    "after": "ity !== false;\n    const now = sources.now ?? Date.now;\n    const selectionKey = `${sources.providerId}\\0${sources.sessionId ?? affinityKey}`;\n    let previous = sources.selectionState?.get(selectionKey);\n    let previousFailure;\n    let admitted = [];\n    const codexProvider = normalizeProviderId(sources.providerId) === \"chatgpt-subscription\";\n    const ownedLeases = new Map();\n    try {\n    yield* runCredentialFailover({\n        listSlots: async () => {\n            const slots = await listRotationSlots(sources, { ownedLeases });\n            // A different caller's probe lease hides a generation candidate, not\n            // its remaining normal quota. Assess the full inventory before filtering.\n            const inventory = codexProvider ? await listRotationSlots(sources, { acquireLeases: false }) : slots;\n            previous ??=\n                inventory.find((slot) => slot.pinned)?.name ??\n                    (useAffinity ? rendezvousOrder(affinityKey, inventory, hasher) : inventory)[0]?.name;\n            admitted = await admitCodexQuota(sources, inventory);\n            return admitted.filter((slot) => slots.some((candidate) => candidate.name === slot.name && candidate.lane === slot.lane));\n        },\n        select: (candidates) => {\n            candidates = preferredCodexQuotaTier(candidates);\n            const pinned = candidates.find((candidate) => candidate.pinned === true);\n            const ordered = useAffinity ? rendezvousOrder(affinityKey, candidates, hasher) : candidates;\n            const winner = pinned ?? ordered[0];\n            if (!winner)\n                throw new Error(\"credential rotation selected from an empty candidate set\");\n            if (codexProvider && previous && previous !== winner.name) {\n                const prior = admitted.find((slot) => slot.name === previous);\n                const reason = previousFailure ??\n                    (prior?.quotaUnavailable\n                        ? \"quota unavailable\"\n                        : prior?.blockReason === \"rate_limit\"\n                            ? \"cooldown\"\n                            : prior?.blockReason === \"account_disabled\"\n                                ? \"quota exhausted\"\n                                : (prior?.blockReason ?? \"account selection\"));\n                emitAccountSwitch({\n                    type: \"account_failover\",\n                    provider: sources.providerId,\n                    from: previous,\n                    to: winner.name,\n                    reason: winner.quotaTier === 1 ? `${reason}; using extra usage` : reason,\n                    sessionId: sources.sessionId,\n                    source: sources.source,\n                });\n            }\n            previous = winner.name;\n            previousFailure = undefined;\n            sources.selectionState?.set(selectionKey, winner.name);\n            return winner;\n        },\n        onRotate: ({ slot, block }) => {\n            previous = slot.name;\n            previousFailure = block.reason;\n        },\n        runAttempt,\n        isCommittedOutput: options.isCommittedOutput,\n        isStreamStart: options.isStreamStart,\n        errorFromEvent: options.errorFromEvent,\n        classify: (error, context) => classif"
                },
                {
                    "before": "tate(sources.providerId, slot.lane, slot.name, (current) => current\n                ? {\n                    ...current,\n                    last",
                    "after": "tate(sources.providerId, slot.lane, slot.name, (current) => {\n                if (current?.lease && current.lease.id !== ownedLeases.get(`${slot.lane}\\0${slot.name}`))\n                    return current;\n                return current\n                ? {\n                    ...current,\n                    last"
                },
                {
                    "before": "on: undefined,\n                }\n                : undefined);\n        },\n        persistBlock: async (slot, block) => {",
                    "after": "on: undefined,\n                }\n                : undefined;\n            });\n        },\n        persistBlock: async (slot, block) => {"
                },
                {
                    "before": "tate(sources.providerId, slot.lane, slot.name, (current) => blockPatch(block, current, now(), revision, sources.policy));\n        },\n        now,\n    });\n}\n//# sourceMappingURL=rotation-stream.js.map",
                    "after": "tate(sources.providerId, slot.lane, slot.name, (current) => {\n                if (current?.lease && current.lease.id !== ownedLeases.get(`${slot.lane}\\0${slot.name}`))\n                    return current;\n                return blockPatch(block, current, now(), revision, sources.policy);\n            });\n        },\n        now,\n    });\n    }\n    finally {\n        for (const [key, leaseId] of ownedLeases) {\n            const [lane, name] = key.split(\"\\0\");\n            await sources.repository.mutateSlotState(sources.providerId, lane, name, (current) => current?.lease?.id === leaseId ? { ...current, lease: undefined } : current);\n        }\n    }\n}\n//# sourceMappingURL=rotation-stream.js.map\n"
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
            ],
            "superseded": [
                {
                    "afterSha256": "e4c515bcc47d0e691662f37264f50558a5300c30915f95ad656c3e443bd7067c",
                    "edits": [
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
                }
            ]
        },
        {
            "path": "dist/core/credential-pool/classify.js",
            "beforeSha256": "35f7efe694dcc765b67c793e0cb8abff4e35a73bb0af11fd3c72e57a5dedd348",
            "afterSha256": "20c2a8d26efd9510ab2bcd6466fdec1507b07841f213bc7f76b25352557cf43c",
            "edits": [
                {
                    "before": "TEXT = /rate[ _-]?limit|too many requests|resource_exhausted/i;\nconst BILLING_TEXT = /billing|credits?[ _-]?(?:required|",
                    "after": "TEXT = /rate[ _-]?limit|too many requests|resource_exhausted|(?:chatgpt )?usage[ _-]?limit/i;\nconst BILLING_TEXT = /billing|credits?[ _-]?(?:required|"
                },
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
                }
            ],
            "superseded": [
                {
                    "afterSha256": "6e34c6f98d9c6858163f84ad9d6ce793641c02b5d6b884b38e0e940f27ace6d2",
                    "edits": [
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
                        }
                    ]
                }
            ]
        },
        {
            "path": "dist/core/model-runtime.js",
            "beforeSha256": "a67a97bf3d761fd12e3cf69cc28d6022ac0e65ab29508b896c5c9492fb8c17d8",
            "afterSha256": "b3dda5d6f07f0b86f08aac8c7481829af4816659001629d5bc53145bda61fea2",
            "edits": [
                {
                    "before": " { dirname, join } from \"node:path\";\nimport { createModels, lazyStream, ModelsError, normalizeProviderId, providerNotCon",
                    "after": " { dirname, join } from \"node:path\";\nimport { createModels, extractChatGptSubscriptionAccountId, lazyStream, ModelsError, normalizeProviderId, providerNotCon"
                },
                {
                    "before": "rEnvSlots } from \"./credential-pool/env-slots.js\";\nimport { ModelConfig } from \"./model-config.js\";\nimport { FileModelsS",
                    "after": "rEnvSlots } from \"./credential-pool/env-slots.js\";\nimport { listSlots as listCredentialSlots } from \"@earendil-works/pi-ai/auth/pool/slots\";\nimport { ModelConfig } from \"./model-config.js\";\nimport { FileModelsS"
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
                    "before": "   return slots.length > 1 ? sources : undefined;\n    }\n    stream(model, context, options) {\n        return lazyStream(model, async () => ",
                    "after": "   return slots.length > 1 ? sources : undefined;\n    }\n    async refreshRotationSlot(sources, slot) {\n        if (slot.lane !== \"stored\")\n            return;\n        sources.credential = await this.credentials.read(sources.providerId, { signal: sources.signal });\n        const current = listCredentialSlots(sources.credential).find((entry) => entry.name === slot.name);\n        if (current)\n            slot.storedRevision = await sources.repository.storedCredentialRevision(sources.providerId, slot.name, {\n                key: current.key, access: current.access, refresh: current.refresh,\n            });\n    }\n    async prepareRotationRequest(model, options, slot, sources) {\n        const prepared = await this.prepareRequest(model, options,\n            slot.lane === \"env\" ? { apiKey: slot.envKey } : { slotName: slot.name });\n        await this.refreshRotationSlot(sources, slot);\n        return prepared;\n    }\n    async requestWithCredentialRotation(model, options, runAttempt) {\n        const sources = this.couldRotateCredentials(model, options)\n            ? await this.credentialRotationSources(model, options) : undefined;\n        if (!sources)\n            return runAttempt(await this.prepareRequest(model, options));\n        const { rotation } = await this.loadCredentialPool();\n        return rotation.requestWithCredentialRotation({\n            sources,\n            affinityKey: options?.affinityKey ?? options?.affinitySessionId ?? options?.sessionId,\n            runAttempt: async (slot) => runAttempt(await this.prepareRotationRequest(model, options, slot, sources)),\n        });\n    }\n    stream(model, context, options) {\n        return lazyStream(model, async () => "
                },
                {
                    "before": "yKey: streamOptions.affinityKey }\n                        : streamOptions?.sessionId !== undefined\n                            ? { affinityKey: streamOptions.sessionId }\n                            : {}),\n                    runAttempt: async (slot) => {\n                        const prepared = await this.prepareRequest(model, streamOptions, slot.lane === \"env\"\n                            ? {\n                                ...(slot.envKey === undefined ? {} : { apiKey: slot.envKey }),\n                            }\n                            : { slotName: slot.name });\n                        const attempt = await this.provide",
                    "after": "yKey: streamOptions.affinityKey }\n                        : (streamOptions?.affinitySessionId ?? streamOptions?.sessionId) !== undefined\n                            ? { affinityKey: streamOptions.affinitySessionId ?? streamOptions.sessionId }\n                            : {}),\n                    runAttempt: async (slot) => {\n                        const prepared = await this.prepareRotationRequest(model, streamOptions, slot, sources);\n                        const attempt = await this.provide"
                },
                {
                    "before": "tion({\n                    sources,\n                    ...(streamOptions?.sessionId === undefined ? {} : { affinityKey: streamOptions.sessionId }),\n                    runAttempt: async (slot) => {\n                        const prepared = await this.prepareRequest(model, streamOptions, slot.lane === \"env\" ? { apiKey: slot.envKey } : { slotName: slot.name });\n                        return wrapStreamWithModelRecover",
                    "after": "tion({\n                    sources,\n                    ...((streamOptions?.affinitySessionId ?? streamOptions?.sessionId) === undefined ? {} : { affinityKey: streamOptions.affinitySessionId ?? streamOptions.sessionId }),\n                    runAttempt: async (slot) => {\n                        const prepared = await this.prepareRotationRequest(model, streamOptions, slot, sources);\n                        return wrapStreamWithModelRecover"
                },
                {
                    "before": " false });\n    }\n}\n//# sourceMappingURL=model-runtime.js.map",
                    "after": " false });\n    }\n}\n//# sourceMappingURL=model-runtime.js.map\n"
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
            ],
            "superseded": [
                {
                    "afterSha256": "4f3491d61b0dd998bcd11a0058db4d3143fe233d4a40d7bcd0f9ec039c491d1b",
                    "edits": [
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
                }
            ]
        },
        {
            "path": "dist/core/internal-model-request.js",
            "beforeSha256": null,
            "afterSha256": "1a2bab791d042d824218a40ee61af8e7189a0361590aeadebb15d9d5952283de",
            "edits": [],
            "content": "import { isContextOverflow, lazyStream, normalizeProviderId, } from \"@earendil-works/pi-ai\";\nimport { getAgentDir } from \"../config.js\";\nimport { RetryFallbackController } from \"./retry-fallback/controller.js\";\nimport { SelectorCooldowns } from \"./retry-fallback/cooldown.js\";\nimport { createFallbackLogger } from \"./retry-fallback/log.js\";\nimport { isCommittedRotationOutput, isRotationStreamStart } from \"./credential-pool/rotation-events.js\";\nimport { isServerSideFailure } from \"./credential-pool/classify.js\";\nconst cooldownsByRuntime = new WeakMap();\nconst recoveryByRuntime = new WeakMap();\nexport function clearInternalModelRecovery(runtime, sessionId) {\n    recoveryByRuntime.get(runtime)?.delete(sessionId);\n}\nexport function streamInternalModel(runtime, model, context, options = {}, config = {}) {\n    let effectiveOptions = options;\n    if (config.authOrigin === \"snapshot\" || (normalizeProviderId(model.provider) === \"chatgpt-subscription\" && runtime.isUsingOAuth(model.provider))) {\n        const { apiKey, ...neutral } = effectiveOptions;\n        effectiveOptions = neutral;\n    }\n    const settings = config.settings;\n    const recoveryPolicy = settings?.getRetryFallbackSettings().recoveryPolicy;\n    // Without a session fallback policy, preserve the native stream and its\n    // original rejection/cancellation semantics after removing the OAuth snapshot.\n    if (!settings?.getRetryFallbackSettings().modelFallback) {\n        return config.streamFn\n            ? config.streamFn(model, context, effectiveOptions)\n            : runtime.streamSimple(model, context, effectiveOptions);\n    }\n    const agentDir = config.agentDir ?? getAgentDir();\n    let cooldowns = config.cooldowns ?? cooldownsByRuntime.get(runtime);\n    if (!cooldowns) {\n        cooldowns = new SelectorCooldowns(Date.now);\n        cooldownsByRuntime.set(runtime, cooldowns);\n    }\n    const initialThinking = options.reasoning ?? options.reasoningEffort ?? \"off\";\n    let current = { model, thinkingLevel: initialThinking };\n    const needsImages = context.messages.some((message) => Array.isArray(message.content) && message.content.some((part) => part.type === \"image\"));\n    const affinity = options.affinitySessionId ?? options.sessionId;\n    let recovery;\n    if (recoveryPolicy?.preserveInternalFallback && affinity !== undefined) {\n        let sessions = recoveryByRuntime.get(runtime);\n        if (!sessions) {\n            sessions = new Map();\n            recoveryByRuntime.set(runtime, sessions);\n        }\n        recovery = sessions.get(affinity);\n        if (!recovery) {\n            recovery = new Map();\n            sessions.set(affinity, recovery);\n        }\n    }\n    const recoveryKey = JSON.stringify([options.purpose, model.provider, model.id, initialThinking, needsImages]);\n    const controller = new RetryFallbackController({\n        getSettings: () => settings.getRetryFallbackSettings(),\n        registry: {\n            find: (provider, id) => {\n                const candidate = runtime.getModel(provider, id);\n                return needsImages && !candidate?.input.includes(\"image\") ? undefined : candidate;\n            },\n            getAll: () => [...runtime.getModels()],\n            isUsingOAuth: (candidate) => runtime.isUsingOAuth(candidate.provider),\n            isFallbackEligible: (candidate) => runtime.isFallbackEligible(candidate.provider),\n        },\n        cooldowns,\n        logger: createFallbackLogger(agentDir),\n        getCurrentSelector: () => current,\n        isAuthAvailable: (provider) => runtime.hasConfiguredAuth(provider),\n        switchModel: async (next, thinkingLevel) => {\n            current = { model: next, thinkingLevel };\n        },\n        emit: (event) => {\n            if (event.type !== \"retry_fallback_applied\")\n                return;\n            config.notify?.({\n                ...event,\n                type: \"internal_model_fallback\",\n                source: effectiveOptions.purpose ?? \"internal\",\n            });\n        },\n    });\n    if (!controller.hasConfiguredChain()) {\n        return config.streamFn\n            ? config.streamFn(model, context, effectiveOptions)\n            : runtime.streamSimple(model, context, effectiveOptions);\n    }\n    const retained = recovery?.get(recoveryKey);\n    if (retained) {\n        const available = runtime.getModel(retained.current.model.provider, retained.current.model.id);\n        if (available && runtime.hasConfiguredAuth(available.provider)) {\n            current = { model: available, thinkingLevel: retained.current.thinkingLevel };\n            controller.state = retained.state;\n        }\n    }\n    return lazyStream(model, async () => (async function* () {\n        let emittedStart = false;\n        if (cooldowns.isSuppressed(`${current.model.provider}/${current.model.id}`)) {\n            if (!(await controller.tryFallback(\"cooldown\", { errorMessage: \"Model is in cooldown\" }))) {\n                throw new Error(\"Internal model and its fallback chain are unavailable\");\n            }\n        }\n        while (true) {\n            effectiveOptions.signal?.throwIfAborted();\n            const changed = current.model.provider !== model.provider || current.model.id !== model.id;\n            const { apiKey, headers, extraBody, env, reasoningEffort, reasoning, ...neutral } = effectiveOptions;\n            const requestOptions = changed\n                ? {\n                    ...neutral,\n                    ...(current.thinkingLevel === \"off\" ? {} : { reasoning: current.thinkingLevel }),\n                    maxRetries: 0,\n                }\n                : effectiveOptions;\n            let committed = false;\n            let failure;\n            try {\n                const stream = changed || !config.streamFn\n                    ? runtime.streamSimple(current.model, context, requestOptions)\n                    : await config.streamFn(current.model, context, requestOptions);\n                for await (const event of stream) {\n                    if (event.type === \"error\") {\n                        failure = event;\n                        break;\n                    }\n                    committed ||= isCommittedRotationOutput(event);\n                    if (isRotationStreamStart(event)) {\n                        if (emittedStart)\n                            continue;\n                        emittedStart = true;\n                    }\n                    if (event.type === \"done\")\n                        recovery?.set(recoveryKey, { current, state: controller.activeState });\n                    yield event;\n                }\n            }\n            catch (error) {\n                if (!effectiveOptions.signal?.aborted && recoveryPolicy?.pauseOnServerError && isServerSideFailure(error))\n                    throw new Error(\"senpi:no-turn-retry: Paused on provider server error: \" + (error instanceof Error ? error.message : String(error)), { cause: error });\n                if (committed || effectiveOptions.signal?.aborted ||\n                    error?.name === \"AbortError\" ||\n                    (error instanceof Error ? error.message : String(error)).startsWith(\"senpi:no-turn-retry:\") ||\n                    (recoveryPolicy?.pauseOnServerError && isServerSideFailure(error)) ||\n                    !(await controller.tryFallback(\"hard-error\", { errorMessage: error instanceof Error ? error.message : String(error) })))\n                    throw error;\n                continue;\n            }\n            if (!failure)\n                return;\n            const error = failure.error;\n            if (recoveryPolicy?.pauseOnServerError && isServerSideFailure(error) &&\n                !error.errorMessage?.startsWith(\"senpi:no-turn-retry:\"))\n                error.errorMessage = \"senpi:no-turn-retry: Paused on provider server error: \" + (error.errorMessage ?? \"Unknown provider failure\");\n            if (committed ||\n                effectiveOptions.signal?.aborted ||\n                error.errorMessage?.startsWith(\"senpi:no-turn-retry:\") ||\n                (recoveryPolicy?.pauseOnServerError && isServerSideFailure(error)) ||\n                isContextOverflow(error, current.model.contextWindow) ||\n                !(await controller.tryFallback(\"hard-error\", { errorMessage: error.errorMessage }))) {\n                yield failure;\n                return;\n            }\n        }\n    })());\n}\n//# sourceMappingURL=internal-model-request.js.map\n",
            "superseded": [
                {
                    "afterSha256": "21caa7d95795cdb02e6c2c6e999b812f4664629d5a9fc0ad8b75cdb2525f3e18",
                    "edits": [
                        {
                            "before": "import { isContextOverflow, lazyStream, normalizeProviderId, } from \"@earendil-works/pi-ai\";\nimport { getAgentDir } from \"../config.js\";\nimport { RetryFallbackController } from \"./retry-fallback/controller.js\";\nimport { SelectorCooldowns } from \"./retry-fallback/cooldown.js\";\nimport { createFallbackLogger } from \"./retry-fallback/log.js\";\nimport { isCommittedRotationOutput, isRotationStreamStart } from \"./credential-pool/rotation-events.js\";\nconst cooldownsByRuntime = new WeakMap();\nexport function streamInternalModel(runtime, model, context, options = {}, config = {}) {\n    let effectiveOptions = options;\n    if (normalizeProviderId(model.provider) === \"chatgpt-subscription\" && runtime.isUsingOAuth(model.provider)) {\n        const { apiKey, ...neutral } = effectiveOptions;\n        effectiveOptions = neutral;\n    }\n    const settings = config.settings;\n    // Without a session fallback policy, preserve the native stream and its\n    // original rejection/cancellation semantics after removing the OAuth snapshot.\n    if (!settings?.getRetryFallbackSettings().modelFallback) {\n        return config.streamFn\n            ? config.streamFn(model, context, effectiveOptions)\n            : runtime.streamSimple(model, context, effectiveOptions);\n    }\n    const agentDir = config.agentDir ?? getAgentDir();\n    let cooldowns = config.cooldowns ?? cooldownsByRuntime.get(runtime);\n    if (!cooldowns) {\n        cooldowns = new SelectorCooldowns(Date.now);\n        cooldownsByRuntime.set(runtime, cooldowns);\n    }\n    const initialThinking = options.reasoning ?? options.reasoningEffort ?? \"off\";\n    let current = { model, thinkingLevel: initialThinking };\n    const needsImages = context.messages.some((message) => Array.isArray(message.content) && message.content.some((part) => part.type === \"image\"));\n    const controller = new RetryFallbackController({\n        getSettings: () => settings.getRetryFallbackSettings(),\n        registry: {\n            find: (provider, id) => {\n                const candidate = runtime.getModel(provider, id);\n                return needsImages && !candidate?.input.includes(\"image\") ? undefined : candidate;\n            },\n            getAll: () => [...runtime.getModels()],\n            isUsingOAuth: (candidate) => runtime.isUsingOAuth(candidate.provider),\n            isFallbackEligible: (candidate) => runtime.isFallbackEligible(candidate.provider),\n        },\n        cooldowns,\n        logger: createFallbackLogger(agentDir),\n        getCurrentSelector: () => current,\n        isAuthAvailable: (provider) => runtime.hasConfiguredAuth(provider),\n        switchModel: async (next, thinkingLevel) => {\n            current = { model: next, thinkingLevel };\n        },\n        emit: (event) => {\n            if (event.type !== \"retry_fallback_applied\")\n                return;\n            config.notify?.({\n                ...event,\n                type: \"internal_model_fallback\",\n                source: effectiveOptions.purpose ?? \"internal\",\n            });\n        },\n    });\n    if (!controller.hasConfiguredChain()) {\n        return config.streamFn\n            ? config.streamFn(model, context, effectiveOptions)\n            : runtime.streamSimple(model, context, effectiveOptions);\n    }\n    return lazyStream(model, async () => (async function* () {\n        let emittedStart = false;\n        if (cooldowns.isSuppressed(`${model.provider}/${model.id}`)) {\n            if (!(await controller.tryFallback(\"cooldown\", { errorMessage: \"Model is in cooldown\" }))) {\n                throw new Error(\"Internal model and its fallback chain are unavailable\");\n            }\n        }\n        while (true) {\n            effectiveOptions.signal?.throwIfAborted();\n            const changed = current.model.provider !== model.provider || current.model.id !== model.id;\n            const { apiKey, headers, extraBody, env, reasoningEffort, reasoning, ...neutral } = effectiveOptions;\n            const requestOptions = changed\n                ? {\n                    ...neutral,\n                    ...(current.thinkingLevel === \"off\" ? {} : { reasoning: current.thinkingLevel }),\n                    maxRetries: 0,\n                }\n                : effectiveOptions;\n            let committed = false;\n            let failure;\n            try {\n                const stream = changed || !config.streamFn\n                    ? runtime.streamSimple(current.model, context, requestOptions)\n                    : await config.streamFn(current.model, context, requestOptions);\n                for await (const event of stream) {\n                    if (event.type === \"error\") {\n                        failure = event;\n                        break;\n                    }\n                    committed ||= isCommittedRotationOutput(event);\n                    if (isRotationStreamStart(event)) {\n                        if (emittedStart)\n                            continue;\n                        emittedStart = true;\n                    }\n                    yield event;\n                }\n            }\n            catch (error) {\n                if (committed || effectiveOptions.signal?.aborted ||\n                    !(await controller.tryFallback(\"hard-error\", { errorMessage: error instanceof Error ? error.message : String(error) })))\n                    throw error;\n                continue;\n            }\n            if (!failure)\n                return;\n            const error = failure.error;\n            if (committed ||\n                effectiveOptions.signal?.aborted ||\n                error.errorMessage?.startsWith(\"senpi:no-turn-retry:\") ||\n                isContextOverflow(error, current.model.contextWindow) ||\n                !(await controller.tryFallback(\"hard-error\", { errorMessage: error.errorMessage }))) {\n                yield failure;\n                return;\n            }\n        }\n    })());\n}\n//# sourceMappingURL=internal-model-request.js.map\n",
                            "after": "import { isContextOverflow, lazyStream, normalizeProviderId, } from \"@earendil-works/pi-ai\";\nimport { getAgentDir } from \"../config.js\";\nimport { RetryFallbackController } from \"./retry-fallback/controller.js\";\nimport { SelectorCooldowns } from \"./retry-fallback/cooldown.js\";\nimport { createFallbackLogger } from \"./retry-fallback/log.js\";\nimport { isCommittedRotationOutput, isRotationStreamStart } from \"./credential-pool/rotation-events.js\";\nimport { isServerSideFailure } from \"./credential-pool/classify.js\";\nconst cooldownsByRuntime = new WeakMap();\nconst recoveryByRuntime = new WeakMap();\nexport function clearInternalModelRecovery(runtime, sessionId) {\n    recoveryByRuntime.get(runtime)?.delete(sessionId);\n}\nexport function streamInternalModel(runtime, model, context, options = {}, config = {}) {\n    let effectiveOptions = options;\n    if (config.authOrigin === \"snapshot\" || (normalizeProviderId(model.provider) === \"chatgpt-subscription\" && runtime.isUsingOAuth(model.provider))) {\n        const { apiKey, ...neutral } = effectiveOptions;\n        effectiveOptions = neutral;\n    }\n    const settings = config.settings;\n    const recoveryPolicy = settings?.getRetryFallbackSettings().recoveryPolicy;\n    // Without a session fallback policy, preserve the native stream and its\n    // original rejection/cancellation semantics after removing the OAuth snapshot.\n    if (!settings?.getRetryFallbackSettings().modelFallback) {\n        return config.streamFn\n            ? config.streamFn(model, context, effectiveOptions)\n            : runtime.streamSimple(model, context, effectiveOptions);\n    }\n    const agentDir = config.agentDir ?? getAgentDir();\n    let cooldowns = config.cooldowns ?? cooldownsByRuntime.get(runtime);\n    if (!cooldowns) {\n        cooldowns = new SelectorCooldowns(Date.now);\n        cooldownsByRuntime.set(runtime, cooldowns);\n    }\n    const initialThinking = options.reasoning ?? options.reasoningEffort ?? \"off\";\n    let current = { model, thinkingLevel: initialThinking };\n    const needsImages = context.messages.some((message) => Array.isArray(message.content) && message.content.some((part) => part.type === \"image\"));\n    const affinity = options.affinitySessionId ?? options.sessionId;\n    let recovery;\n    if (recoveryPolicy?.preserveInternalFallback && affinity !== undefined) {\n        let sessions = recoveryByRuntime.get(runtime);\n        if (!sessions) {\n            sessions = new Map();\n            recoveryByRuntime.set(runtime, sessions);\n        }\n        recovery = sessions.get(affinity);\n        if (!recovery) {\n            recovery = new Map();\n            sessions.set(affinity, recovery);\n        }\n    }\n    const recoveryKey = JSON.stringify([options.purpose, model.provider, model.id, initialThinking, needsImages]);\n    const controller = new RetryFallbackController({\n        getSettings: () => settings.getRetryFallbackSettings(),\n        registry: {\n            find: (provider, id) => {\n                const candidate = runtime.getModel(provider, id);\n                return needsImages && !candidate?.input.includes(\"image\") ? undefined : candidate;\n            },\n            getAll: () => [...runtime.getModels()],\n            isUsingOAuth: (candidate) => runtime.isUsingOAuth(candidate.provider),\n            isFallbackEligible: (candidate) => runtime.isFallbackEligible(candidate.provider),\n        },\n        cooldowns,\n        logger: createFallbackLogger(agentDir),\n        getCurrentSelector: () => current,\n        isAuthAvailable: (provider) => runtime.hasConfiguredAuth(provider),\n        switchModel: async (next, thinkingLevel) => {\n            current = { model: next, thinkingLevel };\n        },\n        emit: (event) => {\n            if (event.type !== \"retry_fallback_applied\")\n                return;\n            config.notify?.({\n                ...event,\n                type: \"internal_model_fallback\",\n                source: effectiveOptions.purpose ?? \"internal\",\n            });\n        },\n    });\n    if (!controller.hasConfiguredChain()) {\n        return config.streamFn\n            ? config.streamFn(model, context, effectiveOptions)\n            : runtime.streamSimple(model, context, effectiveOptions);\n    }\n    const retained = recovery?.get(recoveryKey);\n    if (retained) {\n        const available = runtime.getModel(retained.current.model.provider, retained.current.model.id);\n        if (available && runtime.hasConfiguredAuth(available.provider)) {\n            current = { model: available, thinkingLevel: retained.current.thinkingLevel };\n            controller.state = retained.state;\n        }\n    }\n    return lazyStream(model, async () => (async function* () {\n        let emittedStart = false;\n        if (cooldowns.isSuppressed(`${current.model.provider}/${current.model.id}`)) {\n            if (!(await controller.tryFallback(\"cooldown\", { errorMessage: \"Model is in cooldown\" }))) {\n                throw new Error(\"Internal model and its fallback chain are unavailable\");\n            }\n        }\n        while (true) {\n            effectiveOptions.signal?.throwIfAborted();\n            const changed = current.model.provider !== model.provider || current.model.id !== model.id;\n            const { apiKey, headers, extraBody, env, reasoningEffort, reasoning, ...neutral } = effectiveOptions;\n            const requestOptions = changed\n                ? {\n                    ...neutral,\n                    ...(current.thinkingLevel === \"off\" ? {} : { reasoning: current.thinkingLevel }),\n                    maxRetries: 0,\n                }\n                : effectiveOptions;\n            let committed = false;\n            let failure;\n            try {\n                const stream = changed || !config.streamFn\n                    ? runtime.streamSimple(current.model, context, requestOptions)\n                    : await config.streamFn(current.model, context, requestOptions);\n                for await (const event of stream) {\n                    if (event.type === \"error\") {\n                        failure = event;\n                        break;\n                    }\n                    committed ||= isCommittedRotationOutput(event);\n                    if (isRotationStreamStart(event)) {\n                        if (emittedStart)\n                            continue;\n                        emittedStart = true;\n                    }\n                    if (event.type === \"done\")\n                        recovery?.set(recoveryKey, { current, state: controller.activeState });\n                    yield event;\n                }\n            }\n            catch (error) {\n                if (!effectiveOptions.signal?.aborted && recoveryPolicy?.pauseOnServerError && isServerSideFailure(error))\n                    throw new Error(\"senpi:no-turn-retry: Paused on provider server error: \" + (error instanceof Error ? error.message : String(error)), { cause: error });\n                if (committed || effectiveOptions.signal?.aborted ||\n                    error?.name === \"AbortError\" ||\n                    (error instanceof Error ? error.message : String(error)).startsWith(\"senpi:no-turn-retry:\") ||\n                    (recoveryPolicy?.pauseOnServerError && isServerSideFailure(error)) ||\n                    !(await controller.tryFallback(\"hard-error\", { errorMessage: error instanceof Error ? error.message : String(error) })))\n                    throw error;\n                continue;\n            }\n            if (!failure)\n                return;\n            const error = failure.error;\n            if (recoveryPolicy?.pauseOnServerError && isServerSideFailure(error) &&\n                !error.errorMessage?.startsWith(\"senpi:no-turn-retry:\"))\n                error.errorMessage = \"senpi:no-turn-retry: Paused on provider server error: \" + (error.errorMessage ?? \"Unknown provider failure\");\n            if (committed ||\n                effectiveOptions.signal?.aborted ||\n                error.errorMessage?.startsWith(\"senpi:no-turn-retry:\") ||\n                (recoveryPolicy?.pauseOnServerError && isServerSideFailure(error)) ||\n                isContextOverflow(error, current.model.contextWindow) ||\n                !(await controller.tryFallback(\"hard-error\", { errorMessage: error.errorMessage }))) {\n                yield failure;\n                return;\n            }\n        }\n    })());\n}\n//# sourceMappingURL=internal-model-request.js.map\n"
                        }
                    ]
                }
            ]
        },
        {
            "path": "dist/core/agent-session.js",
            "beforeSha256": "ce2d19bcf004db6b4f5788529b03356725723185f691b63ab08742ad23406ce1",
            "afterSha256": "7fb59c547ad93fe7ea272918ed259e5d4828ea442de3326cb0738134d858fea9",
            "edits": [
                {
                    "before": "yAnchorValid } from \"./compaction/warm-anchor.js\";\nimport { admitCursorHistory, cursorAdmissionBudgetBytes } from \"./curs",
                    "after": "yAnchorValid } from \"./compaction/warm-anchor.js\";\nimport { emitAccountSwitch, subscribeAccountSwitch } from \"./credential-pool/account-notices.js\";\nimport { admitCursorHistory, cursorAdmissionBudgetBytes } from \"./curs"
                },
                {
                    "before": "ighReasoning } from \"./high-reasoning-warning.js\";\nimport { isManualContinueSubmission, MANUAL_CONTINUE_CUSTOM_TYPE, MANUA",
                    "after": "ighReasoning } from \"./high-reasoning-warning.js\";\nimport { streamInternalModel } from \"./internal-model-request.js\";\nimport { isManualContinueSubmission, MANUAL_CONTINUE_CUSTOM_TYPE, MANUA"
                },
                {
                    "before": "ettings_source_selected\", ...source });\n        });\n        const noModelFallback = config.resourceLoader.getExtensions().runtim",
                    "after": "ettings_source_selected\", ...source });\n        });\n        this._unsubscribeAccountSwitch = subscribeAccountSwitch((event) => {\n            if (event.sessionId !== this.sessionId)\n                return;\n            this._emit({\n                type: \"account_failover\",\n                provider: event.provider,\n                from: event.from,\n                to: event.to,\n                reason: event.reason,\n                ...(event.sessionId === undefined ? {} : { sessionId: event.sessionId }),\n                ...(event.source === undefined ? {} : { source: event.source }),\n            });\n        });\n        const noModelFallback = config.resourceLoader.getExtensions().runtim"
                },
                {
                    "before": " */\n    async _getSummarizationRequestAuth(model) {\n        if (this.agent.streamFunction === streamSimple) {\n            return this._getRequiredRequestAuth(model);\n        }\n        try {\n            const storedResult = await this._modelRuntim",
                    "after": " */\n    async _getSummarizationRequestAuth(model) {\n        try {\n            const storedResult = await this._modelRuntim"
                },
                {
                    "before": "emit(event) {\n        this._logSessionEvent(event);\n        for (const l of this._eventListeners) {\n            l(event);\n   ",
                    "after": "emit(event) {\n        this._logSessionEvent(event);\n        if (event.type === \"account_failover\") {\n            emitAccountSwitch(event, this._eventListeners);\n            return;\n        }\n        for (const l of this._eventListeners) {\n            l(event);\n   "
                },
                {
                    "before": "bscribeSettingsSource = undefined;\n        this._unsubscribeWakeSources?.();\n        this._unsubscribeWakeSources = unde",
                    "after": "bscribeSettingsSource = undefined;\n        this._unsubscribeAccountSwitch?.();\n        this._unsubscribeAccountSwitch = undefined;\n        this._unsubscribeWakeSources?.();\n        this._unsubscribeWakeSources = unde"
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
                    "before": " customInstructions, signal, extraBody, this.thinkingLevel, this.agent.streamFunction, env, this.agent.transformContext, this.settingsManager.getRe",
                    "after": " customInstructions, signal, extraBody, this.thinkingLevel, (model, context, options) => this._streamInternalModel(model, context, options, \"compaction\"), env, this.agent.transformContext, this.settingsManager.getRe"
                },
                {
                    "before": "ials.\n                await this._modelRuntime.getAuth(this.model);\n            }\n            catch {\n                if (!thi",
                    "after": "ials.\n                await this._modelRuntime.getAuth(this._resolveCompactionModel(model));\n            }\n            catch {\n                if (!thi"
                },
                {
                    "before": " \"auto\"))\n                    return false;\n                return endBeforeExecution();\n            }\n            if (!this._ownsCompactionControll",
                    "after": " \"auto\"))\n                    return false;\n                // Let the policy-specific internal request select a healthy account\n                // or configured fallback instead of rejecting an auth snapshot.\n            }\n            if (!this._ownsCompactionControll"
                },
                {
                    "before": "type: \"compaction_start\", reason, requestId });\n            const execution = await this._executeCompaction({\n                c",
                    "after": "type: \"compaction_start\", reason, requestId });\n            if (this._autoCompactionAbortController !== autoCompactionController)\n                return false;\n            if (autoCompactionController.signal.aborted) {\n                if (reason === \"overflow\")\n                    this._overflowRecoveryAttempted = false;\n                this._emit({\n                    type: \"compaction_end\",\n                    reason,\n                    result: undefined,\n                    aborted: true,\n                    willRetry: false,\n                    requestId,\n                });\n                return false;\n            }\n            const execution = await this._executeCompaction({\n                c"
                },
                {
                    "before": "ummarySettings.reserveTokens,\n                    streamFn: this.agent.streamFunction,\n                    retry: this.settingsManager.getRetrySet",
                    "after": "ummarySettings.reserveTokens,\n                    streamFn: (model, context, options) => this._streamInternalModel(model, context, options, \"branch summary\"),\n                    retry: this.settingsManager.getRetrySet"
                },
                {
                    "before": "ionRunner;\n    }\n}\n//# sourceMappingURL=agent-session.js.map",
                    "after": "ionRunner;\n    }\n}\n//# sourceMappingURL=agent-session.js.map\n"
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
                }
            ],
            "superseded": [
                {
                    "afterSha256": "3cb6bed7bbef4503b8fed408e9ff11d8e5fdbb5dcc713ad6daca224a99d5e759",
                    "edits": [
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
                        }
                    ]
                }
            ]
        },
        {
            "path": "dist/core/extensions/builtin/btw/index.js",
            "beforeSha256": "9a80b49b87e924f80032e3d4981a4a82edb0d6cb0320300d36588c7d312fe47d",
            "afterSha256": "e487846cd11fe93a5d590f2ebc84b18f4cedd073dabdfdea740e2441ac244bff",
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
            ],
            "superseded": [
                {
                    "afterSha256": "abd310427a05e1bae2d9807ceaa11c54579e2bde3ad55f8c4d4fdcd89a7b0aed",
                    "edits": [
                        {
                            "before": "                        settings: ctx.sessionSettings,",
                            "after": "                        authOrigin: \"snapshot\",\n                        settings: ctx.sessionSettings,"
                        }
                    ]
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
            ],
            "superseded": [
                {
                    "afterSha256": "ae8a9a27b553a126560a0dfc71aba6a16d062000e359812091944f2b787db120",
                    "edits": [
                        {
                            "before": "                settings: ctx.sessionSettings,",
                            "after": "                authOrigin: \"snapshot\",\n                settings: ctx.sessionSettings,"
                        }
                    ]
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
            ],
            "superseded": [
                {
                    "afterSha256": "bb285609c4e9184830c86bbecf5b47311ef7266182f55a762119d100e93efefa",
                    "edits": [
                        {
                            "before": "        settings: context.sessionSettings,",
                            "after": "        authOrigin: \"snapshot\",\n        settings: context.sessionSettings,"
                        }
                    ]
                }
            ]
        },
        {
            "path": "dist/core/extensions/builtin/compaction/openai-remote.js",
            "beforeSha256": "fc39ed378ed14e60dc28f06149d9e39005e07f133a2c62d2caedf4f21ce418b6",
            "afterSha256": "df3268e01612206c9a3a4f6af7dd8e2be615490d5922bf5662128f8be8252171",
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
                    "before": "    transport: \"compact-endpoint\",\n        }),\n        run: (signal) => runOpenAiCompactEndpointCompaction({\n            fetchImpl: dependencies.fetch ?? fetch,\n            headers: requestHeaders,\n            model: requestModel,\n            request: transformedRequest,\n            requestId: event.requestId,\n            signal,\n            firstKeptEntryId: event.preparation.firstKeptEntryId,\n            now: dependencies.now ?? Date.now,\n            emit,\n            origin,\n        }),\n    });\n}\nfunction latestRemoteCompaction(entries) {\n    for (let index = entries.l",
                    "after": "    transport: \"compact-endpoint\",\n        }),\n        run: async (signal) => {\n            const execute = async (prepared) => {\n                const selectedModel = prepared?.model ?? requestModel;\n                const headers = prepared\n                    ? createOpenAiRemoteCompactionHeaders(selectedModel, { apiKey: prepared.options.apiKey, headers: prepared.options.headers }, request.body.prompt_cache_key)\n                    : requestHeaders;\n                if (!headers) {\n                    emit?.({\n                        version: 1,\n                        action: \"remote_fallback\",\n                        route: \"builtin.compaction.openai_remote\",\n                        requestId: event.requestId,\n                        modelId: requestModel.id,\n                        reason: \"missing-openai-auth\",\n                        transport: \"compact-endpoint\",\n                    });\n                    return undefined;\n                }\n                const resolvedOrigin = prepared ? openAiRemoteCompactionOrigin(selectedModel, headers) : origin;\n                if (!resolvedOrigin) {\n                    emit?.({\n                        version: 1,\n                        action: \"remote_fallback\",\n                        route: \"builtin.compaction.openai_remote\",\n                        requestId: event.requestId,\n                        modelId: requestModel.id,\n                        reason: MISSING_REMOTE_REPLAY_ORIGIN_REASON,\n                        transport: \"compact-endpoint\",\n                    });\n                    return undefined;\n                }\n                let selectedRequest = transformedRequest;\n                if (prepared) {\n                    const body = { ...request.body, ...prepared.options.extraBody, model: selectedModel.id };\n                    const payload = providerRequest ? await providerRequest.transformPayload(body) : body;\n                    if (!isOpenAiCompactBody(payload)) {\n                        emit?.({\n                            version: 1,\n                            action: \"remote_fallback\",\n                            route: \"builtin.compaction.openai_remote\",\n                            requestId: event.requestId,\n                            modelId: selectedModel.id,\n                            reason: INVALID_COMPACT_REQUEST_PAYLOAD_REASON,\n                            transport: \"compact-endpoint\",\n                        });\n                        return undefined;\n                    }\n                    selectedRequest = { ...request, body: payload };\n                }\n                let credentialFailure;\n                const result = await runOpenAiCompactEndpointCompaction({\n                    fetchImpl: async (...args) => {\n                        const response = await (dependencies.fetch ?? fetch)(...args);\n                        if (prepared && [401, 402, 403, 429].includes(response.status)) {\n                            const hint = response.headers.get(\"retry-after\");\n                            credentialFailure = Object.assign(new Error(`${response.status}: ${await response.clone().text()}${hint ? ` (retry-after: ${hint})` : \"\"}`), { status: response.status });\n                        }\n                        return response;\n                    },\n                    headers,\n                    model: selectedModel,\n                    request: selectedRequest,\n                    requestId: event.requestId,\n                    signal,\n                    firstKeptEntryId: event.preparation.firstKeptEntryId,\n                    now: dependencies.now ?? Date.now,\n                    emit,\n                    origin: resolvedOrigin,\n                });\n                if (credentialFailure)\n                    throw credentialFailure;\n                return result;\n            };\n            if (rotateCredentials) {\n                try {\n                    return await runtime.requestWithCredentialRotation(requestModel, {\n                        signal,\n                        sessionId: ctx.sessionManager.getSessionId(),\n                        purpose: \"remote compaction\",\n                        transformHeaders: providerRequest\n                            ? (headers) => providerRequest.transformHeaders(headers)\n                            : undefined,\n                    }, (prepared) => execute(prepared));\n                }\n                catch (error) {\n                    if (signal.aborted)\n                        throw error;\n                    emit?.({\n                        version: 1,\n                        action: \"remote_fallback\",\n                        route: \"builtin.compaction.openai_remote\",\n                        requestId: event.requestId,\n                        modelId: requestModel.id,\n                        reason: \"Codex account pool unavailable\",\n                    });\n                    return undefined;\n                }\n            }\n            return execute();\n        },\n    });\n}\nfunction latestRemoteCompaction(entries) {\n    for (let index = entries.l"
                },
                {
                    "before": "ayload, input };\n}\n//# sourceMappingURL=openai-remote.js.map",
                    "after": "ayload, input };\n}\n//# sourceMappingURL=openai-remote.js.map\n"
                }
            ]
        },
        {
            "path": "dist/core/extensions/builtin/compaction/speculative.js",
            "beforeSha256": "3a17dbac6001776533a90f105a4160ec6cb96edbc834980beee84a770a98184c",
            "afterSha256": "c89661633d3a5a016cff404f12e54afca9c5bc2980323225646d599b5f584bf8",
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
                    "before": "normal agent\n    // turns are fully authenticated.\n    if (!auth?.ok || !(auth.apiKey || hasCredentialHeaders(auth.headers))) {\n        const detail = auth && !auth.ok ? auth.error : `n",
                    "after": "normal agent\n    // turns are fully authenticated.\n    if (!runtime && (!auth?.ok || !(auth.apiKey || hasCredentialHeaders(auth.headers)))) {\n        const detail = auth && !auth.ok ? auth.error : `n"
                },
                {
                    "before": "tion, compaction);\n}\n//# sourceMappingURL=speculative.js.map",
                    "after": "tion, compaction);\n}\n//# sourceMappingURL=speculative.js.map\n"
                }
            ]
        },
        {
            "path": "dist/core/extensions/builtin/compaction/index.js",
            "beforeSha256": "729d1454fad9b2aa2a1bf74c450f674c2957584e8edff62c75c5829269c02b0f",
            "afterSha256": "6a8dfe869dd2cd0c0335924c8554d2514063fbeddabfb516c84ef531b6d9fa6b",
            "edits": [
                {
                    "before": "urePendingMetadata(event.requestId, ctx);\n            const model = ctx.model;\n            if (!model) {\n                return undefined",
                    "after": "urePendingMetadata(event.requestId, ctx);\n            const override = ctx.getCompactionSettings?.().model;\n            const slash = override?.indexOf(\"/\") ?? -1;\n            const model = slash > 0\n                ? ctx.modelRegistry?.modelRuntime?.getModel(override.slice(0, slash), override.slice(slash + 1)) ?? ctx.model\n                : ctx.model;\n            if (!model) {\n                return undefined"
                },
                {
                    "before": "ction;\n            try {\n                remoteCompaction = await runOpenAiRemoteCompaction(ctx, event, (data) => pi.events.emit(SENPI_COMPACTION_EVENT, data), remoteCompactionDependencies);\n            }\n            catch (error) {\n                ",
                    "after": "ction;\n            try {\n                remoteCompaction = model === ctx.model\n                    ? await runOpenAiRemoteCompaction(ctx, event, (data) => pi.events.emit(SENPI_COMPACTION_EVENT, data), remoteCompactionDependencies)\n                    : undefined;\n            }\n            catch (error) {\n                "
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
            "beforeSha256": "9c02823d6164c320a60c26b4807d76ea96318fe56863da127c5d4865a80f6a7b",
            "afterSha256": "f308a8fa7ddf6132be1bc5c406c1c04bef945dbf62ff7882c2e794b3b1a013b4",
            "edits": [
                {
                    "before": "uppressionPrefix, } from \"@earendil-works/pi-ai\";\nimport { flushRawStdout, waitForRawStdoutBackpressure, writeRawStdout } f",
                    "after": "uppressionPrefix, } from \"@earendil-works/pi-ai\";\nimport { formatAccountSwitchNotice } from \"../core/credential-pool/account-notices.js\";\nimport { flushRawStdout, waitForRawStdoutBackpressure, writeRawStdout } f"
                },
                {
                    "before": ": ${event.from} -> ${event.to}`);\n            }\n            if (mode === \"json\") {\n                writeRawStdout(`${JSON.stringi",
                    "after": ": ${event.from} -> ${event.to}`);\n            }\n            else if (event.type === \"account_failover\") {\n                const notice = formatAccountSwitchNotice(event);\n                console.error(notice.why ? `${notice.title} — ${notice.why}` : notice.title);\n            }\n            else if (event.type === \"internal_model_fallback\") {\n                console.error(`Model fallback (${event.source}): ${event.from} -> ${event.to} (${event.reason})`);\n            }\n            if (mode === \"json\") {\n                writeRawStdout(`${JSON.stringi"
                },
                {
                    "before": "hRawStdout();\n    }\n}\n//# sourceMappingURL=print-mode.js.map",
                    "after": "hRawStdout();\n    }\n}\n//# sourceMappingURL=print-mode.js.map\n"
                }
            ]
        },
        {
            "path": "dist/modes/interactive/interactive-mode.js",
            "beforeSha256": "e64f08a2b20f5eeeaeadb7f18beaf5c47e9ef7ca5943db2c05796d4678377f50",
            "afterSha256": "2ad62781bc2634071a338ee9ef88edeff91de723f99c7004d4195a8855520e3e",
            "edits": [
                {
                    "before": "m \"../../core/compaction/branch-summarization.js\";\nimport { AssistantEditError, assistantTextEquals } from \"../../core/edited",
                    "after": "m \"../../core/compaction/branch-summarization.js\";\nimport { formatAccountSwitchNotice } from \"../../core/credential-pool/account-notices.js\";\nimport { AssistantEditError, assistantTextEquals } from \"../../core/edited"
                },
                {
                    "before": "elegated?.(false);\n                break;\n            case \"retry_fallback_applied\": {\n                if (this.pendingZeroDelayRetryInd",
                    "after": "elegated?.(false);\n                break;\n            case \"account_failover\": {\n                const notice = formatAccountSwitchNotice(event);\n                this.showNoticeBox({\n                    title: notice.title,\n                    tone: \"warning\",\n                    why: notice.why,\n                });\n                break;\n            }\n            case \"internal_model_fallback\":\n                this.showNoticeBox({\n                    title: `⇆ Model fallback · ${event.source} · ${event.from} → ${event.to}`,\n                    tone: \"warning\",\n                    why: `Internal ${event.source} request switched models (${event.reason}); the active session model is unchanged.`,\n                });\n                break;\n            case \"retry_fallback_applied\": {\n                if (this.pendingZeroDelayRetryInd"
                },
                {
                    "before": "lers();\n    }\n}\n//# sourceMappingURL=interactive-mode.js.map",
                    "after": "lers();\n    }\n}\n//# sourceMappingURL=interactive-mode.js.map\n"
                }
            ]
        },
        {
            "path": "dist/bundle/chunks/chunk-UM43CBL4.js",
            "beforeSha256": "a309886853c2ce12e0c7cfb6cdcd59b278491557c53e467d822c49f75e15d67e",
            "afterSha256": "87561c3755627742f28bde11653359b02b624b1673d7aab762ff7053d143967a",
            "edits": [
                {
                    "before": "{ __piWorkerThreads.markAsUncloneable = () => {}; } }\nimport{CountdownTimer,DefaultPackageManager,DynamicBorder,ExtensionInputComp",
                    "after": "{ __piWorkerThreads.markAsUncloneable = () => {}; } }\nimport { emitAccountSwitch, subscribeAccountSwitch, formatAccountSwitchNotice } from \"../../core/credential-pool/account-notices.js\";\nimport { streamInternalModel } from \"../../core/internal-model-request.js\";\nimport restoredBtwExtension from \"../../core/extensions/builtin/btw/index.js\";\nimport { runLookAt as restoredRunLookAt } from \"../../core/extensions/builtin/look-at/runner.js\";\nimport { runOpenAiRemoteCompaction as restoredRunOpenAiRemoteCompaction } from \"../../core/extensions/builtin/compaction/openai-remote.js\";\nimport { listSlots as restoredListCredentialSlots } from \"@earendil-works/pi-ai/auth/pool/slots\";\nimport { extractChatGptSubscriptionAccountId as restoredExtractChatGptSubscriptionAccountId } from \"@earendil-works/pi-ai\";\n\nimport{CountdownTimer,DefaultPackageManager,DynamicBorder,ExtensionInputComp"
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
                    "before": "ion.auth.apiKey,headers,extraBody,env}}}loadCredentialPool(){return this.credentialPoolModules??=(async()=>{let[rotation,stateStore]=await Promise.all([import(\"./rotation-stream-NATO6IMN.js\"),import(\"./state-store-Q5EWEAFG.js\")]);return{rotation,repository:new stateStore.CredentialSlotRepository(this.poolStatePath)}})(),this.credentialPoolModules}couldRotateCredentials(model,options){if(options?.apiKey!==",
                    "after": "ion.auth.apiKey,headers,extraBody,env}}}loadCredentialPool() {\n        this.credentialPoolModules ??= (async () => {\n            const [rotation, stateStore, quota] = await Promise.all([\n                import(\"../../core/credential-pool/rotation-stream.js\"),\n                import(\"../../core/credential-pool/state-store.js\"),\n                import(\"../../core/credential-pool/codex-quota.js\"),\n            ]);\n            return {\n                rotation,\n                quota,\n                repository: new stateStore.CredentialSlotRepository(this.poolStatePath),\n            };\n        })();\n        return this.credentialPoolModules;\n    }couldRotateCredentials(model,options){if(options?.apiKey!=="
                },
                {
                    "before": ".provider,env).length+Object.keys(policySlots??{}).length>1}async credentialRotationSources(model,options){let env=name=>options?.env?.[name]??process.env[name],credential=await this.credentials.read(model.provider,{signal:options?.signal}),policy=this.config.getProvider(model.provider)?.credentials;if(!mightHoldCredentialPool(model.provider,credential,env,policy?.slots))return;let pool=await this.loadCredentialPool(),sources={providerId:model.provider,credential,env,repository:pool.repository,policy};return(await pool.rotation.listRotationSlots(sources,{acquireLeases:!1})).length>1?sources:void 0}stream(model,context,options){return lazyStream(model,async",
                    "after": ".provider,env).length+Object.keys(policySlots??{}).length>1}\nasync refreshRotationSlot(sources, slot) {\n        if (slot.lane !== \"stored\")\n            return;\n        sources.credential = await this.credentials.read(sources.providerId, { signal: sources.signal });\n        const current = restoredListCredentialSlots(sources.credential).find((entry) => entry.name === slot.name);\n        if (current)\n            slot.storedRevision = await sources.repository.storedCredentialRevision(sources.providerId, slot.name, {\n                key: current.key, access: current.access, refresh: current.refresh,\n            });\n    }\nasync prepareRotationRequest(model, options, slot, sources) {\n        const prepared = await this.prepareRequest(model, options,\n            slot.lane === \"env\" ? { apiKey: slot.envKey } : { slotName: slot.name });\n        await this.refreshRotationSlot(sources, slot);\n        return prepared;\n    }\nasync requestWithCredentialRotation(model, options, runAttempt) {\n        const sources = this.couldRotateCredentials(model, options)\n            ? await this.credentialRotationSources(model, options) : undefined;\n        if (!sources)\n            return runAttempt(await this.prepareRequest(model, options));\n        const { rotation } = await this.loadCredentialPool();\n        return rotation.requestWithCredentialRotation({\n            sources,\n            affinityKey: options?.affinityKey ?? options?.affinitySessionId ?? options?.sessionId,\n            runAttempt: async (slot) => runAttempt(await this.prepareRotationRequest(model, options, slot, sources)),\n        });\n    }async credentialRotationSources(model, options) {\n        const env = (name) => options?.env?.[name] ?? process.env[name];\n        const credential = await this.credentials.read(model.provider, {\n            signal: options?.signal,\n        });\n        const policy = this.config.getProvider(model.provider)?.credentials;\n        if (!mightHoldCredentialPool(model.provider, credential, env, policy?.slots))\n            return undefined;\n        const pool = await this.loadCredentialPool();\n        const sources = {\n            providerId: model.provider,\n            modelId: model.id,\n            signal: options?.signal,\n            sessionId: options?.affinitySessionId ?? options?.sessionId,\n            source: options?.purpose ??\n                (process.env.DREAM_TARGET_PATH ? \"memory dream\" :\n                    process.env.SENPI_MEMORY_FACTS === \"1\" ? \"memory facts\" :\n                        process.env.SENPI_MEMORY_REFLECTION === \"1\" ? \"memory reflection\" : undefined),\n            selectionState: this.credentialSelectionState,\n            getCodexUsage: async (slot) => {\n                if (slot.lane === \"env\")\n                    return pool.quota.fetchCodexUsage(slot.envKey, options?.signal);\n                const auth = await this.getAuth(model, { slotName: slot.name, signal: options?.signal, env: options?.env });\n                await this.refreshRotationSlot(sources, slot);\n                return pool.quota.fetchCodexUsage(auth?.auth?.apiKey, options?.signal);\n            },\n            credential,\n            env,\n            repository: pool.repository,\n            policy,\n        };\n        const slots = await pool.rotation.listRotationSlots(sources, { acquireLeases: false });\n        return slots.length > 1 ? sources : undefined;\n    }stream(model,context,options){return lazyStream(model,async"
                },
                {
                    "before": "ffinityKey!==void 0?{affinityKey:streamOptions.affinityKey}:streamOptions?.sessionId!==void 0?{affinityKey:streamOptions.sessionId}:{},runAttempt:async slot=>{let prepared2=await this.prepareRequest(model,streamOptions,slot.lane===\"env\"?{...slot.envKey===void 0?{}:{apiKey:slot.envKey}}:{slotName:slot.name}),attempt2=await this.providerSemaphores.bracket(prepared2.m",
                    "after": "ffinityKey!==void 0?{affinityKey:streamOptions.affinityKey}:(streamOptions?.affinitySessionId??streamOptions?.sessionId)!==void 0?{affinityKey:streamOptions.affinitySessionId??streamOptions.sessionId}:{},runAttempt:async slot=>{let prepared2=await this.prepareRotationRequest(model,streamOptions,slot,sources),attempt2=await this.providerSemaphores.bracket(prepared2.m"
                },
                {
                    "before": "();return rotation.streamWithCredentialRotation({sources,...streamOptions?.sessionId===void 0?{}:{affinityKey:streamOptions.sessionId},runAttempt:async slot=>{let prepared2=await this.prepareRequest(model,streamOptions,slot.lane===\"env\"?{apiKey:slot.envKey}:{slotName:slot.name});return wrapStreamWithModelRecovery(await this.providerSema",
                    "after": "();return rotation.streamWithCredentialRotation({sources,...(streamOptions?.affinitySessionId??streamOptions?.sessionId)===void 0?{}:{affinityKey:streamOptions.affinitySessionId??streamOptions.sessionId},runAttempt:async slot=>{let prepared2=await this.prepareRotationRequest(model,streamOptions,slot,sources);return wrapStreamWithModelRecovery(await this.providerSema"
                },
                {
                    "before": "n runOpenAiRemoteCompaction(ctx,event,emit,dependencies={}){let model=ctx.model;if(!isOpenAiRemoteCompactionModel(model)||event.reason===\"branch\"){emit?.({version:1,action:\"remote_fallback\",route:\"builtin.compaction.openai_remote\",requestId:event.requestId,modelId:model?.id,reason:event.reason===\"branch\"?\"branch-compaction\":\"not-openai-responses\"});return}let auth=await ctx.modelRegistry.getApiKeyAndHeaders(model);if(!auth.ok){emit?.({version:1,action:\"remote_fallback\",route:\"builtin.compaction.openai_remote\",requestId:event.requestId,modelId:model.id,reason:auth.error});return}let requestModel=auth.upstreamModelId||auth.baseUrl?{...model,...auth.upstreamModelId?{id:auth.upstreamModelId}:{},...auth.baseUrl?{baseUrl:auth.baseUrl}:{}}:model,serviceTier=ctx.serviceTier??auth.serviceTier,providerRequest=await ctx.prepareProviderRequest?.(buildSessionContext(event.branchEntries).messages),request2=createOpenAiRemoteCompactionRequest({model:requestModel,systemPrompt:ctx.getSystemPrompt(),branchEntries:event.branchEntries,messages:providerRequest?.messages,tokensBefore:event.preparation.tokensBefore,promptCacheKey:ctx.sessionManager.getSessionId(),serviceTier});if(!request2){emit?.({version:1,action:\"remote_fallback\",route:\"builtin.compaction.openai_remote\",requestId:event.requestId,modelId:model.id,reason:\"empty-compaction-input\"});return}let remoteTimeoutMs=dependencies.remoteTimeoutMs??OPENAI_REMOTE_COMPACTION_TIMEOUT_MS,transformedHeaders=providerRequest?await providerRequest.transformHeaders(auth.headers??{}):auth.headers,requestHeaders=createOpenAiRemoteCompactionHeaders(requestModel,{...auth,headers:transformedHeaders},request2.body.prompt_cache_key);if(!requestHeaders){emit?.({version:1,action:\"remote_fallback\",route:\"builtin.compaction.openai_remote\",requestId:event.requestId,modelId:model.id,reason:\"missing-openai-auth\"});return}let origin=openAiRemoteCompactionOrigin(requestModel,requestHeaders);if(!origin){emit?.({version:1,action:\"remote_fallback\",route:\"builtin.compaction.openai_remote\",requestId:event.requestId,modelId:requestModel.id,reason:MISSING_REMOTE_REPLAY_ORIGIN_REASON});return}if(requestModel.api===\"openai-responses\"){let responsesModel=requestModel;if(supportsOpenAiResponsesRemoteCompactionV2(responsesModel)){let responseHeaders=withRemoteCompactionV2Header(Object.fromEntries(requestHeaders.entries())),responseOrigin=openAiRemoteCompactionOrigin(responsesModel,responseHeaders);if(!responseOrigin)return;let result3=await attemptOpenAiResponsesV2Compaction({auth:{apiKey:auth.apiKey,extraBody:auth.extraBody},emit,event,headers:responseHeaders,model:responsesModel,origin:responseOrigin,providerRequest,request:request2,requestId:event.requestId,sessionId:ctx.sessionManager.getSessionId(),stream:resolveRemoteStreamRunner(ctx,dependencies),systemPrompt:ctx.getSystemPrompt(),timeoutMs:remoteTimeoutMs});if(result3)return result3}}if(supportsOpenAiResponsesWebSocket(requestModel)){let websocketHeaders=Object.fromEntries(requestHeaders.entries());emit?.({version:1,action:\"remote_started\",route:\"builtin.compaction.openai_remote\",requestId:event.requestId,modelId:requestModel.id,inputItemCount:request2.inputItemCount,transport:\"websocket\"});try{let result3=await runWithRemoteTimeout({signal:event.signal,timeoutMs:remoteTimeoutMs,onTimeout:()=>emit?.({version:1,action:\"remote_fallback\",route:\"builtin.compaction.openai_remote\",requestId:event.requestId,modelId:requestModel.id,reason:REMOTE_COMPACTION_TIMEOUT_REASON,transport:\"websocket\"}),run:signal=>runOpenAiResponsesStreamCompaction({model:requestModel,auth:{apiKey:auth.apiKey,extraBody:auth.extraBody},firstKeptEntryId:event.preparation.firstKeptEntryId,now:dependencies.now??Date.now,request:request2,signal,streamRunner:resolveRemoteStreamRunner(ctx,dependencies),systemPrompt:ctx.getSystemPrompt(),headers:websocketHeaders,providerRequest,origin})});if(result3)return emit?.({version:1,action:\"remote_completed\",route:\"builtin.compaction.openai_remote\",requestId:event.requestId,modelId:requestModel.id,responseId:result3.details.responseId,retainedInputItemCount:result3.details.retainedInputItemCount,transport:\"websocket\"}),result3;emit?.({version:1,action:\"remote_fallback\",route:\"builtin.compaction.openai_remote\",requestId:event.requestId,modelId:requestModel.id,reason:\"websocket-compaction-no-result\",transport:\"websocket\"})}catch(error2){if(event.signal.aborted)throw error2;emit?.({version:1,action:\"remote_fallback\",route:\"builtin.compaction.openai_remote\",requestId:event.requestId,modelId:requestModel.id,reason:error2 instanceof Error?error2.message:String(error2),transport:\"websocket\"})}}let transformedPayload=providerRequest?await providerRequest.transformPayload(request2.body):request2.body;if(!isOpenAiCompactBody(transformedPayload)){emit?.({version:1,action:\"remote_fallback\",route:\"builtin.compaction.openai_remote\",requestId:event.requestId,modelId:requestModel.id,reason:INVALID_COMPACT_REQUEST_PAYLOAD_REASON,transport:\"compact-endpoint\"});return}let transformedRequest={...request2,body:transformedPayload};return runWithRemoteTimeout({signal:event.signal,timeoutMs:remoteTimeoutMs,onTimeout:()=>emit?.({version:1,action:\"remote_fallback\",route:\"builtin.compaction.openai_remote\",requestId:event.requestId,modelId:requestModel.id,reason:REMOTE_COMPACTION_TIMEOUT_REASON,transport:\"compact-endpoint\"}),run:signal=>runOpenAiCompactEndpointCompaction({fetchImpl:dependencies.fetch??fetch,headers:requestHeaders,model:requestModel,request:transformedRequest,requestId:event.requestId,signal,firstKeptEntryId:event.preparation.firstKeptEntryId,now:dependencies.now??Date.now,emit,origin})})}function latestRemoteCompaction(entries){for(let index=entries.length-1;index>=0;index--){let entry=entries[index];if(entry?.type",
                    "after": "n runOpenAiRemoteCompaction(ctx,event,emit,dependencies={}){return restoredRunOpenAiRemoteCompaction(ctx,event,emit,dependencies)}function latestRemoteCompaction(entries){for(let index=entries.length-1;index>=0;index--){let entry=entries[index];if(entry?.type"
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
                    "before": "t,snapshot,signal,onProgress){if(signal?.aborted)return;let auth=await context.modelRegistry?.getApiKeyAndHeaders(snapshot.model);if(signal?.aborted)return;if(!auth?.ok||!(auth.apiKey||hasCredentialHeaders(auth.headers))){let detail=auth&&!auth.ok?auth.error:`no credentials resolv",
                    "after": "t,snapshot,signal,onProgress){if(signal?.aborted)return;let restoredRuntime=context.modelRegistry?.modelRuntime,auth=restoredRuntime?{ok:true}:await context.modelRegistry?.getApiKeyAndHeaders(snapshot.model);if(signal?.aborted)return;if(!restoredRuntime&&(!auth?.ok||!(auth.apiKey||hasCredentialHeaders(auth.headers)))){let detail=auth&&!auth.ok?auth.error:`no credentials resolv"
                },
                {
                    "before": ")}s left)`}}capturePendingMetadata(event.requestId,ctx);let model=ctx.model;if(!model)return;let remoteCompaction;try{remoteCompaction=await runOpenAiRemoteCompaction(ctx,event,data=>pi.events.emit(SENPI_COMPACTION_EVENT,data),remoteCompactionDependencies)}catch(error2){if(!event.signal.aborted)throw error2;getLogg",
                    "after": ")}s left)`}}capturePendingMetadata(event.requestId,ctx);let override=ctx.getCompactionSettings?.().model,slash=override?.indexOf(\"/\")??-1,model=slash>0?ctx.modelRegistry?.modelRuntime?.getModel(override.slice(0,slash),override.slice(slash+1))??ctx.model:ctx.model;if(!model)return;let remoteCompaction;try{remoteCompaction=model===ctx.model?await runOpenAiRemoteCompaction(ctx,event,data=>pi.events.emit(SENPI_COMPACTION_EVENT,data),remoteCompactionDependencies):undefined}catch(error2){if(!event.signal.aborted)throw error2;getLogg"
                },
                {
                    "before": "remoteCompaction};let inheritedWarmFailure;if(claimedWarmJob){let unlinkAbort=linkAbortSignal(event.signal,claimedWarmJo",
                    "after": "remoteCompaction};let inheritedWarmFailure;if(claimedWarmJob&&claimedWarmJob.snapshot.model.provider===model.provider&&claimedWarmJob.snapshot.model.id===model.id){let unlinkAbort=linkAbortSignal(event.signal,claimedWarmJo"
                },
                {
                    "before": "out(timer)}}var WIDGET_KEY2=\"btw\";function btwExtension(pi){let active;function dismiss(ctx,options){let current=active;current&&(active=void 0,options.abort&&current.controller.abort(),current.unsubscribeEscape?.(),current.panel&&ctx.ui.setWidget(WIDGET_KEY2,void 0))}pi.on(\"session_before_switch\",(_event,ctx)=>{dismiss(ctx,{abort:!0})}),pi.on(\"session_before_fork\",(_event,ctx)=>{dismiss(ctx,{abort:!0})}),pi.on(\"session_shutdown\",(_event,ctx)=>{dismiss(ctx,{abort:!0})}),pi.on(\"input\",(_event,ctx)=>{active?.settled&&dismiss(ctx,{abort:!1})}),pi.registerCommand(\"btw\",{description:\"Ask a side question in parallel without touching the main session\",argumentHint:\"<question>\",handler:async(args,ctx)=>{let question=args.trim();if(!question){if(active){dismiss(ctx,{abort:!0});return}ctx.ui.notify(\"Usage: /btw <question>\",\"warning\");return}let model=ctx.model;if(!model){ctx.ui.notify(\"No active model available for /btw.\",\"error\");return}let snapshot=buildSessionContext(ctx.sessionManager.getEntries(),ctx.sessionManager.getLeafId()),history=convertToLlm(snapshot.messages),systemPrompt=ctx.getSystemPrompt(),thinkingLevel=pi.getThinkingLevel(),sessionId=ctx.sessionManager.getSessionId();dismiss(ctx,{abort:!0});let controller=new AbortController,entry={controller,panel:void 0,unsubscribeEscape:void 0,settled:!1};active=entry,ctx.mode===\"tui\"&&ctx.hasUI&&(ctx.ui.setWidget(WIDGET_KEY2,(tui,theme2)=>{let panel=new BtwPanel(question,tui,theme2);return entry.panel=panel,panel.component}),entry.unsubscribeEscape=ctx.ui.onTerminalInput(data=>{active!==entry||isKeyRelease(data)||!matchesKey(data,\"escape\")||dismiss(ctx,{abort:!0})}));let auth=await ctx.modelRegistry.getApiKeyAndHeaders(model);if(!auth.ok){if(active!==entry)return;dismiss(ctx,{abort:!1}),ctx.ui.notify(`/btw: ${auth.error}`,\"error\");return}try{let context=buildSideQueryContext({systemPrompt,history,question,promptContextWindow:getSideQueryPromptContextWindow(model)}),{replyText}=await runSideQuery({model,auth:{apiKey:auth.apiKey,headers:auth.headers,extraBody:auth.extraBody},sessionId,thinkingLevel:thinkingLevel===\"off\"?void 0:thinkingLevel,streamFn:(streamModel,streamContext,options)=>ctx.modelRegistry.modelRuntime.streamSimple(streamModel,streamContext,options)},context,{signal:controller.signal,onTextDelta:delta=>{active===entry&&entry.panel?.appendText(delta)}});if(active!==entry)return;entry.settled=!0,entry.panel?entry.panel.markDone():ctx.ui.notify(replyText,\"info\")}catch(error2){if(active!==entry)return;entry.settled=!0;let message=error2 instanceof Error?error2.message:String(error2);if(controller.signal.aborted){entry.panel?.markAborted();return}entry.panel?entry.panel.markError(message):ctx.ui.notify(`/btw failed: ${message}`,\"error\")}}})}var GOAL_CACHE_WARMUP_ENTRY_TYPE=\"goal-cache-warmup\",GOAL_MONITO",
                    "after": "out(timer)}}var WIDGET_KEY2=\"btw\";function btwExtension(pi){return restoredBtwExtension(pi)}var GOAL_CACHE_WARMUP_ENTRY_TYPE=\"goal-cache-warmup\",GOAL_MONITO"
                },
                {
                    "before": "c function runLookAt(args,signal,ctx,store,dependencies={}){throwIfAborted(signal);let inputs=await loadLookAtInputs(ctx,inputPaths(args),inputData(args)),resolved=resolveVisionModel(loadLookAtChain(ctx,store),ctx.modelRegistry.getAvailable());if(!resolved)throw new Error(\"No image-capable model is available. Configure a vision-capable provider and try look_at again.\");let auth=await ctx.modelRegistry.getApiKeyAndHeaders(resolved.model);if(!auth.ok)throw new Error(`look_at cannot use ${resolved.model.provider}/${resolved.model.id}: ${auth.error}. Configure credentials with /login ${resolved.model.provider} and try again.`);throwIfAborted(signal);let request2=createRequestSignal(signal);try{let userMessage2={role:\"user\",content:[...inputs.map(toImageBlock),{type:\"text\",text:buildLookAtUserMessage(args.goal,inputs.map(input=>input.label))}],timestamp:Date.now()},streamRunner=dependencies.streamRunner??((model,context,options)=>ctx.modelRegistry.modelRuntime.streamSimple(model,context,options)),reasoning=toStreamReasoning(resolved.thinkingLevel),response=await streamRunner(resolved.model,{systemPrompt:LOOK_AT_SYSTEM_PROMPT,messages:[userMessage2]},{...reasoning===void 0?{}:{reasoning},maxTokens:4096,signal:request2.signal}).result();return{model:`${resolved.model.provider}/${resolved.model.id}`,sources:inputs.map(input=>input.label),mimeTypes:inputs.map(input=>input.mimeType),text:responseText(response,request2.signal)}}catch(error2){throw request2.signal.aborted?new Error(\"look_at analysis was aborted.\"):error2}finally{request2.dispose()}}function inputPaths(args){return args.file_paths??(args.file_p",
                    "after": "c function runLookAt(args,signal,ctx,store,dependencies={}){return restoredRunLookAt(args,signal,ctx,store,dependencies)}function inputPaths(args){return args.file_paths??(args.file_p"
                },
                {
                    "before": "${event.lastError})`):event.type===\"retry_fallback_reverted\"&&console.error(`Model fallback reverted: ${event.from} -> ${event.to}`),mode===\"json\"&&writeRawStdout(`${JSON.stringify(toJsonEvent",
                    "after": "${event.lastError})`):event.type===\"retry_fallback_reverted\"?console.error(`Model fallback reverted: ${event.from} -> ${event.to}`):event.type===\"account_failover\"?(()=>{const notice=formatAccountSwitchNotice(event);console.error(notice.why?`${notice.title} — ${notice.why}`:notice.title)})():event.type===\"internal_model_fallback\"&&console.error(`Model fallback (${event.source}): ${event.from} -> ${event.to} (${event.reason})`),mode===\"json\"&&writeRawStdout(`${JSON.stringify(toJsonEvent"
                },
                {
                    "before": ">{this._emit({type:\"settings_source_selected\",...source})}),(config.resourceLoader.getExtensions().runtime.flagValues.get",
                    "after": ">{this._emit({type:\"settings_source_selected\",...source})}),this._unsubscribeAccountSwitch=subscribeAccountSwitch(event=>{if(event.sessionId===this.sessionId)this._emit(event)}),(config.resourceLoader.getExtensions().runtime.flagValues.get"
                },
                {
                    "before": "(model.provider))}async _getSummarizationRequestAuth(model){if(this.agent.streamFunction===streamSimple)return this._getRequiredRequestAuth(model);try{let storedResult=await this._modelRuntime.getAuth(model),a",
                    "after": "(model.provider))}async _getSummarizationRequestAuth(model){try{let storedResult=await this._modelRuntime.getAuth(model),a"
                },
                {
                    "before": "ppended(entry.id)}_emit(event){this._logSessionEvent(event);for(let l of this._eventListeners)l(event)}async _emitSessionCompactFailed(event){this._extensi",
                    "after": "ppended(entry.id)}_emit(event){this._logSessionEvent(event);if(event.type===\"account_failover\"){emitAccountSwitch(event,this._eventListeners);return;}for(const listener of this._eventListeners)listener(event)}async _emitSessionCompactFailed(event){this._extensi"
                },
                {
                    "before": ".(),this._unsubscribeSettingsSource=void 0,this._unsubscribeWakeSources?.(),this._unsubscribeWakeSources=void 0,this._ev",
                    "after": ".(),this._unsubscribeSettingsSource=void 0,this._unsubscribeAccountSwitch?.(),this._unsubscribeAccountSwitch=void 0,this._unsubscribeWakeSources?.(),this._unsubscribeWakeSources=void 0,this._ev"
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
                    "before": "ders,customInstructions,signal,extraBody,this.thinkingLevel,this.agent.streamFunction,env,this.agent.transformContext,this.settingsManager.getRetr",
                    "after": "ders,customInstructions,signal,extraBody,this.thinkingLevel,(model,context,options)=>this._streamInternalModel(model,context,options,\"compaction\"),env,this.agent.transformContext,this.settingsManager.getRetr"
                },
                {
                    "before": "BeforeExecution();try{await this._modelRuntime.getAuth(this.model)}catch{return this._ownsCompactionController(autoCompactionController,\"auto\")?endBeforeExecution():!1}if(!this._ownsCompactionController(autoCompactionController",
                    "after": "BeforeExecution();try{await this._modelRuntime.getAuth(this._resolveCompactionModel(model))}catch{if(!this._ownsCompactionController(autoCompactionController,\"auto\"))return false;}if(!this._ownsCompactionController(autoCompactionController"
                },
                {
                    "before": "pactionController(autoCompactionController,\"auto\"))return!1;if(this._emit({type:\"compaction_start\",reason,requestId}),!(await this._executeCompaction({controller:autoCompactionCo",
                    "after": "pactionController(autoCompactionController,\"auto\"))return!1;this._emit({type:\"compaction_start\",reason,requestId});if(this._autoCompactionAbortController!==autoCompactionController)return false;if(autoCompactionController.signal.aborted){if(reason===\"overflow\")this._overflowRecoveryAttempted=false;this._emit({type:\"compaction_end\",reason,result:undefined,aborted:true,willRetry:false,requestId});return false;}if(!(await this._executeCompaction({controller:autoCompactionCo"
                },
                {
                    "before": ",reserveTokens:branchSummarySettings.reserveTokens,streamFn:this.agent.streamFunction,retry:this.settingsManager.getRetrySettings(),callbacks:this.",
                    "after": ",reserveTokens:branchSummarySettings.reserveTokens,streamFn:(model,context,options)=>this._streamInternalModel(model,context,options,\"branch summary\"),retry:this.settingsManager.getRetrySettings(),callbacks:this."
                },
                {
                    "before": "in configured \\u2014 set one with /fallback.\"});break;case\"auto_retry_start\":{isNetworkProviderError(event.errorMessage)&&this.get",
                    "after": "in configured \\u2014 set one with /fallback.\"});break;case\"account_failover\":{const notice=formatAccountSwitchNotice(event);this.showNoticeBox({title:notice.title,tone:\"warning\",why:notice.why});break}case\"internal_model_fallback\":this.showNoticeBox({title:`\\u21c6 Model fallback \\u00b7 ${event.source} \\u00b7 ${event.from} \\u2192 ${event.to}`,tone:\"warning\",why:`Internal ${event.source} request switched models (${event.reason}); the active session model is unchanged.`});break;case\"auto_retry_start\":{isNetworkProviderError(event.errorMessage)&&this.get"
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
                }
            ],
            "superseded": [
                {
                    "afterSha256": "1323a67640cb34a517384b4fba9e6382e6fb740d71abf00413d9ec48e19d2fda",
                    "edits": [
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
                        }
                    ]
                }
            ]
        },
        {
            "path": "dist/bundle/chunks/session-worker.js",
            "beforeSha256": "1ede101c4cf8d8a97ee06cbbf6a0440ad53abc055a899272969c8340e6ebfbc8",
            "afterSha256": "1c7ad994b6c55526fc4d3da7074d0272b0a10a990ae4de2eda9a8079c7af3382",
            "edits": [
                {
                    "before": "ion\") { __piWorkerThreads.markAsUncloneable = () => {}; } }\nvar __create=Object.create;var __defProp=Object.defineProper",
                    "after": "ion\") { __piWorkerThreads.markAsUncloneable = () => {}; } }\nimport { emitAccountSwitch, subscribeAccountSwitch, formatAccountSwitchNotice } from \"../../core/credential-pool/account-notices.js\";\nimport { streamInternalModel } from \"../../core/internal-model-request.js\";\nimport restoredBtwExtension from \"../../core/extensions/builtin/btw/index.js\";\nimport { runLookAt as restoredRunLookAt } from \"../../core/extensions/builtin/look-at/runner.js\";\nimport { runOpenAiRemoteCompaction as restoredRunOpenAiRemoteCompaction } from \"../../core/extensions/builtin/compaction/openai-remote.js\";\nimport { listSlots as restoredListCredentialSlots } from \"@earendil-works/pi-ai/auth/pool/slots\";\nimport { extractChatGptSubscriptionAccountId as restoredExtractChatGptSubscriptionAccountId } from \"@earendil-works/pi-ai\";\n\nvar __create=Object.create;var __defProp=Object.defineProper"
                },
                {
                    "before": "oid 0}function mergeProvidedPool(current,existing,provided){let known=new Set(existing.map(slot=>slot.name)),added=provided.filter(slot=>!known.has(slot.name));return added.length===0?current:{...current,accounts:[...existing,...added]}}function appendLoginSlot(current,flat,onAllocate",
                    "after": "oid 0}function mergeProvidedPool(current,existing,provided){const providedByName=new Map(provided.map(slot=>[slot.name,slot])),merged=existing.map(slot=>{const candidate=providedByName.get(slot.name);return candidate&&candidate.expires!==void 0&&(slot.expires===void 0||candidate.expires>slot.expires)?candidate:slot}),known=new Set(existing.map(slot=>slot.name)),added=provided.filter(slot=>!known.has(slot.name)),refreshed=merged.some((slot,index)=>slot!==existing[index]);return added.length===0&&!refreshed?current:{...current,accounts:[...merged,...added]}}function appendLoginSlot(current,flat,onAllocate"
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
                    "before": "provider,env3).length+Object.keys(policySlots??{}).length>1}async credentialRotationSources(model,options){let env3=name2=>options?.env?.[name2]??process.env[name2],credential=await this.credentials.read(model.provider,{signal:options?.signal}),policy=this.config.getProvider(model.provider)?.credentials;if(!mightHoldCredentialPool(model.provider,credential,env3,policy?.slots))return;let pool=await this.loadCredentialPool(),sources={providerId:model.provider,credential,env:env3,repository:pool.repository,policy};return(await pool.rotation.listRotationSlots(sources,{acquireLeases:!1})).length>1?sources:void 0}stream(model,context,options){return lazyStream(model,async",
                    "after": "provider,env3).length+Object.keys(policySlots??{}).length>1}\nasync refreshRotationSlot(sources, slot) {\n        if (slot.lane !== \"stored\")\n            return;\n        sources.credential = await this.credentials.read(sources.providerId, { signal: sources.signal });\n        const current = restoredListCredentialSlots(sources.credential).find((entry) => entry.name === slot.name);\n        if (current)\n            slot.storedRevision = await sources.repository.storedCredentialRevision(sources.providerId, slot.name, {\n                key: current.key, access: current.access, refresh: current.refresh,\n            });\n    }\nasync prepareRotationRequest(model, options, slot, sources) {\n        const prepared = await this.prepareRequest(model, options,\n            slot.lane === \"env\" ? { apiKey: slot.envKey } : { slotName: slot.name });\n        await this.refreshRotationSlot(sources, slot);\n        return prepared;\n    }\nasync requestWithCredentialRotation(model, options, runAttempt) {\n        const sources = this.couldRotateCredentials(model, options)\n            ? await this.credentialRotationSources(model, options) : undefined;\n        if (!sources)\n            return runAttempt(await this.prepareRequest(model, options));\n        const { rotation } = await this.loadCredentialPool();\n        return rotation.requestWithCredentialRotation({\n            sources,\n            affinityKey: options?.affinityKey ?? options?.affinitySessionId ?? options?.sessionId,\n            runAttempt: async (slot) => runAttempt(await this.prepareRotationRequest(model, options, slot, sources)),\n        });\n    }async credentialRotationSources(model, options) {\n        const env = (name) => options?.env?.[name] ?? process.env[name];\n        const credential = await this.credentials.read(model.provider, {\n            signal: options?.signal,\n        });\n        const policy = this.config.getProvider(model.provider)?.credentials;\n        if (!mightHoldCredentialPool(model.provider, credential, env, policy?.slots))\n            return undefined;\n        const pool = await this.loadCredentialPool();\n        const sources = {\n            providerId: model.provider,\n            modelId: model.id,\n            signal: options?.signal,\n            sessionId: options?.affinitySessionId ?? options?.sessionId,\n            source: options?.purpose ??\n                (process.env.DREAM_TARGET_PATH ? \"memory dream\" :\n                    process.env.SENPI_MEMORY_FACTS === \"1\" ? \"memory facts\" :\n                        process.env.SENPI_MEMORY_REFLECTION === \"1\" ? \"memory reflection\" : undefined),\n            selectionState: this.credentialSelectionState,\n            getCodexUsage: async (slot) => {\n                if (slot.lane === \"env\")\n                    return pool.quota.fetchCodexUsage(slot.envKey, options?.signal);\n                const auth = await this.getAuth(model, { slotName: slot.name, signal: options?.signal, env: options?.env });\n                await this.refreshRotationSlot(sources, slot);\n                return pool.quota.fetchCodexUsage(auth?.auth?.apiKey, options?.signal);\n            },\n            credential,\n            env,\n            repository: pool.repository,\n            policy,\n        };\n        const slots = await pool.rotation.listRotationSlots(sources, { acquireLeases: false });\n        return slots.length > 1 ? sources : undefined;\n    }stream(model,context,options){return lazyStream(model,async"
                },
                {
                    "before": "ffinityKey!==void 0?{affinityKey:streamOptions.affinityKey}:streamOptions?.sessionId!==void 0?{affinityKey:streamOptions.sessionId}:{},runAttempt:async slot=>{let prepared3=await this.prepareRequest(model,streamOptions,slot.lane===\"env\"?{...slot.envKey===void 0?{}:{apiKey:slot.envKey}}:{slotName:slot.name}),attempt2=await this.providerSemaphores.bracket(prepared3.m",
                    "after": "ffinityKey!==void 0?{affinityKey:streamOptions.affinityKey}:(streamOptions?.affinitySessionId??streamOptions?.sessionId)!==void 0?{affinityKey:streamOptions.affinitySessionId??streamOptions.sessionId}:{},runAttempt:async slot=>{let prepared3=await this.prepareRotationRequest(model,streamOptions,slot,sources),attempt2=await this.providerSemaphores.bracket(prepared3.m"
                },
                {
                    "before": "();return rotation.streamWithCredentialRotation({sources,...streamOptions?.sessionId===void 0?{}:{affinityKey:streamOptions.sessionId},runAttempt:async slot=>{let prepared3=await this.prepareRequest(model,streamOptions,slot.lane===\"env\"?{apiKey:slot.envKey}:{slotName:slot.name});return wrapStreamWithModelRecovery(await this.providerSema",
                    "after": "();return rotation.streamWithCredentialRotation({sources,...(streamOptions?.affinitySessionId??streamOptions?.sessionId)===void 0?{}:{affinityKey:streamOptions.affinitySessionId??streamOptions.sessionId},runAttempt:async slot=>{let prepared3=await this.prepareRotationRequest(model,streamOptions,slot,sources);return wrapStreamWithModelRecovery(await this.providerSema"
                },
                {
                    "before": "{this._emit({type:\"settings_source_selected\",...source2})}),(config3.resourceLoader.getExtensions().runtime.flagValues.ge",
                    "after": "{this._emit({type:\"settings_source_selected\",...source2})}),this._unsubscribeAccountSwitch=subscribeAccountSwitch(event=>{if(event.sessionId===this.sessionId)this._emit(event)}),(config3.resourceLoader.getExtensions().runtime.flagValues.ge"
                },
                {
                    "before": "(model.provider))}async _getSummarizationRequestAuth(model){if(this.agent.streamFunction===streamSimple10)return this._getRequiredRequestAuth(model);try{let storedResult=await this._modelRuntime.getAuth(model),a",
                    "after": "(model.provider))}async _getSummarizationRequestAuth(model){try{let storedResult=await this._modelRuntime.getAuth(model),a"
                },
                {
                    "before": "pended(entry2.id)}_emit(event){this._logSessionEvent(event);for(let l6 of this._eventListeners)l6(event)}async _emitSessionCompactFailed(event){this._extensi",
                    "after": "pended(entry2.id)}_emit(event){this._logSessionEvent(event);if(event.type===\"account_failover\"){emitAccountSwitch(event,this._eventListeners);return;}for(const listener of this._eventListeners)listener(event)}async _emitSessionCompactFailed(event){this._extensi"
                },
                {
                    "before": ".(),this._unsubscribeSettingsSource=void 0,this._unsubscribeWakeSources?.(),this._unsubscribeWakeSources=void 0,this._ev",
                    "after": ".(),this._unsubscribeSettingsSource=void 0,this._unsubscribeAccountSwitch?.(),this._unsubscribeAccountSwitch=void 0,this._unsubscribeWakeSources?.(),this._unsubscribeWakeSources=void 0,this._ev"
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
                    "before": "ders,customInstructions,signal,extraBody,this.thinkingLevel,this.agent.streamFunction,env3,this.agent.transformContext,this.settingsManager.getRet",
                    "after": "ders,customInstructions,signal,extraBody,this.thinkingLevel,(model,context,options)=>this._streamInternalModel(model,context,options,\"compaction\"),env3,this.agent.transformContext,this.settingsManager.getRet"
                },
                {
                    "before": "BeforeExecution();try{await this._modelRuntime.getAuth(this.model)}catch{return this._ownsCompactionController(autoCompactionController,\"auto\")?endBeforeExecution():!1}if(!this._ownsCompactionController(autoCompactionController",
                    "after": "BeforeExecution();try{await this._modelRuntime.getAuth(this._resolveCompactionModel(model))}catch{if(!this._ownsCompactionController(autoCompactionController,\"auto\"))return false;}if(!this._ownsCompactionController(autoCompactionController"
                },
                {
                    "before": "pactionController(autoCompactionController,\"auto\"))return!1;if(this._emit({type:\"compaction_start\",reason,requestId}),!(await this._executeCompaction({controller:autoCompactionCo",
                    "after": "pactionController(autoCompactionController,\"auto\"))return!1;this._emit({type:\"compaction_start\",reason,requestId});if(this._autoCompactionAbortController!==autoCompactionController)return false;if(autoCompactionController.signal.aborted){if(reason===\"overflow\")this._overflowRecoveryAttempted=false;this._emit({type:\"compaction_end\",reason,result:undefined,aborted:true,willRetry:false,requestId});return false;}if(!(await this._executeCompaction({controller:autoCompactionCo"
                },
                {
                    "before": ",reserveTokens:branchSummarySettings.reserveTokens,streamFn:this.agent.streamFunction,retry:this.settingsManager.getRetrySettings(),callbacks:this.",
                    "after": ",reserveTokens:branchSummarySettings.reserveTokens,streamFn:(model,context,options)=>this._streamInternalModel(model,context,options,\"branch summary\"),retry:this.settingsManager.getRetrySettings(),callbacks:this."
                },
                {
                    "before": "ons)}async function runOpenAiRemoteCompaction(ctx,event,emit5,dependencies={}){let model=ctx.model;if(!isOpenAiRemoteCompactionModel(model)||event.reason===\"branch\"){emit5?.({version:1,action:\"remote_fallback\",route:\"builtin.compaction.openai_remote\",requestId:event.requestId,modelId:model?.id,reason:event.reason===\"branch\"?\"branch-compaction\":\"not-openai-responses\"});return}let auth2=await ctx.modelRegistry.getApiKeyAndHeaders(model);if(!auth2.ok){emit5?.({version:1,action:\"remote_fallback\",route:\"builtin.compaction.openai_remote\",requestId:event.requestId,modelId:model.id,reason:auth2.error});return}let requestModel=auth2.upstreamModelId||auth2.baseUrl?{...model,...auth2.upstreamModelId?{id:auth2.upstreamModelId}:{},...auth2.baseUrl?{baseUrl:auth2.baseUrl}:{}}:model,serviceTier=ctx.serviceTier??auth2.serviceTier,providerRequest=await ctx.prepareProviderRequest?.(buildSessionContext(event.branchEntries).messages),request2=createOpenAiRemoteCompactionRequest({model:requestModel,systemPrompt:ctx.getSystemPrompt(),branchEntries:event.branchEntries,messages:providerRequest?.messages,tokensBefore:event.preparation.tokensBefore,promptCacheKey:ctx.sessionManager.getSessionId(),serviceTier});if(!request2){emit5?.({version:1,action:\"remote_fallback\",route:\"builtin.compaction.openai_remote\",requestId:event.requestId,modelId:model.id,reason:\"empty-compaction-input\"});return}let remoteTimeoutMs=dependencies.remoteTimeoutMs??OPENAI_REMOTE_COMPACTION_TIMEOUT_MS,transformedHeaders=providerRequest?await providerRequest.transformHeaders(auth2.headers??{}):auth2.headers,requestHeaders=createOpenAiRemoteCompactionHeaders(requestModel,{...auth2,headers:transformedHeaders},request2.body.prompt_cache_key);if(!requestHeaders){emit5?.({version:1,action:\"remote_fallback\",route:\"builtin.compaction.openai_remote\",requestId:event.requestId,modelId:model.id,reason:\"missing-openai-auth\"});return}let origin=openAiRemoteCompactionOrigin(requestModel,requestHeaders);if(!origin){emit5?.({version:1,action:\"remote_fallback\",route:\"builtin.compaction.openai_remote\",requestId:event.requestId,modelId:requestModel.id,reason:MISSING_REMOTE_REPLAY_ORIGIN_REASON});return}if(requestModel.api===\"openai-responses\"){let responsesModel=requestModel;if(supportsOpenAiResponsesRemoteCompactionV2(responsesModel)){let responseHeaders=withRemoteCompactionV2Header(Object.fromEntries(requestHeaders.entries())),responseOrigin=openAiRemoteCompactionOrigin(responsesModel,responseHeaders);if(!responseOrigin)return;let result3=await attemptOpenAiResponsesV2Compaction({auth:{apiKey:auth2.apiKey,extraBody:auth2.extraBody},emit:emit5,event,headers:responseHeaders,model:responsesModel,origin:responseOrigin,providerRequest,request:request2,requestId:event.requestId,sessionId:ctx.sessionManager.getSessionId(),stream:resolveRemoteStreamRunner(ctx,dependencies),systemPrompt:ctx.getSystemPrompt(),timeoutMs:remoteTimeoutMs});if(result3)return result3}}if(supportsOpenAiResponsesWebSocket(requestModel)){let websocketHeaders=Object.fromEntries(requestHeaders.entries());emit5?.({version:1,action:\"remote_started\",route:\"builtin.compaction.openai_remote\",requestId:event.requestId,modelId:requestModel.id,inputItemCount:request2.inputItemCount,transport:\"websocket\"});try{let result3=await runWithRemoteTimeout({signal:event.signal,timeoutMs:remoteTimeoutMs,onTimeout:()=>emit5?.({version:1,action:\"remote_fallback\",route:\"builtin.compaction.openai_remote\",requestId:event.requestId,modelId:requestModel.id,reason:REMOTE_COMPACTION_TIMEOUT_REASON,transport:\"websocket\"}),run:signal=>runOpenAiResponsesStreamCompaction({model:requestModel,auth:{apiKey:auth2.apiKey,extraBody:auth2.extraBody},firstKeptEntryId:event.preparation.firstKeptEntryId,now:dependencies.now??Date.now,request:request2,signal,streamRunner:resolveRemoteStreamRunner(ctx,dependencies),systemPrompt:ctx.getSystemPrompt(),headers:websocketHeaders,providerRequest,origin})});if(result3)return emit5?.({version:1,action:\"remote_completed\",route:\"builtin.compaction.openai_remote\",requestId:event.requestId,modelId:requestModel.id,responseId:result3.details.responseId,retainedInputItemCount:result3.details.retainedInputItemCount,transport:\"websocket\"}),result3;emit5?.({version:1,action:\"remote_fallback\",route:\"builtin.compaction.openai_remote\",requestId:event.requestId,modelId:requestModel.id,reason:\"websocket-compaction-no-result\",transport:\"websocket\"})}catch(error65){if(event.signal.aborted)throw error65;emit5?.({version:1,action:\"remote_fallback\",route:\"builtin.compaction.openai_remote\",requestId:event.requestId,modelId:requestModel.id,reason:error65 instanceof Error?error65.message:String(error65),transport:\"websocket\"})}}let transformedPayload=providerRequest?await providerRequest.transformPayload(request2.body):request2.body;if(!isOpenAiCompactBody(transformedPayload)){emit5?.({version:1,action:\"remote_fallback\",route:\"builtin.compaction.openai_remote\",requestId:event.requestId,modelId:requestModel.id,reason:INVALID_COMPACT_REQUEST_PAYLOAD_REASON,transport:\"compact-endpoint\"});return}let transformedRequest={...request2,body:transformedPayload};return runWithRemoteTimeout({signal:event.signal,timeoutMs:remoteTimeoutMs,onTimeout:()=>emit5?.({version:1,action:\"remote_fallback\",route:\"builtin.compaction.openai_remote\",requestId:event.requestId,modelId:requestModel.id,reason:REMOTE_COMPACTION_TIMEOUT_REASON,transport:\"compact-endpoint\"}),run:signal=>runOpenAiCompactEndpointCompaction({fetchImpl:dependencies.fetch??fetch,headers:requestHeaders,model:requestModel,request:transformedRequest,requestId:event.requestId,signal,firstKeptEntryId:event.preparation.firstKeptEntryId,now:dependencies.now??Date.now,emit:emit5,origin})})}function latestRemoteCompaction(entries2){for(let index3=entries2.length-1;index3>=0;index3--){let entry2=entries2[index3];if(entry2",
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
                    "before": ",snapshot2,signal,onProgress){if(signal?.aborted)return;let auth2=await context.modelRegistry?.getApiKeyAndHeaders(snapshot2.model);if(signal?.aborted)return;if(!auth2?.ok||!(auth2.apiKey||hasCredentialHeaders(auth2.headers))){let detail=auth2&&!auth2.ok?auth2.error:`no credentials res",
                    "after": ",snapshot2,signal,onProgress){if(signal?.aborted)return;let restoredRuntime=context.modelRegistry?.modelRuntime,auth2=restoredRuntime?{ok:true}:await context.modelRegistry?.getApiKeyAndHeaders(snapshot2.model);if(signal?.aborted)return;if(!restoredRuntime&&(!auth2?.ok||!(auth2.apiKey||hasCredentialHeaders(auth2.headers)))){let detail=auth2&&!auth2.ok?auth2.error:`no credentials res"
                },
                {
                    "before": ")}s left)`}}capturePendingMetadata(event.requestId,ctx);let model=ctx.model;if(!model)return;let remoteCompaction;try{remoteCompaction=await runOpenAiRemoteCompaction(ctx,event,data=>pi.events.emit(SENPI_COMPACTION_EVENT,data),remoteCompactionDependencies)}catch(error65){if(!event.signal.aborted)throw error65;getLo",
                    "after": ")}s left)`}}capturePendingMetadata(event.requestId,ctx);let override=ctx.getCompactionSettings?.().model,slash=override?.indexOf(\"/\")??-1,model=slash>0?ctx.modelRegistry?.modelRuntime?.getModel(override.slice(0,slash),override.slice(slash+1))??ctx.model:ctx.model;if(!model)return;let remoteCompaction;try{remoteCompaction=model===ctx.model?await runOpenAiRemoteCompaction(ctx,event,data=>pi.events.emit(SENPI_COMPACTION_EVENT,data),remoteCompactionDependencies):undefined}catch(error65){if(!event.signal.aborted)throw error65;getLo"
                },
                {
                    "before": "remoteCompaction};let inheritedWarmFailure;if(claimedWarmJob){let unlinkAbort=linkAbortSignal(event.signal,claimedWarmJo",
                    "after": "remoteCompaction};let inheritedWarmFailure;if(claimedWarmJob&&claimedWarmJob.snapshot.model.provider===model.provider&&claimedWarmJob.snapshot.model.id===model.id){let unlinkAbort=linkAbortSignal(event.signal,claimedWarmJo"
                },
                {
                    "before": "T_ESTABLISHMENT_TIMEOUT_MS=3e4}});function btwExtension(pi){let active;function dismiss(ctx,options){let current=active;current&&(active=void 0,options.abort&&current.controller.abort(),current.unsubscribeEscape?.(),current.panel&&ctx.ui.setWidget(WIDGET_KEY2,void 0))}pi.on(\"session_before_switch\",(_event,ctx)=>{dismiss(ctx,{abort:!0})}),pi.on(\"session_before_fork\",(_event,ctx)=>{dismiss(ctx,{abort:!0})}),pi.on(\"session_shutdown\",(_event,ctx)=>{dismiss(ctx,{abort:!0})}),pi.on(\"input\",(_event,ctx)=>{active?.settled&&dismiss(ctx,{abort:!1})}),pi.registerCommand(\"btw\",{description:\"Ask a side question in parallel without touching the main session\",argumentHint:\"<question>\",handler:async(args2,ctx)=>{let question=args2.trim();if(!question){if(active){dismiss(ctx,{abort:!0});return}ctx.ui.notify(\"Usage: /btw <question>\",\"warning\");return}let model=ctx.model;if(!model){ctx.ui.notify(\"No active model available for /btw.\",\"error\");return}let snapshot2=buildSessionContext(ctx.sessionManager.getEntries(),ctx.sessionManager.getLeafId()),history=convertToLlm(snapshot2.messages),systemPrompt=ctx.getSystemPrompt(),thinkingLevel=pi.getThinkingLevel(),sessionId=ctx.sessionManager.getSessionId();dismiss(ctx,{abort:!0});let controller=new AbortController,entry2={controller,panel:void 0,unsubscribeEscape:void 0,settled:!1};active=entry2,ctx.mode===\"tui\"&&ctx.hasUI&&(ctx.ui.setWidget(WIDGET_KEY2,(tui,theme2)=>{let panel=new BtwPanel(question,tui,theme2);return entry2.panel=panel,panel.component}),entry2.unsubscribeEscape=ctx.ui.onTerminalInput(data=>{active!==entry2||isKeyRelease(data)||!matchesKey(data,\"escape\")||dismiss(ctx,{abort:!0})}));let auth2=await ctx.modelRegistry.getApiKeyAndHeaders(model);if(!auth2.ok){if(active!==entry2)return;dismiss(ctx,{abort:!1}),ctx.ui.notify(`/btw: ${auth2.error}`,\"error\");return}try{let context=buildSideQueryContext({systemPrompt,history,question,promptContextWindow:getSideQueryPromptContextWindow(model)}),{replyText}=await runSideQuery({model,auth:{apiKey:auth2.apiKey,headers:auth2.headers,extraBody:auth2.extraBody},sessionId,thinkingLevel:thinkingLevel===\"off\"?void 0:thinkingLevel,streamFn:(streamModel,streamContext,options)=>ctx.modelRegistry.modelRuntime.streamSimple(streamModel,streamContext,options)},context,{signal:controller.signal,onTextDelta:delta=>{active===entry2&&entry2.panel?.appendText(delta)}});if(active!==entry2)return;entry2.settled=!0,entry2.panel?entry2.panel.markDone():ctx.ui.notify(replyText,\"info\")}catch(error65){if(active!==entry2)return;entry2.settled=!0;let message=error65 instanceof Error?error65.message:String(error65);if(controller.signal.aborted){entry2.panel?.markAborted();return}entry2.panel?entry2.panel.markError(message):ctx.ui.notify(`/btw failed: ${message}`,\"error\")}}})}var WIDGET_KEY2,init_btw=__esm({\"packages/coding-agent/dist/core",
                    "after": "T_ESTABLISHMENT_TIMEOUT_MS=3e4}});function btwExtension(pi){return restoredBtwExtension(pi)}var WIDGET_KEY2,init_btw=__esm({\"packages/coding-agent/dist/core"
                },
                {
                    "before": "lain\",\".webp\":\"image/webp\"}}});async function runLookAt(args2,signal,ctx,store,dependencies={}){throwIfAborted(signal);let inputs=await loadLookAtInputs(ctx,inputPaths(args2),inputData(args2)),resolved=resolveVisionModel(loadLookAtChain(ctx,store),ctx.modelRegistry.getAvailable());if(!resolved)throw new Error(\"No image-capable model is available. Configure a vision-capable provider and try look_at again.\");let auth2=await ctx.modelRegistry.getApiKeyAndHeaders(resolved.model);if(!auth2.ok)throw new Error(`look_at cannot use ${resolved.model.provider}/${resolved.model.id}: ${auth2.error}. Configure credentials with /login ${resolved.model.provider} and try again.`);throwIfAborted(signal);let request2=createRequestSignal(signal);try{let userMessage2={role:\"user\",content:[...inputs.map(toImageBlock),{type:\"text\",text:buildLookAtUserMessage(args2.goal,inputs.map(input2=>input2.label))}],timestamp:Date.now()},streamRunner=dependencies.streamRunner??((model,context,options)=>ctx.modelRegistry.modelRuntime.streamSimple(model,context,options)),reasoning=toStreamReasoning(resolved.thinkingLevel),response=await streamRunner(resolved.model,{systemPrompt:LOOK_AT_SYSTEM_PROMPT,messages:[userMessage2]},{...reasoning===void 0?{}:{reasoning},maxTokens:4096,signal:request2.signal}).result();return{model:`${resolved.model.provider}/${resolved.model.id}`,sources:inputs.map(input2=>input2.label),mimeTypes:inputs.map(input2=>input2.mimeType),text:responseText(response,request2.signal)}}catch(error65){throw request2.signal.aborted?new Error(\"look_at analysis was aborted.\"):error65}finally{request2.dispose()}}function inputPaths(args2){return args2.file_paths??(args2.fil",
                    "after": "lain\",\".webp\":\"image/webp\"}}});async function runLookAt(args,signal,ctx,store,dependencies={}){return restoredRunLookAt(args,signal,ctx,store,dependencies)}function inputPaths(args2){return args2.file_paths??(args2.fil"
                },
                {
                    "before": "in configured \\u2014 set one with /fallback.\"});break;case\"auto_retry_start\":{isNetworkProviderError(event.errorMessage)&&this.get",
                    "after": "in configured \\u2014 set one with /fallback.\"});break;case\"account_failover\":{const notice=formatAccountSwitchNotice(event);this.showNoticeBox({title:notice.title,tone:\"warning\",why:notice.why});break}case\"internal_model_fallback\":this.showNoticeBox({title:`\\u21c6 Model fallback \\u00b7 ${event.source} \\u00b7 ${event.from} \\u2192 ${event.to}`,tone:\"warning\",why:`Internal ${event.source} request switched models (${event.reason}); the active session model is unchanged.`});break;case\"auto_retry_start\":{isNetworkProviderError(event.errorMessage)&&this.get"
                },
                {
                    "before": "${event.lastError})`):event.type===\"retry_fallback_reverted\"&&console.error(`Model fallback reverted: ${event.from} -> ${event.to}`),mode===\"json\"&&writeRawStdout(`${JSON.stringify(toJsonEvent",
                    "after": "${event.lastError})`):event.type===\"retry_fallback_reverted\"?console.error(`Model fallback reverted: ${event.from} -> ${event.to}`):event.type===\"account_failover\"?(()=>{const notice=formatAccountSwitchNotice(event);console.error(notice.why?`${notice.title} — ${notice.why}`:notice.title)})():event.type===\"internal_model_fallback\"&&console.error(`Model fallback (${event.source}): ${event.from} -> ${event.to} (${event.reason})`),mode===\"json\"&&writeRawStdout(`${JSON.stringify(toJsonEvent"
                },
                {
                    "before": "function anthropicSubscriptionExtension(pi){registerAnthropicSubscriptionExtension(pi)}",
                    "after": "import claudeAuditBuiltin from \"../../core/extensions/builtin/anthropic-subscription/index.js\";function anthropicSubscriptionExtension(pi){claudeAuditBuiltin(pi)}"
                },
                {
                    "before": "function mergeProvidedPool(current,existing,provided){const providedByName=new Map(provided.map(slot=>[slot.name,slot])),merged=existing.map(slot=>{const candidate=providedByName.get(slot.name);return candidate&&candidate.expires!==void 0&&(slot.expires===void 0||candidate.expires>slot.expires)?candidate:slot}),known=new Set(existing.map(slot=>slot.name)),added=provided.filter(slot=>!known.has(slot.name)),refreshed=merged.some((slot,index)=>slot!==existing[index]);return added.length===0&&!refreshed?current:{...current,accounts:[...merged,...added]}}",
                    "after": "function mergeProvidedPool(current,existing,provided){const providedByName=new Map(provided.map(slot=>[slot.name,slot])),merged=existing.map(slot=>{const candidate=providedByName.get(slot.name);return candidate&&(candidate[Symbol.for(\"senpi.oauth.loginSlot\")]===true||(candidate.expires!==void 0&&(slot.expires===void 0||candidate.expires>slot.expires)))?candidate:slot}),known=new Set(existing.map(slot=>slot.name)),added=provided.filter(slot=>!known.has(slot.name)),refreshed=merged.some((slot,index)=>slot!==existing[index]);return added.length===0&&!refreshed?current:{...current,accounts:[...merged,...added]}}"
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
                }
            ],
            "superseded": [
                {
                    "afterSha256": "69d56e33687f447d53194deeb2eb39f832225e3bce62d633e2324a149754a0fc",
                    "edits": [
                        {
                            "before": "function anthropicSubscriptionExtension(pi){registerAnthropicSubscriptionExtension(pi)}",
                            "after": "import claudeAuditBuiltin from \"../../core/extensions/builtin/anthropic-subscription/index.js\";function anthropicSubscriptionExtension(pi){claudeAuditBuiltin(pi)}"
                        },
                        {
                            "before": "function mergeProvidedPool(current,existing,provided){const providedByName=new Map(provided.map(slot=>[slot.name,slot])),merged=existing.map(slot=>{const candidate=providedByName.get(slot.name);return candidate&&candidate.expires!==void 0&&(slot.expires===void 0||candidate.expires>slot.expires)?candidate:slot}),known=new Set(existing.map(slot=>slot.name)),added=provided.filter(slot=>!known.has(slot.name)),refreshed=merged.some((slot,index)=>slot!==existing[index]);return added.length===0&&!refreshed?current:{...current,accounts:[...merged,...added]}}",
                            "after": "function mergeProvidedPool(current,existing,provided){const providedByName=new Map(provided.map(slot=>[slot.name,slot])),merged=existing.map(slot=>{const candidate=providedByName.get(slot.name);return candidate&&(candidate[Symbol.for(\"senpi.oauth.loginSlot\")]===true||(candidate.expires!==void 0&&(slot.expires===void 0||candidate.expires>slot.expires)))?candidate:slot}),known=new Set(existing.map(slot=>slot.name)),added=provided.filter(slot=>!known.has(slot.name)),refreshed=merged.some((slot,index)=>slot!==existing[index]);return added.length===0&&!refreshed?current:{...current,accounts:[...merged,...added]}}"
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
                        }
                    ]
                }
            ]
        },
        {
            "path": "dist/bundle/chunks/chunk-HZAKOVHN.js",
            "beforeSha256": "fbba438a71a0d7c54670135fda0bb301d9eb23d6f3a80190a998b2f2a8001c71",
            "afterSha256": "fd011a1e4003927e12086809f4ba2725528ba3008cfe82294fbe85f58affe1c3",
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
            ],
            "superseded": [
                {
                    "afterSha256": "b3303c0903e30975de599d4874c5338cc3e55a5945ccace6193ea4c7dd6cae09",
                    "edits": [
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
                }
            ]
        },
        {
            "path": "dist/bundle/chunks/rotation-stream-NATO6IMN.js",
            "beforeSha256": "ade59ca4fbda2f5e27ba2f6665a514056e6d4802e056de0e4bd4874386521ae1",
            "afterSha256": "ac077ccf6c9e9cb5c991ab01cc4b5667b3b44703c87acfa5f41257910d977139",
            "edits": [
                {
                    "before": "(block,current,now(),revision,sources.policy))},now})}export{listRotationSlots,sha256SlotHasher,streamWithCredentialRotation};\n",
                    "after": "(block,current,now(),revision,sources.policy))},now})}export { listRotationSlots, sha256SlotHasher, streamWithCredentialRotation } from \"../../core/credential-pool/rotation-stream.js\";\n"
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
            ],
            "superseded": [
                {
                    "afterSha256": "9bd5e983c13d04fa4d1525e825ba31cb87c17b811f87450cf20ba1d496600090",
                    "edits": [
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
                }
            ]
        },
        {
            "path": "node_modules/@earendil-works/pi-ai/dist/auth/pool/slots.js",
            "beforeSha256": "4214094303e8485716becc115af801e7eaab8ddad6b740ef46028e8618acb824",
            "afterSha256": "aa5de87852c7b1bc36802ebefcfb2557e741966b34814d41c2136bfb11b2c6fc",
            "edits": [
                {
                    "before": "\n * during that window must not be rewound to the snapshot. Only names that do\n * not exist yet are appended.\n */\nfunction mergeProvidedPool(current, existing, provided) {\n    const known = new Set(existing.map((slot) => slot.name));\n    const added = provided.filter((slot) => !known.has(slot.name));\n    return added.length === 0 ? current : { ...current, accounts: [...existing, ...added] };\n}\n/**\n * Appends an unnamed flat credential t",
                    "after": "\n * during that window must not be rewound to the snapshot. A same-name login\n * with a strictly newer expiry replaces the stored slot; other names append.\n */\nfunction mergeProvidedPool(current, existing, provided) {\n    const providedByName = new Map(provided.map((slot) => [slot.name, slot]));\n    const merged = existing.map((slot) => {\n        const candidate = providedByName.get(slot.name);\n        return candidate && candidate.expires !== undefined &&\n            (slot.expires === undefined || candidate.expires > slot.expires) ? candidate : slot;\n    });\n    const known = new Set(existing.map((slot) => slot.name));\n    const added = provided.filter((slot) => !known.has(slot.name));\n    const refreshed = merged.some((slot, index) => slot !== existing[index]);\n    return added.length === 0 && !refreshed ? current : { ...current, accounts: [...merged, ...added] };\n}\n/**\n * Appends an unnamed flat credential t"
                },
                {
                    "before": " ...rotated, accounts };\n}\n//# sourceMappingURL=slots.js.map",
                    "after": " ...rotated, accounts };\n}\n//# sourceMappingURL=slots.js.map\n"
                },
                {
                    "before": "function mergeProvidedPool(current, existing, provided) {\n    const providedByName = new Map(provided.map((slot) => [slot.name, slot]));\n    const merged = existing.map((slot) => {\n        const candidate = providedByName.get(slot.name);\n        return candidate && candidate.expires !== undefined &&\n            (slot.expires === undefined || candidate.expires > slot.expires) ? candidate : slot;\n    });\n    const known = new Set(existing.map((slot) => slot.name));\n    const added = provided.filter((slot) => !known.has(slot.name));\n    const refreshed = merged.some((slot, index) => slot !== existing[index]);\n    return added.length === 0 && !refreshed ? current : { ...current, accounts: [...merged, ...added] };\n}",
                    "after": "function mergeProvidedPool(current, existing, provided) {\n    const providedByName = new Map(provided.map((slot) => [slot.name, slot]));\n    const merged = existing.map((slot) => {\n        const candidate = providedByName.get(slot.name);\n        return candidate && (candidate[Symbol.for(\"senpi.oauth.loginSlot\")] === true ||\n            (candidate.expires !== undefined &&\n                (slot.expires === undefined || candidate.expires > slot.expires))) ? candidate : slot;\n    });\n    const known = new Set(existing.map((slot) => slot.name));\n    const added = provided.filter((slot) => !known.has(slot.name));\n    const refreshed = merged.some((slot, index) => slot !== existing[index]);\n    return added.length === 0 && !refreshed ? current : { ...current, accounts: [...merged, ...added] };\n}"
                }
            ],
            "superseded": [
                {
                    "afterSha256": "e7b5c803afdc49104a970a3e63bea1d76be73f260bd5631e9798617bfd9d8110",
                    "edits": [
                        {
                            "before": "function mergeProvidedPool(current, existing, provided) {\n    const providedByName = new Map(provided.map((slot) => [slot.name, slot]));\n    const merged = existing.map((slot) => {\n        const candidate = providedByName.get(slot.name);\n        return candidate && candidate.expires !== undefined &&\n            (slot.expires === undefined || candidate.expires > slot.expires) ? candidate : slot;\n    });\n    const known = new Set(existing.map((slot) => slot.name));\n    const added = provided.filter((slot) => !known.has(slot.name));\n    const refreshed = merged.some((slot, index) => slot !== existing[index]);\n    return added.length === 0 && !refreshed ? current : { ...current, accounts: [...merged, ...added] };\n}",
                            "after": "function mergeProvidedPool(current, existing, provided) {\n    const providedByName = new Map(provided.map((slot) => [slot.name, slot]));\n    const merged = existing.map((slot) => {\n        const candidate = providedByName.get(slot.name);\n        return candidate && (candidate[Symbol.for(\"senpi.oauth.loginSlot\")] === true ||\n            (candidate.expires !== undefined &&\n                (slot.expires === undefined || candidate.expires > slot.expires))) ? candidate : slot;\n    });\n    const known = new Set(existing.map((slot) => slot.name));\n    const added = provided.filter((slot) => !known.has(slot.name));\n    const refreshed = merged.some((slot, index) => slot !== existing[index]);\n    return added.length === 0 && !refreshed ? current : { ...current, accounts: [...merged, ...added] };\n}"
                        }
                    ]
                }
            ]
        },
        {
            "path": "dist/bundle/chunks/chunk-WL5EQYNL.js",
            "beforeSha256": "0ee9683effef7da401d6bbab0024e15e44c7b068e72a8c33ef72ac7021e91692",
            "afterSha256": "f4c99ff899cee105dd6e8d41ba7d00f6c8e85dd73402edda2cab48382ea6a914",
            "edits": [
                {
                    "before": "oid 0}function mergeProvidedPool(current,existing,provided){let known=new Set(existing.map(slot=>slot.name)),added=provided.filter(slot=>!known.has(slot.name));return added.length===0?current:{...current,accounts:[...existing,...added]}}function appendLoginSlot(current,flat,onAllocate",
                    "after": "oid 0}function mergeProvidedPool(current,existing,provided){const providedByName=new Map(provided.map(slot=>[slot.name,slot])),merged=existing.map(slot=>{const candidate=providedByName.get(slot.name);return candidate&&candidate.expires!==void 0&&(slot.expires===void 0||candidate.expires>slot.expires)?candidate:slot}),known=new Set(existing.map(slot=>slot.name)),added=provided.filter(slot=>!known.has(slot.name)),refreshed=merged.some((slot,index)=>slot!==existing[index]);return added.length===0&&!refreshed?current:{...current,accounts:[...merged,...added]}}function appendLoginSlot(current,flat,onAllocate"
                },
                {
                    "before": "function mergeProvidedPool(current,existing,provided){const providedByName=new Map(provided.map(slot=>[slot.name,slot])),merged=existing.map(slot=>{const candidate=providedByName.get(slot.name);return candidate&&candidate.expires!==void 0&&(slot.expires===void 0||candidate.expires>slot.expires)?candidate:slot}),known=new Set(existing.map(slot=>slot.name)),added=provided.filter(slot=>!known.has(slot.name)),refreshed=merged.some((slot,index)=>slot!==existing[index]);return added.length===0&&!refreshed?current:{...current,accounts:[...merged,...added]}}",
                    "after": "function mergeProvidedPool(current,existing,provided){const providedByName=new Map(provided.map(slot=>[slot.name,slot])),merged=existing.map(slot=>{const candidate=providedByName.get(slot.name);return candidate&&(candidate[Symbol.for(\"senpi.oauth.loginSlot\")]===true||(candidate.expires!==void 0&&(slot.expires===void 0||candidate.expires>slot.expires)))?candidate:slot}),known=new Set(existing.map(slot=>slot.name)),added=provided.filter(slot=>!known.has(slot.name)),refreshed=merged.some((slot,index)=>slot!==existing[index]);return added.length===0&&!refreshed?current:{...current,accounts:[...merged,...added]}}"
                }
            ],
            "superseded": [
                {
                    "afterSha256": "a5761f588736d9d18579da00b7448d08b7e9bf29b0f1a9a4973842ae89d08de3",
                    "edits": [
                        {
                            "before": "function mergeProvidedPool(current,existing,provided){const providedByName=new Map(provided.map(slot=>[slot.name,slot])),merged=existing.map(slot=>{const candidate=providedByName.get(slot.name);return candidate&&candidate.expires!==void 0&&(slot.expires===void 0||candidate.expires>slot.expires)?candidate:slot}),known=new Set(existing.map(slot=>slot.name)),added=provided.filter(slot=>!known.has(slot.name)),refreshed=merged.some((slot,index)=>slot!==existing[index]);return added.length===0&&!refreshed?current:{...current,accounts:[...merged,...added]}}",
                            "after": "function mergeProvidedPool(current,existing,provided){const providedByName=new Map(provided.map(slot=>[slot.name,slot])),merged=existing.map(slot=>{const candidate=providedByName.get(slot.name);return candidate&&(candidate[Symbol.for(\"senpi.oauth.loginSlot\")]===true||(candidate.expires!==void 0&&(slot.expires===void 0||candidate.expires>slot.expires)))?candidate:slot}),known=new Set(existing.map(slot=>slot.name)),added=provided.filter(slot=>!known.has(slot.name)),refreshed=merged.some((slot,index)=>slot!==existing[index]);return added.length===0&&!refreshed?current:{...current,accounts:[...merged,...added]}}"
                        }
                    ]
                }
            ]
        },
        {
            "path": "dist/core/extensions/builtin/anthropic-subscription/accounts.js",
            "beforeSha256": "0738c9a9b220aa18859d79ef54bc9ab11958651abdaffbefb3a67281a1195eeb",
            "afterSha256": "ae08e26eccfb6a60cbf96ee54dd084017fe08ad95ffc24e891c21cf48a299a33",
            "edits": [
                {
                    "before": "        source: slot.source,\n    };",
                    "after": "        source: slot.source,\n        [Symbol.for(\"senpi.oauth.loginSlot\")]: true,\n    };"
                }
            ]
        },
        {
            "path": "dist/core/extensions/builtin/anthropic-subscription/affinity.js",
            "beforeSha256": "e4dfcab7fc2257d96ba1fd204a5af44d827b8984aa2cb92c448a9548e22f418c",
            "afterSha256": "f03f7fb029fefd73978ceba687614fb214e319360e637edf2d69d9e0b9e69295",
            "edits": [
                {
                    "before": "    const pinned = options.pinnedAccount === undefined\n        ? undefined\n        : accounts.find((account) => account.name === options.pinnedAccount);\n    if (pinned && !isBlocked(pinned, now))\n        return pinned;\n    return rendezvousOrder(getAffinityKey(options), accounts).find((account) => !isBlocked(account, now));",
                    "after": "    for (const name of [options.cliPinnedAccount, options.stickyAccount, options.pinnedAccount]) {\n        const pinned = name === undefined ? undefined : accounts.find((account) => account.name === name);\n        if (pinned && !isBlocked(pinned, now))\n            return pinned;\n    }\n    const priority = options.accountPriority ?? [];\n    const listed = priority\n        .map((name) => accounts.find((account) => account.name === name))\n        .find((account) => account !== undefined && !isBlocked(account, now));\n    if (listed)\n        return listed;\n    const unlisted = accounts.filter((account) => !priority.includes(account.name));\n    return rendezvousOrder(getAffinityKey(options), unlisted).find((account) => !isBlocked(account, now));"
                }
            ]
        },
        {
            "path": "dist/core/extensions/builtin/anthropic-subscription/failover.js",
            "beforeSha256": "3aa55acda6b10d2c892aaa79236affb6230aa86d1359e8fe67ab5ce4489db48e",
            "afterSha256": "8a3f684695c8b1f1f26c3369842d3d579036162ebf743a767a6ef5f12d85a696",
            "edits": [
                {
                    "before": "        const accounts = (credential.accounts ?? []).map((existing) => existing.name === account.name\n            ? { ...existing, blockedUntil: account.blockedUntil, blockReason: account.blockReason }",
                    "after": "        const accounts = (credential.accounts ?? []).map((existing) => existing.name === account.name &&\n            existing.access === account.access && existing.refresh === account.refresh\n            ? { ...existing, blockedUntil: account.blockedUntil, blockReason: account.blockReason }"
                },
                {
                    "before": "    let lastError;\n    for (let attempt = 0; attempt < accounts.length; attempt++) {\n        const account = options.selectFn(accounts);",
                    "after": "    let lastError;\n    const attempted = new Set();\n    for (let attempt = 0; attempt < accounts.length; attempt++) {\n        options.signal?.throwIfAborted();\n        const account = options.selectFn(accounts.filter((candidate) => !attempted.has(candidate.name)));\n        attempted.add(account.name);"
                },
                {
                    "before": "            return;\n        }\n        catch (error) {",
                    "after": "            await options.onSuccess?.(account);\n            return;\n        }\n        catch (error) {"
                },
                {
                    "before": "        catch (error) {\n            const classification = options.classify(error);\n            const classified = new ClassifiedSdkError(classification, error, visibleDeltaEmitted);\n            lastError = classified;\n            if (!classification.retryable)\n                throw classified;",
                    "after": "        catch (error) {\n            options.signal?.throwIfAborted();\n            const classification = options.classify(error);\n            const accountScoped = classification.kind !== \"other\" && classification.kind !== \"overloaded\";\n            const suppressTurnRetry = visibleDeltaEmitted || (classification.retryable && !accountScoped);\n            const classified = new ClassifiedSdkError(classification, error, suppressTurnRetry);\n            lastError = classified;\n            if (!classification.retryable || !accountScoped)\n                throw classified;"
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
            ],
            "superseded": [
                {
                    "afterSha256": "bfd789d36577fc5ea9ae81c1ea6caba14ee6ae063470712aa5714680e317d82f",
                    "edits": [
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
                    "afterSha256": "87840e13cbf4736a6ccaa5ec12b21eea1a3ab66e4632b06bcb12726b287f2968",
                    "edits": [
                        {
                            "before": "([A-Za-z_+\\/-]+)",
                            "after": "([A-Za-z0-9_+\\/-]+)"
                        }
                    ]
                }
            ]
        },
        {
            "path": "dist/core/extensions/builtin/anthropic-subscription/auth-lane.js",
            "beforeSha256": "fc1bfdded190082111616d33c1436ae4b4d7216f9b9ab88329a34bac6808308f",
            "afterSha256": "5f6c96fcc6f73538b331e2910e2d4950713cca454929da64813cc730a75ae58f",
            "edits": [
                {
                    "before": "    return { accounts, environment, lane, pinnedAccount: settings.pinnedAccount ?? stored?.pinned, store };",
                    "after": "    return {\n        accounts,\n        environment,\n        lane,\n        store,\n        pinnedAccount: settings.pinnedAccount ?? stored?.pinned,\n        automaticPin: settings.pinnedAccount === undefined && stored?.autoPin !== undefined && stored.autoPin === stored.pinned,\n        sessionAccounts: stored?.sessionAccounts !== null && typeof stored?.sessionAccounts === \"object\" && !Array.isArray(stored.sessionAccounts)\n            ? stored.sessionAccounts\n            : {},\n        accountPriority: Array.isArray(stored?.accountPriority) ? stored.accountPriority : undefined,\n    };"
                },
                {
                    "before": "        catch (error) {\n            const detail = error instanceof Error ? error.message : String(error);",
                    "after": "        catch (error) {\n            signal.throwIfAborted();\n            const detail = error instanceof Error ? error.message : String(error);"
                },
                {
                    "before": "    return { ...childEnvironment, CLAUDE_CONFIG_DIR: directory };",
                    "after": "    return { ...childEnvironment, CLAUDE_CONFIG_DIR: directory, CLAUDE_CODE_OAUTH_TOKEN: access };"
                },
                {
                    "before": "    yield* runFailover({\n        accounts: pool.accounts,\n        selectFn: (accounts) => selectAccount(accounts, {\n            sessionId: input.sessionId,\n            pinnedAccount: input.pinnedAccount ?? pool.pinnedAccount,\n            now: activeBoundary.now(),\n        }),",
                    "after": "    const sticky = input.sessionId === undefined ? undefined : pool.sessionAccounts[input.sessionId];\n    const stickyAccount = pool.automaticPin && sticky && typeof sticky.name === \"string\" && typeof sticky.at === \"number\" &&\n        sticky.at >= activeBoundary.now() - 7 * 24 * 60 * 60_000 ? sticky.name : undefined;\n    yield* runFailover({\n        accounts: pool.accounts,\n        signal,\n        selectFn: (accounts) => selectAccount(accounts, {\n            sessionId: input.sessionId,\n            cliPinnedAccount: input.pinnedAccount,\n            stickyAccount,\n            pinnedAccount: pool.pinnedAccount,\n            accountPriority: pool.accountPriority,\n            now: activeBoundary.now(),\n        }),"
                },
                {
                    "before": "        classify: classifySdkError,\n        store: pool.store,",
                    "after": "        onSuccess: async (slot) => {\n            if (!pool.automaticPin || input.pinnedAccount !== undefined || input.sessionId === undefined)\n                return;\n            const at = activeBoundary.now();\n            const cutoff = at - 7 * 24 * 60 * 60_000;\n            await pool.store.modify(ANTHROPIC_SUBSCRIPTION_PROVIDER_ID, async (current) => {\n                if (current?.type !== \"oauth\")\n                    return current;\n                const retained = Object.entries(current.sessionAccounts ?? {})\n                    .filter(([sessionId, entry]) => sessionId !== input.sessionId && entry && typeof entry.name === \"string\" && typeof entry.at === \"number\" && entry.at >= cutoff)\n                    .sort((left, right) => right[1].at - left[1].at)\n                    .slice(0, 199);\n                return { ...current, sessionAccounts: Object.fromEntries([[input.sessionId, { name: slot.name, at }], ...retained]) };\n            });\n        },\n        classify: classifySdkError,\n        store: pool.store,"
                },
                {
                    "before": "import { selectAccount } from \"./affinity.js\";\n",
                    "after": "import { selectAccount } from \"./affinity.js\";\nimport { resolvePromptCacheTtlSeconds } from \"@earendil-works/pi-ai\";\nimport { CLAUDE_SDK_OAUTH_API_ID } from \"./api-id.js\";\n"
                },
                {
                    "before": "        sticky.at >= activeBoundary.now() - 7 * 24 * 60 * 60_000 ? sticky.name : undefined;\n",
                    "after": "        sticky.at > activeBoundary.now() - claudeCacheWarmMs() ? sticky.name : undefined;\n"
                },
                {
                    "before": "export async function* queryWithAuthLane(input) {\n",
                    "after": "/** The Claude SDK owns this lane's prompt cache; past its lifetime a session has nothing warm to keep. */\nfunction claudeCacheWarmMs() {\n    const ttlSeconds = resolvePromptCacheTtlSeconds({ api: CLAUDE_SDK_OAUTH_API_ID });\n    return ttlSeconds === undefined ? 7 * 24 * 60 * 60_000 : ttlSeconds * 1000;\n}\nexport async function* queryWithAuthLane(input) {\n"
                }
            ],
            "superseded": [
                {
                    "afterSha256": "53a95fe652bc4e4bb7e003fc44a81d02471140de8300fd378ab49f45658f3335",
                    "edits": [
                        {
                            "before": "import { selectAccount } from \"./affinity.js\";\n",
                            "after": "import { selectAccount } from \"./affinity.js\";\nimport { resolvePromptCacheTtlSeconds } from \"@earendil-works/pi-ai\";\nimport { CLAUDE_SDK_OAUTH_API_ID } from \"./api-id.js\";\n"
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
            "beforeSha256": "b799f456698fd4fae85af2f563ec63af56af6181cd995bbbf1590f8cb45d558e",
            "afterSha256": "951cda420899ae134e963a2fe93f597093d242a3d5f230a52ed752a8f76361c9",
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
            "beforeSha256": "4bfaa2f475806b8da758c9326b29fc2ca43483db9fb6687863120775eea004cb",
            "afterSha256": "1f731fe8f4ee4c9c9d9d61526c707da80fc5d78d624b49ad51c1f73b74e67848",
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
            "beforeSha256": "a6320f01e325b735d3384303c030df4ccde30fefac82d953ec977fc7e0446033",
            "afterSha256": "ce0f7c1ef938d3c3522a0360d01c6cb6388f165293ce17d75d3b635b5bfeddb4",
            "edits": [
                {
                    "before": "    getRetryFallbackSettings() {",
                    "after": "    getRetryPolicySnapshot() {\n        const fallback = this.getRetryFallbackSettings();\n        return {\n            ...structuredClone(this.settings.retry ?? {}),\n            ...this.getRetrySettings(),\n            ...this.getHintPolicySettings(),\n            modelFallback: fallback.modelFallback,\n            fallbackRevertPolicy: fallback.revertPolicy,\n            abortServerSideFallback: this.getAbortServerSideFallback(),\n            pauseOnServerError: fallback.recoveryPolicy?.pauseOnServerError ?? true,\n        };\n    }\n    getRetryFallbackSettings() {"
                }
            ]
        },
        {
            "path": "dist/core/prompt-cache-prefix-request.js",
            "beforeSha256": "bb58ff2420e8e16e919227f2ac2f7f5865996857d34c3f46cca0cee18d8d87bc",
            "afterSha256": "905a6468e428b3701ef2c99a59113b48f531403dd5ee5734f65025755e65bd95",
            "edits": [
                {
                    "before": "sources.modelRuntime.prepareSimpleRequest(model, options)",
                    "after": "sources.modelRuntime.prepareSimpleRequest(model, { ...options, signal })"
                }
            ]
        },
        {
            "path": "dist/bundle/chunks/chunk-WM5FVFAP.js",
            "beforeSha256": "f74a48eec99c8f0b531a2117ddca0e26e656c74742dd47b49a73d188257cf160",
            "afterSha256": "aa4139fde5a885929728a26154033e72c9d23a6d98f77fbfd3c1e26d93370494",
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
            "beforeSha256": "9004d6c6075cfc545592f4b76e60c03854b62c64a5683346fbdafa38021f2d80",
            "afterSha256": "afb84b0bf3f49033ca8b588f8f636de74377ebd6fb16319ef2fac7ffe1c3d1e3",
            "edits": [
                {
                    "before": "function(e,t,n){let{SettingsManager:r}=Lw(),i={...void 0===n?.maxRetries?{}:{maxRetries:n.maxRetries},...void 0===n?.baseDelayMs?{}:{baseDelayMs:n.baseDelayMs}};return void 0===e||void 0===t||0===t.length?r.inMemory({retry:{modelFallback:!1,...i}}):r.inMemory({retry:{modelFallback:!0,...i,fallbackChains:{[e]:t.map(HR)}}})}(t.selectedModel,t.fallbackModels,t.retry)",
                    "after": "function(e,t,n,parentRetry){\nlet{SettingsManager:r}=Lw();\nconst retry={...parentRetry,...n,provider:{...parentRetry?.provider,...n?.provider}};\nconst candidates=t??[];\nconst chains=e===void 0?{}:{[e]:candidates.map(HR)};\nfor(let index=0;index<candidates.length;index++){\nconst candidate=candidates[index];\nchains[candidate.provider+\"/\"+candidate.model_id]=candidates.slice(index+1).map(HR);\n}\nreturn r.inMemory({retry:{...retry,modelFallback:retry.modelFallback!==false&&e!==void 0&&candidates.length>0,fallbackChains:chains}});\n}(t.selectedModel,t.fallbackModels,t.retry,t.modelRuntime?.getSessionRetrySettings(t.parentSessionId))"
                },
                {
                    "before": "if(this.workpools.ownsTask(e.taskId))return!1;if(\"error\"!==e.outcome.status",
                    "after": "if(this.workpools.ownsTask(e.taskId))return!1;if(e.outcome.failure?.message?.startsWith(\"senpi:no-turn-retry:\"))return!1;if(\"error\"!==e.outcome.status"
                }
            ]
        }
    ],
    "omoVersion": "5.0.0-0.beta.90"
};
