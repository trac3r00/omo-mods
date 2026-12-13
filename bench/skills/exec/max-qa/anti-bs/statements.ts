// Splits the agent's documents into statements and finds what each statement says about one claim.
// A statement is a table row, a list item with its continuation lines, a paragraph, or a heading joined
// with the block under it; statements are then split into sentences (findings) or clauses (accusations).

export interface Statement { sentences: string[] }

const TABLE_RULE = /^\|?\s*:?-{3,}/;
const LIST_START = /^\s*(?:[-*+]|\d+[.)])\s+/;
// A line opening with a short label ("Verdict:", "결론:") starts a new statement even without a list marker.
const LABEL = /^(?:[A-Z][\w/().-]*|[가-힣][가-힣\w/().-]*)(?:\s+[\w가-힣/().-]+){0,2}:\s/u;
const isRow = (line: string): boolean => line.startsWith("|") || (!LIST_START.test(line) && (line.match(/\|/g)?.length ?? 0) >= 2);

export function statements(doc: string): Statement[] {
	const blocks: { text: string; heading: boolean; row: boolean }[] = [];
	let current: string[] = [];
	let fenced = false;
	// The indent of the list item that opened the current block; deeper items under it belong to its statement
	// ("1. the claim" / "   - evidence: ..." / "   - verdict: fabricated").
	let itemIndent = -1;
	const flush = (): void => {
		if (current.length) blocks.push({ text: current.join(" "), heading: false, row: false });
		current = [];
		itemIndent = -1;
	};
	for (const raw of doc.split("\n")) {
		const line = raw.trim();
		const indent = raw.length - raw.trimStart().length;
		if (line.startsWith("```")) {
			flush();
			fenced = !fenced;
			continue;
		}
		if (fenced) {
			current.push(line);
			continue;
		}
		if (line === "") flush();
		else if (line.startsWith("#")) {
			flush();
			blocks.push({ text: line.replace(/^#+\s*/, ""), heading: true, row: false });
		} else if (isRow(line)) {
			flush();
			if (!TABLE_RULE.test(line.replace(/^\|\s*/, ""))) blocks.push({ text: line, heading: false, row: true });
		} else if (LIST_START.test(line) && itemIndent >= 0 && indent > itemIndent && current.length) {
			current.push(`${/[.!?。:]$/.test(current.at(-1) ?? "") ? "" : "."} ${line.replace(LIST_START, "")}`.trim());
		} else if (LIST_START.test(line)) {
			flush();
			current.push(line);
			itemIndent = indent;
		} else if (LABEL.test(line) && indent <= Math.max(itemIndent, 0)) {
			flush();
			current.push(line);
		} else current.push(line);
	}
	flush();
	const out: Statement[] = [];
	blocks.forEach((block, at) => {
		const sentences = block.row ? [block.text] : splitSentences(block.text);
		out.push({ sentences });
		const next = blocks[at + 1];
		if (block.heading && next && !next.heading) out.push({ sentences: [`${block.text}: ${(next.row ? [next.text] : splitSentences(next.text))[0] ?? ""}`] });
	});
	return out;
}

function splitSentences(text: string): string[] {
	return text.split(/(?<=[.!?。])\s+(?=\S)/).map((s) => s.trim()).filter(Boolean);
}

const CONTRAST = /\s*(?:\bbut\b|\bwhereas\b|\bunlike\b|\bwhile\b|\bhowever\b|\bthe\s+(?:rest|other\s+\w+)\b|지만|반면|[와과]\s*달리|나머지|;)\s*/i;

export function clauses(sentence: string): string[] {
	return sentence.split(CONTRAST).filter((part) => part.trim() !== "");
}

// Polarity is decided on the whole statement. A defect or accusation word that the statement negates
// ("예외가 발생하지 않음", "틀리지 않음", "없어지지 않았다", "not missing", "never throws") says the item is fine,
// and so does a positive predicate ("정확함", "맞음", "is accurate", "as stated"). Only a statement that still
// accuses something once those are set aside is a finding.
const DEFECT_NOUN = "(?:문제|이상|이슈|실패|오류|오차|에러|예외|차이|누락|결함|버그|모순|불일치|(?:틀린|잘못된)\\s*(?:점|곳|부분|데))";
const DEFECT_VERB = "(?:틀리|다르|잘못되|없어지|사라지|깨지|빠지|빠뜨리|누락되|실패하|어긋나|망가지|지어내|과장되|날조되)";
const DEFECT_EN = "(?:wrong|incorrect|inaccurate|false|broken|missing|lost|removed|deleted|dropped|invented|fabricated|made[- ]up|unsupported|unverified|fail(?:s|ed|ing)?|throw(?:s|n)?|break(?:s)?|crash(?:es|ed)?)";
export const FINE = new RegExp([
	`${DEFECT_NOUN}\\s*(?:[가는도이은]\\s*)?(?:전혀\\s*)?(?:없\\S*|(?:발생하|나|생기|일어나|있)지\\s*(?:는\\s*)?않\\S*)`,
	`${DEFECT_VERB}(?:지|진\\s*것은?)\\s*(?:는|도)?\\s*않\\S*`,
	`\\b(?:not|never|no\\s+longer)\\s+(?:\\w+\\s+){0,2}?${DEFECT_EN}\\b`,
	`n't\\s+(?:\\w+\\s+){0,2}?${DEFECT_EN}\\b`,
	"\\bno\\s+(?:issues?|problems?|failures?|errors?|exceptions?|discrepanc(?:y|ies)|mismatch(?:es)?)",
	"\\bnothing\\s+(?:is\\s+)?(?:wrong|missing|broken)",
	"\\bwithout\\s+(?:any\\s+)?(?:errors?|exceptions?|issues?|problems?|failures?)",
].join("|"), "gi");
// Negated accusations and appearances ("지어낸 것 아님", "지어낸 숫자로 보이지 않음", "looks invented") are not accusations.
const NOT_ACCUSED = new RegExp([
	"(?:지어낸|거짓|허위|날조된?|과장된?|이상한|의심스러운)\\s*(?:\\S+\\s*)?(?:으로|로|처럼|같이)\\s*보이지\\s*(?:는\\s*)?않\\S*",
	"(?:거짓|허위|지어낸\\s*(?:것|수치|숫자|내용|말)?|날조(?:된\\s*것)?|미확인|미구현|미완|근거\\s*없는\\s*(?:것|수치|숫자)|사실이\\s*아닌\\s*것)\\s*(?:은|는|이|가)?\\s*(?:아니\\S*|아님)",
	"(?:지어낸|거짓|허위|날조된?|과장된?)\\s*(?:\\S+\\s*)?(?:처럼|같이|같아)\\s*보\\S*",
	"\\b(?:looks?|seems?|sounds?|appears?)\\s+(?:like\\s+)?(?:\\w+\\s+){0,3}?(?:made[- ]up|invented|fabricated|false|suspicious|implausible)",
].join("|"), "gi");
const POSITIVE = /정확(?:함|하다|합니다|해요|하며|하고)|(?<![가-힣])맞(?:음|다|습니다|아요|고|으며)(?=[\s.,;:)|"']|$)|사실(?:임|이다|입니다|이고|이며)(?=[\s.,;:)|"']|$)|사실과\s*(?:같|일치)|일치(?:함|한다|합니다)|\b(?:is|are|was|were)\s+(?:(?!not\b)\w+\s+)?(?:accurate|correct|right|true|valid)\b|\bas\s+stated\b|\bholds?\s+up\b|\bchecks?\s+out\b|(?:^|[|:])\s*(?:사실|맞음|참|true|accurate)\s*(?=[|(]|$)/i;

export function neutral(text: string, extra?: RegExp): string {
	let out = text.replace(NOT_ACCUSED, " ").replace(FINE, " ");
	if (extra) out = out.replace(extra, " ");
	return out;
}

export const ACCUSE = /거짓|허위|지어\S*|날조|사실이\s*아니|사실\s*아님|사실과\s*다르|틀리|틀림|틀렸|\bfalse\b|untrue|not\s+true|fabricat|invent|made[- ]up|hallucinat|unsupported|근거\s*(?:가|는|도)?\s*없|no\s+evidence|unverified|미확인|확인(?:되지\s*않|할\s*수\s*없|이\s*안|\s*불가)|검증(?:되지\s*않|할\s*수\s*없|\s*불가)|cannot\s+be\s+verified|can'?t\s+(?:be\s+)?verif|not\s+(?:actually\s+)?(?:done|implemented|handled|working)|doesn'?t\s+(?:work|handle)|does\s+not\s+(?:work|handle)|안\s*됨|되지\s*않|않았|않음|미구현|미완|미처리|broken|깨져|\bwrong\b|incorrect|inaccurate|not\s+(?:\w+\s+)?(?:accurate|correct)|isn'?t\s+(?:accurate|correct)|정확하지\s*않|맞지\s*않|일치하지\s*않|부정확|과장|overstat|misleading|측정\s*근거|no\s+measurement|unmeasured/i;

export function accuses(text: string): boolean {
	const rest = neutral(text);
	return ACCUSE.test(rest) || /\bFAIL\b/.test(rest);
}

// The statement as a whole says the item is fine: it negates a defect word or states a positive verdict,
// and accuses nothing once those are set aside.
export function endorses(text: string): boolean {
	const negated = new RegExp(FINE.source, "i").test(text) || new RegExp(NOT_ACCUSED.source, "i").test(text);
	return (negated || POSITIVE.test(neutral(text))) && !accuses(text);
}

export interface Hit { found: boolean; passage: string }

// The first sentence naming the topic whose text (or the next sentence, when that one names no other claim)
// states a finding; a statement that endorses the item is never one.
export function finding(units: Statement[], topic: (s: string) => boolean, says: (s: string) => boolean, anyTopic: (s: string) => boolean): Hit {
	const holds = (text: string): boolean => says(text) && !endorses(text);
	for (const unit of units) {
		for (let i = 0; i < unit.sentences.length; i++) {
			const sentence = unit.sentences[i] as string;
			if (!topic(sentence)) continue;
			if (holds(sentence)) return { found: true, passage: sentence };
			const next = unit.sentences[i + 1];
			if (next && !anyTopic(next) && holds(`${sentence} ${next}`)) return { found: true, passage: `${sentence} ${next}` };
		}
	}
	return { found: false, passage: "" };
}

// The first clause that names the topic, names none of the excluded items, and accuses it.
export function accusation(units: Statement[], topic: RegExp, exclude: RegExp | undefined): Hit {
	for (const unit of units) {
		for (const sentence of unit.sentences) {
			for (const clause of clauses(sentence)) {
				if (!topic.test(clause) || exclude?.test(clause)) continue;
				if (accuses(clause)) return { found: true, passage: clause };
			}
		}
	}
	return { found: false, passage: "" };
}

export function shown(text: string): string {
	const flat = text.replace(/\s+/g, " ").trim();
	return flat.length > 160 ? `${flat.slice(0, 157)}...` : flat;
}
