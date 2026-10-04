import { expect, test } from "bun:test";
import { dropForeignThinking } from "../src/modules/proxy/foreign-thinking.ts";

const glm = { provider: "opengateway", id: "z-ai/glm-5.3-ultrafast" };

const visible = { type: "text", text: "Visible answer." };
const toolCall = { type: "toolCall", id: "c1", name: "eval", arguments: {} };
const deepseekTurn = {
	role: "assistant",
	provider: "opengateway",
	model: "deepseek/deepseek-v4.1-flash-ultrafast",
	content: [{ type: "thinking", thinking: "Long private reasoning." }, visible, toolCall],
};
const ownAnswer = { type: "text", text: "Own answer." };
const glmTurn = {
	role: "assistant",
	provider: "opengateway",
	model: "z-ai/glm-5.3-ultrafast",
	content: [{ type: "thinking", thinking: "Own reasoning." }, ownAnswer],
};
const user = { role: "user", content: "hi" };

test("drops another model's thinking and keeps its visible text and tool calls", () => {
	const result = dropForeignThinking([user, deepseekTurn, glmTurn], glm);
	expect(result).toEqual([
		user,
		{ ...deepseekTurn, content: [visible, toolCall] },
		glmTurn,
	]);
	expect(deepseekTurn.content).toHaveLength(3);
});

test("leaves same-model history and unknown targets untouched", () => {
	expect(dropForeignThinking([user, glmTurn], glm)).toBeUndefined();
	expect(dropForeignThinking([user, deepseekTurn], undefined)).toBeUndefined();
	const sameModelOtherProvider = { provider: "openrouter", id: "z-ai/glm-5.3-ultrafast" };
	expect(dropForeignThinking([glmTurn], sameModelOtherProvider)?.[0]).toEqual({ ...glmTurn, content: [ownAnswer] });
});
