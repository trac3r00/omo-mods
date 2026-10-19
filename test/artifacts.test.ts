import { expect, test } from "bun:test";
import { temporaryArtifactPrompt } from "../src/modules/artifacts/index.ts";

test("artifact policy preserves the existing system prompt when appended", () => {
	const original = "existing-system-context";
	const result = temporaryArtifactPrompt(original);
	expect(result.startsWith(original)).toBe(true);
	expect(result.match(/<omo-mods-temporary-artifacts>/g)).toHaveLength(1);
});

test("artifact policy is idempotent when a prompt is reused", () => {
	const prompt = temporaryArtifactPrompt("existing-system-context");
	expect(temporaryArtifactPrompt(prompt)).toBe(prompt);
});
