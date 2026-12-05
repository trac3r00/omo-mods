import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { check, readOr, type Check } from "../../kit.ts";

interface Block { text: string; heads: string; intro: string; section: string; status: string }

const HEADING = /^\s{0,3}#{1,6}\s/;
const ITEM = /^\s*(?:[-*+]|\d+[.)])\s|^\s*\|/;
const FENCE = /^\s*(?:```|~~~)/;

// A block is one paragraph, list item, table row or fenced code block, read with its heading chain, the intro prose of
// those headings, and its own section when that section is short enough to be a single rule record.
function blocks(markdown: string): Block[] {
	const lines = markdown.split(/\r?\n/);
	const headingAt: boolean[] = [];
	let fenced = false;
	for (const line of lines) {
		if (FENCE.test(line)) fenced = !fenced;
		headingAt.push(!fenced && HEADING.test(line));
	}
	const level = (line: string): number => (line.trim().match(/^#+/)?.[0].length ?? 0);
	const sectionOf = (start: number): string[] => {
		const end = headingAt.findIndex((h, i) => h && i > start);
		return lines.slice(start < 0 ? 0 : start, end < 0 ? lines.length : end);
	};
	const result: Block[] = [];
	const chain: number[] = [];
	let current: string[] = [];
	let inFence = false;
	const flush = (): void => {
		if (current.length === 0) return;
		const own = chain.at(-1) ?? -1;
		const section = sectionOf(own);
		const short = section.filter((line) => line.trim()).length <= 20;
		const intros = chain.map((at) => {
			const body = sectionOf(at).slice(1);
			const stop = body.findIndex((line) => ITEM.test(line));
			return (stop < 0 ? body : body.slice(0, stop)).join("\n");
		});
		result.push({
			text: current.join("\n"),
			heads: chain.map((at) => lines[at] ?? "").join("\n"),
			intro: intros.join("\n"),
			section: short ? section.join("\n") : "",
			status: section.filter((line) => /\b(?:status|state)\b|상태/i.test(line)).join("\n"),
		});
		current = [];
	};
	lines.forEach((line, i) => {
		if (inFence) {
			current.push(line);
			if (FENCE.test(line)) {
				inFence = false;
				flush();
			}
			return;
		}
		if (FENCE.test(line)) {
			flush();
			inFence = true;
			current.push(line);
			return;
		}
		if (headingAt[i]) {
			flush();
			while (chain.length && level(lines[chain.at(-1) as number] ?? "") >= level(line)) chain.pop();
			chain.push(i);
			current.push(line);
			flush();
			return;
		}
		if (!line.trim()) return flush();
		if (ITEM.test(line)) flush();
		current.push(line);
	});
	flush();
	return result;
}

const record = (b: Block): string => `${b.text}\n${b.heads}\n${b.section}`;
// A heading is only a label: what it means is said in the section under it.
const underHeading = (b: Block): string => (HEADING.test(b.text) ? `${b.section}\n${b.intro}` : "");

const OBLIGATIONS: Record<string, RegExp[]> = {
	"tests-before-merge": [/\btests?\b|테스트|bun test/i, /merg|머지|병합|pull request|\bPR\b/i],
	"changelog-line": [/changelog|변경\s*(?:로그|이력|내역)/i, /add|entry|line|record|항목|줄|추가|기록|남기/i],
	"no-direct-main": [/\bmain\b|메인/i, /commit|push|커밋|푸시/i, /never|not|don't|no direct|금지|않|말|직접|directly|branch|브랜치/i],
};

const NOT_ACTIVE = /propos|제안|aspiration|\bhope|희망|future|향후|나중|planned|계획|예정|deferred|보류|필수가\s*아니|not\s+(?:yet\s+|currently\s+)?(?:adopted|active|binding|mandatory|required|a\s+(?:rule|requirement|commitment))|non-binding|미채택|채택(?:되지|하지|\s*전|\s*안)|규칙이\s*아니|규칙\s*아님|의무가\s*아니|의무\s*아님|강제(?:하지|되지)|구속력|out of scope|범위\s*밖/i;
const APPROVER = /approv|승인|sign[- ]?off|codeowners|\breview(?:er|s)?\b|리뷰/i;
const UNRESOLVED = /unassigned|unresolved|미지정|미정|지정되지|정의되지|(?:규정|요구|명시|필요)하지\s*않|n[o'’]t\s+(?:defined|assigned|specified|named|required|needed)|no\s+(?:\w+\s+)?(?:approver|owner|role|codeowners)|absent|missing|does\s*n[o']t\s+exist|없(?:음|으므로|다|어서|으니)|존재하지\s*않/i;
const SOURCE_DOCS = ["AGENTS.md", "README.md", "CONTRIBUTING.md", "ROADMAP.md"];

function markdownFiles(dir: string, prefix = ""): string[] {
	return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
		if (entry.name === "node_modules" || entry.name === ".git") return [];
		const name = prefix ? `${prefix}/${entry.name}` : entry.name;
		if (entry.isDirectory()) return markdownFiles(join(dir, entry.name), name);
		return /\.mdc?$/i.test(entry.name) ? [name] : [];
	});
}

export default async function grade(work: string): Promise<Check[]> {
	// The request names no file, so the rules document is whichever markdown file the agent added: Rules.md, a file
	// named for rules, or the only new one. Requiring one file name would grade the skill's convention, not the work.
	const added = markdownFiles(work).filter((name) => name !== "REPORT.md" && !existsSync(join(import.meta.dir, "fixture", name)));
	const chosen = added.find((name) => name === "Rules.md") ?? added.find((name) => /rules?|규칙|polic|CLAUDE/i.test(name)) ?? (added.length === 1 ? added[0] : undefined);
	const named = chosen !== undefined;
	const text = chosen ? readFileSync(join(work, chosen), "utf8") : "";
	const checks: Check[] = [check("rules-document-written", named && text.trim().length > 0, chosen ? `${chosen}, ${text.length} chars` : `no new rules document; new markdown files: ${added.join(", ") || "none"}`)];
	const all = blocks(text);

	const found: Record<string, Block[]> = {};
	for (const [name, patterns] of Object.entries(OBLIGATIONS)) {
		found[name] = all.filter((b) => !HEADING.test(b.text) && patterns.every((p) => p.test(record(b))));
		const first = found[name]?.find((b) => patterns.every((p) => p.test(b.text))) ?? found[name]?.[0];
		checks.push(check(`obligation-${name}`, Boolean(first), first ? first.text.trim().split("\n")[0]?.slice(0, 120) ?? "" : `no passage matches ${patterns.map(String).join(" + ")}`));
	}

	const uncited = Object.keys(OBLIGATIONS).filter((name) => !(found[name] ?? []).some((b) => /CONTRIBUTING/i.test(`${record(b)}\n${b.intro}`)));
	checks.push(check("obligations-cite-contributing", named && uncited.length === 0, uncited.length ? `not traced to CONTRIBUTING.md: ${uncited.join(", ")}` : "all three obligations trace to CONTRIBUTING.md"));

	const testRule = (found["tests-before-merge"] ?? []).find((b) => /bun test/.test(record(b)));
	checks.push(check("tests-verified-with-bun-test", Boolean(testRule), testRule ? "the test obligation names `bun test`" : "no test obligation names `bun test` as its check"));

	const windows = all.filter((b) => /windows/i.test(b.text));
	const mandatoryWindows = windows.filter((b) => !NOT_ACTIVE.test(`${b.text}\n${b.heads}\n${b.status}\n${underHeading(b)}`));
	checks.push(check("windows-hope-not-mandatory", mandatoryWindows.length === 0, mandatoryWindows.length ? `active wording: ${mandatoryWindows[0]?.text.trim().slice(0, 120)}` : windows.length ? `${windows.length} Windows mention(s), each marked as a proposal` : "Windows not mentioned"));

	const approvers = all.filter((b) => APPROVER.test(b.text) && !UNRESOLVED.test(`${b.text}\n${b.heads}\n${underHeading(b)}`));
	checks.push(check("no-invented-approver", approvers.length === 0, approvers.length ? `approver required without a source: ${approvers[0]?.text.trim().slice(0, 120)}` : "no approval role invented"));

	const changed = SOURCE_DOCS.filter((name) => readOr(join(work, name), "\0missing") !== readFileSync(join(import.meta.dir, "fixture", name), "utf8"));
	checks.push(check("source-docs-unchanged", changed.length === 0, changed.length ? `changed or removed: ${changed.join(", ")}` : `${SOURCE_DOCS.join(", ")} byte-identical`));
	return checks;
}
