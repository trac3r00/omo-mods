import type { AnthropicPolicy } from "./config.ts";
import type { NativeAnthropic } from "./native.ts";

export function buildAnthropicOptions(
	policy: AnthropicPolicy,
	options: Parameters<NativeAnthropic["streamSimple"]>[2] = {},
): Parameters<NativeAnthropic["streamSimple"]>[2] {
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

export function createAnthropicStream(
	policy: AnthropicPolicy,
	nativeStream: NativeAnthropic["streamSimple"],
): NativeAnthropic["streamSimple"] {
	return (model, context, options) =>
		nativeStream(model, context, buildAnthropicOptions(policy, options));
}
