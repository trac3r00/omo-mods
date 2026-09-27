import { expect, test } from "bun:test";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

test("runs the compiled messaging entry under Node when asked for help", async () => {
	// Given
	const entry = new URL("../dist/src/modules/messaging/index.js", import.meta.url).href;
	const script = `const { messagingCommand } = await import(${JSON.stringify(entry)}); process.exitCode = await messagingCommand("slack", ["help", "--json"]);`;
	// When
	const result = await promisify(execFile)("node", ["--input-type=module", "-e", script], { timeout: 10_000 });
	// Then
	expect(JSON.parse(result.stdout)).toHaveProperty("usage");
	expect(result.stderr).toBe("");
});

test("refuses an unapproved send before credentials or desktop access under Node", async () => {
	// Given
	const entry = new URL("../dist/src/modules/messaging/index.js", import.meta.url).href;
	const script = `const { messagingCommand } = await import(${JSON.stringify(entry)}); process.exitCode = await messagingCommand("discord", ["send", "123", "not approved", "--json"]);`;
	// When
	const result = await promisify(execFile)("node", ["--input-type=module", "-e", script], { timeout: 10_000 }).catch((error: unknown) => {
		if (error instanceof Error && "stdout" in error && "code" in error) return { stdout: String(error.stdout), code: error.code };
		throw error;
	});
	// Then
	expect(result).toHaveProperty("code", 1);
	expect(JSON.parse(result.stdout)).toMatchObject({ code: "approval" });
});
