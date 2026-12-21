import type { ExtensionAPI } from "@code-yeongyu/senpi";
import type { Hub } from "../../hub/hub.ts";
import { staticPrompt, userTexts, type UserText } from "../../shared/prompt.ts";
import { resolveAgentDir } from "../../shared/paths.ts";
import { configuration, recall } from "../sync/context.ts";

const QUOTED_TEMPLATE = /^> (Ask: \[the user's original request\])/gm;

type HandoffOptions = UserText & { customPrompt?: string; forceSystemPrompt?: string };

/** OmO's handoff template with its `> ` quote marker removed; custom, forced and user-supplied text is left alone. */
export function plainHandoffTemplate(systemPrompt: string, options: HandoffOptions = {}): string {
	if (options.customPrompt !== undefined || options.forceSystemPrompt !== undefined || !systemPrompt.includes("> Ask:")) return systemPrompt;
	const spans = userTexts(options).flatMap((text) => {
		const found: [number, number][] = [];
		for (let at = systemPrompt.indexOf(text); at >= 0; at = systemPrompt.indexOf(text, at + text.length)) found.push([at, at + text.length]);
		return found;
	});
	return systemPrompt.replace(QUOTED_TEMPLATE, (quoted: string, template: string, at: number) =>
		spans.some(([start, end]) => at >= start && at < end) ? quoted : template);
}

/**
 * OmO's system prompt shows the handoff report (Ask / For you / Now / Next) as a markdown quote, so
 * models write their final report as one, and OmO's themes draw quotes in the same grey as
 * thinking: the answer reads as if it never came. Dropping the quote marker from the template is
 * enough for models to write the report as plain text; if OmO rewords the template, this is a no-op.
 */
export default function handoffModule(pi: ExtensionAPI, _hub: Hub): void {
	staticPrompt(pi, plainHandoffTemplate);
	if (configuration(resolveAgentDir())?.recall) {
		let last: { id: string; content: string } | undefined;
		pi.on("before_agent_start", (event, ctx) => {
			if (event.preview || event.trigger !== "prompt" || !ctx.isProjectTrusted?.()
				|| event.systemPromptOptions.customPrompt !== undefined || event.systemPromptOptions.forceSystemPrompt !== undefined) return;
			const content = recall(ctx.agentDir, ctx.cwd, event.prompt);
			if (!content) return;
			const id = ctx.sessionManager.getSessionId();
			if (last?.id === id && last.content === content) return;
			last = { id, content };
			return { message: { customType: "omo-mods.peer-history", content, display: false, placement: "before-prompt" } };
		}, { previewSafe: true });
	}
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
