import type { ExtensionAPI } from "@code-yeongyu/senpi";
import type { Hub } from "../../hub/hub.ts";
import { staticPrompt } from "../../shared/prompt.ts";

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
	staticPrompt(pi, plainHandoffTemplate);
	pi.registerCommand("workcheck", {
		description: "Show open work, pending questions, check receipts and tokens on this session branch",
		async handler(args, ctx) {
			if (args.trim()) return ctx.ui.notify("Usage: /workcheck", "info");
			try {
				const { workcheck } = await import("./workcheck.ts");
				ctx.ui.notify(await workcheck(ctx), "info");
			} catch {
				ctx.ui.notify("Workcheck unavailable: could not read the current session. Try /workcheck again.", "error");
			}
		},
	});
}
