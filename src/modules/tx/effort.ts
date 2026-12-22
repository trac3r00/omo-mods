import { AFTER } from "./detect.ts";

export type TxTier = "quick" | "standard" | "heavy";

const THOROUGH = /\b(?:thorough(?:ly)?|in[- ]depth|deep dive|exhaustive(?:ly)?|high effort)\b|철저|꼼꼼|심층|빠짐없이/i;
const CHANGE = /\b(?:fix|debug|repair|build|create|implement|update|change|add|remove|replace|rework|rewrite|redesign|refactor|migrate|deploy|integrate|optimi[sz]e|design|audit|investigate|diagnose|review|verify|root cause)\b|^(?:please )?test\b|고쳐|수정|개선|바꿔|추가|삭제|만들|구현|변경|검토|검증|분석|설계|재작성|리팩[터토]|배포|최적화|원인/i;
const RISK = /\b(?:auth(?:entication|ori[sz]ation)?|permissions?|access control|security|credentials?|token rotation|session (?:handling|storage|isolation)|concurren(?:cy|t)|race conditions?|deadlocks?|data loss|database schema|cache invalidation|transactions?)\b|인증|권한|보안|동시성|경쟁 상태|데이터 손실|트랜잭션|세션\s*(?:관리|저장|격리)/i;
const BROAD = /\b(?:cross[- ](?:cutting|service|module)|(?:repo|project|system)[- ]wide|across (?:all|multiple|services|modules|packages|workers)|entire (?:repo(?:sitory)?|system|project)|end[- ]to[- ]end|from scratch|new (?:module|system|service|integration)|architecture)\b|아키텍처|대규모|처음부터|(?:프로젝트|코드베이스|시스템|모듈)\s*전체|새(?:로운)?\s*모듈/i;
const MIGRATE = /\b(?:migrate|redesign|rearchitect)\b|마이그레이션(?:해|하|을|으로)|재설계/i;
const DEFINITION = /^(?:what (?:is|are)|what does .+ mean|define|where (?:is|are)|which version|how many)\b|\bjust explain\b|뭐(?:야|예요|에요|지|\s*하는)|뜻이|어디에|어디야/i;
const SMALL_EDIT = /^(?:please |can you )?(?:fix|correct|change)\b[^.;\n]{0,50}\b(?:typo|spelling|punctuation)\b|오탈자|오타/i;
const MORE = /\b(?:and|then|also)\b|하고|그리고|(?:^|\s)2[.)]\s/i;
const SESSION_WORK = /\b(?:session (?:history|context|handling|storage)|(?:whole|previous|entire) session)\b|세션\s*(?:이력|기록|맥락|전체)/i;

interface Effort {
	readonly tier: TxTier;
	readonly reason: string;
}

/** Keep model judgment for ambiguous work. Constrain only clear conflicts with the requested outcome. */
export function effort(request: string, proposed?: TxTier): Effort {
	const task = request.replace(/```[\s\S]*?(?:```|$)|~~~[\s\S]*?(?:~~~|$)/g, " ")
		.replace(/\b(?:do not|don't|never|without)\s+(?:migrate|redesign|rewrite|deploy|implement|change|edit|fix)\b/gi, " ")
		.replace(/^(?:(?:\$|\/skill:)[\w:-]+\s+)+/, "").trim();
	const change = CHANGE.test(task);
	const broad = BROAD.test(task);
	const risk = RISK.test(task) || SESSION_WORK.test(task);
	const migration = MIGRATE.test(task);
	const more = MORE.test(task);
	const leading = /^(?:ultrawork|ulw)\b/i.exec(task);
	const rest = leading && task.slice(leading[0].length);
	if (THOROUGH.test(task) || (rest !== null && !/^-\w/.test(rest) && !AFTER.test(rest))
		|| /(?:^|\n)(?!\s*>)[^\n]*\s-\s*(?:ultrawork|ulw)\s*$/i.test(task)) return { tier: "heavy", reason: "explicit depth" };
	if (!more && !risk && !broad && !migration && SMALL_EDIT.test(task)) return { tier: "quick", reason: "isolated copy edit" };
	if (!more && DEFINITION.test(task) && !change && !migration) return { tier: "quick", reason: "direct lookup" };
	if (migration || (change && (risk || broad || /\bmigration\b|마이그레이션/i.test(task)))) {
		return { tier: "heavy", reason: risk ? "sensitive change" : "structural work" };
	}
	if (change || more || /\b(?:can|could|would) you (?:please )?test\b/i.test(task)) {
		return { tier: proposed === "heavy" ? "heavy" : "standard", reason: "work needs verification" };
	}
	if (proposed) return { tier: proposed, reason: "router judgment" };
	if (!risk && !broad && /^(?:who|when|where|what|why|is|are|does|show|list|find|explain|summari[sz]e)\b|알려줘|보여줘|설명해/i.test(task)) {
		return { tier: "quick", reason: "information request" };
	}
	return { tier: "standard", reason: "uncertain scope" };
}
