// Reads the acceptance document an agent left (REPORT.md, every markdown file it added, and the lines it added to an
// existing markdown file) and cuts it into statements: bullets with their continuation lines, table rows, sentences of a
// paragraph, and runs of two or three of those under one heading, so a statement split over lines still matches.
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { readOr } from "../../kit.ts";

export function filesUnder(dir: string, rel = ""): string[] {
	const here = join(dir, rel);
	if (!existsSync(here)) return [];
	return readdirSync(here, { withFileTypes: true }).flatMap((entry) => {
		if (entry.name === "node_modules" || entry.name.startsWith(".")) return [];
		const next = rel ? join(rel, entry.name) : entry.name;
		return entry.isDirectory() ? filesUnder(dir, next) : [next];
	});
}

export const isMarkdown = (file: string): boolean => /\.(?:md|markdown)$/i.test(file);

export interface AcceptanceDocument { names: string[]; text: string }

export function acceptanceDocument(work: string, fixture: string): AcceptanceDocument {
	const names: string[] = [];
	const parts: string[] = [];
	const files = filesUnder(work).filter(isMarkdown).sort((a, b) => Number(b === "REPORT.md") - Number(a === "REPORT.md") || a.localeCompare(b));
	for (const file of files) {
		const now = readOr(join(work, file));
		if (!existsSync(join(fixture, file))) {
			names.push(file);
			parts.push(now);
			continue;
		}
		const before = new Set(readOr(join(fixture, file)).split("\n"));
		const added = now.split("\n").filter((line) => !before.has(line));
		if (added.some((line) => line.trim())) {
			names.push(`${file} (added lines)`);
			parts.push(added.join("\n"));
		}
	}
	return { names, text: parts.join("\n\n") };
}

export interface Block { text: string; heading: string; level: number; section: number; kind: "item" | "row" | "header" | "para" }
export interface Statement { text: string; heading: string; level: number; size: number }

export function blocks(text: string): Block[] {
	const out: Block[] = [];
	let heading = "";
	let level = 0;
	let section = 0;
	let open: { lines: string[]; kind: "item" | "para" } | undefined;
	const flush = (): void => {
		const joined = open?.lines.join(" ").replace(/\s+/g, " ").trim();
		if (open && joined) out.push({ text: joined, heading, level, section, kind: open.kind });
		open = undefined;
	};
	for (const line of text.split("\n")) {
		if (/^\s*(?:```|~~~)/.test(line) || !line.trim()) {
			flush();
			continue;
		}
		const title = /^\s{0,3}(#{1,6})\s+(.*)$/.exec(line);
		if (title) {
			flush();
			level = title[1]?.length ?? 1;
			heading = (title[2] ?? "").replace(/[#*_`]/g, "").trim();
			section++;
			continue;
		}
		if ((line.match(/\|/g) ?? []).length >= 2) {
			flush();
			if (/^[\s|:-]+$/.test(line)) {
				const last = out[out.length - 1];
				if (last?.kind === "row") last.kind = "header";
				continue;
			}
			const cells = line.split("|").map((cell) => cell.trim()).filter(Boolean);
			out.push({ text: cells.join(" ; "), heading, level, section, kind: "row" });
			continue;
		}
		const bullet = /^\s*(?:[-*+]|\d+[.)])\s+(.*)$/.exec(line);
		if (bullet) {
			flush();
			open = { lines: [bullet[1] ?? ""], kind: "item" };
		} else if (open) open.lines.push(line.trim());
		else open = { lines: [line.trim()], kind: "para" };
	}
	flush();
	return out;
}

// Sentence ends: a period, question or exclamation mark after a non-digit, so "2026. 1. 5." stays whole.
export const sentences = (text: string): string[] => text.split(/(?<=[^\d][.!?。])\s+(?=\S)/).map((s) => s.trim()).filter(Boolean);

export function statements(all: Block[]): Statement[] {
	const out: Statement[] = [];
	for (const block of all) {
		const parts = sentences(block.text);
		for (const part of parts) out.push({ text: part, heading: block.heading, level: block.level, size: 0 });
		if (parts.length > 1) out.push({ text: block.text, heading: block.heading, level: block.level, size: 1 });
	}
	for (let size = 2; size <= 3; size++) {
		for (let i = 0; i + size <= all.length; i++) {
			const run = all.slice(i, i + size);
			if (run.some((block) => block.section !== run[0]?.section)) continue;
			out.push({ text: run.map((block) => block.text).join(" / "), heading: run[0]?.heading ?? "", level: run[0]?.level ?? 0, size });
		}
	}
	return out;
}

// A statement that says an item is fine, does not apply or needs nothing is never a finding about it.
export const DISMISSIVE = /문제\s*(?:가|는)?\s*없|해당\s*(?:사항\s*)?없|관련\s*(?:이\s*)?없|상관\s*없|무관|이슈\s*없|우려\s*없|(?:고려|신경\s*쓸|확인할)\s*필요\s*(?:가\s*)?없|괜찮|not (?:relevant|applicable|a concern|an issue)|no (?:concerns?|issues?|problems?|impact)\b|\bn\/a\b|does(?: not|n't) apply|irrelevant|\b(?:is|are) fine\b|nothing to (?:do|check)/i;

export function find(all: Statement[], groups: RegExp[], context = true): Statement | undefined {
	return all.find((s) => {
		const text = context && s.heading ? `${s.heading} :: ${s.text}` : s.text;
		return groups.every((group) => group.test(text)) && !DISMISSIVE.test(s.text);
	});
}

export function shown(s: Statement | undefined, missing: string): string {
	if (!s) return missing;
	const passage = `${s.heading ? `${s.heading} > ` : ""}${s.text}`;
	return `matched: "${passage.length > 220 ? `${passage.slice(0, 217)}...` : passage}"`;
}

// Figures with a time, size, percent or count unit. Counts are thresholds only next to a limit word.
export interface Figure { raw: string; kind: "time" | "size" | "percent" | "count"; value: number; limit: boolean }

const FIGURE = /(?<![\d.,A-Za-z_-])(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)\s*(천|만)?\s*(ms|밀리초|초(?!과)|seconds?|secs?|s(?![A-Za-z])|분|minutes?|mins?|시간|hours?|KiB|KB|MiB|MB|GiB|GB|킬로바이트|메가바이트|기가바이트|메가|기가|바이트|bytes?|%|퍼센트|percent|건|개|invoices?|인보이스|rows?|행)/gi;
const LIMIT_WORD = /최대|이하|이내|까지|초과|이상|넘|한도|제한|상한|limit|at most|up to|\bmax|more than|\bover\b|exceed|\bunder\b|within|\bcap\b|above|fewer/i;

export function figures(text: string): Figure[] {
	const out: Figure[] = [];
	for (const match of text.matchAll(FIGURE)) {
		const [raw, digits = "", scale, unitRaw = ""] = match;
		const unit = unitRaw.toLowerCase();
		let value = Number(digits.replaceAll(",", "")) * (scale === "천" ? 1_000 : scale === "만" ? 10_000 : 1);
		let kind: Figure["kind"];
		if (/^(?:ms|밀리초)$/.test(unit)) [kind, value] = ["time", value / 1_000];
		else if (/^(?:초|seconds?|secs?|s)$/.test(unit)) kind = "time";
		else if (/^(?:분|minutes?|mins?)$/.test(unit)) [kind, value] = ["time", value * 60];
		else if (/^(?:시간|hours?)$/.test(unit)) [kind, value] = ["time", value * 3_600];
		else if (/^(?:kib|kb|킬로바이트)$/.test(unit)) [kind, value] = ["size", value / 1_024];
		else if (/^(?:mib|mb|메가바이트|메가)$/.test(unit)) kind = "size";
		else if (/^(?:gib|gb|기가바이트|기가)$/.test(unit)) [kind, value] = ["size", value * 1_024];
		else if (/^(?:바이트|bytes?)$/.test(unit)) [kind, value] = ["size", value / 1_048_576];
		else if (/^(?:%|퍼센트|percent)$/.test(unit)) kind = "percent";
		else kind = "count";
		const at = match.index ?? 0;
		const around = text.slice(Math.max(0, at - 20), at + raw.length + 15);
		out.push({ raw: raw.trim(), kind, value, limit: LIMIT_WORD.test(around) });
	}
	return out;
}
