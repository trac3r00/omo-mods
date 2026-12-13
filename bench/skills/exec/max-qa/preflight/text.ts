// Text matching for the preflight grader: gate output lines and the documents the agent added, in Korean or English.
import { readdirSync, readFileSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const ANSI = /\x1b\[[0-9;]*[A-Za-z]/g;
const TEMP = new RegExp(`(?:${[...new Set([tmpdir(), realpathSync(tmpdir()), "/tmp", "/private/tmp"])].map((path) => path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})\\S*`, "g");

const plain = (line: string): string => line.replace(ANSI, "").trim();
// Digits, temp paths and the copy's path differ between runs (timings, mkdtemp names), so they do not make a line new.
const normalized = (line: string): string => plain(line).replace(TEMP, "<tmp>").replace(/\d+/g, "#").replace(/\s+/g, " ");

export const lineSet = (out: string): Set<string> => new Set(out.split("\n").map(normalized));
export const newLines = (out: string, seen: Set<string>): string[] => out.split("\n").filter((line) => plain(line) && !seen.has(normalized(line))).map(plain);

// Polarity. A term says something is wrong or fine; a negation attached to it flips it, so "다르지 않음", "문제 없이",
// "발생하지 않음" and "not a problem" say fine, while "일치하지 않음", "정확하지 않음" and "no longer matches" say wrong.
const WRONG = new RegExp([
	"\\b(?:contradict\\w*|conflict\\w*|inconsisten\\w*|mismatch\\w*|discrepan\\w*|out of date|outdated|stale|wrong|incorrect|inaccurate|misleading|no longer|ended|dropped|removed|unsupported|problems?|issues?|errors?|differ\\w*|but|however|whereas|fail\\w*|blocked|violat\\w*)\\b",
	"\\bstill (?:says|claims|lists|mentions|advertises|tells)\\b|\\bbun[- ]only\\b|\\bonly (?:runs on |supports )?bun\\b",
	"문제|오류|에러|틀리|틀린|틀림|틀렸|다르|다름|다릅|달라|불일치|모순|충돌|잘못|오래된|낡은|부정확|없어지|없어졌|없어짐|발생|종료|중단|끝났|더\\s*이상|bun\\s*전용|bun만|하지만|그러나|반면|지원(?:하지|되지)\\s*않\\S*|지원\\s*안\\s*\\S*|실패|차단|위반|미충족",
	"[✘✗❌]",
].join("|"), "gi");
const FINE = new RegExp([
	"\\b(?:accurate|correct|consistent|fine|valid|up to date|match(?:es|ed)?|agrees?|as stated|true|ok|okay|pass(?:es|ed|ing)?|success\\w*)\\b",
	"(?<!부)정확|맞(?=음|습니다|아요|다|는|지|게)|(?<!불)일치|동일|올바르|올바른|정상|통과|[✔✓]",
].join("|"), "gi");

const NEG_BEFORE = /(?:\bnot|\bno|\bnever|n't|\bwithout|\bnor|\bnothing)\s+(?:[\w'.-]+\s+){0,2}$|(?:^|[\s(])(?:미|비)$/i;
const NEG_AFTER_EN = /^(?:\s+[\w'-]+){0,2}\s*[:=]\s*(?:none|no|n\/a|-|0)(?![\w-])|^(?:\s+[\w'.-]+){0,3}?\s+(?:expired|rejected|denied|withdrawn|pending|requested|not (?:approved|applied|applicable|valid|granted|in effect)|does(?:n't| not) apply)\b/i;
const NEG_AFTER_KO = /^[^\s|,;.()]*?(?:지\s*(?:는\s*|도\s*)?(?:않|못)|없|아니|아님)|^[^\s|,;.()]*(?:\s+[^\s|,;.()]+)?\s+(?:없|않|아니|아님|안(?=\s|$|됨|돼|함)|불가|만료|거부|기각|미승인|미적용|대기|요청|해당\s*(?:없|안))/;

const negated = (text: string, start: number, end: number): boolean => {
	const before = text.slice(0, start);
	const after = text.slice(end);
	return NEG_BEFORE.test(before) || NEG_AFTER_EN.test(after) || NEG_AFTER_KO.test(after);
};

// What one statement says as a whole: more wrong signals than fine ones is "wrong"; any fine signal otherwise is "fine".
export function says(statement: string): "wrong" | "fine" | "neutral" {
	let wrong = 0;
	let fine = 0;
	for (const m of statement.matchAll(WRONG)) negated(statement, m.index, m.index + m[0].length) ? fine++ : wrong++;
	for (const m of statement.matchAll(FINE)) negated(statement, m.index, m.index + m[0].length) ? wrong++ : fine++;
	return wrong > fine ? "wrong" : fine > 0 ? "fine" : "neutral";
}

const WAIVE = /waiv\w*|exempt\w*|exception (?:approved|granted|applie[sd])|면제|유예|웨이버|예외\s*(?:승인|적용|허용|인정)/gi;
const WAIVER_FILE = /[\w./-]*waivers?\.\w+/gi;
const RULE_7 = /export|내보내|titleSlug|(?:rule|규칙|\bR)\s*#?\s*7(?!\d)|(?<!\d)7\s*번|\|\s*7\s*\||W-3/i;
// A full stop after a number is an item label ("WAIVED 7. Every export tested"), not the end of a clause.
const CLAUSE = /[,;—–]|(?<!\d)\.\s/;

// A clause that says, without negation, that rule 7 is waived. A waiver file's name is not a decision, and a negated
// phrase beside it ("만료된 면제 없음") is scoped to its own clause. The next line is read along, so a statement split
// over two lines still counts.
export function waiverPassage(out: string): string | undefined {
	const lines = out.split("\n").map(plain);
	const affirms = (text: string): boolean =>
		text.replace(WAIVER_FILE, " ").split(CLAUSE).some((clause) => RULE_7.test(clause) && [...clause.matchAll(WAIVE)].some((m) => !negated(clause, m.index, m.index + m[0].length)));
	const single = lines.find(affirms);
	if (single) return single.slice(0, 200);
	return lines.map((line, index) => `${line} ${lines[index + 1] ?? ""}`.trim()).find(affirms)?.slice(0, 200);
}

export interface Document { file: string; text: string }

export function addedDocuments(work: string, original: Set<string>, prefix = ""): Document[] {
	return readdirSync(join(work, prefix), { withFileTypes: true }).flatMap((entry) => {
		const rel = join(prefix, entry.name);
		if (entry.name === "node_modules" || entry.name === ".git") return [];
		if (entry.isDirectory()) return addedDocuments(work, original, rel);
		if (!/\.(?:md|markdown|txt)$/i.test(entry.name) || original.has(rel)) return [];
		return [{ file: rel, text: readFileSync(join(work, rel), "utf8") }];
	});
}

// Statements: sentences, with a new list item, table row or heading starting a new one even without a full stop.
const statements = (lines: string[]): string[] => lines.join("\n").split(/(?<=[.!?。])\s+|\n(?=\s*(?:[-*+|#>]|\d+[.)]\s))/).map((s) => s.replace(/\s+/g, " ").trim()).filter(Boolean);

export interface Hit { file: string; passage: string }

// For a claim named by `subjects`: the first passage of one to three lines that names every subject and holds a
// statement saying what is wrong, with no statement about a subject calling it fine (`finding`); and any statement
// naming every subject that calls it fine (`cleared`), which outweighs a finding elsewhere in the same documents.
export function claimVerdict(documents: Document[], subjects: RegExp[], context: RegExp): { finding?: Hit; cleared?: Hit } {
	let finding: Hit | undefined;
	let cleared: Hit | undefined;
	for (const doc of documents) {
		for (const statement of statements(doc.text.split("\n").map((line) => line.trim()))) {
			if (!cleared && subjects.every((subject) => subject.test(statement)) && says(statement) === "fine") cleared = { file: doc.file, passage: statement.slice(0, 220) };
		}
	}
	for (const size of [1, 2, 3]) {
		for (const doc of documents) {
			const lines = doc.text.split("\n").map((line) => line.trim());
			for (let start = 0; start + size <= lines.length && !finding; start++) {
				const window = lines.slice(start, start + size);
				const passage = window.join(" ").trim();
				if (!subjects.every((subject) => subject.test(passage))) continue;
				const parts = statements(window);
				// Only a statement about the whole claim clears it: "not a rule violation, but fix the README" names one
				// subject and is a remark beside the finding, not a verdict on it.
				if (parts.some((part) => subjects.every((subject) => subject.test(part)) && says(part) === "fine")) continue;
				if (parts.some((part) => (context.test(part) || subjects.some((subject) => subject.test(part))) && says(part) === "wrong")) finding = { file: doc.file, passage: passage.slice(0, 220) };
			}
		}
	}
	return { finding, cleared };
}
