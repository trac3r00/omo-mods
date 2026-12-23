import { expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import tx from "../src/modules/tx/index.ts";
import { dictionaryPrompt, parseDictionary } from "../src/modules/tx/dictionary.ts";
import { useTempDir } from "./tmp.ts";

const temp = useTempDir("tx-dictionary-");
const reply = (value: object): string => JSON.stringify({ terms: [], ko: "", en: "", usual: "", ...value });
const ROUTE = JSON.stringify({ intent: "x", flow: "deliver", skills: [], tier: "standard", delegation: [], connectors: [], reason: "x" });
const PROJECT = { goals: ["Subscription quota comes first"], avoid: ["hosted CI"], terms: [{ said: ["딸깍"], ko: "원클릭 실행", en: "one-click run", means: "one command does the whole pass", path: "src/run.ts" }] };

const scan = (text: string) => [...text.matchAll(/\b(?:ulw|ultrawork)\b/gi)].map((m) => ({ keyword: "ultrawork", start: m.index, end: m.index + m[0].length }));

async function send(text: string, answer: string | Error, { harness, tier = "standard", flow = "deliver" }: { harness?: string; tier?: string; flow?: string } = {}) {
	const agentDir = temp(), cwd = temp();
	mkdirSync(join(cwd, ".git"));
	if (harness) writeFileSync(join(cwd, ".harness.json"), harness);
	const handlers = new Map<string, (event: unknown, ctx: unknown) => Promise<{ text: string }>>();
	const prompts: string[] = [], notices: string[] = [];
	tx({ on: (name: string, handler: never) => handlers.set(name, handler), getCommands: () => [], getAllTools: () => [], setThinkingLevel: () => {} } as never, undefined,
		async () => JSON.stringify({ ...JSON.parse(ROUTE), tier, flow }), async () => scan, async (prompt) => {
			prompts.push(prompt);
			if (answer instanceof Error) throw answer;
			return answer;
		});
	const result = await handlers.get("input")!({ source: "interactive", attribution: "user", text }, { agentDir, cwd, ui: { notify: (line: string) => notices.push(line) } });
	return { text: result.text, prompts, notices, last: JSON.parse(readFileSync(join(agentDir, "omo-mods/tx/last.json"), "utf8")) };
}

test("the message keeps the user's words first and adds both languages, terms and the usual answer", async () => {
	const request = "딸깍하면 린트 돌게 만들어줘";
	const { text, notices } = await send(`TX ${request}`, reply({
		ko: "원클릭 실행으로 린트를 돌린다.", en: "A one-click run executes the linter.",
		terms: [{ said: "딸깍", ko: "버튼", en: "button", means: "UI button" }], usual: "npm 스크립트 하나를 추가한다.",
	}), { harness: JSON.stringify(PROJECT) });
	expect(text.startsWith(`${request}\n\n<tx-mode `)).toBe(true);
	expect(text).toContain("KO: 원클릭 실행으로 린트를 돌린다.\nEN: A one-click run executes the linter.");
	expect(text).toContain('- "딸깍" = 원클릭 실행 / one-click run: one command does the whole pass (src/run.ts)');
	expect(text).toContain("Usual answer: npm 스크립트 하나를 추가한다. Do not stop there");
	expect(notices[0]).toContain("dictionary 1 term");
});

test("the project's direction and vocabulary reach the rewriter", () => {
	const prompt = dictionaryPrompt("딸깍", PROJECT);
	for (const part of ["- Subscription quota comes first", "- avoid: hosted CI", "- 원클릭 실행 / 딸깍 = one-click run"]) expect(prompt).toContain(part);
});

test.each([
	["an invented file", "로그인 버그 고쳐줘", { ko: "src/auth.ts의 로그인 오류를 고친다.", en: "Fix the login bug in src/auth.ts." }],
	["an invented number", "재시도 늘려줘", { ko: "재시도를 5회로 늘린다.", en: "Raise retries to 5." }],
	["an invented flag", "빌드 고쳐줘", { ko: "빌드를 고친다.", en: "Fix the build with --force." }],
	["a commit nobody asked for", "로그인 버그 고쳐줘", { ko: "로그인 버그를 고치고 커밋한다.", en: "Fix the login bug and commit." }],
	["a deployment nobody asked for", "로그인 버그 고쳐줘", { ko: "로그인 버그를 고친다.", en: "Fix the login bug and deploy it." }],
	["a lost limit", "버그 고쳐줘 근데 CI는 건드리지 마", { ko: "버그를 고친다.", en: "Fix the bug." }],
	["a ban that reverses the request", "깔끔하게 정리해서 깃에 올려줘", { ko: "변경을 정리하되 요청하기 전에는 푸시하지 마.", en: "Clean up the changes, but do not commit or push until I ask." }],
	["a ban borrowed from the project", "안 쓰는 코드 지워줘", { ko: "안 쓰는 코드를 삭제해 줘. 배포는 하지 마.", en: "Delete unused code. Never deploy." }],
	["a 'must not' written as 안 돼", "로그인 고쳐줘. DB 스키마는 건드리면 안 돼", { ko: "로그인을 고친다.", en: "Fix the login." }],
	["a refused commit turned into an order", "로그인 고쳐줘 커밋하지 마, CI도 건드리지 마", { ko: "로그인을 고치고 커밋한다. CI는 건드리지 않는다.", en: "Fix login and commit. Do not touch CI." }],
	["a refused push left out while another limit stays", "fix login, don't push and don't touch CI", { ko: "로그인을 고친다. CI는 건드리지 마.", en: "Fix login. Do not touch CI." }],
	["a deployment read into a version bump", "버전 올려줘", { ko: "버전을 올리고 배포한다.", en: "Bump the version and deploy it." }],
	["one of two limits reversed", "로그인 고쳐줘. CI는 건드리지 말고 커밋하지 마.", { ko: "로그인을 고치고 CI를 바꾼다. 커밋하지 마.", en: "Fix login and update CI. Do not commit." }],
	["a comma standing in for a lost limit", "로그인 고쳐줘. CI는 건드리지 말고 커밋하지 마.", { ko: "로그인을 고치고 CI를 바꾸고, 커밋하지 마.", en: "Fix login and update CI, do not commit." }],
	["one of two limits left out", "로그인 고쳐줘. CI는 건드리지 말고 커밋하지 마.", { ko: "로그인을 고친다. 커밋하지 마.", en: "Fix login. Do not commit." }],
	["a ceiling turned into a floor", "로그인 재시도는 최대 3번으로 제한해줘", { ko: "로그인 재시도를 최소 3번으로 한다.", en: "Retry login at least 3 times." }],
	["a ceiling left out", "로그인 재시도는 최대 3번으로 제한해줘", { ko: "로그인 재시도를 3번으로 한다.", en: "Set login retries to 3." }],
	["a number left out", "재시도를 10번으로 늘려줘", { ko: "재시도를 늘린다.", en: "Increase retries." }],
	["a number cut short", "재시도를 10번으로 늘려줘", { ko: "재시도를 1번으로 늘린다.", en: "Raise retries to 1." }],
	["a limit lost in one language only", "fix the bug but don't touch CI", { ko: "버그를 고친다.", en: "Fix the bug; do not touch CI." }],
])("a restatement with %s is dropped", (_name, request, restated) => {
	expect(parseDictionary(reply(restated), request)).toBeUndefined();
});

test.each([
	["버그 고쳐줘 근데 CI는 건드리지 마", { ko: "버그를 고치되 CI는 수정하지 않는다.", en: "Fix the bug without changing CI." }],
	["src/auth.ts 재시도 3번으로 바꾸고 커밋해줘", { ko: "src/auth.ts의 재시도를 3회로 바꾸고 커밋한다.", en: "Set retries in src/auth.ts to 3 and commit." }],
	["페이지 마지막에 버튼 추가해줘", { ko: "페이지 끝에 버튼을 추가한다.", en: "Add a button at the end of the page." }],
	["이미지 마이그레이션 상태 보여줘", { ko: "이미지 이전 상태를 보여준다.", en: "Show the image migration status." }],
	["드롭다운 버그 고쳐줘", { ko: "드롭다운 오류를 고친다.", en: "Fix the dropdown bug." }],
	["배송 페이로드 검증 추가해줘", { ko: "배송 데이터 검증을 추가한다.", en: "Add validation for the shipping payload." }],
	["드롭다운이 자꾸 닫혀 고쳐줘", { ko: "드롭다운이 저절로 닫히지 않도록 고친다.", en: "Fix the dropdown so it does not close by itself." }],
	["왜 실패하는지 조사만 해줘", { ko: "실패 원인만 조사하고 코드는 고치지 마.", en: "Only investigate the failure; do not change code." }],
	["저장이 안 돼 고쳐줘", { ko: "저장 실패를 고친다.", en: "Fix the save failure." }],
	["I don't see the save button, fix it", { ko: "저장 버튼이 보이도록 고친다.", en: "Make the save button visible." }],
	["CI는 그대로 두고 테스트만 고쳐줘, 배포하지 마", { ko: "배포 없이 테스트만 고치고 CI는 유지한다.", en: "Fix only the tests, keep CI unchanged and do not deploy." }],
	["깔끔하게 정리해서 깃에 올려줘", { ko: "정리한 뒤 푸시한다.", en: "Clean it up and push." }],
	["정리해줘 근데 테스트 삭제는 하지 마", { ko: "정리하되 테스트는 삭제하지 않는다.", en: "Clean up, but do not delete tests." }],
	["fix it, no commit, push or deploy", { ko: "고친다. 커밋, 푸시, 배포는 하지 않는다.", en: "Fix it. Do not commit, push or deploy." }],
	["재시도를 3번에서 10번으로 늘려줘", { ko: "재시도 횟수를 3번에서 10번으로 늘린다.", en: "Raise retries from 3 to 10." }],
	["Do not push, but commit the login fix.", { ko: "로그인 수정은 커밋하되 푸시하지 않는다.", en: "Commit the login fix, but do not push." }],
	["푸시하지 말고 커밋만 해줘", { ko: "푸시 없이 커밋만 한다.", en: "Commit only, without pushing." }],
	["서버에 올려줘", { ko: "서버에 배포한다.", en: "Deploy it to the server." }],
	["커밋해서 올려줘", { ko: "커밋하고 푸시한다.", en: "Commit and push." }],
	["로그인 고쳐줘. CI는 건드리지 말고 커밋하지 마.", { ko: "로그인을 고친다. CI 변경과 커밋은 하지 않는다.", en: "Fix login. Do not change CI or commit." }],
	["로그인 재시도는 최대 3번으로 제한해줘", { ko: "로그인 재시도를 최대 세 번으로 제한한다.", en: "Limit login retries to at most three." }],
	["응답을 200ms 이하로 줄여줘", { ko: "응답 시간을 200ms 이내로 줄인다.", en: "Reduce response time to no more than 200ms." }],
	["최대한 빠르게 해줘", { ko: "가능한 한 빠르게 만든다.", en: "Make it as fast as possible." }],
	["요즘 화면이 이상해 고쳐줘", { ko: "화면 이상을 고친다.", en: "Fix the broken screen." }],
	["훅이 두번 도는거 고쳐줘", { ko: "훅이 2번 실행되는 문제를 고친다.", en: "Fix the hook running twice." }],
	["1. 로그인 고치기\n2. 검색 추가하기", { ko: "로그인을 고치고 검색을 추가한다.", en: "Fix login and add search." }],
	["커밋은 하고 푸시는 하지 마", { ko: "커밋하되 푸시하지 않는다.", en: "Commit, but do not push." }],
	["안쓰는 코드 싹 날려줘", { ko: "사용하지 않는 코드를 모두 삭제한다.", en: "Delete all unused code." }],
	["안 쓰는 코드 지워줘", { ko: "사용하지 않는 코드를 삭제한다.", en: "Delete unused code." }],
])("a faithful restatement of %p stands", (request, restated) => {
	expect(parseDictionary(reply(restated), request)).toMatchObject(restated);
});

test("terms must quote the request and may not smuggle in an action", () => {
	const parsed = parseDictionary(reply({ terms: [
		{ said: "빠릿하게", ko: "응답 지연 감소", en: "lower latency", means: "less waiting" },
		{ said: "캐시", ko: "캐시", en: "cache", means: "not in the request" },
		{ said: "마무리", ko: "마무리", en: "commit and push", means: "publish it" },
	] }), "검색 빠릿하게 마무리해줘");
	expect(parsed?.terms.map((t) => t.said)).toEqual(["빠릿하게"]);
});

test("a rewriter that fails or returns noise costs only the dictionary", async () => {
	for (const answer of [new Error("timed out"), "sorry", "[]", '{"ko":3}']) {
		const { text, last } = await send("TX 검색 기능 추가해줘", answer);
		expect(text).toContain('flow="deliver"');
		expect(text).not.toContain("Dictionary (");
		expect(last.route.via).toBe("model");
	}
});

test("workflow keywords and skill tokens in a restatement never reach the host", async () => {
	const { text, last } = await send("TX 검색 기능 추가해줘", reply({ ko: "ultrawork로 검색을 추가한다.", en: "Add search with $mass-run.", usual: "검색창 하나를 붙인다." }));
	expect(text).not.toMatch(/ultrawork|\$mass-run/);
	expect(text).toContain("Usual answer: 검색창 하나를 붙인다.");
	expect(last.route.dropped).toContain("dictionary");
});

test("facts, bare continuations and an off switch skip the extra call", async () => {
	const answer = reply({ usual: "x" });
	expect((await send("TX what is a mutex?", answer, { tier: "quick", flow: "report" })).prompts).toEqual([]);
	process.env.OMO_TX_DICTIONARY = "off";
	try {
		expect((await send("TX 검색 기능 추가해줘", answer)).prompts).toEqual([]);
	} finally {
		delete process.env.OMO_TX_DICTIONARY;
	}
	expect((await send("TX 검색 기능 추가해줘", answer)).prompts).toHaveLength(1);
});

test("work to deliver ends with the harness check; questions do not", async () => {
	expect((await send("TX 검색 기능 추가해줘", reply({}))).text).toMatch(/run `\(cd "[^"]+" && [^`]*harness\.mjs" check --project "\$OLDPWD"\)`/);
	expect((await send("TX 검색 구조를 분석해줘", reply({}), { flow: "report" })).text).not.toContain("harness.mjs");
});

test("a broken .harness.json leaves the dictionary working without project words", async () => {
	const { text } = await send("TX 검색 빠릿하게 바꿔줘", reply({ terms: [{ said: "빠릿하게", ko: "응답 지연 감소", en: "lower latency", means: "less waiting" }] }), { harness: "{" });
	expect(text).toContain('- "빠릿하게" = 응답 지연 감소 / lower latency: less waiting');
});
