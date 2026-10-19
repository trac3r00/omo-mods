import type { Api, AssistantMessage, AssistantMessageEventStream, Context, Model, ModelsSimpleStreamOptions } from "@earendil-works/pi-ai";
import type { UsageConfig } from "./types.ts";

export interface FallbackRuntime {
	streamSimple(model: Model<Api>, context: Context, options?: ModelsSimpleStreamOptions): AssistantMessageEventStream;
	getModel(provider: string, id: string): Model<Api> | undefined;
}

/** A transient 429 is not proof that the included subscription quota is spent. */
export function isSubscriptionQuotaExhausted(message: AssistantMessage): boolean {
	if (message.stopReason !== "error" || message.provider !== "anthropic-subscription") return false;
	if (message.content.length > 0 || message.usage.output > 0) return false;
	const text = message.errorMessage ?? "";
	if (/senpi:no-turn-retry:|\b(?:unauthorized|authentication|invalid.*token|context|timeout|overloaded|credits_required)\b/i.test(text)) return false;
	return /\b(?:usage limit reached|usage limit exceeded|quota exhausted|subscription quota exceeded|you(?:'|’)ve hit your limit|all (?:subscription )?accounts (?:are )?(?:exhausted|out of quota))\b/i.test(text);
}

type StreamRuntime = Pick<FallbackRuntime, "streamSimple" | "getModel">;
const installed = new WeakMap<StreamRuntime, { users: number; original: StreamRuntime["streamSimple"]; wrapped: StreamRuntime["streamSimple"] }>();
const announcements = new Set(["start", "text_start", "thinking_start", "toolcall_start"]);

/**
 * Wrap the runtime instance, not a provider or persisted recovery chain.
 * The original native stream retains ownership of subscription account rotation.
 */
export function installApiFallback(
	runtime: StreamRuntime,
	config: () => UsageConfig,
	onFallback: (modelId: string) => void,
	createStream: () => AssistantMessageEventStream,
	accountsPermitFallback: () => Promise<boolean> = async () => true,
): () => void {
	const existing = installed.get(runtime);
	if (existing) {
		existing.users++;
		return () => uninstall(runtime);
	}
	const original = runtime.streamSimple;
	const wrapped: StreamRuntime["streamSimple"] = (model, context, options) => {
		const policy = config();
		if (!policy.anthropicApiFallback || model.provider !== "anthropic-subscription" ||
			(policy.spendCap.dailyUsd === undefined && policy.spendCap.monthlyUsd === undefined)) {
			return original.call(runtime, model, context, options);
		}
		const target = runtime.getModel("anthropic-api", model.id);
		if (!target) return original.call(runtime, model, context, options);
		const output = createStream();
		let active = original.call(runtime, model, context, options);
		let committed = false;
		const pendingLocalWork = output.hasPendingLocalWork.bind(output);
		output.hasPendingLocalWork = () => pendingLocalWork() || active.hasPendingLocalWork();
		void (async () => {
			try {
				const pending: import("@earendil-works/pi-ai").AssistantMessageEvent[] = [];
				for await (const event of active) {
					if (event.type === "error" && !committed && !options?.signal?.aborted && isSubscriptionQuotaExhausted(event.error) && await accountsPermitFallback()) {
						// Resolve the API provider's own credentials; never reuse subscription auth.
						const { apiKey: _key, headers: _headers, env: _env, ...apiOptions } = options ?? {};
						onFallback(model.id);
						active = original.call(runtime, target, context, apiOptions);
						for await (const apiEvent of active) output.push(apiEvent);
						output.end(await active.result());
						return;
					}
					if (!committed && announcements.has(event.type)) {
						pending.push(event);
						continue;
					}
					for (const announcement of pending.splice(0)) output.push(announcement);
					committed = true;
					output.push(event);
				}
				for (const announcement of pending) output.push(announcement);
				output.end(await active.result());
			} catch (error) {
				output.fail(error);
			}
		})();
		return output;
	};
	installed.set(runtime, { users: 1, original, wrapped });
	runtime.streamSimple = wrapped;
	return () => uninstall(runtime);
}

function uninstall(runtime: StreamRuntime): void {
	const state = installed.get(runtime);
	if (!state || --state.users > 0) return;
	if (runtime.streamSimple === state.wrapped) runtime.streamSimple = state.original;
	installed.delete(runtime);
}
