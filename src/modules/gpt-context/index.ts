import type { ExtensionAPI, ExtensionContext } from "@code-yeongyu/senpi";
import { applyGptContext, withGptContext } from "./runtime.ts";

function updateActiveContext(ctx: ExtensionContext): void {
	// The session owns this mutable model; compaction reads this same object.
	if (ctx.model) ctx.model.contextWindow = withGptContext(ctx.model).contextWindow;
}

export default function gptContextModule(pi: ExtensionAPI): void {
	pi.on("session_start", async (_event, ctx) => {
		await applyGptContext(ctx.modelRegistry);
		updateActiveContext(ctx);
	});
	pi.on("model_select", (_event, ctx) => updateActiveContext(ctx));
	// Preview-safe: re-sets the in-memory context window to the value session_start/model_select already set; no I/O.
	pi.on("before_agent_start", (_event, ctx) => updateActiveContext(ctx), { previewSafe: true });
}
