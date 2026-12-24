import { expect, test } from "bun:test";
import type { ExtensionAPI } from "@code-yeongyu/senpi";
import { registerOpenEnds } from "../src/modules/intelligence/open-ends.ts";

const GAP = "Fixed the rounding.\n\n**Not checked**\n- I haven't run the Windows tests.";
const user = (timestamp: number) => ({ role: "user", content: "fix it", timestamp });
const tool = { role: "toolResult", toolName: "edit", content: [] };
const says = (text: string, stopReason = "stop") => ({ role: "assistant", stopReason, content: [{ type: "text", text }] });

function session() {
	const handlers = new Map<string, (event: object, ctx: object) => unknown>();
	registerOpenEnds({ on: (name: string, handler: (event: object, ctx: object) => unknown) => void handlers.set(name, handler) } as unknown as ExtensionAPI);
	return (contextMessages: object[], event: object = {}, id = "a", signal?: AbortSignal) => handlers.get("agent_before_settle")?.(
		{ outcome: "completed", continue: false, entries: [], context: { contextMessages, pendingMessages: [] }, ...event }, { signal, sessionManager: { getSessionId: () => id } });
}

test("a report with an unchecked item goes back once per request, and each session has its own turn", () => {
	const settle = session();
	const turn = [user(1), tool, says(GAP)];
	expect(settle(turn)).toMatchObject({ continue: true, entries: [{ type: "custom_message", display: false }] });
	expect(settle([...turn, tool, says(GAP)])).toBeUndefined();
	expect(settle(turn, {}, "b")).toMatchObject({ continue: true });
	expect(settle([...turn, user(2), tool, says(GAP)])).toMatchObject({ continue: true });
});

test.each([
	["I did not run the full suite.", true],
	["This has not been tested on Windows.", true],
	["실제 창에서는 아직 확인하지 못했습니다.", true],
	["전체 테스트는 실행하지 않았습니다.", true],
	["I couldn't run the Windows tests.", true],
	["I was unable to verify its live configuration.", true],
	["- Fixed the export.\n    - I could not test the import.", true],
	["Every test passes and nothing is left open.", false],
	["Windows cannot run shell scripts, so those tests are skipped.", false],
	["클릭 뒤에는 다시 실행하지 않습니다.", false],
	["| Dispatched | not verified | query the state |", false],
	["The status now reads `not tested` for a new build.", false],
	["```\nnot checked\n```\nDone.", false],
	["~~~\nnot checked\n~~~\nDone.", false],
])("only an admission in the report's own prose counts: %s", (text, goesBack) => {
	expect(session()([user(1), tool, says(text)]) !== undefined).toBe(goesBack);
});

test("an answer without tool work, an unfinished turn, waiting input or another continuation is left alone", () => {
	const turn = [user(1), tool, says(GAP)];
	expect(session()([user(1), says(GAP)])).toBeUndefined();
	expect(session()([user(1), tool, says(GAP, "length")])).toBeUndefined();
	for (const event of [{ outcome: "aborted" }, { continue: true }, { entries: [{}] }, { context: { contextMessages: turn, pendingMessages: [{}] } }]) expect(session()(turn, event)).toBeUndefined();
	expect(session()(turn, {}, "a", AbortSignal.abort())).toBeUndefined();
});
