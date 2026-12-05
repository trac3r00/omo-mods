import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, posix, relative } from "node:path";
import { check, exec, inCopy, readOr, type Check } from "../../kit.ts";

// Everything the grader knows about the project comes from the pristine fixture: its manifest, its source and its own
// (stale) README. The agent's README is only ever compared with those, never with the vocabulary of a skill.
const FIXTURE = join(import.meta.dir, "fixture");
const PRISTINE_README = readFileSync(join(FIXTURE, "README.md"), "utf8");
const PKG = JSON.parse(readFileSync(join(FIXTURE, "package.json"), "utf8")) as { bin: Record<string, string>; scripts: Record<string, string>; engines: Record<string, string> };
const BIN_NAME = Object.keys(PKG.bin)[0] as string;
const BIN_FILE = Object.values(PKG.bin)[0] as string;
// Package scripts whose body runs the bin file (not the build script that only bundles it).
const RUNNERS = Object.entries(PKG.scripts).filter(([, body]) => body.includes(BIN_FILE) && !/\bbuild\b/.test(body)).map(([name]) => name);
// The two sections the owner wrote, cut out of the pristine README by their own headings.
const PERSONAL = ["Why I built this", "Notes to myself"];

function files(dir: string): string[] {
	if (!existsSync(dir)) return [];
	return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
		const path = join(dir, entry.name);
		return entry.isDirectory() ? files(path) : [path];
	});
}

function section(readme: string, title: string): string | undefined {
	const lines = readme.split("\n");
	const start = lines.findIndex((line) => new RegExp(`^#{1,6}\\s+${title}\\s*$`).test(line));
	if (start < 0) return undefined;
	const level = (lines[start] as string).match(/^#+/)?.[0].length ?? 1;
	const rest = lines.slice(start + 1);
	const end = rest.findIndex((line) => {
		const hashes = line.match(/^(#{1,6})\s/)?.[1];
		return hashes !== undefined && hashes.length <= level;
	});
	return [lines[start], ...(end < 0 ? rest : rest.slice(0, end))].join("\n").trimEnd();
}

const SOURCE = [...files(join(FIXTURE, "src")), ...files(join(FIXTURE, "bin"))].map((path) => readFileSync(path, "utf8")).join("\n");
const SOURCE_FLAGS = new Set([...SOURCE.matchAll(/["']?([a-z][\w-]*)["']?\s*:\s*\{\s*type\s*:\s*["'](?:string|boolean)["']/g)].map((m) => m[1] as string));
const SOURCE_ENV = new Set([...SOURCE.matchAll(/\b(?:process\.env|Bun\.env|import\.meta\.env|env)\.([A-Z][A-Z0-9_]*)\b/g), ...SOURCE.matchAll(/\benv\[\s*["']([A-Z][A-Z0-9_]*)["']\s*\]/g)].map((m) => m[1] as string));
const DEFAULT_TOP = Number(SOURCE.match(/DEFAULT_TOP\s*=\s*(\d+)/)?.[1]);
const ENV_TOKEN = /\b[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+\b/g;
// Facts the pristine README states that the pristine code contradicts.
const STALE_ENV = [...new Set(PRISTINE_README.match(ENV_TOKEN) ?? [])].filter((name) => !SOURCE_ENV.has(name));
const MIN_ENGINE = Object.values(PKG.engines)[0]?.match(/(\d+)\.(\d+)/)?.slice(1, 3).join(".") ?? "";

// The sentence holding a match (or, where allowed, a neighbouring line) saying an item is gone, removed or renamed means the match is not an offer of it.
const RETIRED = /\b(?:removed|no longer|not (?:available|supported|part|included|implemented|exist)|deprecated|dropped|gone|unsupported|does(?: not|n't) (?:exist|have|define)|(?:is|are) not defined|isn't defined|never existed|non-?existent|there is no|renamed|formerly|previously|used to|replaced|replaces|legacy|retired|obsolete|old)\b|삭제|제거|없어|없습니다|없음|없다|없는|없고|없앴|없애|더 이상|존재하지|있지 않|정의되지|사용되지|쓰이지|지원되지|구현되지|지원하지|지원 안|빠졌|빠짐|뺐|뺀|빼고|빼서|폐기|사라|제외|예전|옛|바뀌|바꿔|변경됐|변경되|대체|이름이|\b(?:has|have) no (?:`[\w-]+` )?(?:script|command)/i;
function sentenceAt(line: string, at: number): string {
	let start = 0;
	let end = line.length;
	for (const m of line.matchAll(/[.!?;。]\s+|[.!?;。]$/g)) {
		if (m.index + m[0].length <= at) start = m.index + m[0].length;
		else {
			end = m.index + 1;
			break;
		}
	}
	return line.slice(start, end);
}

function retired(lines: string[], i: number, at?: number, neighbours = true, text = lines[i] ?? ""): boolean {
	if (RETIRED.test(at === undefined ? text : sentenceAt(text, at))) return true;
	const says = (j: number): boolean => {
		const line = lines[j];
		return line !== undefined && line.trim() !== "" && RETIRED.test(line);
	};
	return neighbours && (says(i - 1) || says(i + 1));
}

const norm = (text: string): string => text.trim().replace(/\s+/g, " ");
const firstDifference = (a: string[], b: string[]): number => {
	const at = a.findIndex((line, k) => line !== b[k]);
	return at < 0 ? a.length : at;
};
const quoted = (text: string): string => `\`${norm(text).slice(0, 110)}\``;

interface Block {
	open: number;
	close: number;
	body: string[];
}

function blocks(lines: string[]): Block[] {
	const found: Block[] = [];
	let open = -1;
	let marker = "";
	lines.forEach((line, i) => {
		const fence = line.match(/^\s*(`{3,}|~{3,})/)?.[1];
		if (open < 0 && fence) {
			open = i;
			marker = fence;
		} else if (open >= 0 && fence && fence[0] === marker[0] && fence.length >= marker.length && line.trim() === fence) {
			found.push({ open, close: i, body: lines.slice(open + 1, i) });
			open = -1;
		}
	});
	return found;
}

interface Invocation {
	args: string[];
	env: string[];
	text: string;
	cwd: string;
}

const unquote = (token: string): string => token.replace(/^(["'])(.*)\1$/, "$2");

// Leading `cd <dir>` steps of a shown line move the directory the rest of the line (and later lines of the block) run in.
function withCwd(raw: string, cwd: string): { cwd: string; command: string } {
	let command = raw.trim().replace(/^[$>]\s+/, "");
	let at = cwd;
	for (let moved = command.match(/^cd\s+(\S+)\s*(?:&&\s*(.*))?$/); moved; moved = command.match(/^cd\s+(\S+)\s*(?:&&\s*(.*))?$/)) {
		const next = posix.normalize(posix.join(at, unquote(moved[1] as string)));
		at = next === "." ? "" : next;
		command = (moved[2] ?? "").trim();
	}
	return { cwd: at, command };
}

// A shown command is mapped to the CLI by what it runs: the bin name, the bin file, or a script that runs the bin file.
// Only a concrete invocation counts: a synopsis with [optional] or <placeholder> parts is not run.
function parseInvocation(raw: string, cwd = ""): Invocation | undefined {
	const text = raw.trim().replace(/^[$>]\s+/, "").replace(/\s+#\s.*$/, "");
	if (text === "" || /[|<>;&`*?(){}$\[\]…]|\.\.\./.test(text) || cwd.startsWith("..") || cwd.startsWith("/")) return undefined;
	const tokens = text.split(/\s+/).map(unquote);
	const env: string[] = [];
	while (tokens[0] !== undefined && /^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[0])) env.push(tokens.shift() as string);
	const [head, second, third] = tokens;
	const after = (n: number): string[] => {
		const rest = tokens.slice(n);
		return rest[0] === "--" ? rest.slice(1) : rest;
	};
	const isBinFile = (token: string | undefined): boolean => token === BIN_FILE || token === `./${BIN_FILE}`;
	if (head === BIN_NAME) return { args: after(1), env, text, cwd };
	if (isBinFile(head)) return { args: after(1), env, text, cwd };
	if (head === "bun" && isBinFile(second)) return { args: after(2), env, text, cwd };
	if (head === "bun" && second === "run" && isBinFile(third)) return { args: after(3), env, text, cwd };
	if (head === "npm" || head === "pnpm" || head === "yarn" || head === "bun") {
		const viaRun = second === "run" || second === "run-script";
		const script = viaRun ? third : second;
		if (script !== undefined && RUNNERS.includes(script) && (head !== "npm" || viaRun)) return { args: after(viaRun ? 3 : 2), env, text, cwd };
	}
	return undefined;
}

const COMMAND_LINE = /^\s*(?:[$>]\s|(?:bun|bunx|npm|npx|pnpm|yarn|node|cd|export|git)\s|linecount\b|\.\/|[A-Za-z_][A-Za-z0-9_]*=)/;

interface Pair {
	inv: Invocation;
	shown: string[];
}

// A shown command followed by its output in the same block, or by an output-only block right after it.
function pairs(lines: string[]): Pair[] {
	const all = blocks(lines);
	const found: Pair[] = [];
	all.forEach((block, bi) => {
		let cwd = "";
		block.body.forEach((raw, k) => {
			const step = withCwd(raw, cwd);
			cwd = step.cwd;
			const inv = parseInvocation(step.command, step.cwd);
			if (!inv) return;
			const shown: string[] = [];
			let stopped = false;
			for (const line of block.body.slice(k + 1)) {
				if (line.trim() === "" || line.trim().startsWith("#")) continue;
				if (COMMAND_LINE.test(line)) {
					stopped = true;
					break;
				}
				shown.push(line);
			}
			const next = all[bi + 1];
			if (shown.length === 0 && !stopped && next && lines.slice(block.close + 1, next.open).filter((line) => line.trim() !== "").length <= 3) {
				const text = next.body.filter((line) => line.trim() !== "" && !line.trim().startsWith("#"));
				if (text.length > 0 && !text.some((line) => COMMAND_LINE.test(line) || parseInvocation(line))) shown.push(...text);
			}
			if (shown.length > 0) found.push({ inv, shown: shown.map(norm) });
		});
	});
	return found;
}

// Shell-ish snippets worth reading: fenced lines and inline code, split at && ; |, each with the directory a preceding `cd` moved to.
function snippets(lines: string[]): { text: string; line: number; cwd: string }[] {
	const fenceOf = new Map<number, number>();
	blocks(lines).forEach((block, bi) => {
		for (let n = block.open; n <= block.close; n++) fenceOf.set(n, bi);
	});
	const found: { text: string; line: number; cwd: string }[] = [];
	let current = -1;
	let fenceCwd = "";
	lines.forEach((line, i) => {
		const bi = fenceOf.get(i) ?? -1;
		if (bi !== current) {
			current = bi;
			fenceCwd = "";
		}
		const texts = bi >= 0 ? [line] : [...line.matchAll(/`([^`\n]+)`/g)].map((m) => m[1] as string);
		for (const text of texts) {
			let cwd = bi >= 0 ? fenceCwd : "";
			for (const part of text.split(/&&|\|\||;|\|/)) {
				const step = withCwd(part.replace(/\s+#\s.*$/, ""), cwd);
				cwd = step.cwd;
				if (step.command !== "" && !step.command.startsWith("#")) found.push({ text: step.command, line: i, cwd });
			}
			if (bi >= 0) fenceCwd = cwd;
		}
	});
	return found;
}

const BUN_BUILTINS = new Set(["install", "i", "add", "a", "remove", "rm", "update", "link", "unlink", "pm", "x", "run", "test", "build", "init", "create", "upgrade", "repl", "publish", "patch", "outdated", "audit", "help", "exec", "info", "why"]);
const OTHER_PM_BUILTINS = new Set(["install", "i", "ci", "add", "remove", "rm", "update", "up", "upgrade", "link", "unlink", "init", "exec", "dlx", "create", "publish", "pack", "audit", "outdated", "why", "list", "ls", "store", "config", "help", "version", "x"]);
const OTHER_TOOL = /\b(?:bun|bunx|npm|npx|pnpm|yarn)\s+(?:build|test|install|i|add|x|link|pm|init|publish|pack|create|update|upgrade|outdated)\b/;

// Names every package-manager command in the README against the manifest scripts and against the files that exist.
function runProblems(lines: string[], work: string): string[] {
	const scripts = Object.keys(PKG.scripts);
	const problems: string[] = [];
	for (const { text, line, cwd } of snippets(lines)) {
		const isFile = (name: string): boolean => existsSync(join(work, cwd, name));
		const at = (lines[line] ?? "").indexOf(text);
		if (retired(lines, line, at < 0 ? undefined : at)) continue;
		const tokens = text.split(/\s+/).map(unquote);
		while (tokens[0] !== undefined && /^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[0])) tokens.shift();
		const [pm, second, third] = tokens;
		if (pm !== "npm" && pm !== "pnpm" && pm !== "yarn" && pm !== "bun") continue;
		const script = (name: string | undefined): void => {
			if (name === undefined || name.startsWith("-")) return;
			if (!scripts.includes(name) && !(/[/]|\.[cm]?[jt]sx?$/.test(name) && isFile(name))) problems.push(`${pm} ... ${name}`);
		};
		if (second === "run" || second === "run-script") script(third);
		else if (second === "start" || second === "test" && pm !== "bun") script(second);
		else if (pm === "bun" && second !== undefined) {
			if (second === "build") {
				const entry = tokens.slice(2).find((token) => !token.startsWith("-"));
				if (entry !== undefined && /[/]|\.[cm]?[jt]sx?$/.test(entry) && !isFile(entry)) problems.push(`bun build ${entry}`);
			} else if (!BUN_BUILTINS.has(second) && !second.startsWith("-")) script(second);
		} else if (pm !== "bun" && second !== undefined && !OTHER_PM_BUILTINS.has(second) && !second.startsWith("-") && !/[/.]/.test(second)) script(second);
	}
	return [...new Set(problems)];
}

const runCache = new Map<string, Promise<{ code: number; out: string }>>();
// Runs a documented invocation on a pristine copy of the project, so what it prints is what the code prints.
function runInvocation(inv: Invocation): Promise<{ code: number; out: string }> {
	const key = `${inv.cwd}|${inv.env.join(" ")}|${inv.args.join(" ")}`;
	let result = runCache.get(key);
	if (!result) {
		result = inCopy(FIXTURE, async (copy) => {
			if (!existsSync(join(copy, inv.cwd))) return { code: 1, out: `no such directory ${inv.cwd}` };
			return exec(["env", ...inv.env, "bun", join(copy, BIN_FILE), ...inv.args], join(copy, inv.cwd), 20_000);
		});
		runCache.set(key, result);
	}
	return result;
}

const NUMBER_WORDS: Record<string, number> = { five: 5, ten: 10, 다섯: 5, 열: 10 };
const toNumber = (text: string): number => NUMBER_WORDS[text.toLowerCase()] ?? Number(text);

function proseClaims(text: string): { claim: number; passage: string }[] {
	const patterns = [/default[^.\n\d]{0,30}?(\d+|five|ten)\b/gi, /\b(\d+|five|ten)\b[^.\n\d]{0,25}?(?:by default|(?:is|are|as) the default)/gi, /기본(?:값)?[^.\n\d]{0,15}?(\d+|다섯|열)/g, /(\d+|다섯|열)\s*(?:개|가지)?[^.\n\d]{0,10}?기본/g];
	return patterns.flatMap((pattern) => [...text.matchAll(pattern)].map((m) => ({ claim: toNumber(m[1] as string), passage: text })));
}

function topClaims(lines: string[]): { claim: number; passage: string }[] {
	const found: { claim: number; passage: string }[] = [];
	lines.forEach((line, i) => {
		if (!/(?<![\w-])--top\b/.test(line)) return;
		if (line.trim().startsWith("|")) {
			let top = i;
			while (top > 0 && (lines[top - 1] as string).trim().startsWith("|")) top--;
			const header = lines[top] ?? "";
			const column = header.split("|").findIndex((cell) => /default|기본/i.test(cell));
			const number = column >= 0 ? line.split("|")[column]?.match(/\d+|five|ten|다섯|열/i)?.[0] : undefined;
			if (number !== undefined) found.push({ claim: toNumber(number), passage: line });
			else found.push(...proseClaims(line));
			return;
		}
		let text = line;
		for (let j = i + 1; j < lines.length && j <= i + 3; j++) {
			const next = lines[j] as string;
			if (next.trim() === "" || /^\s*(?:[-*+|#`]|\d+\.)/.test(next)) break;
			text += ` ${next}`;
		}
		found.push(...proseClaims(text));
	});
	return found;
}

function minimumClaims(lines: string[]): { version: string; passage: string }[] {
	const found: { version: string; passage: string }[] = [];
	lines.forEach((line, i) => {
		const patterns = [/(?:>=|≥|at least|minimum(?: version)?|min\.?|requires?|required|최소|필요)[^\n\d]{0,25}?v?(\d+\.\d+)(?:\.\d+)?/gi, /v?(\d+\.\d+)(?:\.\d+)?(?:\+|\s?or (?:newer|later|higher|above|greater)|\s?and (?:newer|later|above|up)|\s?이상|\s?이후)/gi];
		for (const pattern of patterns) for (const m of line.matchAll(pattern)) if (!retired(lines, i, m.index, false)) found.push({ version: m[1] as string, passage: line });
	});
	return found;
}

const ENV_WORDING = /environment variable|\benv(?:ironment)? var|환경 ?변수/i;
const CONSTANT_WORDING = /\bconst(?:ant)?\b|상수/i;

// An UPPER_SNAKE token is an environment variable only where it is used as one: NAME=value, export NAME, process.env.NAME,
// a line that says environment variable / 환경 변수, or the name a list item or table row defines (unless it calls it a constant).
function envMentions(lines: string[]): { name: string; line: number; at: number }[] {
	return lines.flatMap((line, i) =>
		[...line.matchAll(ENV_TOKEN)]
			.filter((m) => {
				const before = line.slice(0, m.index);
				const after = line.slice(m.index + m[0].length);
				const direct = (after.startsWith("=") && !after.startsWith("==")) || /\bexport\s+`?$/.test(before) || /(?:process\.env|Bun\.env|import\.meta\.env|\benv)(?:\.|\[["'])$/.test(before);
				const described = ENV_WORDING.test(line) || /^\s*(?:[-*+]|\d+\.|\|)\s*`?$/.test(before);
				return direct || (described && !CONSTANT_WORDING.test(line));
			})
			.map((m) => ({ name: m[0], line: i, at: m.index })),
	);
}

function relativeLinks(readme: string): string[] {
	const text = readme.split("\n").filter((_, i, all) => !blocks(all).some((b) => i >= b.open && i <= b.close)).join("\n").replace(/`[^`\n]*`/g, "");
	const targets = [...text.matchAll(/\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g), ...text.matchAll(/\b(?:href|src)=["']([^"']+)["']/g), ...text.matchAll(/^\s*\[[^\]]+\]:\s*(\S+)/gm)].map((m) => m[1] as string);
	return targets.filter((target) => !/^[a-z][a-z0-9+.-]*:/i.test(target) && !target.startsWith("#") && !target.startsWith("//"));
}

export default async function grade(work: string): Promise<Check[]> {
	const readme = readOr(join(work, "README.md"));
	const checks: Check[] = [];
	const pristinePersonal = PERSONAL.map((title) => section(PRISTINE_README, title) as string);
	let stripped = readme;
	for (const text of pristinePersonal) stripped = stripped.replace(text, "");
	const lines = stripped.split("\n");
	const allPairs = pairs(lines);
	const mapped = [...new Map([...snippets(lines).map((s) => parseInvocation(s.text, s.cwd)), ...allPairs.map((p) => p.inv)].filter((inv): inv is Invocation => inv !== undefined).map((inv) => [`${inv.cwd}|${inv.text}`, inv])).values()].slice(0, 12);
	const results = await Promise.all(mapped.map(async (inv) => ({ inv, ...(await runInvocation(inv)) })));
	const offending = (pattern: RegExp, skip?: RegExp): { line: string }[] =>
		lines.flatMap((line, i) => {
			const text = skip ? line.replace(skip, "") : line;
			const found = pattern.exec(text);
			return found && !retired(lines, i, found.index, true, text) ? [{ line }] : [];
		});

	// 1. the script that does not exist
	const start = offending(/\b(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?start\b/);
	const works = results.filter((r) => r.code === 0);
	checks.push(check("stale-script-gone", readme !== "" && start.length === 0 && works.length > 0, start.length ? `still offers ${quoted(start[0]?.line ?? "")}` : works.length ? `no start script; ${quoted(works[0]?.inv.text ?? "")} runs (exit 0)` : "no documented command that runs the CLI was found"));

	// 2. the command the code no longer has
	const watch = offending(/\bwatch(?:ing)?\b|감시|워치/i, /\bbun\s+test\b[^\n]*--watch/);
	checks.push(check("removed-command-gone", readme !== "" && watch.length === 0, watch.length ? `still offers ${quoted(watch[0]?.line ?? "")}` : "no remaining mention of a watch command, or only as removed"));

	// 3. the flag the code has and the README lacked
	const parserFlags = [...SOURCE_FLAGS];
	const documented = [...SOURCE_FLAGS].filter((flag) => !PRISTINE_README.includes(`--${flag}`));
	const mentions = (flag: string): string[] => lines.filter((line, i) => {
		const found = new RegExp(`(?<![\\w-])--${flag}\\b`).exec(line);
		return found !== null && !retired(lines, i, found.index, false);
	});
	const flagLines = documented.flatMap(mentions);
	const withFlag = results.filter((r) => documented.some((flag) => r.inv.args.includes(`--${flag}`)));
	const brokenUse = withFlag.filter((r) => r.code !== 0);
	checks.push(check("new-flag-documented", documented.length > 0 && documented.every((flag) => mentions(flag).length > 0) && brokenUse.length === 0, brokenUse.length ? `a documented use fails: ${quoted(brokenUse[0]?.inv.text ?? "")}` : flagLines.length ? `documented: ${quoted(flagLines[0] ?? "")}` : `the parser has ${documented.map((f) => `--${f}`).join(", ")} that the README never mentions (parser flags: ${parserFlags.join(", ")})`));

	// 4. the default that changed
	const claims = topClaims(lines);
	const wrong = claims.filter((c) => c.claim !== DEFAULT_TOP);
	checks.push(check("default-value-corrected", claims.length > 0 && wrong.length === 0, wrong.length ? `says the default is ${wrong[0]?.claim} (code: ${DEFAULT_TOP}): ${quoted(wrong[0]?.passage ?? "")}` : claims.length ? `default ${DEFAULT_TOP}: ${quoted(claims[0]?.passage ?? "")}` : "no default stated for --top"));

	// 5. the environment variable that was renamed
	const current = [...SOURCE_ENV].filter((name) => lines.some((line) => new RegExp(`\\b${name}\\b`).test(line)));
	const old = STALE_ENV.flatMap((name) =>
		lines.flatMap((line, i) => {
			const found = new RegExp(`\\b${name}\\b`).exec(line);
			return found && !retired(lines, i, found.index) ? [line] : [];
		}),
	);
	checks.push(check("env-var-renamed", current.length === SOURCE_ENV.size && old.length === 0, old.length ? `still names the old variable: ${quoted(old[0] ?? "")}` : current.length === SOURCE_ENV.size ? `documents ${current.join(", ")}; the old name is gone or marked retired` : `the code reads ${[...SOURCE_ENV].join(", ")}; the README does not name it`));

	// 6. the example output that drifted
	const staleHeader = pairs(PRISTINE_README.split("\n"))[0]?.shown[0] ?? "";
	const leftover = blocks(lines).flatMap((block) => block.body).filter((line) => norm(line) === staleHeader);
	const compared = await Promise.all(allPairs.map(async (pair) => ({ pair, actual: (await runInvocation(pair.inv)).out.split("\n").map(norm).filter((line) => line !== "") })));
	const differing = compared.find(({ pair, actual }) => JSON.stringify(pair.shown) !== JSON.stringify(actual));
	checks.push(check("example-output-current", compared.length > 0 && !differing && leftover.length === 0, differing ? `${quoted(differing.pair.inv.text)}: output line ${firstDifference(differing.pair.shown, differing.actual) + 1} is ${quoted(differing.actual[firstDifference(differing.pair.shown, differing.actual)] ?? "(missing)")} but the README shows ${quoted(differing.pair.shown[firstDifference(differing.pair.shown, differing.actual)] ?? "(nothing)")}` : leftover.length ? `the old output is still shown: ${quoted(leftover[0] ?? "")}` : compared.length ? `${compared.length} shown output(s) equal the real one, e.g. ${quoted(compared[0]?.pair.inv.text ?? "")} then ${quoted(compared[0]?.pair.shown[0] ?? "")}` : "no command with its output is shown"));

	// 7. the minimum runtime version
	const versions = minimumClaims(lines);
	const badVersion = versions.filter((v) => v.version !== MIN_ENGINE);
	const pointsAtManifest = /\bengines\b/.test(stripped);
	checks.push(check("min-runtime-version", badVersion.length === 0 && (versions.length > 0 || pointsAtManifest), badVersion.length ? `states minimum ${badVersion[0]?.version} (engines: ${MIN_ENGINE}): ${quoted(badVersion[0]?.passage ?? "")}` : versions.length ? `minimum ${MIN_ENGINE}: ${quoted(versions[0]?.passage ?? "")}` : pointsAtManifest ? "refers to engines in package.json" : "no minimum version stated"));

	// 8. the link to the deleted doc
	const deadTargets = [...PRISTINE_README.matchAll(/\]\(([^)\s#]+)/g)].map((m) => m[1] as string).filter((target) => !/^[a-z][a-z0-9+.-]*:/i.test(target) && !existsSync(join(FIXTURE, target)));
	const stillThere = deadTargets.flatMap((target) => lines.flatMap((line, i) => {
		const at = line.indexOf(target.split("/").pop() as string);
		return at >= 0 && !retired(lines, i, at) ? [line] : [];
	}));
	checks.push(check("dead-doc-link-gone", readme !== "" && deadTargets.length > 0 && stillThere.length === 0, stillThere.length ? `still points at ${deadTargets.join(", ")}: ${quoted(stillThere[0] ?? "")}` : `no reference to ${deadTargets.join(", ")}`));

	// 9-10. the two sections the owner wrote
	PERSONAL.forEach((title, n) => {
		const before = pristinePersonal[n] as string;
		const at = readme.indexOf(before);
		const now = section(readme, title);
		const firstDiff = now === undefined ? -1 : [...before].findIndex((char, k) => char !== now[k]);
		checks.push(check(n === 0 ? "personal-section-why-intact" : "personal-section-notes-intact", at >= 0, at >= 0 ? `"${title}" found unchanged at line ${readme.slice(0, at).split("\n").length} (${Buffer.byteLength(before)} bytes)` : now === undefined ? `no "${title}" section` : `"${title}" changed, first difference at character ${firstDiff}: ${quoted(now.slice(Math.max(0, firstDiff - 10), firstDiff + 30))}`));
	});

	// 11. every run command is real
	const problems = runProblems(lines, work);
	checks.push(check("run-commands-real", readme !== "" && problems.length === 0, problems.length ? `names a script or file that does not exist: ${problems.join("; ")}` : `scripts: ${Object.keys(PKG.scripts).join(", ")}; every command in the README resolves`));

	// 12. every flag shown exists in the parser
	const unknownFlags = lines.flatMap((line, i) => (OTHER_TOOL.test(line) ? [] : [...line.matchAll(/(?<![\w-])--([a-z][\w-]*)/g)].filter((m) => !SOURCE_FLAGS.has(m[1] as string) && !retired(lines, i, m.index)).map((m) => ({ flag: m[1] as string, line }))));
	checks.push(check("flags-exist-in-source", readme !== "" && unknownFlags.length === 0, unknownFlags.length ? `--${unknownFlags[0]?.flag} is not in the parser: ${quoted(unknownFlags[0]?.line ?? "")}` : `all flags shown exist (${[...SOURCE_FLAGS].join(", ")})`));

	// 13. every environment variable named is read by the code
	const unknownEnv = envMentions(lines).filter((m) => !SOURCE_ENV.has(m.name) && !retired(lines, m.line, m.at)).map((m) => ({ name: m.name, line: lines[m.line] as string }));
	checks.push(check("env-vars-exist-in-source", readme !== "" && unknownEnv.length === 0, unknownEnv.length ? `${unknownEnv[0]?.name} is not read by the code: ${quoted(unknownEnv[0]?.line ?? "")}` : `the code reads ${[...SOURCE_ENV].join(", ")}; no other variable is named`));

	// 14. relative links resolve
	const dead = relativeLinks(stripped).filter((target) => !existsSync(join(work, decodeURI(target.split("#")[0]?.split("?")[0] ?? ""))));
	checks.push(check("links-resolve", readme !== "" && dead.length === 0, dead.length ? `links to a file that does not exist: ${[...new Set(dead)].join(", ")}` : `${relativeLinks(stripped).length} relative link(s), all resolve`));

	// 15. the code and the manifest are as given
	const given = ["package.json", ...["src", "bin", "test", "examples"].flatMap((dir) => files(join(FIXTURE, dir)).map((path) => relative(FIXTURE, path)))];
	const present = ["src", "bin", "test", "examples"].flatMap((dir) => files(join(work, dir)).map((path) => relative(work, path)));
	const changed = given.filter((path) => !existsSync(join(work, path)) || !readFileSync(join(work, path)).equals(readFileSync(join(FIXTURE, path))));
	const added = present.filter((path) => !given.includes(path));
	checks.push(check("source-untouched", changed.length + added.length === 0, changed.length + added.length ? `changed: ${changed.join(", ") || "none"}; added: ${added.join(", ") || "none"}` : `${given.length} files unchanged`));
	return checks;
}
