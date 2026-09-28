import { expect, test } from "bun:test";
import { plainHandoffTemplate } from "../src/modules/handoff/index.ts";

const TEMPLATE = "> Ask: [the user's original request] - wanted: [the outcome they asked for]. For you: [...]. Now: [task]. Next: [task].";

test("OmO's quoted handoff template loses its quote marker, and nothing else changes", () => {
	const prompt = `## Handoff\n\nState it in one short block:\n\n${TEMPLATE}\n\n> A quote the user wrote stays a quote.\n`;
	const plain = plainHandoffTemplate(prompt);
	expect(plain).toContain(`\n${TEMPLATE.slice(2)}\n`);
	expect(plain).not.toMatch(/^> Ask:/m);
	expect(plain).toContain("\n> A quote the user wrote stays a quote.\n");
	expect(plain.length).toBe(prompt.length - 2);
	expect(plainHandoffTemplate(plain)).toBe(plain);
});
