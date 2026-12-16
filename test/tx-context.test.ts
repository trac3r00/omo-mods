import { expect, test } from "bun:test";
import { sessionHistory } from "../src/modules/tx/context.ts";
import { routeRequest } from "../src/modules/tx/index.ts";

const user = (content: string) => ({ type: "message", message: { role: "user", content } });
const catalog = { skills: [{ name: "max-build", description: "Build" }], categories: [], connectors: [] };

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
