import { expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { syncCommand } from "../src/modules/sync/cli.ts";
import { configuration, recall } from "../src/modules/sync/context.ts";
import handoff from "../src/modules/handoff/index.ts";
import { writeJsonAtomic } from "../src/shared/data.ts";

function machines() {
	const hub = mkdtempSync(join(tmpdir(), "omo-sync-"));
	const project = join(hub, "demo");
	mkdirSync(project);
	writeFileSync(join(project, ".omo-sync"), "demo\n");
	function setup(device: string) {
		const agent = join(hub, device);
		const cwd = `/work/${device}`;
		const memory = join(agent, "notes.md");
		const config = join(agent, "omo-mods", "sync.json");
		const sessions = join(agent, "sessions", `--work-${device}--`);
		mkdirSync(sessions, { recursive: true });
		writeJsonAtomic(config, { hub, project: "demo", device, cwd, memory: [memory], sessions: true, settings: true, recall: true, intervalSeconds: 90 });
		writeFileSync(memory, `${device} prefers Korean\npassword=private-value`);
		writeJsonAtomic(join(agent, "settings.json"), { defaultModel: `${device}-model`, packages: [device], apiKey: "private-value" });
		return { agent, cwd, sessions, config, sync: (...args: string[]) => syncCommand(args, agent) };
	}
	return { a: setup("a"), b: setup("b"), project, [Symbol.dispose]() { rmSync(hub, { recursive: true, force: true }); } };
}

test("two OmO installations exchange scoped conversation and notes without tool data or automatic setting changes", async () => {
	using pair = machines();
	const { a, b, project } = pair;
	const messages = [
		{ type: "session", cwd: a.cwd, id: "demo-1" },
		{ type: "message", message: { role: "user", content: "What port?" } },
		{ type: "message", message: { role: "toolResult", content: "private-value" } },
		{ type: "message", message: { role: "assistant", content: [{ type: "thinking", thinking: "private-value" }, { type: "text", text: "Use 8181" }] } },
	];
	const body = messages.map(m => JSON.stringify(m)).join("\n");
	writeFileSync(join(a.sessions, "current.jsonl"), `${body}\n{"type":`);
	writeFileSync(join(a.sessions, "foreign.jsonl"), body.replace(a.cwd, "/other").replace("8181", "private-value"));
	expect(await a.sync("once")).toBe(0);
	expect(readFileSync(join(project, "a.json"), "utf8")).not.toContain("private-value");
	expect(await b.sync("once")).toBe(0);
	const context = recall(b.agent, b.cwd);
	expect(context).toContain("a prefers Korean");
	expect(context).toContain("What port?");
	expect(context).toContain("Use 8181");
	expect(context).not.toContain("b prefers Korean");
	expect(recall(b.agent, "/other")).toBeUndefined();
	const settings = () => JSON.parse(readFileSync(join(b.agent, "settings.json"), "utf8"));
	expect(settings().defaultModel).toBe("b-model");
	expect(await b.sync("apply-settings", "a")).toBe(0);
	expect(settings()).toEqual({ defaultModel: "a-model", packages: ["b"], apiKey: "private-value" });
});

test("offline or malformed hub retains last good context; disabling config immediately stops recall", async () => {
	using pair = machines();
	const { a, b, project } = pair;
	await a.sync("once");
	await b.sync("once");
	const prior = recall(b.agent, b.cwd);
	expect(prior).toContain("a prefers Korean");
	const snapshot = join(project, "a.json");
	writeJsonAtomic(snapshot, { ...JSON.parse(readFileSync(snapshot, "utf8")), device: "other" });
	expect(await b.sync("once")).toBe(1);
	expect(recall(b.agent, b.cwd)).toEqual(prior);
	rmSync(join(project, ".omo-sync"));
	expect(await b.sync("once")).toBe(1);
	expect(recall(b.agent, b.cwd)).toEqual(prior);
	writeJsonAtomic(b.config, {});
	expect(recall(b.agent, b.cwd)).toBeUndefined();
	expect(await b.sync("once")).toBe(2);
});

test("handoff attaches history once before the real prompt, not during preview or delivery", async () => {
	using pair = machines();
	await pair.a.sync("once");
	await pair.b.sync("once");
	const saved = process.env.OMO_CODING_AGENT_DIR;
	const hooks: ((event: unknown, ctx: unknown) => unknown)[] = [];
	try {
		process.env.OMO_CODING_AGENT_DIR = pair.b.agent;
		handoff({
			on(name: string, hook: typeof hooks[number]) { if (name === "before_agent_start") hooks.push(hook); },
			registerCommand() {},
		} as never, {} as never);
	} finally {
		if (saved === undefined) delete process.env.OMO_CODING_AGENT_DIR;
		else process.env.OMO_CODING_AGENT_DIR = saved;
	}
	const trigger = (kind: string, preview = false, trusted = true) => hooks.map(fn => fn(
		{ trigger: kind, preview, systemPrompt: "same", systemPromptOptions: {} },
		{ agentDir: pair.b.agent, cwd: pair.b.cwd, isProjectTrusted: () => trusted, sessionManager: { getSessionId: () => "id" } },
	)).filter(Boolean);
	expect(trigger("prompt", true)).toEqual([]);
	expect(trigger("prompt", false, false)).toEqual([]);
	expect(trigger("delivery")).toEqual([]);
	expect(trigger("prompt")).toMatchObject([{ message: { placement: "before-prompt", content: expect.stringContaining("a prefers Korean") } }]);
	expect(trigger("prompt")).toEqual([]);
});

test("a matching older decision outside the default excerpt is recalled from offline cache", async () => {
	using pair = machines();
	writeFileSync(join(pair.a.agent, "notes.md"), `Dahlia uses port 8181\n${"unrelated ".repeat(240)}`);
	await pair.a.sync("once");
	await pair.b.sync("once");
	rmSync(join(pair.project, ".omo-sync"));
	expect(recall(pair.b.agent, pair.b.cwd)).not.toContain("8181");
	expect(recall(pair.b.agent, pair.b.cwd, "Dahlia 포트 기억해?")).toContain("8181");
});

test("a new device can fetch before creating any local session or publishing a snapshot", async () => {
	using pair = machines();
	await pair.a.sync("once");
	rmSync(pair.b.sessions, { recursive: true });
	rmSync(join(pair.b.agent, "notes.md"));
	expect(await pair.b.sync("fetch")).toBe(0);
	expect(recall(pair.b.agent, pair.b.cwd)).toContain("a prefers Korean");
	expect(existsSync(join(pair.project, "b.json"))).toBe(false);
});

test("only a named SSH alias and bounded CT number can select the PVE transport", () => {
	using pair = machines();
	const cfg = JSON.parse(readFileSync(pair.a.config, "utf8"));
	for (const hub of ["pve://-oOpt/105", "pve://pve/105;id", "pve://pve/9", "pve://me:pw@pve/105"]) {
		writeJsonAtomic(pair.a.config, { ...cfg, hub });
		expect(configuration(pair.a.agent)).toBeUndefined();
	}
	writeJsonAtomic(pair.a.config, { ...cfg, hub: "pve://pve/105" });
	expect(configuration(pair.a.agent)?.hub).toBe("pve://pve/105");
});

test("a consumer can opt in to remote memory without contributing any personal notes", async () => {
	using pair = machines();
	const cfg = JSON.parse(readFileSync(pair.b.config, "utf8"));
	writeJsonAtomic(pair.b.config, { ...cfg, memory: [], receiveMemory: true });
	await pair.a.sync("once");
	await pair.b.sync("once");
	expect(recall(pair.b.agent, pair.b.cwd)).toContain("a prefers Korean");
	expect(JSON.parse(readFileSync(join(pair.project, "b.json"), "utf8")).memory).toEqual([]);
});

test("a message that matches some peer notes brings only those, and one that matches none keeps the latest", async () => {
	using pair = machines();
	writeFileSync(join(pair.a.agent, "notes.md"), "Dahlia uses port 8181\n\nOrchid ships on Friday");
	await pair.a.sync("once");
	await pair.b.sync("once");
	const matched = recall(pair.b.agent, pair.b.cwd, "Dahlia 포트 기억해?");
	expect(matched).toContain("8181");
	expect(matched).not.toContain("Orchid");
	const unmatched = recall(pair.b.agent, pair.b.cwd, "이어서 해줘");
	expect(unmatched).toContain("8181");
	expect(unmatched).toContain("Orchid");
});
