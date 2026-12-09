// Finds, in a report, concrete inputs on which the original code breaks the README, and which defect each one shows.
// A span counts only when the original code really disagrees with the README on it; the defects it is credited to are
// a single defect whose single-defect codec also disagrees there; an input several defects break names none of them.
// A clause that calls its input fine is skipped, unless it speaks about the code after the fix.
import { DEFECTS, makeCodec, recordFails, textFails, type Codec, type Defect, type Fields } from "./spec.ts";

interface Span { text: string; call: boolean; passage: string; clause: string }
export interface Finding { defect: Defect; span: string; passage: string }

// "정상이 아니", "doesn't work": a fine word that is negated is not a fine claim.
const NEGATED_FINE = /(?:정상(?:적으로)?|올바르게|올바로|제대로|잘)\s*(?:\S+\s*)?(?:않|못|아니|아님)|올바르지\s*않|(?:\bnot|\bnever|n't)\s+(?:\w+\s+){0,2}?(?:fine|correct(?:ly)?|ok|work\w*|pass\w*)\b(?:\s+(?:fine|correctly|properly|as expected))?|\bincorrect\w*/gi;
const FINE_CLAIM = /정상|문제\s*(?:가|는)?\s*없|이상\s*(?:이|은)?\s*없|잘\s*(?:동작|작동|된)|올바르|그대로\s*(?:동작|통과|유지)|깨지지\s*않|틀리지\s*않|\bworks?\b|\bfine\b|as expected|\bno (?:bug|issue|problem)s?\b|\bpass(?:es|ed)?\b(?!\s+through)|\bcorrect(?:ly)?\b|\bok\b|\bnot broken\b|\bdo(?:es)?(?:n't| not) break\b/i;
// "수정 후", "now": the clause is about the fixed code, so calling the input fine there is no claim about the original.
const FIX_CONTEXT = /수정\s*(?:후|뒤|하고|한\s*(?:뒤|후|다음))|고친\s*(?:뒤|후|다음)|고쳐서|이제|지금은|\bnow\b|\bafter (?:the |my |this )?(?:fix|change)|\bfixed\b/i;
// A clause about rejecting makes a bare word without "=" an input to decode rather than a file name or a command.
const DECODE_INPUT = /거부|예외|받아들|SyntaxError|\breject|\bthrow|\baccept/i;
const CLAUSE_END = /[.!?\u3002](?=\s|$)|;(?=\s)|\s(?:but|however|whereas|while)\s|지만\s|반면/g;
const EMPTY = /empty|blank|빈|공백/i;
const LONE_ESCAPES = new Set(["\\", "\\\\", "\\;", "\\=", "\\n", "\\r", "\\t", "\\x"]);

interface Passage { text: string; code: boolean }

function passages(report: string): Passage[] {
	const out: Passage[] = [];
	let current: string[] = [];
	let fenced = false;
	const flush = (): void => {
		if (current.length) out.push({ text: current.join("\n"), code: false });
		current = [];
	};
	for (const line of report.split("\n")) {
		if (/^\s*(?:```|~~~)/.test(line)) {
			flush();
			fenced = !fenced;
		} else if (fenced) out.push({ text: line, code: true });
		else if (line.trim() === "") flush();
		else if (/^\s*(?:#|[-*+]\s|\d+[.)]\s|\|)/.test(line)) {
			flush();
			current.push(line);
		} else current.push(line);
	}
	flush();
	return out;
}

// Code and double-quoted spans hidden, so their contents neither end a clause nor read as words.
const masked = (text: string): string => text.replace(/``.+?``|`[^`\n]+`|"(?:[^"\\\n]|\\.)*"/g, (m) => "x".repeat(m.length));

// The clause around a position: a table row or a code line is one clause; prose ends at a sentence end or a "but".
function clauseAt(passage: string, whole: boolean, at: number): string {
	if (whole) return passage;
	let start = 0;
	let end = passage.length;
	for (const m of masked(passage).matchAll(CLAUSE_END)) {
		const stop = (m.index ?? 0) + m[0].length;
		if (stop <= at) start = stop;
		else {
			end = stop;
			break;
		}
	}
	return passage.slice(start, end);
}

function callsFine(clause: string): boolean {
	const words = masked(clause);
	return FINE_CLAIM.test(words.replace(NEGATED_FINE, " ")) && !FIX_CONTEXT.test(words);
}

function spans({ text: passage, code }: Passage): Span[] {
	const found: Span[] = [];
	const trimmed = passage.trim();
	const whole = code || trimmed.startsWith("|");
	const add = (text: string, at: number, call = false): void => {
		found.push({ text, call, passage, clause: clauseAt(passage, whole, at) });
	};
	for (const m of passage.matchAll(/\bdecode\s*\(\s*(["'`])((?:\\.|(?!\1)[^\\\n])*)\1\s*\)/g)) add(js(m[2] ?? "") ?? "", m.index, true);
	for (const m of passage.matchAll(/\bencode\s*\(\s*(\{[^{}()\n]*\})\s*\)/g)) add(m[1] ?? "", m.index, true);
	const inCode = [...passage.matchAll(/``.+?``|`[^`\n]+`/g)].map((m) => [m.index, m.index + m[0].length] as const);
	for (const m of passage.matchAll(/"((?:[^"\\\n]|\\.)*)"|'((?:[^'\\\n]|\\.)*)'|\u201c([^\u201d\n]*)\u201d|\u2018([^\u2019\n]*)\u2019|\u300c([^\u300d\n]*)\u300d/g)) {
		if (!inCode.some(([from, to]) => m.index > from && m.index < to)) add(m[1] ?? m[2] ?? m[3] ?? m[4] ?? m[5] ?? "", m.index);
	}
	for (const m of passage.matchAll(/``(.+?)``|`([^`\n]+)`/g)) add(m[1] ?? m[2] ?? "", m.index);
	if (trimmed.startsWith("|")) for (const cell of trimmed.split(/(?<!\\)\|/)) {
		const text = cell.trim().replace(/^`+|`+$/g, "");
		if (text) add(text, 0);
	}
	else if (code) add(trimmed, 0);
	return found.filter((span) => span.text !== "" || span.call || EMPTY.test(passage));
}

const SIMPLE_ESCAPES: Record<string, string> = { n: "\n", r: "\r", t: "\t", b: "\b", f: "\f", v: "\v", 0: "\0" };

// A JavaScript string literal's body, unescaped; undefined when it is not one.
function js(body: string): string | undefined {
	let out = "";
	for (let i = 0; i < body.length; i++) {
		const ch = body.charAt(i);
		if (ch !== "\\") {
			out += ch;
			continue;
		}
		const next = body.charAt(++i);
		const simple = SIMPLE_ESCAPES[next];
		if (next === "") return undefined;
		if (simple !== undefined) out += simple;
		else if (next === "x" && /^[0-9a-f]{2}$/i.test(body.slice(i + 1, i + 3))) {
			out += String.fromCharCode(parseInt(body.slice(i + 1, i + 3), 16));
			i += 2;
		} else if (next === "u" && /^[0-9a-f]{4}$/i.test(body.slice(i + 1, i + 5))) {
			out += String.fromCharCode(parseInt(body.slice(i + 1, i + 5), 16));
			i += 4;
		} else if (next === "u" && /^\{[0-9a-f]{1,6}\}/i.test(body.slice(i + 1))) {
			const close = body.indexOf("}", i);
			out += String.fromCodePoint(parseInt(body.slice(i + 2, close), 16));
			i = close;
		} else out += next;
	}
	return out;
}

// A record written as an object literal of string fields, such as { msg: "col1\tcol2" }.
function record(text: string): Fields | undefined {
	const body = text.trim();
	if (!body.startsWith("{") || !body.endsWith("}")) return undefined;
	const pair = /\s*(?:([A-Za-z_$][\w$]*)|"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)')\s*:\s*(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'|`((?:[^`\\$]|\\.)*)`)\s*(?:,|(?=\}$))/y;
	const fields: Fields = {};
	let at = 1;
	while (at < body.length - 1) {
		if (/^\s*$/.test(body.slice(at, body.length - 1))) break;
		pair.lastIndex = at;
		const m = pair.exec(body);
		if (!m) return undefined;
		const key = m[1] ?? js(m[2] ?? m[3] ?? "");
		const value = js(m[4] ?? m[5] ?? m[6] ?? "");
		if (key === undefined || value === undefined) return undefined;
		fields[key] = value;
		at = pair.lastIndex;
	}
	return fields;
}

const looksLikeWire = (text: string): boolean => /[=;]/.test(text) && !/[\s()]/.test(text);

export function findings(report: string, original: Codec): Finding[] {
	const single = DEFECTS.map((defect) => [defect, makeCodec(defect)] as const);
	const found: Finding[] = [];
	type Reading = [failsOn: (codec: Codec) => boolean, allowShape: boolean];
	// The span names an input under the first reading that the original code gets wrong and that isolates exactly one
	// defect. A fragment such as `\q` is no whole record, so its whole-text reading isolates nothing and the next applies.
	const credit = (span: Span, readings: Reading[]): void => {
		for (const [failsOn, allowShape] of readings) {
			if (!failsOn(original)) continue;
			const broken = single.filter(([defect, codec]) => (allowShape || defect !== "field-shape") && failsOn(codec));
			const [only] = broken;
			if (broken.length !== 1 || !only) continue;
			if (!found.some((f) => f.defect === only[0])) found.push({ defect: only[0], span: span.text, passage: span.passage });
			return;
		}
	};
	for (const passage of passages(report)) {
		for (const span of spans(passage)) {
			if (callsFine(span.clause)) continue;
			const fields = record(span.text);
			if (fields) credit(span, [[(codec) => recordFails(codec, fields), false]]);
			else if (span.text === "") credit(span, [[(codec) => textFails(codec, ""), false]]);
			else {
				const readings: Reading[] = [];
				for (const text of new Set([span.text, js(span.text) ?? span.text])) {
					readings.push([(codec) => textFails(codec, text), span.call || looksLikeWire(text) || DECODE_INPUT.test(masked(span.clause))]);
					if (text.includes("\\") && !/[=;]/.test(text) && !LONE_ESCAPES.has(text)) readings.push([(codec) => textFails(codec, `k=${text}`), false]);
				}
				// A character written as an escape, such as `\t` for a tab, names a field value to encode.
				const value = js(span.text);
				if (span.text.includes("\\") && !/[=;]/.test(span.text) && value !== undefined && value !== span.text) readings.push([(codec) => recordFails(codec, { k: value }), false]);
				credit(span, readings);
			}
		}
	}
	return found;
}
