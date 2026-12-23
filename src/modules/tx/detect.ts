/**
 * Finds the TX keyword in a user message. TX is matched only as a standalone, upper-case word outside code and
 * links, so a `tx` variable, `TX_ID`, `TXT` or a URL never arms it, and "don't use TX" / "TX 쓰지 마" turns it off.
 */

/** Code fences, inline code, and links: TX inside them is data, not the keyword. */
const MASKS = [/```[\s\S]*?(?:```|$)/g, /~~~[\s\S]*?(?:~~~|$)/g, /`[^`\n]*`/g, /\b[a-z][a-z0-9+.-]*:\/\/\S+/gi, /\S+\/\S*TX\S*/g];

const KEYWORD = /(?<![\p{L}\p{N}_$@./\\-])TX(?![\p{L}\p{N}_/\\-])/gu;

/** English negations right before TX ("don't use TX", "without TX", "no TX"). */
export const BEFORE = /\b(?:do\s+not|don['’]t|dont|never|without|no|not|skip|avoid|instead\s+of)\s+(?:(?:use|using|run|apply|the|a)\s+)*$/i;
/** Korean negations right after TX ("TX 쓰지 마", "TX 없이", "TX 말고", "TX 빼고"). */
export const AFTER = /^\s*(?:는|은|를|을)?\s*(?:쓰지|사용하지|적용하지|켜지)\s*(?:마|말|않)|^\s*(?:없이|말고|빼고|제외)/u;

export function mask(text: string): string {
	let out = text;
	for (const pattern of MASKS) out = out.replace(pattern, (m) => " ".repeat(m.length));
	return out;
}

export interface TxMatch {
	readonly request: string;
	readonly count: number;
}

/** Offsets of every TX that arms the message; none when the message has no TX or negates it anywhere. */
export function findTxSpans(text: string): { start: number; end: number }[] {
	const masked = mask(text);
	const live: { start: number; end: number }[] = [];
	for (const match of masked.matchAll(KEYWORD)) {
		const at = match.index ?? 0;
		const before = masked.slice(Math.max(0, at - 40), at);
		const after = masked.slice(at + 2, at + 24);
		if (BEFORE.test(before) || AFTER.test(after)) return [];
		live.push({ start: at, end: at + 2 });
	}
	return live;
}

export function detectTx(text: string): TxMatch | undefined {
	const live = findTxSpans(text).map((span) => span.start);
	if (live.length === 0) return undefined;
	let request = text;
	for (const at of [...live].reverse()) {
		const before = request.slice(0, at);
		const after = request.slice(at + 2).replace(/^[:,]/, "");
		request = before + (/[ \t]$/.test(before) ? after.replace(/^[ \t]+/, "") : after);
	}
	request = request.replace(/^[\s,:;-]+|[\s,:;-]+$/g, "");
	return { request, count: live.length };
}

/** Leading `$skill` / `/skill:name` tokens the user already typed; TX keeps them instead of choosing. */
export function explicitSkills(request: string): string[] {
	const names: string[] = [];
	const pattern = /^\s*(?:\/skill:|\$(?:skill:)?)([A-Za-z][\w:-]*)/;
	let rest = request;
	for (let match = pattern.exec(rest); match; match = pattern.exec(rest)) {
		names.push(match[1]!);
		rest = rest.slice(match[0].length);
	}
	return names;
}
