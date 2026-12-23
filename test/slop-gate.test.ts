import { afterEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI } from "@code-yeongyu/senpi";
import type { Hub } from "../src/hub/hub.ts";
import slopModule, { loadCore } from "../src/modules/slop/index.ts";

type Handler = (event: Record<string, unknown>, ctx: { cwd: string }) => unknown;
const roots: string[] = [];
afterEach(() => {
	for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function session(files: Record<string, string> = {}) {
	const root = mkdtempSync(join(tmpdir(), "slop-gate-"));
	roots.push(root);
	mkdirSync(join(root, ".git"));
	const put = (path: string, text: string) => {
		mkdirSync(join(root, path, ".."), { recursive: true });
		writeFileSync(join(root, path), text);
	};
	for (const [path, text] of Object.entries(files)) put(path, text);
	const handlers = new Map<string, Handler>();
	const sent: { content: string; options: unknown }[] = [];
	const pi = {
		on: (name: string, handler: Handler) => void handlers.set(name, handler),
		sendMessage: async (message: { content: string }, options: unknown) => void sent.push({ content: message.content, options }),
	} as unknown as ExtensionAPI;
	slopModule(pi, {} as Hub, loadCore);
	const ctx = { cwd: root };
	const edit = async (path: string, text: string, toolName = "edit") => {
		await handlers.get("tool_call")?.({ toolName, input: { path } }, ctx);
		put(path, text);
		return handlers.get("tool_result")?.({ toolName, input: { path }, content: [{ type: "text", text: "Edited." }], isError: false }, ctx) as Promise<{ content: { text: string }[] } | undefined>;
	};
	const end = (event: Record<string, unknown> = {}) => handlers.get("agent_end")?.({ messages: [], ...event }, ctx);
	return { root, handlers, sent, edit, end, put, start: () => handlers.get("session_start")?.({}, ctx) };
}

const noteOf = (result: { content: { text: string }[] } | undefined) => result?.content.at(-1)?.text.trimStart() ?? "";

test("apply_patch reports each added skip once across repeated targets and moves", async () => {
	const s = session({ "a.test.ts": "test.skip('legacy');\n" });
	const ctx = { cwd: s.root };
	const event = { toolName: "apply_patch", input: { input: [
		"*** Begin Patch", "*** Update File: a.test.ts", "@@", "+test.skip('new');",
		"*** Update File: ./a.test.ts", "@@", "+run();",
		"*** Add File: b.test.ts", "+test.skip('second');",
		"*** Update File: c.txt", "*** Move to: c.test.ts", "@@", "+test.skip('third');", "*** End Patch",
	].join("\n") } };
	await s.handlers.get("tool_call")?.(event, ctx);
	s.put("a.test.ts", "test.skip('legacy');\ntest.skip('new');\nrun();\n");
	s.put("b.test.ts", "test.skip('second');\n");
	s.put("c.test.ts", "test.skip('third');\n");
	const result = await s.handlers.get("tool_result")?.({ ...event, content: [] }, ctx);
	expect([...(JSON.stringify(result)?.match(/\w\.test\.ts:\d test-skip/g) ?? [])]).toEqual(["a.test.ts:2 test-skip", "b.test.ts:1 test-skip", "c.test.ts:1 test-skip"]);
	s.end();
	s.end();
	expect(s.sent).toHaveLength(1);
});

test("an edit that adds a narrating comment gets the finding and its fix in the tool result; older comments are left alone", async () => {
	const s = session({ "src/a.ts": "// this file predates the session\nexport const a = 1;\n" });
	const result = await s.edit("src/a.ts", "// this file predates the session\nexport const a = 1;\n// bump a so the cache sees it\nexport const b = a + 1;\n");
	expect(result?.content[0]?.text).toBe("Edited.");
	const note = noteOf(result);
	expect(note).toContain("omo-mods slop gate: 1 line this session added to src/a.ts need a change");
	expect(note).toContain("src/a.ts:3 comment: // bump a so the cache sees it -> delete it.");
	expect(note).not.toContain("predates");
});

test("a clean edit, a non-edit tool and a failed edit leave the result unchanged", async () => {
	const s = session({ "src/a.ts": "export const a = 1;\n" });
	expect(await s.edit("src/a.ts", "export const a = 2;\n")).toBeUndefined();
	expect(await s.handlers.get("tool_result")?.({ toolName: "read", input: { path: "src/a.ts" }, content: [], isError: false }, { cwd: s.root })).toBeUndefined();
	await s.handlers.get("tool_call")?.({ toolName: "edit", input: { path: "src/b.ts" } }, { cwd: s.root });
	s.put("src/b.ts", "// half written\n");
	expect(await s.handlers.get("tool_result")?.({ toolName: "edit", input: { path: "src/b.ts" }, content: [], isError: true }, { cwd: s.root })).toBeUndefined();
});

test("a file the write tool creates counts every line as added, and the project's .slop.json applies", async () => {
	const s = session({ ".slop.json": JSON.stringify({ rules: [{ id: "no-set-timeout", pattern: "\\bsetTimeout\\(", fix: "subscribe to the event instead of waiting" }] }) });
	const note = noteOf(await s.edit("src/new.ts", "export function later(run: () => void): void {\n\tsetTimeout(run, 300);\n}\n", "write"));
	expect(note).toContain("src/new.ts:2 no-set-timeout: setTimeout(run, 300); -> subscribe to the event instead of waiting");
	s.put(".slop.json", "{ broken");
	expect(noteOf(await s.edit("src/new.ts", "export const x = 1;\n"))).toStartWith("omo-mods slop gate: .slop.json cannot be used: .slop.json:");
});

test("the end of a run asks once per set of open findings, skips aborted runs and stops once they are fixed", async () => {
	const s = session({ "src/a.ts": "export const a = 1;\n" });
	await s.edit("src/a.ts", "export const a = 1;\n// TODO real value\n");
	s.end({ aborted: true });
	s.end({ willRetry: true });
	expect(s.sent).toEqual([]);
	s.end();
	expect(s.sent).toHaveLength(1);
	expect(s.sent[0]?.content).toContain("src/a.ts:2 placeholder: // TODO real value");
	expect(s.sent[0]?.options).toEqual({ triggerTurn: true, deliverAs: "followUp" });
	s.end();
	expect(s.sent).toHaveLength(1);
	await s.edit("src/a.ts", "export const a = 1;\n// TODO real value\n// TODO and another\n");
	s.end();
	expect(s.sent).toHaveLength(2);
	await s.edit("src/a.ts", "export const a = 2;\n");
	s.end();
	expect(s.sent).toHaveLength(2);
});

test("later edits keep the session's first baseline, so an earlier added comment still counts", async () => {
	const s = session({ "src/a.ts": "export const a = 1;\n" });
	await s.edit("src/a.ts", "export const a = 1;\n// cache key for a\n");
	expect(await s.edit("src/a.ts", "export const a = 2;\n// cache key for a\n")).toBeDefined();
	s.end();
	expect(s.sent[0]?.content).toContain("src/a.ts:2 comment: // cache key for a");
});

test("a kept line with slop-ok and a reason passes, and a new session forgets the old baselines", async () => {
	const s = session({ "src/a.ts": "export const a = 1;\n" });
	expect(await s.edit("src/a.ts", "export const a = 1;\n// Safari fires blur twice slop-ok: WebKit bug 1234 needs the guard\n")).toBeUndefined();
	await s.edit("src/a.ts", "export const a = 1;\n// stray note\n");
	s.start();
	s.end();
	expect(s.sent).toEqual([]);
});

test("advisory-only writes keep the tool result and never start a follow-up turn", async () => {
	const s = session();
	const result = await s.edit("src/a.ts", "for (;;) { try { return await load(id); } catch { continue; } }\n", "write");
	expect(result?.content[0]?.text).toBe("Edited.");
	expect(noteOf(result)).toContain("advisory (nonblocking) src/a.ts:1 unbounded-retry:");
	s.end();
	s.end();
	expect(s.sent).toEqual([]);
});

test("changing only advice cannot change the open gate set, even with a matching custom rule id", async () => {
	const s = session({ ".slop.json": JSON.stringify({ rules: [{ id: "silent-fallback", pattern: "forbidden", fix: "use the supported API" }] }) });
	const blocker = "forbidden();\n";
	const note = noteOf(await s.edit("a.ts", `${blocker}try { return await load(id); } catch { return null; }\n`));
	expect(note).toContain("slop gate: 1 line");
	expect(note).toContain("advisory (nonblocking) a.ts:2 silent-fallback:");
	s.end();
	expect(s.sent[0]?.content).toContain("a.ts:1 silent-fallback: forbidden();");
	expect(s.sent[0]?.content).not.toContain("a.ts:2");
	await s.edit("a.ts", `${blocker}return retry(() => retry(run));\n`);
	s.end();
	expect(s.sent).toHaveLength(1);
});
