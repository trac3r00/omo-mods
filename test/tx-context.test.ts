import { expect, test } from "bun:test";
import { priorTx, sessionHistory } from "../src/modules/tx/context.ts";
import { routeRequest } from "../src/modules/tx/index.ts";
import { WORDING_ROWS } from "./tx-corpus.ts";

const user = (content: string) => ({ type: "message", message: { role: "user", content } });
const catalog = { skills: [{ name: "max-build", description: "Build" }], categories: [], connectors: [] };

test.each([
	["ulw-plan", "deliver", undefined],
	["max-build+hyperplan", "answer", undefined],
	["no skill", "plan", undefined],
	["ulw-planner", "answer", "heavy"],
] as const)("resume respects the opening route=%s flow=%s, not the brief", async (route, flow, expected) => {
	const manager = { getBranch: async () => [
		user(`request\n\n<tx-mode tier="heavy" route="${route}" flow="${flow}">\nflow="plan"\n</tx-mode>`),
		{ type: "message", message: { role: "assistant", content: "Proceed?" } },
	] };
	expect(await priorTx(manager, "auto")).toBe(expected);
});

test("a continuation reaches past compaction without replaying prior skill bodies or stale TX instructions", async () => {
	const recent = [user("continue")];
	const earlier = [
		user(`<skill-instruction name="notes">SKILL_BODY</skill-instruction>
			<user-request>Migrate the checkout database<tx-mode tier="quick">OLD_ROUTE</tx-mode></user-request>`),
		{ type: "message", message: { role: "assistant", content: [
			{ type: "thinking", thinking: "PRIVATE" }, { type: "text", text: "Rollout plan" }, { type: "toolCall", text: "CALL" },
		] } },
		{ type: "message", message: { role: "toolResult", content: "RESULT" } },
		{ ...user("INJECTED"), inputSource: "extension" },
	];
	const manager = { getBranch: async () => recent, getFullBranch: async () => [...earlier, ...recent] };
	const history = await sessionHistory(manager, "auto", "ㄱㄱ");
	expect(history).toEqual([
		{ role: "user", text: "Migrate the checkout database" },
		{ role: "assistant", text: "Rollout plan" },
		{ role: "user", text: "continue" },
	]);
	let prompt = "";
	const route = await routeRequest({ request: "ㄱㄱ", history }, catalog, async input => { prompt = input; return undefined; });
	expect(prompt).toContain("Rollout plan");
	expect(route.skills.map(s => s.name)).toEqual(["max-build"]);
	expect(await sessionHistory(manager, "recent", "ㄱㄱ")).toEqual([{ role: "user", text: "continue" }]);
	expect(await sessionHistory(manager, "auto", "what is UTC?")).toEqual([{ role: "user", text: "continue" }]);
});

test("history stays bounded and redacted while preserving both ends of a long active branch", async () => {
	const manager = { getBranch: async () => [
		user("Opening goal"), ...Array.from({ length: 80 }, () => user("x".repeat(2000))),
		user("Latest change token=private-value"),
	] };
	const history = await sessionHistory(manager, "full", "recap");
	expect(history[0]?.text).toBe("Opening goal");
	expect(history.at(-1)?.text).toContain("Latest change");
	expect(JSON.stringify(history)).not.toContain("private-value");
	expect(history.reduce((n, turn) => n + turn.text.length, 0)).toBeLessThanOrEqual(12000);
});

test("a disabled, failed or stale session read cannot leak turns to the next request", async () => {
	let leaf = "original";
	const manager = {
		getLeafId: () => leaf,
		getBranch: async () => { leaf = "another"; return [user("old branch")]; },
	};
	expect(await sessionHistory(manager, "off", "continue")).toEqual([]);
	expect(leaf).toBe("original");
	expect(await sessionHistory(manager, "auto", "continue")).toEqual([]);
	expect(await sessionHistory({ getBranch: async () => { throw new Error("closed"); } }, "recent", "continue")).toEqual([]);
});

test.each([
	["What is a migration?", "quick"],
	["마이그레이션이 뭐야?", "quick"],
	["Can you fix this bug?", "standard"],
	["로그인 오류 고쳐줄 수 있어?", "standard"],
	["Refactor this one helper", "standard"],
	["Update the README introduction.\n" + "Current paragraph. ".repeat(50), "standard"],
	["Fix a typo in the migration README", "quick"],
	["Fix a typo and investigate the auth race condition", "heavy"],
	["What is the root cause of production data loss?", "heavy"],
	["인증 권한 검증 로직을 변경해줘", "heavy"],
	["Implement session history for the router", "heavy"],
	["Design a new module for payments", "heavy"],
	["Do not migrate the database. Just explain the term.", "quick"],
] as const)("offline effort reflects the requested work: %s", async (request, tier) => {
	const route = await routeRequest(request, catalog, async () => undefined);
	expect(route.tier).toBe(tier);
});

test("a terse continuation inherits the latest user task, not a suggested action or an earlier topic", async () => {
	const history = await sessionHistory({ getBranch: async () => [
		user("Where is the README?"), user("Migrate the payment database"), user("continue"),
		{ type: "message", message: { role: "assistant", content: "Instead, fix a typo." } },
	] }, "full", "continue");
	const cheap = async () => '{"tier":"quick"}';
	const result = await routeRequest({ request: "$notes continue", history }, catalog, cheap);
	expect(result).toMatchObject({ tier: "heavy", via: "explicit", skills: [{ name: "notes" }] });
	expect((await routeRequest({ request: "Can you fix this bug?", history }, catalog, cheap)).tier).toBe("standard");
	const newTopic = await routeRequest({ request: "What is a migration?", history }, {
		...catalog, categories: [{ name: "deep", description: "investigate" }],
	}, async () => '{"tier":"heavy","delegation":[{"part":"rewrite","category":"deep"}]}');
	expect(newTopic).toMatchObject({ tier: "quick", delegation: [] });
});

for (const row of WORDING_ROWS.filter(row => row.level === "effort")) {
	test(`${row.id} depth with a quick proposal: ${row.q}`, async () => {
		const route = await routeRequest(row.q, catalog, async () => '{"tier":"quick"}');
		const tier = row.after?.tier ?? row.base.tier;
		if (!tier) throw new Error(row.id);
		expect(route.tier).toBe(typeof tier === "string" ? tier : "quick");
		if (route.tier === "heavy") expect(route.reason).toBe("explicit depth");
	});
}

test("a model can still identify hidden complexity beyond the offline signals", async () => {
	const route = await routeRequest("Diagnose the intermittent checkout failure", catalog, async () => '{"tier":"heavy"}');
	expect(route.tier).toBe("heavy");
});

test("assistant progress cannot push the current task out of the continuation budget", async () => {
	const history = await sessionHistory({ getBranch: async () => [
		user("Migrate all services"), user("Fix a typo in README"),
		...Array.from({ length: 20 }, () => ({ type: "message", message: { role: "assistant", content: "y".repeat(1600) } })),
	] }, "full", "continue");
	const result = await routeRequest({ request: "continue", history }, catalog, async () => undefined);
	expect(result.tier).toBe("quick");
});
