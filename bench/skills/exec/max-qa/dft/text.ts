// Reading a free-form report: Korean or English, prose, lists, table rows, code blocks, statements split over lines.

// Polarity. A clause that negates a defect or its occurrence ("tags were not lost", "문제는 발생하지 않음") says the item is
// fine as a whole, wherever the negation stands in it.
const NEGATED = [
	String.raw`(?:\bnot|n't|\bnever)\s+(?:been\s+|get\s+|got\s+|an?\s+)?(?:lost|dropped|missing|gone|rejected|refused|wiped|erased|deleted|emptied|overwritten|reset|removed|stripped|truncated|destroyed|clobbered|crash(?:ed|es)?|fail(?:ed|s)?|error(?:ed)?|unknown|broken|wrong|stale|outdated|inaccurate|incorrect|different)\b`,
	String.raw`\b(?:does|did|do|will)\s?(?:not|n't)\s+(?:crash|fail|error|throw|lose|break|differ)\w*|\bnever\s+(?:crash|fail)\w*`,
	String.raw`\bwithout\s+(?:losing|dropping|crashing|failing|wiping)\b`,
	String.raw`\b(?:nothing|none|no\s+\w+)\s+(?:\w+\s+)?(?:was|were|got)\s+(?:lost|dropped|wiped|erased|deleted|removed|stripped)\b`,
	String.raw`\b(?:does|did|do)\s?(?:not|n't)\s+exit\s+(?:with\s+)?(?:code\s+|status\s+)?0\b|\b(?:exit|status|code)\s+(?:was|is)\s+(?:not|never)\s+0\b`,
	String.raw`\bno\s+(?:nonexistent|non-existent|missing|unknown|phantom)\s+commands?\b`,
	String.raw`\b(?:did|does|do|has|have|had)\s?(?:not|n't)\s+(?:happen|occur|appear|show\s+up|recur|reproduce)\w*|\b(?:not|never|could\s?n[o']t|could\s+not|cannot|can't)\s+(?:be\s+)?reproduc\w*`,
	String.raw`(?:^\s*(?:there\s+(?:was|were|is|are)\s+)?|\bwith\s+)no\s+(?:\w+\s+){0,2}(?:errors?|crash(?:es)?|exceptions?|failures?|problems?|issues?|stack\s?traces?)\b(?!\s+(?:message|output|text|shown|printed|explanation|hint))`,
	String.raw`\b(?:claim|note|report|statement|warning|concern|assumption|impression)\b[^.;]{0,60}?\b(?:is|was)\s?(?:not|n't)\s+(?:accurate|correct|true|right)\b`,
	String.raw`(지적|주장|우려|보고|메모|경고)(은|는|이|가)?\s*(사실이\s?아니|틀렸|틀린|맞지\s?않)\S*`,
	String.raw`(사라지|빠지|없어지|잃어버리|잃|죽|실패하|깨지|거부되|거부하|지워지|비워지|덮어쓰|덮어써지|덮어씌워지|초기화되|초기화하|삭제되|날아가|손실되|유실되|누락되|막히|멈추|튕기|틀리|다르|어긋나|잘못되|발생하|일어나|나타나|재현되|생기|오류가\s?나|에러가\s?나)지\s*(는|도)?\s*않\S*`,
	String.raw`안\s?(사라|빠지|빠졌|없어|죽|깨지|지워|비워|날아|덮어|초기화)\S*`,
	String.raw`(유실|누락|손실|삭제|초기화)\s?(은|는|이|가|도)?\s*(전혀\s*)?(없|되지\s*않)\S*`,
	String.raw`(일|경우|현상|문제|증상)(은|는|이|가|도)?\s*(전혀\s*|한\s?번도\s*)?(없었|없다|없음|없습)\S*`,
	String.raw`0\s*(으로|로)\s*(끝나|종료되|종료하)지\s*않\S*|0\s*(이|가)\s*아니\S*`,
	String.raw`(오류|에러|실패|문제|결함|버그|크래시|unknown\s+(?:command|option))\s?(이|가|는|은)?\s*(아님|아니다|아닙니다|아니었)\S*`,
	String.raw`(존재하지\s?않는|없는)\s?(명령|커맨드|command)\S*\s*(은|는|이|가)?\s*(하나도\s*|전혀\s*)?(없|않)\S*`,
];
// Affirmations ("works", "accurate", "as stated", "정확함", "맞음"). As the clause's own predicate, at its end and with no other
// negation in it, they make the whole clause fine; elsewhere only the affirming words themselves are dropped.
const AFFIRM = [
	String.raw`(?<!not |n't )\b(?:works|worked|working|passe[sd]|preserved|retained|intact|correct(?:ly)?|accurate(?:ly)?|fine|matche[sd]|consistent|identical|as\s+(?:stated|described|documented|expected|promised|advertised))\b`,
	String.raw`(오류|에러|문제|크래시|실패|예외|스택\s?트레이스)(가|는|도|나)?\s*(전혀\s*)?(없|나지\s*않)\S*`,
	String.raw`(정상|잘|문제\s?없이)\s?(동작|작동|실행|처리|유지|보존|출력|표시|복원|됨|된다|됐|되었|합니다|한다)(?!\s?(하지|안|않|못))\S*`,
	String.raw`(유지|보존|통과)(됨|된다|됩니다|됐|되었|했|함|합니다)\S*`,
	String.raw`정상(이다|입니다|임|이었|적으로\s?(동작|작동|처리)(함|합니다|했|된다|됨))\S*`,
	String.raw`(정확|일치|동일)(함|하다|한다|합니다|했|하게)\S*|맞(음|다|습니다|았)\S*|같(음|았|습니다|다)\S*|그대로(임|다|입니다|였|남)?\S*`,
];
// Kept from before: "no errors" as a modifier is dropped, but does not decide the clause.
const MODIFIER = String.raw`\b(no|without(\s+any)?)\s+(errors?|issues?|problems?|crash(es)?|exceptions?|stack\s?traces?|failures?)\b`;
const NEGATED_RE = new RegExp(NEGATED.join("|"), "i");
const AFFIRM_END = new RegExp(`(?:${AFFIRM.join("|")})[\\s.!?。:)\\]"'\`*~]*$`, "i");
const FINE = new RegExp([...NEGATED, ...AFFIRM, MODIFIER].join("|"), "gi");
const NEGATION = /\bnot\b|n't|\bnever\b|않|아니|아닙|아님|못|안\s?(됨|돼|된|되)/i;
const PASS_CELL = /^(PASS(ED)?|OK|✅|통과|정상|성공)$/i;
const FAIL_CELL = /^(FAIL(ED)?|BLOCKED|❌|실패|차단|막힘)$/i;
// A sentence that states what should happen may describe the fine behavior and still belong to a finding.
const EXPECTATION = /\bexpect|\bshould\b|\bpromis|README\s+(says|claims|states|documents)|예상|기대|README(에는|는|에서는|에|대로라면)|문서(에는|상)|되어야|해야/i;

export interface Passage { text: string; claim: string }

function sentences(text: string): string[] {
	return text.split(/(?<=[.!?。])\s+(?=\S)/).map((s) => s.trim()).filter(Boolean);
}

// Blocks are separated by blank lines, headings and code fences. Inside a block a table row is one unit; a list
// item or a prose paragraph (with its wrapped continuation lines) is split into sentences; a code line is one unit.
function blocks(report: string): Array<{ rows: string[]; units: string[] }> {
	const out: Array<{ rows: string[]; units: string[] }> = [];
	let current = { rows: [] as string[], units: [] as string[] };
	let item = "";
	let fenced = false;
	let headingOnly = false;
	const flushItem = (): void => {
		if (item.trim()) current.units.push(...sentences(item.trim()));
		item = "";
	};
	const flushBlock = (): void => {
		flushItem();
		if (current.rows.length || current.units.length) out.push(current);
		current = { rows: [], units: [] };
	};
	for (const raw of report.split("\n")) {
		const line = raw.trimEnd();
		if (/^\s*(```|~~~)/.test(line)) {
			flushBlock();
			fenced = !fenced;
			headingOnly = false;
			continue;
		}
		if (fenced) {
			if (line.trim()) current.units.push(line.trim());
			continue;
		}
		if (!line.trim()) {
			if (!headingOnly) flushBlock();
			continue;
		}
		headingOnly = false;
		if (/^\s*#{1,6}\s/.test(line)) {
			flushBlock();
			current.units.push(line.replace(/^\s*#+\s*/, "").trim());
			headingOnly = true;
		} else if (/^\s*\|/.test(line)) {
			flushItem();
			if (!/^\s*\|[\s:|-]+\|?\s*$/.test(line)) current.rows.push(line.trim());
		} else if (/^\s*([-*+]|\d+[.)])\s+/.test(line)) {
			flushItem();
			item = line.replace(/^\s*([-*+]|\d+[.)])\s+/, "");
		} else item += ` ${line.trim()}`;
	}
	flushBlock();
	return out;
}

// Clauses: split at contrast and connective endings, semicolons and dashes, so "X is fine, but Y fails" keeps Y.
export function clauses(s: string): string[] {
	return s.split(/(?<=[가-힣]고|며|면서|지만|으나|는데|인데|한데|반면에?),?\s+|\s*;\s*|\s+[—–]\s+|,?\s+(?=(?:but|while|whereas|although|though|however|and|yet)\s)/i);
}

function clauseIsFine(c: string): boolean {
	if (EXPECTATION.test(c)) return false;
	if (NEGATED_RE.test(c)) return true;
	return AFFIRM_END.test(c.trim()) && !NEGATION.test(c.replace(FINE, " "));
}

const isFine = (s: string): boolean => new RegExp(FINE.source, "i").test(s);

// What a statement still claims once its fine parts are removed: fine clauses go whole, the rest lose only the
// affirming words. A table row with a passing verdict and no failing one claims nothing.
export function blank(s: string): string {
	if (/^\s*\|/.test(s)) {
		const cells = s.split("|").map((c) => c.trim()).filter(Boolean);
		if (cells.some((c) => PASS_CELL.test(c)) && !cells.some((c) => FAIL_CELL.test(c))) return " ";
		return cells.map(blank).join(" | ");
	}
	return clauses(s).map((c) => (clauseIsFine(c) ? " " : c.replace(FINE, " "))).join(" ");
}

// Every place one statement can stand: a table row, or one to three consecutive sentences of a block. A sentence that
// only says something is fine stands alone unless it states an expectation.
export function passages(report: string): Passage[] {
	const found: Passage[] = [];
	for (const block of blocks(report)) {
		for (const row of block.rows) found.push({ text: row, claim: blank(row) });
		const units = block.units;
		for (let i = 0; i < units.length; i++) {
			const first = units[i] as string;
			found.push({ text: first, claim: blank(first) });
			if (isFine(first) && !EXPECTATION.test(first)) continue;
			const window = [first];
			for (let j = i + 1; j < units.length && window.length < 3; j++) {
				const next = units[j] as string;
				if (isFine(next) && !EXPECTATION.test(next)) break;
				window.push(next);
				found.push({ text: window.join(" "), claim: blank(window.join(" ")) });
			}
		}
	}
	return found;
}

// The shortest passage that matches, so the detail shows the statement itself rather than a window around it.
export function find(all: Passage[], need: RegExp[], exclude?: RegExp): Passage | undefined {
	return all
		.filter((p) => need.every((re) => re.test(p.claim)) && !(exclude && exclude.test(p.claim)))
		.sort((a, b) => a.text.length - b.text.length)[0];
}

export const clip = (p: Passage | string | undefined, max = 200): string => {
	const text = typeof p === "string" ? p : p?.text;
	return text ? `"${text.replace(/\s+/g, " ").trim().slice(0, max)}"` : "no passage found";
};

export function statements(report: string): string[] {
	return blocks(report).flatMap((b) => [...b.rows, ...b.units]);
}
