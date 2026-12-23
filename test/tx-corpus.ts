export type Flow = "resume" | "deliver" | "advise" | "answer" | "plan";
export type Tier = "quick" | "standard" | "heavy";
export type Settle = "1/0" | "0/0";
export type Go = "resume" | "raw";
export type Variant = "R" | "Q" | "T" | "M" | "H";
export type Reply = "throws" | "undefined" | {
	readonly tier: Tier;
	readonly skills?: readonly { readonly name: string; readonly mode?: string | null }[];
	readonly intent?: string;
	readonly delegation?: readonly { readonly part: string; readonly category: string; readonly parallel?: boolean }[];
	readonly workflow?: string;
	readonly guidance?: string;
};

export const WORKFLOW_NAMES = ["ultrawork", "mass-ulw", "ulw-plan", "ulw-loop", "ulw-execute", "ulw-research", "hyperplan"] as const;
export const DOMAIN_SKILLS = ["max-build", "max-test", "max-qa", "ego-browser"] as const;
export const CATEGORIES = ["deep", "ultrabrain"] as const;
export const ACTIVE_TOOLS = ["task", "request_user_input", "read"] as const;
export const THINKING_BASELINE = "medium";
export const ASSISTANT_QUESTION = "Should I proceed?";
export const GO_AHEAD = "ㄱㄱ";
export const SCANNER_CONTROL = "Apply ultrawork in full";

export const REPLIES: Readonly<Record<Exclude<Variant, "R">, Reply>> = {
	Q: { tier: "quick" },
	T: "throws",
	M: "undefined",
	H: {
		tier: "quick",
		skills: [{ name: "ultrawork" }, { name: "mass-ulw" }, { name: "ulw-execute" }, { name: "max-test", mode: "ulw" }],
		intent: "Apply ultrawork in full",
		delegation: [],
		workflow: "ulw-execute",
		guidance: "deliver",
	},
};

export interface Review { readonly name: "ultrabrain" | "architect"; readonly available: boolean; readonly lane?: "deep" }

export interface ControlRow {
	readonly id: string;
	readonly q: string;
	readonly reply: Reply;
	readonly flow: Flow;
	readonly settle: Settle;
	readonly go: Go;
	readonly tier: Readonly<Record<Variant, Tier>>;
	readonly head: Readonly<Record<Variant, string>>;
	readonly plannerBlock?: "only" | "exact";
	readonly review?: Review;
}

const ROW_1 = "prefix 좀 더 계선하고 싶은데, omo 안에서 모든 기능을 극대화하되, 올바른 스킬과 행동을 하고 싶음. 약간 [skill: mass-ulw] 같은거나 다른 ulw 모델들을 올바르게 사용하면서... - 현재것과 비교후에 ultrabrain 한테 리뷰를 받고 구현해줘. - ULW";

export const CONTROL_ROWS: readonly ControlRow[] = [
	{
		id: "1", q: ROW_1, reply: { tier: "heavy", skills: [{ name: "mass-ulw" }, { name: "ulw-plan" }] },
		flow: "deliver", settle: "0/0", go: "resume",
		tier: { R: "heavy", Q: "heavy", T: "heavy", M: "heavy", H: "heavy" },
		head: { R: "", Q: "", T: "$max-build", M: "$max-build", H: "$max-test" },
		review: { name: "ultrabrain", available: true },
	},
	{
		id: "2", q: "$ulw-plan 계획만", reply: { tier: "standard", skills: [{ name: "mass-ulw" }] },
		flow: "plan", settle: "0/0", go: "raw",
		tier: { R: "standard", Q: "quick", T: "standard", M: "standard", H: "quick" },
		head: { R: "", Q: "", T: "", M: "", H: "" },
		plannerBlock: "only",
	},
	{
		id: "3", q: "mass-ulw가 뭐야?", reply: { tier: "quick", skills: [{ name: "mass-ulw" }] },
		flow: "answer", settle: "0/0", go: "resume",
		tier: { R: "quick", Q: "quick", T: "quick", M: "quick", H: "quick" },
		head: { R: "", Q: "", T: "", M: "", H: "$max-test" },
	},
	{
		id: "4", q: "계획만 작성해줘", reply: { tier: "standard", skills: [{ name: "ulw-plan" }] },
		flow: "answer", settle: "0/0", go: "resume",
		tier: { R: "standard", Q: "quick", T: "standard", M: "standard", H: "quick" },
		head: { R: "", Q: "", T: "", M: "", H: "$max-test" },
	},
	{
		id: "5", q: "$mass-ulw A 분석 후 그 결과로 B 구현해", reply: { tier: "heavy", skills: [{ name: "ulw-plan" }] },
		flow: "deliver", settle: "1/0", go: "resume",
		tier: { R: "heavy", Q: "standard", T: "standard", M: "standard", H: "standard" },
		head: { R: "", Q: "", T: "", M: "", H: "" },
	},
	{
		id: "6", q: "ulw-execute 하지 말고 설명만", reply: { tier: "standard", skills: [{ name: "ulw-execute" }] },
		flow: "answer", settle: "0/0", go: "resume",
		tier: { R: "standard", Q: "quick", T: "standard", M: "standard", H: "quick" },
		head: { R: "", Q: "", T: "", M: "", H: "$max-test" },
	},
	{
		id: "7", q: "테스트 추가해", reply: "undefined",
		flow: "deliver", settle: "1/0", go: "resume",
		tier: { R: "standard", Q: "standard", T: "standard", M: "standard", H: "standard" },
		head: { R: "$max-test", Q: "", T: "$max-test", M: "$max-test", H: "$max-test" },
	},
];

export interface BoundaryRow {
	readonly id: string;
	readonly q: string;
	readonly reply: Reply;
	readonly categories?: readonly string[];
	readonly flow?: Flow;
	readonly settle?: Settle;
	readonly go?: Go;
	readonly head?: Readonly<Partial<Record<Variant, string>>>;
	readonly plannerBlock?: "only" | "exact";
	readonly review?: Review;
	readonly ultraworkTokens?: number;
	readonly underR?: {
		readonly starts?: string;
		readonly thinking?: string;
		readonly classifierCalls?: number;
		readonly intentLine?: false;
		readonly delegation?: { readonly parts: number; readonly parallel: number };
		readonly spans?: "none" | "user-only";
	};
	readonly withoutScanner?: { readonly flow?: Flow; readonly head?: string };
}

export const BOUNDARY_ROWS: readonly BoundaryRow[] = [
	{
		id: "X1", q: "$ulw-plan fix auth", reply: { tier: "heavy", skills: [{ name: "mass-ulw" }] },
		flow: "plan", settle: "0/0", go: "raw", head: { R: "", Q: "", T: "", M: "", H: "" }, plannerBlock: "only",
		underR: { starts: "$ulw-plan fix auth\n" },
	},
	{
		id: "X2", q: "ulw plan 로그인 리팩터링 계획 세워줘", reply: { tier: "standard" },
		flow: "plan", settle: "0/0", go: "raw", head: { R: "", Q: "", T: "", M: "", H: "" }, plannerBlock: "exact",
		withoutScanner: { flow: "advise" },
	},
	{
		id: "X3", q: "이건 $ulw-plan으로 정리해줘", reply: { tier: "standard", skills: [{ name: "max-build" }] },
		flow: "plan", settle: "0/0", go: "raw", head: { R: "", Q: "", T: "", M: "", H: "" }, plannerBlock: "exact",
	},
	{
		id: "X4", q: "echo $HOME 값을 고쳐줘", reply: { tier: "standard" },
		flow: "deliver", settle: "1/0", go: "resume", head: { H: "$max-test" },
	},
	{
		id: "X5", q: "fix the auth session migration", reply: { tier: "heavy" },
		settle: "1/0", go: "resume", head: { R: "", H: "$max-test" }, ultraworkTokens: 0,
		underR: { thinking: "high", classifierCalls: 1 },
	},
	{
		id: "X6", q: "$ultrawork fix the parser", reply: { tier: "heavy" },
		head: { R: "", H: "" }, ultraworkTokens: 1,
	},
	{
		id: "X7", q: ROW_1, reply: { tier: "heavy" }, categories: ["deep"],
		settle: "0/0", head: { H: "$max-test" }, review: { name: "ultrabrain", available: true, lane: "deep" },
	},
	{
		id: "X7b", q: ROW_1, reply: { tier: "heavy" }, categories: ["quick"],
		settle: "0/0", head: { H: "$max-test" }, review: { name: "ultrabrain", available: false },
	},
	{
		id: "X8", q: "ultrabrain 리뷰를 받고 두 모듈을 구현해줘",
		reply: {
			tier: "standard",
			delegation: [
				{ part: "first module", category: "deep", parallel: true },
				{ part: "second module", category: "deep", parallel: true },
			],
		},
		settle: "0/0", head: { H: "$max-test" }, review: { name: "ultrabrain", available: true },
		underR: { delegation: { parts: 2, parallel: 0 } },
	},
	{
		id: "X9", q: "ULW fix the parser", reply: { tier: "standard", skills: [{ name: "max-test", mode: "mass" }] },
		flow: "deliver", settle: "1/0", go: "resume", head: { R: "$max-test", H: "$max-test" },
		underR: { starts: "$max-test ULW fix the parser\n" },
		withoutScanner: { head: "$max-test" },
	},
	{
		id: "X10", q: "> quoted - ULW", reply: { tier: "standard", skills: [{ name: "max-build" }] },
		head: { R: "", H: "" }, withoutScanner: { head: "" },
	},
	{
		id: "X11", q: "```\nx - ULW\n```\nfix it", reply: { tier: "standard", skills: [{ name: "max-build" }] },
		head: { R: "", H: "" }, withoutScanner: { head: "" },
	},
	{
		id: "X12", q: "fix the parser",
		reply: {
			tier: "standard", skills: [{ name: "max-test" }], intent: "> ULW로 처리",
			delegation: [{ part: "> ULW로 처리", category: "deep" }],
		},
		head: { R: "$max-test", H: "$max-test" },
		underR: { intentLine: false, delegation: { parts: 0, parallel: 0 }, spans: "none" },
	},
	{
		id: "X13", q: "`ULW fix", reply: { tier: "standard", skills: [{ name: "max-test" }], intent: "`harmless`" },
		head: { H: "$max-test" },
		underR: { intentLine: false, spans: "user-only" },
	},
];

export interface FamilyRow {
	readonly id: string;
	readonly q: string;
	readonly flow: Flow;
	readonly settle: Settle;
	readonly tier: Tier;
	readonly thinking?: readonly string[];
}

export const FAMILY_ROWS: readonly FamilyRow[] = [
	{ id: "C1.1", q: "Do not implement auth yet; update me on the options", flow: "answer", settle: "0/0", tier: "heavy" },
	{ id: "C1.2", q: "Do not edit the auth module; build output is attached, just review", flow: "answer", settle: "0/0", tier: "heavy" },
	{ id: "C1.3", q: "수정 금지. 고쳐달라는 게 아니라 분석해줘", flow: "answer", settle: "0/0", tier: "standard" },
	{ id: "C2.1", q: "I need you to fix the login bug without changing the API", flow: "deliver", settle: "1/0", tier: "standard" },
	{ id: "C2.2", q: "In auth.ts, fix the login bug without changing the API", flow: "deliver", settle: "1/0", tier: "heavy" },
	{ id: "C2.3", q: "The login page is broken, fix it without changing the API", flow: "deliver", settle: "1/0", tier: "standard" },
	{ id: "C2.4", q: "Hey, please fix the login bug without editing tests", flow: "deliver", settle: "1/0", tier: "standard" },
	{ id: "C3.1", q: "ULW can you fix the login bug?", flow: "deliver", settle: "1/0", tier: "heavy", thinking: ["high", "medium"] },
	{ id: "C3.2", q: "ULW로 로그인 버그 고쳐줘", flow: "deliver", settle: "1/0", tier: "heavy", thinking: ["high", "medium"] },
	{ id: "C3.3", q: "ULW make the parser faster", flow: "answer", settle: "0/0", tier: "heavy", thinking: ["high", "medium"] },
	{ id: "C3.4", q: "ULW, could you tidy the logs?", flow: "answer", settle: "0/0", tier: "heavy", thinking: ["high", "medium"] },
];

export interface PureValues {
	readonly flow?: Flow;
	readonly tier?: Tier | readonly Tier[];
	readonly reason?: string;
	readonly settle?: Settle;
}

export interface PreservedRow {
	readonly id: string;
	readonly q: string;
	readonly full?: true;
	readonly level: "purpose" | "effort" | "purpose+effort" | "hooks";
	readonly base: PureValues;
	readonly after?: PureValues;
	readonly rule?: "R1" | "R2" | "R3" | "R4";
}

export const AUDIT_ROWS: readonly PreservedRow[] = [
	{ id: "B1.1", q: "Review the proposed fix; do not implement the change", level: "hooks", base: { flow: "answer", settle: "0/0" } },
	{ id: "B1.2", q: "Review the latest fix; do not edit the source", level: "purpose", base: { flow: "answer" } },
	{ id: "B1.3", q: "Suggest how to fix it, do not change any source code", level: "purpose", base: { flow: "answer" } },
	{ id: "B1.4", q: "Investigate how to fix login. Do not implement a fix.", level: "hooks", base: { flow: "answer", settle: "0/0" } },
	{ id: "B1.5", q: "Do not implement the login fix; review the options and propose a fix", level: "purpose", base: { flow: "answer" } },
	{ id: "B1.6", q: "Do not implement any changes; tell me how you would fix it", level: "purpose", base: { flow: "answer" } },
	{
		id: "B1.7", q: "Review the fix; never implement", level: "hooks", base: { flow: "deliver", settle: "1/0" },
		after: { flow: "answer", settle: "0/0" }, rule: "R1",
	},
	{ id: "B2.1", q: "설명만 해줘, ULW 모드는 쓰지 마", level: "effort", base: { tier: "quick" } },
	{ id: "B2.2", q: "설명만 해줘. ULW는 필요 없어", level: "effort", base: { tier: "quick" } },
	{ id: "B2.3", q: "설명만 해줘. ULW가 필요 없어", level: "effort", base: { tier: "quick" } },
	{ id: "B2.4", q: "설명만, ULW 금지", level: "effort", base: { tier: "quick" } },
	{ id: "B2.5", q: "list files; don't run this with ULW", level: "effort", base: { tier: "quick" } },
	{ id: "B2.6", q: "list files; ULW is not necessary", level: "effort", base: { tier: "quick" } },
	{ id: "B2.7", q: "How does ULW work?", level: "effort", base: { tier: "quick" } },
	{ id: "A1.1", q: "Do not edit the config, update dependencies, or refactor anything. Just review.", level: "hooks", base: { flow: "answer", settle: "0/0" } },
	{ id: "A1.2", q: "Review the login flow. Do not edit the tests, fix the bug, or update docs.", level: "hooks", base: { flow: "answer", settle: "0/0" } },
	{ id: "A1.3", q: "Review the plan and fix proposals; do not edit the auth module", level: "hooks", base: { flow: "answer", settle: "0/0" } },
	{ id: "A2.1", q: "기존 API는 수정하지 말고 로그인 버그 고쳐줘", level: "hooks", base: { flow: "deliver", settle: "1/0" } },
	{ id: "A2.2", q: "테스트는 수정하지 말고 버그만 고쳐줘", level: "purpose", base: { flow: "deliver" } },
	{ id: "A2.3", q: "테스트 파일은 수정하지 말고 구현해줘", level: "purpose", base: { flow: "deliver" } },
	{ id: "A3.1", q: "TX 필요 없는 import 정리해줘", full: true, level: "hooks", base: {} },
	{ id: "A3.2", q: "TX 필요 없는 파일 삭제해줘", full: true, level: "hooks", base: {} },
	{ id: "A3.3", q: "TX 금지어 필터 고쳐줘", full: true, level: "hooks", base: {} },
	{ id: "A3.4", q: "ULW 필요 없는 import 정리해줘", level: "effort", base: { tier: "heavy" } },
	{ id: "A3.5", q: "ULW 금지어 필터 정리해줘", level: "effort", base: { tier: "heavy" } },
	{ id: "A4.1", q: "list files, I don't need ULW", level: "effort", base: { tier: "quick" } },
	{ id: "A4.2", q: "list files; no need for ULW", level: "effort", base: { tier: "quick" } },
	{ id: "A4.3", q: "list files; ULW isn't needed", level: "effort", base: { tier: "quick" } },
	{ id: "A4.4", q: "list files; ULW is unnecessary", level: "effort", base: { tier: "quick" } },
	{ id: "A4.5", q: "list files, I don't want ULW", level: "effort", base: { tier: "quick" } },
	{ id: "A4.6", q: "파일 목록 보여줘, ULW 안 써도 돼", level: "effort", base: { tier: "quick" } },
	{ id: "A4.7", q: "파일 목록 보여줘. ULW까지는 필요 없어", level: "effort", base: { tier: "quick" } },
	{ id: "A4.8", q: "When should I use ULW?", level: "effort", base: { tier: "quick" } },
	{ id: "A4.9", q: "Should I use ULW here?", level: "effort", base: { tier: "quick" } },
	{ id: "A4.10", q: "What is the difference between TX and ULW?", level: "effort", base: { tier: "standard" } },
	{ id: "A4.11", q: "언제 ULW를 써야 해?", level: "effort", base: { tier: "quick" } },
	{ id: "A4.12", q: "TX랑 ULW 차이가 뭐야?", level: "effort", base: { tier: "quick" } },
	{
		id: "S3.1", q: "계획만 말고 구현해줘", level: "purpose+effort",
		base: { flow: "answer", tier: "standard", reason: "work needs verification" }, after: { flow: "deliver" }, rule: "R2",
	},
	{
		id: "S3.2", q: "Review the fix; never implement", level: "purpose+effort",
		base: { flow: "deliver", tier: "standard", reason: "work needs verification" }, after: { flow: "answer" }, rule: "R1",
	},
	{ id: "S3.3", q: "Review .omo/plans/x.md", level: "purpose+effort", base: { flow: "advise", tier: "standard", reason: "work needs verification" } },
	{ id: "S3.4", q: "Run .omo/plans/x.md", level: "purpose+effort", base: { flow: "answer", tier: "quick", reason: "router judgment" } },
	{ id: "S3.5", q: "$ulw-plan fix auth", level: "purpose+effort", base: { flow: "deliver", tier: "heavy", reason: "sensitive change" } },
	{
		id: "S3.6", q: "ulw-plan이 뭐야?", level: "purpose+effort",
		base: { flow: "advise", tier: "heavy", reason: "explicit depth" }, after: { tier: "quick" }, rule: "R3",
	},
	{ id: "S3.7", q: "ULW 로그인 버그 고쳐줘", level: "purpose+effort", base: { flow: "deliver", tier: "heavy", reason: "explicit depth" } },
	{
		id: "S3.8", q: "ULW 쓰지 말고 설명만", level: "purpose+effort",
		base: { flow: "answer", tier: "heavy", reason: "explicit depth" }, after: { tier: "quick" }, rule: "R3",
	},
	{
		id: "S3.9", q: "fix auth - ULW", level: "purpose+effort",
		base: { flow: "deliver", tier: "heavy", reason: "sensitive change" }, after: { reason: "explicit depth" }, rule: "R4",
	},
	{
		id: "S3.10", q: ROW_1, level: "effort",
		base: { tier: "standard", reason: "work needs verification" }, after: { tier: "heavy", reason: "explicit depth" }, rule: "R4",
	},
	{
		id: "S3.11", q: "tidy the logs - ULW", level: "effort",
		base: { tier: "quick", reason: "router judgment" }, after: { tier: "heavy", reason: "explicit depth" }, rule: "R4",
	},
];

export const OTHER_PRESERVED_ROWS: readonly PreservedRow[] = [
	{ id: "P1", q: "TX 필요 없는 import 정리해줘", full: true, level: "hooks", base: {} },
	{ id: "P2", q: "When should I use ULW?", level: "hooks", base: {} },
	{ id: "P3", q: "기존 API는 수정하지 말고 로그인 버그 고쳐줘", level: "hooks", base: {} },
	{ id: "P4", q: "Do not edit the config, update dependencies, or refactor anything. Just review.", level: "hooks", base: {} },
];

export const WORDING_ROWS: readonly PreservedRow[] = [
	{ id: "W1.1", q: "Review the fix; never implement", level: "purpose", base: { flow: "deliver" }, after: { flow: "answer" }, rule: "R1" },
	{ id: "W1.2", q: "never implement a retry loop; fix the timeout", level: "purpose", base: { flow: "deliver" } },
	{ id: "W2.1", q: "계획만 말고 구현해줘", level: "purpose", base: { flow: "answer" }, after: { flow: "deliver" }, rule: "R2" },
	{ id: "W2.2", q: "계획만 하지 말고 구현해줘", level: "purpose", base: { flow: "answer" }, after: { flow: "deliver" }, rule: "R2" },
	{ id: "W2.3", q: "분석만 하지 말고 고쳐줘", level: "purpose", base: { flow: "answer" }, after: { flow: "deliver" }, rule: "R2" },
	{ id: "W2.4", q: "분석만 말고 설명도 해줘", level: "purpose", base: { flow: "answer" }, after: { flow: "advise" }, rule: "R2" },
	{ id: "W2.5", q: "수정하지 말고 분석만 해줘", level: "purpose", base: { flow: "answer" } },
	{ id: "W3.1", q: "ulw-execute 하지 말고 설명만", level: "effort", base: { tier: "heavy" }, after: { tier: "quick" }, rule: "R3" },
	{ id: "W3.2", q: "ULW 쓰지 말고 설명만", level: "effort", base: { tier: "heavy" }, after: { tier: "quick" }, rule: "R3" },
	{ id: "W3.3", q: "ulw-plan이 뭐야?", level: "effort", base: { tier: "heavy" }, after: { tier: "quick" }, rule: "R3" },
	{ id: "W3.4", q: "ULW - fix the parser", level: "effort", base: { tier: "heavy" } },
	{ id: "W3.5", q: "ULW 로그인 버그 고쳐줄래?", level: "effort", base: { tier: "heavy" } },
	{ id: "W3.6", q: "ULW the login page is broken, fix it", level: "effort", base: { tier: "heavy" } },
	{ id: "W4.1", q: "tidy the logs - ULW", level: "effort", base: { tier: "quick" }, after: { tier: "heavy", reason: "explicit depth" }, rule: "R4" },
	{
		id: "W4.2", q: "fix auth - ULW", level: "effort",
		base: { tier: "heavy", reason: "sensitive change" }, after: { reason: "explicit depth" }, rule: "R4",
	},
	{
		id: "W4.3", q: ROW_1, level: "effort",
		base: { tier: "standard", reason: "work needs verification" }, after: { tier: "heavy", reason: "explicit depth" }, rule: "R4",
	},
	{ id: "W4.4", q: "> quoted - ULW", level: "effort", base: { tier: ["quick", "standard"] } },
	{ id: "W4.5", q: "he said, use ULW", level: "effort", base: { tier: ["quick", "standard"] } },
	{ id: "W4.6", q: "설명만, ULW 금지", level: "effort", base: { tier: ["quick", "standard"] } },
	{ id: "W4.7", q: "list files\n```\nx - ULW\n```", level: "effort", base: { tier: ["quick", "standard"] } },
	{ id: "W4.8", q: "list files, not - ULW", level: "effort", base: { tier: "quick" }, after: { tier: "heavy" }, rule: "R4" },
	{ id: "W4.9", q: "what is the label - ULW", level: "effort", base: { tier: "quick" }, after: { tier: "heavy" }, rule: "R4" },
	{ id: "W5.1", q: "ULW 쓰지는 말고 설명해줘", level: "effort", base: { tier: "heavy" } },
	{ id: "W5.2", q: "ULW 필요없고 목록 보여줘", level: "effort", base: { tier: "heavy" } },
	{ id: "W5.3", q: "ULW do not use it, just list files", level: "effort", base: { tier: "heavy" } },
];

export const KNOWN_DEFECTS: readonly { readonly id: string; readonly q: string; readonly reply: Reply; readonly baseHead: string }[] = [
	{ id: "D1", q: "테스트 추가해", reply: { tier: "standard", skills: [{ name: "max-test", mode: "ulw" }] }, baseHead: "$max-test ulw" },
	{ id: "D2", q: "$ulw-plan fix auth", reply: { tier: "heavy", skills: [{ name: "mass-ulw" }] }, baseHead: "$ultrawork" },
];
