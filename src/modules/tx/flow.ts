import type { AgentBeforeSettleEvent, BoundaryResult } from "@code-yeongyu/senpi";
import { continuation, visibleText } from "./context.ts";
import { AFTER, BEFORE, mask } from "./detect.ts";
import type { Scan, TxCatalog, TxRoute } from "./route.ts";

export type Flow = "resume" | "deliver" | "advise" | "answer" | "plan";
export interface Policy {
	flow: Flow;
	view: "inside" | "outside" | "both" | "auto";
	tools: "auto" | "discover" | "minimal";
	question?: string;
	/** `lane` is the category that does the review when OmO no longer has one called `name`. */
	review?: { readonly name: string; readonly available: boolean; readonly lane?: string };
	harness?: string;
	/** The max-test page to follow when the request is about a problem someone had. */
	dogfood?: string;
}

const SUCCESSOR: Readonly<Record<string, string>> = { ultrabrain: "deep" };

export function namedReview(request: string, categories: TxCatalog["categories"]): Policy["review"] {
	const text = mask(request);
	if (!/리뷰|검토|\breview/i.test(text)) return;
	const name = /(?<![\p{L}\p{N}_-])(ultrabrain|architect)(?![A-Za-z0-9_-])/giu.exec(text)?.[1]?.toLowerCase();
	if (!name) return;
	const has = (wanted?: string): boolean => categories.some(category => category.name === wanted);
	const lane = has(name) ? undefined : SUCCESSOR[name];
	return lane && has(lane) ? { name, available: true, lane } : { name, available: has(name) };
}

export function typedPlanner(request: string, scan?: Scan): boolean {
	return /(?<![\p{L}\p{N}_$\/])(?:\$(?:skill:)?|\/skill:)(?:ulw-plan|hyperplan)(?![\w-])/iu.test(mask(request))
		|| Boolean(scan?.(request).some(({ keyword, start, end }) => keyword === "ulw-plan"
			&& !BEFORE.test(request.slice(Math.max(0, start - 40), start))
			&& !AFTER.test(request.slice(end, end + 22))));
}

const PROBLEM = /버그|오류|에러|고장|깨[지져졌짐]|안\s*(?:돼|되|됨|됩|열|나와|보)|멈[추춰췄]|\b(?:bugs?|broken|crash\w*|regress\w*|fail(?:s|ed|ing|ure)?|does ?n['’]?t work|not working)\b/iu;
export const reportsProblem = (request: string): boolean => PROBLEM.test(mask(request));

const CHANGE_BAN = /(?:수정|구현|작업|진행)\s*(?:하지\s*마|금지|없이)|(?:no (?:edits?|changes?)|report only|read.only|(?:do not|don't) (?:edit|implement|change|fix)|plan only)\b|\bnever implement(?: (?:it|this|that|anything))?[\s.!]*$/i;

export function resolveFlow(request: string, flow: TxRoute["flow"], scan?: Scan): Flow {
	if (!flow || continuation(request)) return typedPlanner(request, scan) ? "plan" : purpose(request);
	if (typedPlanner(request)) return "plan";
	if (flow === "plan" && scan?.(request).some(span => span.keyword === "ulw-plan")) return "plan";
	if (flow === "deliver" && !CHANGE_BAN.test(request)) return "deliver";
	return purpose(request) === "advise" ? "advise" : "answer";
}

export function purpose(request: string): Flow {
	if (CHANGE_BAN.test(request) || /(?:보고|분석|조사|검토|계획|설명|리서치)\s*만(?!\s*(?:하지\s*)?말고)/i.test(request)) return "answer";
	if (/^(?:what is|what are|how (?:do|can|should) I|explain|why does)\b/i.test(request)) return "answer";
	if (/(고쳐|고치고|만들어|구현해|개선해|수정해|적용해|추가해|끝내|완성해|작업해|진행해|해결해|개발해|다듬어)|\b(fix|build|implement|apply|finish|repair|update|refactor|integrate|ship)\b/i.test(request)) return "deliver";
	if (/조사|분석|검토|리서치|진단|제안|계획|살펴|알아봐|\b(research|review|investigate|diagnose|propose|plan|audit)\b/i.test(request)) return "advise";
	return "answer";
}

function decision(question?: string) {
	return question ? `Use ${question} for a material choice, recommended option first; never for permissions.` : "Ask directly only for a material choice.";
}

export function instructions(policy: Policy, route: TxRoute): string {
	const { flow, view, tools, question } = policy;
	if (flow === "plan") return "";
	const lines: string[] = [];
	if (flow === "resume") lines.push("Act on the latest unambiguous proposal now; reuse prior evidence, not another report. No proposal or conflicting limits? Clarify. No new side-effect permissions.");
	if (policy.review) {
		const { name, available, lane = name } = policy.review;
		lines.push(available
			? `If the request makes a review by ${name} a precondition, work in order: compare, get that review (task category ${lane}), then edit only after it clears.`
			: `The request names a review by ${name}, but that category is not available here. Say so, and do not start edits that depend on it.`);
	} else if (flow === "deliver" || flow === "resume") lines.push("Progress is not a stopping point. Finish and verify the assigned scope before suggesting extras. Keep working on unblocked parts.");
	if (policy.dogfood && (flow === "deliver" || flow === "resume")) lines.push(`This is about a problem someone had. Follow \`${policy.dogfood}\`: replay what they did and see it fail, vary what could have mattered, then fix.`);
	if (flow === "advise") lines.push("Give findings first. If implementation is a real next choice, offer proceed vs stop; do not start it without the user's decision.");
	if (policy.harness && route.tier !== "quick" && (flow === "deliver" || flow === "resume")) lines.push(`Before the final report run \`${policy.harness}\`. Run the tests it lists, fix what blocks or is stale, and delete only what this change made dead. For each wish in the request, name the file that does it and the check that showed it; a wish without both is unfinished, and a change no wish needs comes out. Its ship line is advice, never approval to commit or open a PR.`);
	if (flow !== "answer") lines.push(decision(question));
	if (tools === "discover" || (tools === "auto" && flow !== "answer" && !route.skills.length && !route.connectors.length))
		lines.push("Match available tools and skills to the missing evidence; discover deferred capabilities before claiming a gap.");
	if (tools === "minimal") lines.push("Use the smallest capable tool set; skip redundant discovery, not required checks.");
	const lens = view === "auto" ? route.tier === "heavy" || flow === "resume" ? "both" : null : view;
	if (lens === "inside" || lens === "both") lines.push("Inside: trace the caller, decision and invariant.");
	if (lens === "outside" || lens === "both") lines.push("Outside: try the user's workflow cold and challenge one assumption with a failure case.");
	return lines.join("\n");
}

export function correction(event: AgentBeforeSettleEvent, policy: Policy): BoundaryResult | undefined {
	if (policy.flow === "plan") return;
	if (event.outcome !== "completed" || event.continue || event.entries.length || event.context.pendingMessages.length) return;
	const messages = event.context.contextMessages;
	const last = messages.at(-1);
	if (last?.role !== "assistant" || (last.stopReason && last.stopReason !== "stop")) return;
	const text = visibleText(last.content).trim();
	const tail = text.slice(-160);
	const asks = /(?:(?:진행|계속|구현|수정|적용|시작|작업)(?:해\s*드릴까요|할까요|할까|해도\s*될까요)|(?:shall|should|can) I (?:continue|proceed|implement (?:it|this)|apply (?:it|this)))\s*\?$/i.test(tail);
	const promises = /(?:진행|구현|수정|적용|시작|작업|검증)하겠습니다[.!]?$|\bI(?:'ll| will) (?:implement|start|apply|fix|verify) (?:it|this|that)(?: now)?[.!]?$/i.test(tail);
	if (!asks && !(promises && (policy.flow === "deliver" || policy.flow === "resume"))) return;
	if (/승인|권한|삭제|결제|구매|배포|커밋|푸시|발송|\b(?:approval|permission|delete|purchase|deploy|commit|push|send)\b/i.test(text.slice(-240))) return;
	const start = messages.findLastIndex(m => m.role === "user");
	const prompt = messages[start];
	if (prompt?.role !== "user" || !visibleText(prompt.content).includes(`flow="${policy.flow}"`)) return;
	if (messages.slice(start).some(m => m.role === "toolResult" && /^(request_user_input|ask_user_question|AskUserQuestion)$/.test(m.toolName))) return;
	if (policy.flow === "answer" || (policy.flow === "advise" && !policy.question)) return;
	const content = policy.flow === "advise"
		? `Present the implementation choice via ${policy.question}, recommended option first. Do not implement or repeat the report.`
		: `If assigned work remains, do the next authorized step and verify it. Do not repeat the report. If complete, stop. ${decision(policy.question)}`;
	return { continue: true, entries: [{ type: "custom_message", customType: "omo-mods.tx-follow-through", display: false, content }] };
}
