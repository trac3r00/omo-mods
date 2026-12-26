import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { beforeTool, promptContext } from "../src/checks.ts";
import { onEdited } from "../src/slop.ts";
import { sandbox } from "./fixture.ts";

void test("TX respects negation and literal examples", () => {
	assert.ok(promptContext({ prompt: "테스트 추가 TX" }).hookSpecificOutput);
	for (const prompt of ["TX 쓰지 마", "no TX", "`TX`", "TX_ID", "tx"]) assert.deepEqual(promptContext({ prompt }), {});
});

void test("project rules judge the resulting line, not the replacement fragment or old violations", async (t) => {
	const { project: cwd } = sandbox(t);
	writeFileSync(join(cwd, ".harness.json"), JSON.stringify({ rules: [
		{ id: "boundary", pattern: "db\\.query", level: "block", why: "separate layers", instead: "use repository" },
		{ id: "cost", pattern: "slow", level: "warn", why: "expensive", instead: "batch" },
	] }));
	writeFileSync(join(cwd, "x.ts"), "db.query(1);\ndb.read(2);");
	const edit = (new_string: string) => beforeTool({ cwd, tool_name: "Edit", tool_input: { file_path: "x.ts", old_string: "read", new_string } });
	assert.deepEqual(await edit("get"), {});
	assert.match(JSON.stringify(await edit("query")), /"permissionDecision":"deny"/);
	const advisory = JSON.stringify(await edit("slow"));
	assert.match(advisory, /additionalContext/);
	assert.doesNotMatch(advisory, /permissionDecision/);
	writeFileSync(join(cwd, "x.ts"), "export const keep = 1;");
	assert.match(JSON.stringify(await onEdited({ cwd, tool_input: { file_path: "x.ts" }, tool_response: { originalFile: "export const gone = 1;" } })), /gone/);
});

void test("a push checks the named committed branch even with a clean checkout", async (t) => {
	const { project: cwd, env } = sandbox(t);
	const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=Fixture", "-c", "user.email=test@example.org", ...args], { cwd, env });
	git("init", "-q", "-b", "main");
	writeFileSync(join(cwd, ".harness.json"), JSON.stringify({ rules: [
		{ id: "boundary", pattern: "forbidden", level: "block", why: "private", instead: "public" },
	] }));
	git("add", ".harness.json");
	git("commit", "-qm", "base");
	git("switch", "-qc", "feature");
	writeFileSync(join(cwd, "x.ts"), "forbidden();");
	git("add", "x.ts");
	git("commit", "-qm", "feature");
	git("switch", "-q", "main");
	const inspect = (command: string) => beforeTool({ cwd, tool_name: "Bash", tool_input: { command } });
	assert.deepEqual(await inspect("echo 'git push origin feature'"), {});
	assert.deepEqual(await inspect("git push origin main"), {});
	assert.match(JSON.stringify(await inspect("git push origin feature")), /boundary/);
});
