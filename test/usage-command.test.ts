import { expect, test } from "bun:test";
import { accountChoices } from "../src/modules/usage/account-choices.ts";

test("account picker puts the session selection first and retains the Auto action", () => {
	const choices = accountChoices([
		{ provider: "chatgpt-subscription", lane: "stored", name: "default", pinned: true },
		{ provider: "chatgpt-subscription", lane: "stored", name: "login-2", pinned: false },
		{ provider: "chatgpt-subscription", lane: "env", name: "env", pinned: false },
	], "login-2");
	expect(choices.map((choice) => choice.name)).toEqual(["login-2", "default", undefined]);
});

test("account nicknames accompany the native slot IDs", () => {
	const choices = accountChoices([{ provider: "chatgpt-subscription", lane: "stored", name: "login-2", label: "Named account" }], undefined);
	expect(choices[0]?.label).toContain("login-2");
	expect(choices[0]?.label).toContain("Named account");
});
