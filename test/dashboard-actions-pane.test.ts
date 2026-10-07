import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { actionsPaneRenderer } from "../src/modules/dashboard/actions-pane.ts";
import { writeOwner } from "../src/modules/dashboard/config.ts";
import type { PaneRenderer } from "../src/modules/dashboard/watch.ts";

const NOW = Date.parse("2026-10-07T12:00:00.000Z");
const OWNER = "w1:p1";
const SESSION = "owner-session";
const DOWN = "\x1b[B";
const ENTER = "\r";
const ESC = "\x1b";

const dirs: string[] = [];
afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const strip = (lines: readonly string[]): string => lines.join("\n").replace(/\x1b\[[0-9;]*m/g, "");
const line = (value: unknown): string => `${JSON.stringify(value)}\n`;
const flush = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

interface Fixture {
	dataDir: string;
	sessionsDir: string;
	taskDir: string;
	calls: string[][];
	run: (args: string[]) => Promise<string>;
}

function fixture(): Fixture {
	const root = mkdtempSync(join(tmpdir(), "omo-mods-actions-pane-"));
	dirs.push(root);
	const dataDir = join(root, "data");
	const sessionsDir = join(root, "sessions");
	const taskDir = join(root, "tasks");
	mkdirSync(sessionsDir, { recursive: true });
	mkdirSync(taskDir, { recursive: true });
	const sessionFile = join(sessionsDir, `2026_${SESSION}.jsonl`);
	const todos = { schema: "v2", phases: [{ name: "Build", tasks: [{ content: "step one", status: "pending" }, { content: "step two", status: "pending" }] }] };
	const ask = { questions: [{ header: "Pick DB", question: "Which database?", options: ["pg", "sqlite"] }] };
	writeFileSync(
		sessionFile,
		line({ type: "custom", customType: "senpi.todo-state", data: todos }) +
			line({ type: "message", message: { role: "assistant", content: [{ type: "toolCall", id: "q1", name: "ask_user_question", arguments: ask }] } }),
	);
	writeFileSync(
		join(taskDir, "t1.json"),
		JSON.stringify({ task_id: "t1", name: "build-job", status: "failed", task_summary: "boom", updated_at: new Date(NOW).toISOString(), parent_session_id: SESSION, root_session_id: SESSION }),
	);
	writeOwner(dataDir, OWNER, { sessionId: SESSION, pid: process.pid, sessionFile, updatedAt: NOW });
	const calls: string[][] = [];
	return {
		dataDir,
		sessionsDir,
		taskDir,
		calls,
		run: async (args) => {
			calls.push(args);
			return "{}";
		},
	};
}

function pane(f: Fixture, extra: { copy?: (text: string) => Promise<void>; selfPane?: string } = {}): PaneRenderer {
	return actionsPaneRenderer({
		dataDir: f.dataDir,
		ownerPane: OWNER,
		sessionsDir: f.sessionsDir,
		taskDir: f.taskDir,
		quota: () => ({ providers: [], api: [] }),
		rows: () => 30,
		now: () => NOW,
		run: f.run,
		...extra,
	});
}

const countRows = (text: string, glyph: string): number => text.split("\n").filter((row) => row.startsWith(`   ${glyph} `) || row.startsWith(` ▸ ${glyph} `)).length;
const rowOf = (lines: readonly string[], needle: string): number => lines.findIndex((row) => strip([row]).includes(needle));
const stateFile = (f: Fixture): string => join(f.dataDir, "dashboard", "actions", "w1_p1.json");

function openBlocked(renderer: PaneRenderer): string {
	renderer.render(80, 0);
	renderer.onKey(DOWN);
	renderer.onKey(ENTER);
	return strip(renderer.render(80, 0));
}

describe("actions pane", () => {
	test("#given a question, a failed task and two pending todos #when rendered #then it lists one of each blocked kind and two not started", () => {
		const text = strip(pane(fixture()).render(80, 0));
		expect(countRows(text, "?")).toBe(1);
		expect(countRows(text, "✗")).toBe(1);
		expect(countRows(text, "○")).toBe(2);
	});

	test("#given the list #when down then enter #then the second item opens in detail", () => {
		const text = openBlocked(pane(fixture()));
		expect(text).toContain("source: t1");
		expect(text).toContain("$prompt-builder");
	});

	test("#given the rows map #when a row is clicked #then it opens the same item as the key path", () => {
		const f = fixture();
		const byKey = openBlocked(pane(f));
		const clicked = pane(f);
		const lines = clicked.render(80, 0);
		clicked.onKey(`\x1b[<0;4;${rowOf(lines, "build-job") + 1}M`);
		expect(strip(clicked.render(80, 0))).toBe(byKey);
	});

	test("#given an edited draft #when leaving edit mode and starting a new renderer #then the draft is kept", () => {
		const f = fixture();
		const first = pane(f);
		first.render(80, 0);
		first.onKey(DOWN);
		first.onKey(ENTER);
		first.onKey("e");
		first.onKey("keepme");
		first.onKey("\r");
		first.onKey("two\nlines");
		first.onKey(ESC);
		expect(strip(first.render(80, 0))).toContain("keepme");
		const saved = readFileSync(stateFile(f), "utf8");
		expect(saved).toContain("keepme");
		expect(saved).toContain("two\\nlines");
		const second = pane(f);
		expect(openBlocked(second)).toContain("keepme");
		second.onKey("r");
		expect(strip(second.render(80, 0))).not.toContain("keepme");
	});

	test("#given backspace and cursor keys in edit mode #when editing #then the draft changes at the caret", () => {
		const f = fixture();
		const renderer = pane(f);
		renderer.render(80, 0);
		renderer.onKey(DOWN);
		renderer.onKey(ENTER);
		renderer.onKey("e");
		renderer.onKey("ab");
		renderer.onKey("\x1b[D");
		renderer.onKey("\x7f");
		renderer.onKey("X");
		const draft = JSON.parse(readFileSync(stateFile(f), "utf8")).items.find((item: { id: string }) => item.id.endsWith(":task:t1")).draft as string;
		expect(draft.endsWith("Xb")).toBe(true);
	});

	test("#given a copy function #when c is pressed #then it receives the draft and reports success", async () => {
		const f = fixture();
		const copied: string[] = [];
		const renderer = pane(f, { copy: async (text) => void copied.push(text) });
		openBlocked(renderer);
		renderer.onKey("c");
		await flush();
		expect(copied).toHaveLength(1);
		expect(copied[0]).toContain("source: t1");
		expect(strip(renderer.render(80, 0))).toContain("copied");
	});

	test("#given a rejecting copy #when c is pressed #then the failure shows and the draft stays", async () => {
		const f = fixture();
		const renderer = pane(f, { copy: () => Promise.reject(new Error("boom")) });
		renderer.render(80, 0);
		renderer.onKey(DOWN);
		renderer.onKey(ENTER);
		renderer.onKey("e");
		renderer.onKey("keepme");
		renderer.onKey(ESC);
		renderer.onKey("c");
		await flush();
		const text = strip(renderer.render(80, 0));
		expect(text).toContain("copy failed: boom");
		expect(text).toContain("keepme");
	});

	test("#given selecting, editing and copying #when done #then no agent, send-text, send-keys or run call reached herdr", async () => {
		const f = fixture();
		const renderer = pane(f, { copy: async () => undefined });
		openBlocked(renderer);
		renderer.onKey("e");
		renderer.onKey("x");
		renderer.onKey(ESC);
		renderer.onKey("c");
		await flush();
		renderer.onKey(ESC);
		renderer.onKey("h");
		renderer.render(80, 0);
		expect(f.calls.some((args) => args[0] === "agent")).toBe(false);
		expect(f.calls.some((args) => args[0] === "pane" && ["send-text", "send-keys", "run"].includes(args[1] ?? ""))).toBe(false);
	});

	test("#given a state file from another session #when rendering #then its items are ignored", () => {
		const f = fixture();
		const stale = { id: "stale-1", kind: "unrun", sourceId: "x", title: "stale thing", detail: "", firstSeen: 1, lastSeen: 1, draft: "old draft" };
		mkdirSync(join(f.dataDir, "dashboard", "actions"), { recursive: true });
		writeFileSync(stateFile(f), JSON.stringify({ sessionId: "old-session", updatedAt: 1, items: [stale] }));
		const renderer = pane(f);
		expect(strip(renderer.render(80, 0))).not.toContain("stale thing");
		renderer.onKey("h");
		expect(strip(renderer.render(80, 0))).not.toContain("stale thing");
		expect(readFileSync(stateFile(f), "utf8")).not.toContain("old draft");
	});

	test("#given a self pane #when q is pressed #then the pane closes itself and quits", () => {
		const f = fixture();
		const renderer = pane(f, { selfPane: "w1:p9" });
		renderer.render(80, 0);
		expect(renderer.onKey("q")).toBe("quit");
		expect(f.calls).toContainEqual(["pane", "close", "w1:p9"]);
	});
});
