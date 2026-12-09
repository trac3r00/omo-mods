import type { ExtensionAPI } from "@code-yeongyu/senpi";
import type { Hub } from "../../hub/hub.ts";

const QUOTED_TEMPLATE = /^> (Ask: \[the user's original request\])/gm;

/** OmO's handoff template with its `> ` quote marker removed; any other text, quotes included, is left alone. */
export function plainHandoffTemplate(systemPrompt: string): string {
	return systemPrompt.replace(QUOTED_TEMPLATE, "$1");
}

/**
 * OmO's system prompt shows the handoff report (Ask / For you / Now / Next) as a markdown quote, so
 * models write their final report as one, and OmO's themes draw quotes in the same grey as
 * thinking: the answer reads as if it never came. Dropping the quote marker from the template is
 * enough for models to write the report as plain text; if OmO rewords the template, this is a no-op.
 */
export default function handoffModule(pi: ExtensionAPI, _hub: Hub): void {
	// Preview-safe: a pure system-prompt rewrite with no side effects, so OmO's preview sees the real prompt.
	pi.on("before_agent_start", async (event) => {
		const systemPrompt = plainHandoffTemplate(event.systemPrompt);
		return systemPrompt === event.systemPrompt ? undefined : { systemPrompt, systemPromptCache: "stable" };
	}, { previewSafe: true });
}
