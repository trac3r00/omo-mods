import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { driftedInitSkills, renderInitSkills } from "../scripts/build-init-skills.mjs";

const root = join(import.meta.dir, "..");

describe("generated *-init skills", () => {
	test("shipped packages match the template and model slots", () => {
		expect(driftedInitSkills()).toEqual([]);
	});

	test("each package keeps its own exact identity gate", () => {
		const files = renderInitSkills();
		const gates = [["opus-init", "claude-opus-5-5"], ["fable-init", "claude-fable-5-1"], ["sol-init", "gpt-6-sol"], ["luna-init", "gpt-6-luna"], ["astra-init", "gpt-6-astra"]] as const;
		for (const [name, id] of gates) {
			const skill = files.find((file) => file.path === join("skills", name, "SKILL.md"));
			expect(skill?.text).toContain(`target-model: "${id}"`);
			expect(readFileSync(join(root, "skills", name, "SKILL.md"), "utf8")).toBe(skill?.text ?? "");
		}
	});

	test("the gates accept the host catalog's provider prefixes, fast tiers and effort suffixes", () => {
		const files = renderInitSkills();
		const accepted: Array<[string, string]> = [
			["fable-init", "anthropic-subscription/claude-fable-5-1"],
			["sol-init", "gpt-6.1-sol-fast"],
			["sol-init", "gpt-5.6-sol"],
			["luna-init", "chatgpt-subscription/gpt-6-luna-fast"],
			["astra-init", "gpt-6-astra-fast"],
		];
		for (const [name, id] of accepted) {
			const text = files.find((file) => file.path === join("skills", name, "SKILL.md"))?.text ?? "";
			const identity = text.split("### Model-specific")[0] ?? "";
			expect(identity.replace(/\s+/g, " ")).toContain(id.replace(/\s+/g, " "));
		}
	});
});
