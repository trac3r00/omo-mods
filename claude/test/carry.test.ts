import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { memoryDir } from "../src/claude.ts";
import { parseJson } from "../src/json.ts";
import { removeMemory, syncMemory } from "../src/memory.ts";
import { applySettings, planSettings, removeSettings } from "../src/settings.ts";
import { onEdited } from "../src/slop.ts";
import { type Sandbox, sandbox } from "./fixture.ts";

const OWN = "- [Mine](mine.md): written by Claude\n";

function remember(box: Sandbox, name: string, content: string): string {
	const agent = `work-${createHash("sha256").update(box.project).digest("hex").slice(0, 8)}`;
	return box.write(join("omo", "memory", "agents", agent, "repo", name), content);
}

void test("OMO memory lands beside Claude's own notes, follows OMO's changes and leaves without a trace", (t) => {
	const box = sandbox(t);
	remember(box, "notes/build.md", "---\ndescription: \"How to build\"\n---\nrun make\n");
	const system = remember(box, "system/rules.md", "---\ndescription: Rules\n---\nno force push\n");
	remember(box, "notes/old.md", "---\ndescription: Old\nexpires: 2020-01-01\n---\nx\n");
	const memory = memoryDir(box.project, box.env);
	const index = join(memory, "MEMORY.md");
	box.write(index.slice(box.root.length + 1), OWN);

	assert.equal(syncMemory(box.project, box.env)?.notes, 2);
	const first = readFileSync(index, "utf8");
	assert.ok(first.startsWith(OWN));
	assert.match(first, /\[system\/rules\]\(omo\/system\/rules\.md\): Rules\n- \[notes\/build\]\(omo\/notes\/build\.md\): How to build/);
	assert.equal(readFileSync(join(memory, "omo", "system", "rules.md"), "utf8"), readFileSync(system, "utf8"));

	syncMemory(box.project, box.env);
	assert.equal(readFileSync(index, "utf8"), first);

	writeFileSync(join(memory, "omo", "notes", "build.md"), "edited in Claude");
	rmSync(system);
	remember(box, "notes/build.md", "newer in OMO");
	assert.deepEqual(syncMemory(box.project, box.env)?.keptEdits, ["notes/build.md"]);
	assert.equal(readFileSync(join(memory, "omo", "notes", "build.md"), "utf8"), "edited in Claude");
	assert.equal(existsSync(join(memory, "omo", "system", "rules.md")), false);

	writeFileSync(join(memory, "omo", "extra.md"), "added in Claude");
	assert.equal(removeMemory(memory), true);
	assert.equal(readFileSync(join(memory, "omo", "extra.md"), "utf8"), "added in Claude");
	assert.equal(existsSync(join(memory, "omo", "INDEX.md")), false);
	assert.equal(readFileSync(index, "utf8"), OWN);
	assert.equal(readFileSync(join(memory, "omo", "notes", "build.md"), "utf8"), "edited in Claude");
});

void test("a large OMO memory leaves room for Claude's own index and lists the rest in a file", (t) => {
	const box = sandbox(t);
	for (let index = 0; index < 300; index++) remember(box, `notes/n${index}.md`, `---\ndescription: ${"설명".repeat(100)}\n---\n`);
	syncMemory(box.project, box.env);
	const memory = memoryDir(box.project, box.env);
	const text = readFileSync(join(memory, "MEMORY.md"), "utf8");
	assert.ok(Buffer.byteLength(text) < 13_000);
	assert.match(text, /more notes are listed in \[omo\/INDEX\.md\]/);
	assert.equal(readFileSync(join(memory, "omo", "INDEX.md"), "utf8").trim().split("\n").length, 300);
});

void test("MCP servers and instructions are shown first, added without exposing secrets, and removed again", (t) => {
	const box = sandbox(t);
	box.write("omo/agent/mcp.json", JSON.stringify({ mcpServers: {
		have: { command: "x" },
		local: { command: "npx", args: ["-y", "pkg"], env: { TOKEN: "s3cret" }, lifecycle: "keep-alive", requestTimeoutMs: 180000 },
		remote: { url: "https://example.test/mcp", headers: { Authorization: "s3cret" } },
		off: { command: "x", disabled: true },
	} }));
	box.write("omo/agent/AGENTS.md", "## Shared\nsame\n\n## Only OMO\nnew rule\n");
	box.write("claude/CLAUDE.md", "# Me\n\n## Shared\nsame\n");
	box.write("claude/.claude.json", JSON.stringify({ mcpServers: { have: {} } }));
	const log = join(box.root, "calls.log");
	const stub = box.write("stub/claude", `#!${process.execPath}
const fs = require("node:fs");
const file = process.env.CLAUDE_CONFIG_DIR + "/.claude.json";
const config = JSON.parse(fs.readFileSync(file, "utf8"));
const args = process.argv.slice(2);
const json = args[1] === "add-json" ? fs.readFileSync(0, "utf8") : undefined;
fs.appendFileSync(${JSON.stringify(log)}, args.join(" ") + "\\n" + (json ? json + "\\n" : ""));
if (json) config.mcpServers[args[4]] = JSON.parse(json);
else delete config.mcpServers[args[4]];
fs.writeFileSync(file, JSON.stringify(config));
`);
	chmodSync(stub, 0o755);
	const env = { ...box.env, PATH: `${join(box.root, "stub")}:${box.env.PATH}` };

	const plan = planSettings(env);
	assert.deepEqual(plan.servers.map((server) => server.name), ["local", "remote"]);
	assert.deepEqual([plan.present, plan.unsupported, plan.instructions, plan.skippedSections], [["have"], [{ name: "off", reason: "turned off in OMO" }], "## Only OMO\nnew rule", 1]);
	assert.equal(existsSync(log), false);

	const { added, failed, ruleFile } = applySettings(plan, env);
	assert.deepEqual([added, failed], [["local", "remote"], []]);
	const calls = readFileSync(log, "utf8").split("\n");
	assert.equal(calls[0], "mcp add-json --scope user local -");
	assert.deepEqual(parseJson(calls[1] ?? ""), { type: "stdio", command: "npx", args: ["-y", "pkg"], env: { TOKEN: "s3cret" }, timeout: 180000 });
	assert.deepEqual(parseJson(calls[3] ?? ""), { type: "http", url: "https://example.test/mcp", headers: { Authorization: "s3cret" } });
	assert.match(readFileSync(ruleFile ?? "", "utf8"), /## Only OMO\nnew rule/);

	assert.deepEqual(removeSettings(env), { servers: ["local", "remote"], ruleFile: true });
	assert.equal(existsSync(ruleFile ?? ""), false);
	assert.equal(existsSync(join(box.root, "claude", "mods")), false);
});

void test("after an edit Claude hears only about lines that edit added, unless the check is off", async (t) => {
	const box = sandbox(t);
	const suspicious = ["try { a() } catch", " {}\n"].join("");
	const file = box.write("work/교회 app.v2/a.ts", `${suspicious}const b = 1;\n`);
	const edit = (originalFile: string | null): Parameters<typeof onEdited>[0] => ({ cwd: box.project, tool_input: { file_path: file }, tool_response: { originalFile } });
	assert.deepEqual(await onEdited(edit(suspicious), box.env), {});
	assert.match(JSON.stringify(await onEdited(edit(null), box.env)), /1 line this edit added to a\.ts/);
	assert.deepEqual(await onEdited(edit(null), { ...box.env, CLAUDE_PLUGIN_OPTION_SLOP_GATE: "false" }), {});
});
