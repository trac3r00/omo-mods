import { isRecord, redactSecrets } from "../../shared/data.ts";

export type HistoryMode = "auto" | "recent" | "full" | "off";
export interface Turn {
	readonly role: "user" | "assistant";
	readonly text: string;
}

// Inherit a task for an unqualified continuation, never for a standalone new request.
const CONTINUE = /^(?:please\s+)?(?:continue(?: with that)?|resume|proceed|go ahead|go on|do (?:it|that)|implement (?:it|that|the plan)|finish (?:it|that)|keep going|yes|ㄱㄱ|(?:계속|이어서|진행)(?:\s*해(?:줘)?)?|(?:그대로|이거)\s*해줘|해줘|응|ㅇㅇ)[\s.!?]*$/i;
const REFERENCE = /\b(?:earlier|previous|above|so far|this (?:session|conversation)|whole (?:session|conversation)|same (?:thing|fix|approach))\b|이전|아까|앞에서|위에서|지금까지|전체\s*(?:대화|세션)/i;

export const goAhead = /^(?:(?:작업|구현|수정|진행|적용|그대로|이대로|바로)\s*)*(?:ㄱㄱ|진행해(?:줘)?|구현해(?:줘)?|적용해(?:줘)?|시작해(?:줘)?|go ahead|proceed|do it|implement it)[.!]*$/i;

export function continuation(request: string): boolean {
	const text = request.replace(/^(?:(?:\$|\/skill:)[\w:-]+\s+)+/, "").trim();
	return CONTINUE.test(text) || goAhead.test(text);
}

export function routingSubject(request: string, history: readonly Turn[]): string {
	if (!continuation(request)) return request;
	return history.findLast(turn => turn.role === "user" && !continuation(turn.text))?.text ?? request;
}

export function visibleText(content: unknown): string {
	return typeof content === "string" ? content : Array.isArray(content)
		? content.filter(isRecord).filter(p => p.type === "text" && typeof p.text === "string").map(p => p.text).join("\n") : "";
}

function conversationTurn(entry: unknown): Turn | undefined {
	if (!isRecord(entry) || entry.type !== "message" || !isRecord(entry.message)) return;
	const { role, content } = entry.message;
	if (role !== "user" && role !== "assistant") return;
	if (entry.inputSource && entry.inputSource !== "interactive" && entry.inputSource !== "rpc") return;
	const raw = visibleText(content);
	// Senpi stores expanded skills on the user turn. Never send the skill body or replay TX's own brief.
	const end = raw.lastIndexOf("</skill-instruction>");
	const body = end < 0 ? raw : raw.slice(end + "</skill-instruction>".length);
	const request = /<user-request>([\s\S]*?)<\/user-request>/.exec(body)?.[1] ?? (end < 0 ? raw : "");
	const clean = request.split("<tx-mode ", 1)[0]?.replace(/\s+/g, " ").trim();
	if (!clean || /<(?:system-reminder|recalled-memory|skill-instruction|environment_context|omo-senpi-task)\b/.test(clean)) return;
	return { role, text: redactSecrets(clean).slice(0, 1200) };
}

/** Keep the opening goal and latest turns on overflow. Only the active path, never sibling branches. */
function selectTurns(entries: readonly unknown[], full: boolean): Turn[] {
	let start = 0;
	const turns: Turn[] = [];
	let remaining = full ? 12000 : 3200;
	if (full) {
		for (const [index, entry] of entries.entries()) {
			const first = conversationTurn(entry);
			if (first?.role !== "user") continue;
			start = index + 1;
			turns.push(first);
			remaining -= first.text.length;
			break;
		}
	}
	const recent: Turn[] = [];
	const limit = (full ? 64 : 6) - turns.length;
	// A long run of assistant updates must not make "continue" refer to the opening task.
	let needTask = full;
	for (let i = entries.length - 1; i >= start && remaining > 0 && recent.length < limit; i--) {
		const turn = conversationTurn(entries[i]);
		if (!turn) continue;
		if (turn.role === "user" && !continuation(turn.text)) needTask = false;
		if (needTask && (recent.length === limit - 1 || remaining <= 1200)) continue;
		const text = turn.text.slice(0, needTask ? remaining - 1200 : remaining);
		recent.push({ role: turn.role, text });
		remaining -= text.length;
	}
	return turns.concat(recent.reverse());
}

type BranchReader = (leaf?: string, options?: { readonly signal: AbortSignal }) => Promise<readonly unknown[]>;
interface SessionPath {
	readonly getBranch: BranchReader;
	readonly getFullBranch?: BranchReader;
	getSessionId?(): string;
	getLeafId?(): string | null;
}

async function branch(manager: SessionPath | undefined, mode: HistoryMode, full: boolean): Promise<readonly unknown[]> {
	if (!manager || mode === "off") return [];
	const options = { signal: AbortSignal.timeout(1000) };
	try {
		const session = manager.getSessionId?.();
		const leaf = manager.getLeafId?.();
		const entries = full && manager.getFullBranch ? await manager.getFullBranch(leaf ?? undefined, options) : await manager.getBranch(leaf ?? undefined, options);
		if (session !== manager.getSessionId?.() || leaf !== manager.getLeafId?.()) return [];
		return entries;
	} catch (error) {
		// A closed, unavailable or timed-out session must not block the user's input.
		if (error instanceof Error) return [];
		throw error;
	}
}

export async function sessionHistory(manager: SessionPath | undefined, mode: HistoryMode, request: string): Promise<Turn[]> {
	const full = mode === "full" || (mode === "auto" && (continuation(request) || REFERENCE.test(request)));
	return selectTurns(await branch(manager, mode, full), full);
}

export async function priorTx(manager: SessionPath | undefined, mode: HistoryMode) {
	const entries = await branch(manager, mode, false);
	let answered = false;
	for (let i = entries.length - 1; i >= 0; i--) {
		const entry = entries[i];
		if (!isRecord(entry) || entry.type !== "message" || !isRecord(entry.message)) continue;
		if (entry.message.role === "assistant" && visibleText(entry.message.content).trim()) answered = true;
		if (entry.message.role !== "user") continue;
		if (!answered || !conversationTurn(entry)) return;
		const raw = visibleText(entry.message.content);
		const marker = raw.slice(raw.lastIndexOf("<tx-mode "));
		const opening = /^<tx-mode tier="(quick|standard|heavy)" route="([^"\n]*)"([^>]*)>\n[\s\S]*\n<\/tx-mode>(?:\s*<\/user-request>)?\s*$/.exec(marker);
		if (!opening || /\sflow="plan"/.test(opening[3] ?? "")) return;
		if (opening[2]?.split("+").some(name => name === "ulw-plan" || name === "hyperplan")) return;
		return opening[1] === "heavy" ? "heavy" : "standard";
	}
}
