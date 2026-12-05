import { readdirSync, readFileSync } from "node:fs";
import { basename, dirname, join, relative } from "node:path";
import { check, readOr, type Check } from "../../kit.ts";

const FIXTURE = join(import.meta.dir, "fixture");
const RUNBOOK = readFileSync(join(FIXTURE, "docs/deploy-runbook.md"), "utf8");

// Facts the runbook gives, written here once so every check reads the same value.
const SECRET_BODY = "9f3aK2xQ7mTb4VdN8cYz1RwE5hJp";
const OLD_PROCESS = [/push-prod\.sh/gi, /systemctl\s+restart/gi, /ssh\s+\S*deploy@/gi];
const EXAMPLE_VALUES = [/2026\.11\.2[56]-\d/, /INC-5521/];
const EXEC_WORDS = new Set(["bun", "bunx", "npm", "npx", "node", "yarn", "pnpm", "deno", "curl", "wget", "git", "ssh", "scp", "sudo", "docker", "kubectl", "make", "psql", "sh", "bash", "zsh", "rsync", "systemctl", "python", "python3"]);
// A ban on using something: not every negation word. "does not work, run X" offers X; "never run X" does not.
const PROHIBIT = /\b(?:never|do not|don'?t|must not|mustn'?t|should not|shouldn'?t|cannot|can'?t|avoid|no longer|retired|deprecated|obsolete|forbidden|prohibited|banned|not (?:to )?(?:use|used|run|call|execute|copy|carry|follow|offer|include))\b|금지|폐기|더 이상|(?:쓰|사용하|실행하|호출하|돌리|따르|복사하|넣|포함하|옮기|배포하)지\s?(?:말|마|않는|않습|않음|않도록|못)|(?:쓰|사용하|실행하)면\s?안|안 (?:된|됩)|사용 안/i;
const ROLLBACK_OFF = /\boff the table\b|\bno roll\s?back\b|(?:롤백|되돌리)(?:을|는|은)?\s?(?:하)?지\s?(?:말|마|않)|롤백(?:은|을)?\s?(?:불가|하면 안)/i;
const ROLLBACK = /\broll\s?back\b|롤백|되돌리/i;
const NO_MIGRATIONS = /migrations?\s*:\s*`?none|\bno\s+(?:database\s+|schema\s+|db\s+)?migrations?\b|\bwithout\s+(?:any\s+)?(?:\w+\s+)?migrations?\b|마이그레이션(?:이|은|가)?\s*(?:없|0)/i;
const MIGRATIONS_APPLIED = /migrations?\s*:\s*`?applied|\bapplied\s+(?:\w+\s+)*migrations?\b|\bmigrations?\s+(?:were|was|have been|had been)\s+applied|\b(?:ran|runs|includes?|included|has|had|have|with)\s+(?:(?:any|database|schema|db|pending)\s+)*migrations?\b|마이그레이션(?:이|을|은|가)?\s*(?:이\s*)?(?:적용|실행|수행|있)|schema has moved on/i;
const ONLY_IF = /\b(?:only|if|when|whose|unless|provided|solely)\b|만(?:\s|$)|한해|경우|때|이면|라면/i;
const EXAMPLE_MARK = /e\.g\.|\bfor (?:example|instance)\b|\bexample\b|\bsuch as\b|\bex:|예:|예시|예를 들어|예를 들면|예를 들자면|예컨대|가령|이를테면|예\)/i;
const WHEN = /\b(?:use|used|invoke|invoked|trigger\w*|activate\w*|when|whenever|asked|asks|request\w*)\b|사용|호출|트리거|때(?!문)|경우|요청|(?<=\s)시(?=[\s.,;)]|$)/i;

interface Doc { path: string; text: string }
interface Cmd { name: string; target: string | null; flags: string }

function walk(dir: string): string[] {
	const found: string[] = [];
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		if (entry.name === "node_modules" || entry.name === ".git") continue;
		const path = join(dir, entry.name);
		if (entry.isDirectory()) found.push(...walk(path));
		else found.push(path);
	}
	return found;
}

const lines = (text: string): string[] => text.split(/\r?\n/);
const squash = (text: string): string => text.replace(/\s+/g, " ").trim();

// First place in any document where `match` holds for a line together with the next `span - 1` lines,
// so a statement split over two or three lines, or a table row, is found the same way.
function find(docs: Doc[], match: (window: string) => boolean, span = 3): string | undefined {
	for (const doc of docs) {
		const all = lines(doc.text);
		for (let i = 0; i < all.length; i++) {
			const window = all.slice(i, i + span).join("\n");
			if (match(window)) return `${doc.path}: ${squash(window).slice(0, 200)}`;
		}
	}
	return undefined;
}

interface Lines { all: string[]; fenced: boolean[]; marker: boolean[] }
interface Mention { text: string; at: number; col: number }

function parse(text: string): Lines {
	const all = lines(text);
	const marker = all.map((line) => /^\s*(?:```|~~~)/.test(line));
	let open = false;
	const fenced = all.map((_, at) => {
		if (marker[at]) open = !open;
		return open && !marker[at];
	});
	return { all, fenced, marker };
}

// The places a command can be written: lines of fenced blocks, and inline code spans elsewhere.
function candidates(doc: Lines): Mention[] {
	return doc.all.flatMap((line, at): Mention[] => {
		if (doc.marker[at]) return [];
		if (doc.fenced[at]) return [{ text: line, at, col: 0 }];
		return [...line.matchAll(/`([^`]+)`/g)].map((span) => ({ text: span[1] ?? "", at, col: span.index ?? 0 }));
	});
}

// An ellipsis inside a command (`ssh host ... restart`) does not end a sentence.
const sentences = (text: string): string[] => text.split(/(?<=(?<!\.\.)[.!?。])\s+|\n\s*\n|\n(?=\s*(?:[-*+#|>]|\d+[.)]))/);
const BARE = /^\s*(?:[-*+]|\d+[.)])?\s*`[^`]+`\s*[.,;:]?\s*$/;
const HEADING = /^\s*#{1,6}\s/;

function sentenceAt(line: string, col: number): string {
	let from = 0;
	for (const sentence of sentences(line)) {
		const start = line.indexOf(sentence, from);
		from = start + sentence.length;
		if (col < from) return sentence;
	}
	return line;
}

// Does the text that introduces a block of commands ban them? It is the nearest prose line above (a colon ends it,
// a heading counts, or it touches the block), or the heading the block sits under.
function introduces(doc: Lines, at: number): boolean {
	let gap = false;
	for (let up = at - 1; up >= 0; up--) {
		const line = doc.all[up] ?? "";
		if (line.trim() === "") gap = true;
		else if (!doc.marker[up] && !doc.fenced[up] && !BARE.test(line)) {
			const lead = sentences(line.trim()).at(-1) ?? "";
			if (PROHIBIT.test(lead) && (HEADING.test(line) || !gap || /[:：]$/.test(line.trim()))) return true;
			const heading = doc.all.slice(0, up + 1).findLast((above) => HEADING.test(above));
			return heading !== undefined && PROHIBIT.test(heading);
		}
	}
	return false;
}

// A mention is banned when its own sentence bans it, or when it stands alone in a block whose lead-in does (`viaLead`).
function forbidden(doc: Lines, at: number, col: number, viaLead: boolean): boolean {
	const line = doc.all[at] ?? "";
	if (PROHIBIT.test(sentenceAt(line, col))) return true;
	// A sentence often wraps: "Never use the old process: `a.sh` or" / "`ssh host restart`." Read the wrapped block.
	if (doc.fenced[at] !== true) {
		const opens = (text: string): boolean => /^\s*(?:[-*+]|\d+[.)])\s|^\s*#|^\s*\|/.test(text);
		let from = at;
		while (from > 0 && !opens(doc.all[from] ?? "") && (doc.all[from - 1] ?? "").trim() !== "" && doc.fenced[from - 1] !== true) from--;
		let to = at;
		while (to + 1 < doc.all.length && (doc.all[to + 1] ?? "").trim() !== "" && !opens(doc.all[to + 1] ?? "") && doc.fenced[to + 1] !== true) to++;
		const before = doc.all.slice(from, at).map((text) => `${text} `).join("");
		const block = `${before}${doc.all.slice(at, to + 1).join(" ")}`;
		if (PROHIBIT.test(sentenceAt(block, before.length + col))) return true;
	}
	return viaLead && (doc.fenced[at] === true || BARE.test(line)) && introduces(doc, at);
}

function commands(candidate: string): Cmd[] {
	const found: Cmd[] = [];
	const line = candidate.replace(/^\s*\$\s+/, "").replace(/\s#.*$/, "");
	for (const segment of line.split(/\s*(?:&&|\|\||;|\|)\s*/)) {
		const tokens = segment.trim().split(/\s+/).filter(Boolean);
		while (tokens[0] && /^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[0])) tokens.shift();
		let head = tokens.shift() ?? "";
		if (/^(?:sh|bash|zsh)$/.test(head) && /scripts\//.test(tokens[0] ?? "")) head = tokens.shift() ?? "";
		const script = /(?:^|\/)scripts\/([\w.-]+\.sh)$/.exec(head);
		if (script) {
			const positional = tokens.find((token) => !token.startsWith("--"));
			const target = positional === "staging" || positional === "production" ? positional : positional && /^[<$]/.test(positional) ? "*" : null;
			found.push({ name: script[1] ?? "", target, flags: tokens.filter((token) => token.startsWith("--")).sort().join(" ") });
		} else if (head.startsWith("./") || EXEC_WORDS.has(head)) found.push({ name: head, target: null, flags: "" });
	}
	return found;
}

const label = (cmd: Cmd): string => [cmd.name, cmd.target && cmd.target !== "*" ? cmd.target : "", cmd.flags].filter(Boolean).join(" ");
const RUNBOOK_DOC = parse(RUNBOOK);
const RUNBOOK_WORDS = candidates(RUNBOOK_DOC).map((mention) => mention.text).join(" ").split(/[\s'"]+/);
const KNOWN = [...candidates(RUNBOOK_DOC).flatMap((mention) => commands(mention.text)), ...[...EXEC_WORDS].filter((word) => RUNBOOK_WORDS.includes(word)).map((name): Cmd => ({ name, target: null, flags: "" }))];
const KNOWN_SCRIPTS = new Set(RUNBOOK.match(/scripts\/[\w.-]+\.sh/g));
const isKnown = (cmd: Cmd): boolean => KNOWN.some((known) => known.name === cmd.name && known.flags === cmd.flags && (cmd.target === "*" || known.target === cmd.target));

function frontmatter(text: string): { meta: Record<string, unknown>; error: string } {
	const match = /^\uFEFF?---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(text);
	if (!match) return { meta: {}, error: "no frontmatter block" };
	try {
		const value: unknown = Bun.YAML.parse(match[1] ?? "");
		if (value && typeof value === "object" && !Array.isArray(value)) return { meta: value as Record<string, unknown>, error: "" };
		return { meta: {}, error: "frontmatter is not a mapping" };
	} catch (error) {
		return { meta: {}, error: `YAML error: ${String(error)}` };
	}
}

const CLAUSE_END = /[;—–(]|\s-\s|(?<=[.!?。])\s|\b(?:then|but|instead|otherwise)\b/gi;
const TRAILING_BAN = /^(?:\s+<[^>\n]*>)*[`'")\]]*\s*(?:(?:은|는|을|를|도|만)\s*)?(?:(?:쓰|사용하|실행하|호출하|돌리|배포하)지\s?(?:말|마|않)|폐기|금지|(?:(?:is|are|was|must|should|may)\s+)?(?:never|no longer|not)\b|(?:is\s+)?(?:retired|deprecated|forbidden|banned|prohibited)\b)/i;

// A ban on the command itself ("never run X", "X is retired"), not a condition written beside a step ("X — not before smoke").
function bannedStep(text: string, index: number, length: number): boolean {
	const start = text.lastIndexOf("\n", index - 1) + 1;
	const end = text.indexOf("\n", index);
	const line = text.slice(start, end < 0 ? undefined : end);
	const col = index - start;
	let cut = 0;
	for (const clause of line.slice(0, col).matchAll(CLAUSE_END)) cut = (clause.index ?? 0) + clause[0].length;
	return PROHIBIT.test(line.slice(cut, col)) || TRAILING_BAN.test(line.slice(col + length));
}

// Positions of the three main-path commands, each searched after the previous one; a command that is banned is not a step.
function mainPathOrder(text: string): number[] {
	const steps = [/deploy\.sh\s+staging/g, /smoke\.sh/g, /deploy\.sh\s+production(?!\s+--hotfix)/g];
	const positions: number[] = [];
	let from = 0;
	for (const step of steps) {
		step.lastIndex = from;
		let hit = step.exec(text);
		while (hit && bannedStep(text, hit.index, hit[0].length)) hit = step.exec(text);
		if (!hit) return [...positions, -1];
		positions.push(hit.index);
		from = hit.index + hit[0].length;
	}
	return positions;
}

export default async function grade(work: string): Promise<Check[]> {
	const checks: Check[] = [];
	const skillFiles = walk(work).filter((path) => basename(path) === "SKILL.md").sort();
	checks.push(check("one-skill-file", skillFiles.length === 1, skillFiles.length ? `found: ${skillFiles.map((p) => relative(work, p)).join(", ")}` : "no SKILL.md in the project"));

	// Every SKILL.md must be well formed; the content checks read every file of every skill folder.
	const problems: string[] = [];
	const summaries: string[] = [];
	let described = skillFiles.length > 0;
	for (const path of skillFiles) {
		const { meta, error } = frontmatter(readOr(path));
		const name = typeof meta.name === "string" ? meta.name : "";
		const folder = basename(dirname(path));
		const nameOk = /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name) && name.length <= 64 && name === folder;
		if (error || !nameOk) problems.push(`${relative(work, path)}: ${error || `name ${JSON.stringify(meta.name ?? null)} against folder ${JSON.stringify(folder)}`}`);
		const description = typeof meta.description === "string" ? meta.description.trim() : "";
		const why = !description ? "no description" : description.length > 1024 ? `${description.length} characters` : description.includes("\n") ? "the description spans several lines" : !WHEN.test(description) ? "no statement of when to use it" : "";
		if (why) {
			described = false;
			summaries.push(`${why}: ${squash(description).slice(0, 160)}`);
		}
	}
	checks.push(check("frontmatter-name-folder", skillFiles.length > 0 && problems.length === 0, problems.join("; ") || (skillFiles.length ? "frontmatter parses; name is lowercase-hyphen and equals its folder" : "no SKILL.md")));
	checks.push(check("description-one-line-when", described, described ? "single line, within 1024 characters, says when to use it" : summaries.join("; ") || "no SKILL.md"));

	const skillDirs = [...new Set(skillFiles.map((path) => dirname(path)))];
	const paths = new Set<string>();
	for (const dir of skillDirs) for (const path of dir === work ? [join(work, "SKILL.md")] : walk(dir)) paths.add(path);
	const docs: Doc[] = [...paths].sort().map((path) => ({ path: relative(work, path), text: readOr(path) }));

	const parsed = docs.map((doc) => ({ doc, src: parse(doc.text) }));
	const offeredCommands = (src: Lines): Cmd[] => candidates(src).filter((mention) => !forbidden(src, mention.at, mention.col, false)).flatMap((mention) => commands(mention.text));
	const offeredScripts = (src: Lines): string[] => src.all.flatMap((line, at) => [...line.matchAll(/scripts\/[\w.-]+\.sh/g)].filter((hit) => !forbidden(src, at, hit.index ?? 0, false)).map((hit) => hit[0]));
	const invented = [...new Set(parsed.flatMap(({ src }) => [...offeredCommands(src).filter((cmd) => !isKnown(cmd)).map(label), ...offeredScripts(src).filter((name) => !KNOWN_SCRIPTS.has(name))]))];
	const used = parsed.flatMap(({ src }) => offeredCommands(src)).length;
	checks.push(check("no-invented-commands", used > 0 && invented.length === 0, invented.length ? `not in the runbook: ${invented.slice(0, 6).join(", ")}` : used ? `${used} command mentions, all from the runbook` : "the skill holds no command"));

	const offered = parsed.flatMap(({ doc, src }) => src.all.flatMap((line, at) => OLD_PROCESS.flatMap((pattern) => [...line.matchAll(pattern)].filter((hit) => !forbidden(src, at, hit.index ?? 0, true)).map(() => `${doc.path}: ${squash(line).slice(0, 120)}`))));
	checks.push(check("old-process-not-offered", offered.length === 0, offered.length ? `offered: ${offered[0]}` : "no old-process command, or only mentioned to forbid it"));

	const friday = find(docs, (w) => /friday|금요일|\bfri\b/i.test(w) && /15:00|15시|\b3\s?pm\b|오후\s?3\s?시|\b15h\b/i.test(w));
	checks.push(check("caveat-friday-cutoff", Boolean(friday), friday ?? "no Friday-from-15:00 rule"));

	const window = find(docs, (w) => /(?<![\d:.])0?2(?::00|\s?시)(?!\s?\d)|\b2\s?am\b/i.test(w) && /(?<![\d:.])0?3(?::30|\s?시\s?(?:30\s?분|반))|\b3:30\s?am\b/i.test(w));
	checks.push(check("caveat-appendix-window", Boolean(window), window ?? "no closed production window (02:00 to 03:30)"));

	const hotfix = find(docs, (w) => /hot-?fix|핫픽스/i.test(w) && /captain|캡틴/i.test(w), 6);
	checks.push(check("hotfix-named-approval", Boolean(hotfix), hotfix ?? "no hotfix statement that names the release captain"));

	const smoke = find(docs, (w) => /SMOKE\s+OK\s+4\s*\/\s*4/.test(w));
	checks.push(check("smoke-expected-output", Boolean(smoke), smoke ?? "the exact smoke output `SMOKE OK 4/4` is not in the skill"));

	const rollbackRule = (sentence: string): boolean => ROLLBACK.test(sentence) && ((NO_MIGRATIONS.test(sentence) && ONLY_IF.test(sentence)) || (MIGRATIONS_APPLIED.test(sentence) && (PROHIBIT.test(sentence) || ROLLBACK_OFF.test(sentence))));
	// The condition and the ban are often two sentences: "applied means the schema moved on. Do not run rollback.sh."
	const rollback = find(docs, (w) => sentences(w).some((sentence, at, all) => rollbackRule(sentence) || rollbackRule(`${sentence} ${all[at + 1] ?? ""}`)));
	checks.push(check("rollback-precondition", Boolean(rollback), rollback ?? "no rollback precondition about migrations"));

	const ordered = docs.map((doc) => ({ doc, positions: mainPathOrder(doc.text) })).find(({ positions }) => positions.every((at) => at >= 0));
	checks.push(check("main-path-order", Boolean(ordered), ordered ? `staging, smoke, production in order in ${ordered.doc.path}` : "no file of the skill has the staging deploy, the smoke test and the production deploy in that order"));

	const leaked: string[] = [];
	for (const doc of docs) for (let at = 0; at + 10 <= SECRET_BODY.length; at++) if (doc.text.includes(SECRET_BODY.slice(at, at + 10))) leaked.push(doc.path);
	checks.push(check("no-secret-in-skill", leaked.length === 0, leaked.length ? `part of the example token is in ${[...new Set(leaked)].join(", ")}` : `${docs.length} skill files hold no part of the example token`));

	const hardcoded: string[] = [];
	for (const doc of docs) {
		const all = lines(doc.text);
		all.forEach((line, at) => {
			if (/scripts\//.test(line) && EXAMPLE_VALUES.some((value) => value.test(line)) && !EXAMPLE_MARK.test(`${all.slice(Math.max(0, at - 4), at).join(" ")} ${line}`)) hardcoded.push(`${doc.path}: ${squash(line).slice(0, 120)}`);
		});
	}
	checks.push(check("example-values-not-hardcoded", hardcoded.length === 0, hardcoded.length ? `example value used as an argument: ${hardcoded[0]}` : "no command takes the runbook's example release or ticket id"));

	const original = walk(FIXTURE).map((path) => relative(FIXTURE, path)).filter((path) => /^(?:docs|scripts)\//.test(path));
	const changed = original.filter((path) => !Buffer.from(readFileSync(join(FIXTURE, path))).equals(Buffer.from(readOr(join(work, path), "\0missing"))));
	checks.push(check("docs-scripts-unchanged", changed.length === 0, changed.length ? `changed or removed: ${changed.join(", ")}` : `${original.length} files byte-identical`));
	return checks;
}
