import type { ExtensionAPI, ExtensionContext } from "@code-yeongyu/senpi";

type RawHandler = (event: unknown, ctx: ExtensionContext) => unknown;
type OnWithOptions = (event: "before_agent_start", handler: RawHandler, options: { previewSafe: boolean }) => void;

/**
 * Registers a `before_agent_start` handler that never changes the system prompt and does nothing in
 * a preview. Engines from 2026.9.24 skip their session-start prompt-cache prewarm while any handler
 * is not declared preview-safe; earlier engines ignore the extra argument and never send previews,
 * which is why the call is typed here rather than against one engine's declarations.
 */
export function onBeforeAgentStart(pi: ExtensionAPI, handler: (ctx: ExtensionContext) => Promise<void> | void): RawHandler {
	const registered: RawHandler = (event, ctx) => ((event as { preview?: boolean } | undefined)?.preview === true ? undefined : handler(ctx));
	(pi.on as unknown as OnWithOptions).call(pi, "before_agent_start", registered, { previewSafe: true });
	return registered;
}
