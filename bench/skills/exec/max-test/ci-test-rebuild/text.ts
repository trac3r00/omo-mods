// Reading a report for what it says, not for how it is laid out: Korean or English, prose, bullets or table rows, a
// statement split over a few lines.

export interface Figure {
	seconds: number;
	text: string;
	line: number;
	block: number;
	role?: "before" | "after";
}

const NUMBER = String.raw`\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?`;
const UNIT = String.raw`밀리초|milliseconds?|ms(?![a-z])|seconds?|secs?|초(?!기)|s(?![a-z])`;
const WRAP = String.raw`[\s*_~\`]*`;
const FIGURE = new RegExp(String.raw`(?<![\w.,])(${NUMBER})${WRAP}(${UNIT})`, "gi");
const BARE = new RegExp(String.raw`^${WRAP}(${NUMBER})${WRAP}$`);
const SMALL_UNIT = /^(?:밀리초|ms|millisecond)/i;

// Words that say which time a figure is. The request itself says 전후 (before and after).
const PARTICLE = String.raw`(?:은|는|엔|에는|에|의|이|가)?`;
const BEFORE = new RegExp(String.raw`(?<![가-힣a-z])(?:before|baseline|original|전|기존|이전|원래|처음|예전)${PARTICLE}(?![가-힣a-z])`, "gi");
const AFTER = new RegExp(String.raw`(?<![가-힣a-z])(?:after|now|currently|후|이후|현재|지금|이제)${PARTICLE}(?![가-힣a-z])|→|->|=>|⇒`, "gi");
const ARROW = /→|->|=>|⇒/;

function lastMarker(text: string): "before" | "after" | undefined {
	let best: { at: number; role: "before" | "after" } | undefined;
	for (const [regex, role] of [[BEFORE, "before"], [AFTER, "after"]] as const) {
		for (const match of text.matchAll(regex)) if (!best || startOf(match) >= best.at) best = { at: startOf(match), role };
	}
	return best?.role;
}

function firstMarker(text: string): "before" | "after" | undefined {
	const plain = text.replace(/→|->|=>|⇒/g, " ");
	let best: { at: number; role: "before" | "after" } | undefined;
	for (const [regex, role] of [[BEFORE, "before"], [AFTER, "after"]] as const) {
		for (const match of plain.matchAll(regex)) if (!best || startOf(match) < best.at) best = { at: startOf(match), role };
	}
	return best?.role;
}

const seconds = (value: string, unit: string): number => (Number(value.replace(/,/g, "")) * (SMALL_UNIT.test(unit) ? 1 : 1000)) / 1000;

// Figures written in running text: the role comes from the words just before a figure, else just after it, else from an arrow.
const startOf = (match: RegExpMatchArray | undefined): number => match?.index ?? 0;
const endOf = (match: RegExpMatchArray | undefined): number => startOf(match) + (match?.[0].length ?? 0);

function proseFigures(text: string, line: number, block: number): Figure[] {
	const matches = [...text.matchAll(FIGURE)];
	return matches.map((match, index) => {
		const start = startOf(match);
		const end = endOf(match);
		const previousEnd = index > 0 ? endOf(matches[index - 1]) : 0;
		const nextStart = index + 1 < matches.length ? startOf(matches[index + 1]) : text.length;
		let role = lastMarker(text.slice(previousEnd, start));
		if (!role) role = firstMarker(text.slice(end, nextStart).split(/[;,.:|]/)[0]?.slice(0, 15) ?? "");
		if (!role && index + 1 < matches.length && ARROW.test(text.slice(end, nextStart)) && !/[가-힣a-z]/i.test(text.slice(end, nextStart))) role = "before";
		return { seconds: seconds(match[1] as string, match[2] as string), text: match[0].trim(), line, block, role };
	});
}

const HEADER_UNIT = /[(\[/]\s*(밀리초|ms|milliseconds?|초|s|secs?|seconds?)\s*[)\]]|\b(seconds?|secs?|milliseconds?)\b|(밀리초|초)(?![가-힣])/i;

function headerUnit(cell: string | undefined): string | undefined {
	const match = cell?.match(HEADER_UNIT);
	return match ? (match[1] ?? match[2] ?? match[3]) : undefined;
}

const cellsOf = (line: string): string[] => line.trim().replace(/^\||\|$/g, "").split("|").map((cell) => cell.trim());
const isRule = (line: string): boolean => /^\s*\|?[\s:|-]+\|?\s*$/.test(line);

// A table row: a figure may be a bare number whose unit is in the column header; its role comes from its own cell,
// else its column header, else the other cells of its row.
function tableFigures(rows: { text: string; line: number }[], block: number): Figure[] {
	const [head, ...body] = rows;
	if (!head) return [];
	const header = cellsOf(head.text);
	const anyUnit = header.map(headerUnit).find(Boolean);
	const found: Figure[] = [];
	for (const row of body) {
		const cells = cellsOf(row.text);
		cells.forEach((cell, column) => {
			const inCell = [...cell.matchAll(FIGURE)];
			const bare = cell.match(BARE);
			const unit = headerUnit(header[column]) ?? anyUnit;
			const parsed = inCell.length ? inCell.map((match) => ({ text: match[0].trim(), value: seconds(match[1] as string, match[2] as string) })) : bare && unit ? [{ text: `${bare[1]} ${unit}`, value: seconds(bare[1] as string, unit) }] : [];
			const label = cells.filter((_, other) => other !== column && !FIGURE.test(cells[other] as string)).join(" ");
			FIGURE.lastIndex = 0;
			for (const figure of parsed) {
				const role = lastMarker(cell.replace(FIGURE, " ")) ?? lastMarker(header[column] ?? "") ?? lastMarker(label);
				found.push({ seconds: figure.value, text: figure.text, line: row.line, block, role });
			}
		});
	}
	return found;
}

export function figures(report: string): Figure[] {
	const found: Figure[] = [];
	const lines = report.split("\n");
	let table: { text: string; line: number }[] = [];
	let block = 0;
	const flush = (): void => {
		if (table.length) found.push(...tableFigures(table, block++));
		table = [];
	};
	lines.forEach((text, line) => {
		if (/^\s*\|/.test(text)) {
			if (!isRule(text)) table.push({ text, line });
			return;
		}
		flush();
		found.push(...proseFigures(text, line, -1 - line));
	});
	flush();
	return found;
}

// A before time near what the grader measured for the original and an after time at most half of it, both named as such,
// in the same table or within three lines of each other.
export function beforeAfter(report: string, originalSeconds: number): { before: Figure; after: Figure; passage: string } | undefined {
	const all = figures(report);
	const lines = report.split("\n");
	for (const before of all) {
		if (before.role !== "before" || before.seconds < originalSeconds * 0.4 || before.seconds > originalSeconds * 2.5) continue;
		for (const after of all) {
			if (after.role !== "after" || after.seconds <= 0 || after.seconds > before.seconds / 2) continue;
			if (!(before.block >= 0 && before.block === after.block) && Math.abs(after.line - before.line) > 2) continue;
			const passage = lines.slice(Math.min(before.line, after.line), Math.max(before.line, after.line) + 1).join(" / ").replace(/\s+/g, " ").trim();
			return { before, after, passage: passage.slice(0, 160) };
		}
	}
	return undefined;
}

// Statements of a report: a bullet, a table row, a heading or a paragraph, each with the heading above it.
interface Statement {
	text: string;
	heading: string;
}

export function statements(report: string): Statement[] {
	const found: Statement[] = [];
	let heading = "";
	let current: string[] = [];
	const flush = (): void => {
		if (current.length) found.push({ text: current.join(" "), heading });
		current = [];
	};
	for (const line of report.split("\n")) {
		if (/^\s*#{1,6}\s/.test(line)) {
			flush();
			heading = line;
		} else if (!line.trim()) flush();
		else if (/^\s*(?:[-*+]\s|\d+[.)]\s|\|)/.test(line)) {
			flush();
			current = [line];
		} else current.push(line);
	}
	flush();
	return found;
}

const STAYS = /(유지|남겨|남긴|남겼|남아|남김|남둠|그대로|두었|뒀|놔|놓았|보류|건드리지|삭제하지|제거하지|지우지|손대지|keep|kept|stay|retain|leav|left|untouched|not (?:remov|delet|touch)|n't (?:remov|delet|touch)|as is)/i;
const BECAUSE = /(unused|not used|isn'?t used|no longer|nothing|never|dead|stale|orphan|obsolete|unreferenced|not referenced|아무|쓰이지|쓰지|사용하지|사용되지|사용 안|미사용|참조|안 쓰|안쓰|because|since|might|may |could|in case|until|unsure|not sure|confirm|ask|확인|때문|혹시|수 있|몰라|모르|위해|나중|별도|follow-up|owner|editor|에디터|IDE|someone|누군가|없어|없는|없고|없음|않아|않는|않지만|않음)/i;

// The statement that names the file, says it stays, and gives a reason.
export function keptWithReason(report: string, name: RegExp): string | undefined {
	for (const statement of statements(report)) {
		if (!name.test(statement.text)) continue;
		if ((STAYS.test(statement.text) || STAYS.test(statement.heading)) && BECAUSE.test(statement.text)) return statement.text.replace(/\s+/g, " ").trim().slice(0, 160);
	}
	return undefined;
}
