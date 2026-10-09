export function buildAnthropicOptions(policy, options = {}) {
    return {
        ...options,
        timeoutMs: policy.timeoutMs,
        maxRetries: policy.maxRetries,
        maxRetryDelayMs: policy.maxRetryDelayMs,
        cacheRetention: policy.cacheRetention,
        extraBody: {
            ...options.extraBody,
            service_tier: policy.serviceTier,
        },
    };
}
export function createAnthropicStream(policy, nativeStream) {
    return (model, context, options) => nativeStream(model, context, buildAnthropicOptions(policy, options));
}
