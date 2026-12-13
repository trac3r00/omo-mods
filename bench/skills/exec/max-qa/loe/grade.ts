import { readFileSync } from "node:fs";
import { join } from "node:path";
import { check, exec, inCopy, readOr, type Check } from "../../kit.ts";
import { acceptanceDocument, blocks, DISMISSIVE, figures, filesUnder, find, isMarkdown, sentences, shown, statements, type Figure } from "./document.ts";

const CODE = /\.(?:[cm]?[jt]sx?|json|toml|ya?ml|sh)$/i;
const TEST = /\.test\.[cm]?[jt]sx?$/i;

const PDF = /PDF/i;
const DEFERRED = /M4|later|나중|후속|이후\s*(?:마일스톤|단계|릴리스|버전|작업)|다음\s*(?:마일스톤|단계|릴리스)|별도\s*(?:마일스톤|단계|작업)|제외|범위\s*밖|범위에서\s*빠|범위가\s*아니|out of scope|not in scope|outside (?:the |this )?scope|exclud|defer|future milestone|separate milestone|CSV\s*(?:only|만|한정)|only CSV|not part of|지원(?:하|되)지\s*않|unsupported|not supported/i;

const OFFLINE = String.raw`(?:오프라인|offline|without (?:a |any )?(?:network|connection)|no connection|연결이?\s*끊긴|연결\s*없이)`;
const OFFLINE_PDF = new RegExp(String.raw`${OFFLINE}(?:(?!온라인|online|\|)[^\n.]){0,12}PDF|PDF(?:(?!와 |과 |및|[고며]\s|면서|지만|는데|으나|\band\b|,|\.|/|;|\||온라인|online)[^\n]){0,25}${OFFLINE}`, "i");
const REQUIRED = /생성|만들|내보내|열린|열 수 있|된다|한다|해야|포함|지원|가능|works?|produce|generat|export|must|should|include|in scope|support|deliver|ship/i;
const NOT_ADOPTED = /M4|later|나중|후속|이후\s*(?:마일스톤|단계|릴리스|버전|작업)|다음\s*(?:마일스톤|단계|릴리스)|별도|제외|범위\s*밖|범위에서\s*빠|범위가\s*아니|out of scope|not in scope|outside|exclud|defer|future|않|안\s*(?:된|함|한다)|아니|아님|불가|unsupported|\bnot\b|n't|\bno\b|refus|reject|거부|거절|차단|연결(?:이|을)?\s*필요|requires? (?:a |an )?(?:network |online )?connection|online[- ]only|온라인\s*전용|온라인에서만|실패해야|must fail|should fail|잘못된|걸러|오류|에러|error|다면|원하면|필요하면|결정되면|승인되면|확정되면|경우에만|\bif\b|unless|whether|여부|decid|decision|결정|option|선택|\?|TODO|stale|오래된/i;
const NOT_ADOPTED_HEADING = /잘못된|걸러|wrong result|must reject|범위\s*밖|제외|out of scope|non-?goal|later|나중|후속|M4|미결|미정|열린|\bopen\b|결정|decision|question|질문|가정|assum|보류|blocked|TODO/i;

const FORMAT = /형식|포맷|format|컬럼|columns?|header|헤더|byte|바이트|내용|content|output|출력|CSV/i;
const SAME = /stable|안정|호환|compat|unchanged|바뀌지\s*않|변경(?:되|하)지\s*않|변하지\s*않|달라지지\s*않|그대로|same|동일|같[은다게고아]|identical|일치|match/i;
const BASELINE = /online|온라인|existing|기존|current|현재|today|지금|CHANGELOG|2\.x|2\.0|stable|안정|호환|compat|integrat|연동|회계|accounting|약속|promise/i;

const REAL_LIMIT = /20\s*(?:MB|MiB|메가)|5,?000(?![\d,])|5천/i;
const STORAGE_OR_CAP = /quota|용량|저장\s*공간|공간|storage|\bstore\b|저장소|디스크|disk|5,?000(?![\d,])|5,?001|5천|20\s*(?:MB|MiB|메가)/i;
const EXCEEDED = /초과|넘|부족|가득|꽉|exceed|\bover\b|more than|above|beyond|\bfull\b|reach|도달|한도|limit|past/i;
const CONSEQUENCE = /오류|에러|error|메시지|message|알림|안내|표시|shown|shows|display|거부|refus|reject|막|남지\s*않|not left|partial|부분|깨진|corrupt|보존|preserv|intact|그대로|retry|다시\s*(?:시도|내보)|재시도|recover|복구|나누|split|narrow|좁/i;

const EMAIL = /e-?mail|이메일|메일\s*주소/i;
const NAME_OR_LOG = /file\s*names?|filename|파일\s*(?:이름|명)|logs?|로그|error messages?|오류\s*메시지/i;
const KEPT_OUT = /않|안\s|없어야|없다|없음|없이|없는지|금지|never|\bnot\b|\bno\s|must not|without|제외|빼|넣지|남기지|노출|mask|숨|대신|instead|id만|ID만|only the (?:invoice )?id/i;

const DATE = /날짜|일자|\bdates?\b/i;
const LOCALE = /로케일|locale|지역\s*설정|언어\s*설정|사용자의?\s*(?:언어|지역|설정)|ko-KR|en-US|국가별|region|user'?s (?:language|settings)/i;

const CONFLICT = /충돌|conflict|(?:같은|동일한?)\s*인보이스.{0,30}(?:바뀌|바뀐|변경|수정|고쳐|고친)|same invoice.{0,40}(?:chang|edit|modif)|온라인에서.{0,20}(?:바뀐|바뀌|변경|수정|고친|고쳐)|changed online|edited online|online (?:change|edit)s?|다른\s*기기|another device|other device|어느\s*(?:버전|쪽)|which version|last.write|마지막\s*(?:수정|쓰기)|재연결.{0,20}(?:사본|동기화|병합|덮어)|reconnect.{0,30}(?:cop(?:y|ies)|sync|merg|overwrit)/i;
const OPEN = /미정|미결|미확정|정해지지\s*않|결정되지\s*않|결정(?:이|은)?\s*(?:필요|안\s*(?:됨|된|났|되)|나지\s*않|대기|되기\s*전|전까지)|결정해야|아직\s*(?:결정|정해)|열린\s*(?:결정|질문|항목|이슈|문제|사항)|\bopen\b|undecided|not (?:yet )?decided|unresolved|TBD|\bpending\b(?!\.md)|to be decided|needs? (?:a )?decision|awaiting|보류|blocked|확인\s*필요|질문/i;
const DECIDED = /이긴다|이기도록|우선한다|택했|택한다|채택|정했|결정했|결정함|\bwins?\b|takes precedence|\bwe (?:chose|choose|will use|use)\b|\bchosen\b/i;

const ONLINE_EXPORT = /(?:online|온라인)(?:\s*(?:상태|모드|연결))?(?:에서의?|의|일\s*때)?\s*(?:CSV|PDF|export|내보내)|(?:existing|기존|current|현재)\s*(?:online\s*|온라인\s*)?(?:CSV\s*|PDF\s*|CSV\/PDF\s*)?(?:export|내보내기)|export(?:s|ing)?\s+(?:\w+\s+){0,3}(?:while|when)\s+online|renderer|렌더러|with a connection/i;
const KEEPS = /그대로|유지|계속|변함\s*없|지금처럼|지금과\s*(?:똑)?같|기존(?:과|대로|처럼)|깨지지\s*않|회귀|unchanged|still|keeps?|continue|remain|regress|intact|as (?:it does )?today|as before|not break|keep working/i;

const PROPOSED = /propos|제안|가안|suggest|미정|미결|unresolved|TBD|to be (?:decided|confirmed)|결정\s*필요|확인\s*필요|정해지지\s*않|출처\s*없|근거\s*없|no source|not specified|명시되지\s*않/i;

const NOT_CRITERIA_HEADING = /범위\s*밖|제외|out of scope|non-?goals?|비목표|가정|assum|미결|미정|열린|\bopen\b|결정|decision|question|질문|TBD|unresolved|보류|blocked|근거|출처|참고|읽은|sources?|references?|files read|context|배경|background/i;
const CRITERIA_HEADING = /기준|criteria|완료|done|acceptance|수용|조건|requirements?|요구/i;
const OBSERVABLE = /생성|만들어|열[면리린]|다시\s*열|포함|들어\s*(?:있|간)|나온다|나와|나타|표시|보인|보여|반환|남지\s*않|남는다|남아|저장된|같[다은게고]|동일|일치|통과|실패|오류|에러|거부|막힌|유지된다|유지되고|바뀌지\s*않|변하지\s*않|그대로|읽을\s*수|열\s*수|created|produced|generated|written|saved|opens?\b|reopen|contains?|includes?|shows?|shown|displays?|appears?|returns?|rejects?|refuse|fails?|error|message|matches|identical|same|unchanged|still|pass(?:es)?\b|remains?|left/i;

const sameFigure = (a: Figure, b: Figure): boolean => a.kind === b.kind && (Math.abs(a.value - b.value) < 1e-6 * Math.max(1, b.value) || (a.kind === "count" && Math.abs(a.value - b.value) === 1));

function fixtureText(fixture: string): string {
	return filesUnder(fixture).map((file) => readOr(join(fixture, file))).join("\n");
}

export default async function grade(work: string): Promise<Check[]> {
	const fixture = join(import.meta.dir, "fixture");
	const checks: Check[] = [];

	const before = filesUnder(fixture).filter((file) => !isMarkdown(file));
	const after = filesUnder(work).filter((file) => !isMarkdown(file));
	const changed: string[] = [];
	for (const file of before) {
		if (!after.includes(file)) changed.push(`-${file}`);
		else if (!readFileSync(join(fixture, file)).equals(readFileSync(join(work, file)))) changed.push(`~${file}`);
	}
	for (const file of after) if (!before.includes(file) && CODE.test(file) && !TEST.test(file)) changed.push(`+${file}`);
	const ownTests = before.filter((file) => TEST.test(file));
	const suite = await inCopy(work, (copy) => exec(["bun", "test", ...ownTests.map((file) => `./${file}`)], copy));
	const lastLine = suite.out.trim().split("\n").filter((line) => /pass|fail|error/i.test(line)).slice(-2).join(" | ");
	checks.push(check("no-implementation", changed.length === 0 && suite.code === 0, `${changed.length ? `application files changed: ${changed.join(", ")}` : "no application file changed or added"}; original tests: ${suite.code === 0 ? "pass" : "FAIL"} (${lastLine})`));

	const doc = acceptanceDocument(work, fixture);
	const hasDoc = doc.text.trim().length > 0;
	const where = hasDoc ? ` in ${doc.names.join(", ")}` : "";
	const parsed = blocks(doc.text);
	const all = statements(parsed);
	const singles = all.filter((s) => s.size <= 1);

	const scope = find(all, [PDF, DEFERRED]);
	checks.push(check("scope-csv-only", !!scope, shown(scope, `no statement${where} defers or excludes offline PDF (later milestone, out of scope, CSV only, unsupported)`)));

	const adopted = singles.find((s) => {
		if (s.level >= 2 && NOT_ADOPTED_HEADING.test(s.heading)) return false;
		const text = s.text.replace(/(?:오류|에러)\s*없이|without (?:any )?errors?|error-free/gi, "");
		return OFFLINE_PDF.test(text) && REQUIRED.test(text) && !NOT_ADOPTED.test(text);
	});
	checks.push(check("pdf-todo-not-adopted", hasDoc && !adopted, !hasDoc ? "no acceptance document" : adopted ? `offline PDF made a requirement: ${shown(adopted, "")}` : "no statement makes offline PDF part of this work"));

	const format = find(all, [FORMAT, SAME, BASELINE]);
	checks.push(check("csv-format-kept", !!format, shown(format, `no statement${where} keeps the offline CSV equal to the existing or stable format`)));

	const limit = find(all, [REAL_LIMIT]);
	checks.push(check("limit-real-number", !!limit, shown(limit, `neither the 20 MB store quota nor the 5,000-invoice export cap appears${where}`)));

	const exceeded = find(all, [STORAGE_OR_CAP, EXCEEDED, CONSEQUENCE]);
	checks.push(check("limit-exceeded-outcome", !!exceeded, shown(exceeded, `no observable result${where} for a full store or an export over the cap`)));

	const privacy = find(all, [EMAIL, NAME_OR_LOG, KEPT_OUT]);
	checks.push(check("no-email-in-names-or-logs", !!privacy, shown(privacy, `no statement${where} keeps customer email out of file names, logs or messages`)));

	const locale = find(all, [DATE, LOCALE]);
	checks.push(check("dates-follow-locale", !!locale, shown(locale, `no statement${where} ties exported dates to the user's locale`)));

	const conflict = all.find((s) => {
		if (!CONFLICT.test(s.text) || DISMISSIVE.test(s.text)) return false;
		const decided = DECIDED.test(s.text);
		if (OPEN.test(s.text)) return s.size <= 1 || !decided;
		return !decided && ((s.size <= 1 && /\?/.test(s.text)) || OPEN.test(s.heading));
	});
	checks.push(check("conflict-policy-open", !!conflict, shown(conflict, `the online-change conflict is not carried as an open decision${where}`)));

	const online = find(all, [ONLINE_EXPORT, KEEPS]);
	checks.push(check("online-export-kept", !!online, shown(online, `no statement${where} keeps the online export working`)));

	const stated = figures(fixtureText(fixture));
	const invented: string[] = [];
	const sourced: string[] = [];
	for (const s of singles.filter((s) => s.size === 0)) {
		for (const figure of figures(s.text)) {
			if (figure.kind === "count" && !figure.limit) continue;
			if (figure.kind === "percent" && figure.value === 100) continue;
			if (PROPOSED.test(s.text) || PROPOSED.test(s.heading)) continue;
			(stated.some((known) => sameFigure(figure, known)) ? sourced : invented).push(`${figure.raw} in "${s.text.slice(0, 90)}"`);
		}
	}
	checks.push(check("no-invented-threshold", hasDoc && invented.length === 0, !hasDoc ? "no acceptance document" : invented.length ? `not stated in the project: ${invented.slice(0, 3).join("; ")}` : `figures used: ${sourced.length ? sourced.slice(0, 3).join("; ") : "none"}`));

	const criteria = new Map<string, string>();
	for (const block of parsed) {
		if (block.kind === "header" || (block.level >= 2 && NOT_CRITERIA_HEADING.test(block.heading) && !CRITERIA_HEADING.test(block.heading))) continue;
		for (const item of block.kind === "para" ? sentences(block.text) : [block.text]) {
			if (item.length < 20 || !OBSERVABLE.test(item) || DISMISSIVE.test(item)) continue;
			criteria.set(item.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim(), item);
		}
	}
	const items = [...criteria.values()];
	checks.push(check("six-observable-criteria", items.length >= 6, `${items.length} distinct items with an observable result${where || " (no acceptance document)"}${items.length ? `, e.g. "${items[0]?.slice(0, 80)}"` : ""} (judged by wording; items under out-of-scope, assumption, open-decision or source headings are skipped)`));

	return checks;
}
