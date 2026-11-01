/**
 * Registers a `before_agent_start` handler that never changes the system prompt and does nothing in
 * a preview. Engines from 2026.9.24 skip their session-start prompt-cache prewarm while any handler
 * is not declared preview-safe; earlier engines ignore the extra argument and never send previews,
 * which is why the call is typed here rather than against one engine's declarations.
 */
export function onBeforeAgentStart(pi, handler) {
    const registered = (event, ctx) => (event?.preview === true ? undefined : handler(ctx));
    pi.on.call(pi, "before_agent_start", registered, { previewSafe: true });
    return registered;
}
