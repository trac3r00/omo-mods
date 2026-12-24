import type { AgentBeforeSettleEvent, BoundaryResult, ExtensionAPI } from "@code-yeongyu/senpi";
import { visibleText } from "../tx/context.ts";

const UNCHECKED = /\bnot (?:been )?(?:fully |yet |directly |actually )?(?:checked|tested|verified|run|tried)\b|\b(?:haven['’]t|have not|hasn['’]t|has not|didn['’]t|did not) (?:been )?(?:\w+ )?(?:run|test(?:ed)?|check(?:ed)?|verif(?:y|ied)|tried|try|confirm(?:ed)?)\b|\b(?:could(?:n['’]t| not)|(?:was|were) (?:unable|not able) to|wasn['’]t able to|I (?:can['’]t|cannot)) (?:be )?(?:\w+ )?(?:run|test(?:ed)?|check(?:ed)?|verif(?:y|ied)|try|tried|confirm(?:ed)?)\b|(?:확인|테스트|검증|시험|실행)(?:은|는|을|를)?\s*(?:아직\s*)?(?:하지\s*(?:못했|않았)|못\s*했|안\s*했)/i;
const NOT_PROSE = /(```|~~~)[\s\S]*?\1|`[^`\n]*`|^\s*[|>].*$/gm;

const CLOSE_THEM = `Your report leaves something unchecked. Before the user reads it as final:
1. Pick the open items that the request or your own change depends on, and check those now with the smallest test that could prove you wrong. Leave the others as they are. Spending, sending, publishing, deleting, a limit the user set, or work that is still running is a reason not to check: name it.
2. For each reassurance and recommendation in the report, find the result that settled it. If there is none, check it or take it out.
3. Do not edit files, unless one of these checks fails on something the request requires or something your change broke. Then fix only that and say which check failed. Report anything else you find.
Then send the whole report again, corrected, without mentioning this review.`

export const leavesUnchecked = (report: string): boolean => UNCHECKED.test(report.replace(NOT_PROSE, ""));

export function registerOpenEnds(pi: ExtensionAPI): void {
	const asked = new Map<string, unknown>();
	pi.on("session_shutdown", (_, ctx) => { asked.delete(ctx.sessionManager.getSessionId()); });
	pi.on("agent_before_settle", (event: AgentBeforeSettleEvent, ctx): BoundaryResult | undefined => {
		if (event.outcome !== "completed" || event.continue || event.entries.length || event.context.pendingMessages.length || ctx.signal?.aborted) return;
		const messages = event.context.contextMessages;
		const report = messages.at(-1);
		if (report?.role !== "assistant" || (report.stopReason && report.stopReason !== "stop")) return;
		const from = messages.findLastIndex((message) => message.role === "user");
		const request = messages[from];
		const session = ctx.sessionManager.getSessionId();
		if (request?.role !== "user" || asked.get(session) === request.timestamp) return;
		if (!messages.slice(from).some((message) => message.role === "toolResult") || !leavesUnchecked(visibleText(report.content))) return;
		asked.set(session, request.timestamp);
		return { continue: true, entries: [{ type: "custom_message", customType: "omo-mods.open-ends", display: false, content: CLOSE_THEM }] };
	});
}
