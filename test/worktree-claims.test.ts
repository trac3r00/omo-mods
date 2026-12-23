import { afterEach, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI } from "@code-yeongyu/senpi";
import type { Hub } from "../src/hub/hub.ts";
import { extensionDataDir } from "../src/shared/paths.ts";
import { checkoutOf, ClaimBoard, currentSpace } from "../src/modules/worktrees/claims.ts";
import worktreesModule from "../src/modules/worktrees/index.ts";

type Handler = (event: Record<string, unknown>, ctx: Record<string, unknown>) => unknown;
const roots: string[] = [];
afterEach(() => {
	for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function repository() {
	const base = realpathSync(mkdtempSync(join(tmpdir(), "claims-")));
	roots.push(base);
	const main = join(base, "app"), linked = join(base, "app-worktrees", "login"), agentDir = join(base, "agent");
	mkdirSync(main);
	const git = (...args: string[]) => expect(spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: main }).status).toBe(0);
	git("init", "-q", "-b", "main");
	writeFileSync(join(main, "a.ts"), "1\n");
	writeFileSync(join(main, "b.ts"), "1\n");
	git("add", "-A");
	git("commit", "-qm", "base");
	git("worktree", "add", "-q", "-b", "login", linked);
	return { main, linked, agentDir };
}

/** This process plays one session; the others are claims of other pids on the same board. */
async function session(cwd: string, agentDir: string, live = [process.pid]) {
	const handlers = new Map<string, Handler>();
	const notices: string[] = [];
	worktreesModule({ on: (name: string, handler: Handler) => void handlers.set(name, handler), registerCommand: () => undefined } as unknown as ExtensionAPI, {} as Hub, async () => '{"result":{"panes":[]}}');
	const ctx = { cwd, agentDir, hasUI: true, ui: { notify: (text: string) => void notices.push(text) }, sessionManager: { getSessionId: () => "mine", getSessionName: () => "checkout" } };
	const emit = (name: string, event: Record<string, unknown> = {}) => handlers.get(name)?.(event, ctx);
	await emit("session_start");
	/** What the agent is told by one edit: the refusal, or the note under the result. */
	const edit = async (path: string, extra: Record<string, unknown> = {}) => {
		const held = await emit("tool_call", { toolName: "edit", input: { path } }) as { block?: boolean; reason?: string } | undefined;
		if (held?.block) return `held: ${held.reason}`;
		const result = await emit("tool_result", { toolName: "edit", input: { path }, content: [], isError: false, ...extra }) as { content: { text: string }[] } | undefined;
		return result?.content.at(-1)?.text.trim() ?? "";
	};
	return { emit, edit, notices, board: new ClaimBoard(extensionDataDir(agentDir), (pid) => live.includes(pid)) };
}

test("a session knows its space by the name Herdr.app shows, or by the id terminal herdr passes", async () => {
	const herdr = async (args: string[]) => {
		expect(args).toEqual(["pane", "list"]);
		return JSON.stringify({ result: { panes: [{ pane_id: "t1", title: "login page / 1" }, { pane_id: "t2", title: "checkout / 2" }] } });
	};
	expect(await currentSpace(herdr, { HC_TERMINAL_ID: "t2" })).toBe("checkout / 2");
	expect(await currentSpace(herdr, { HC_TERMINAL_ID: "t9" })).toBeUndefined();
	const unused = async () => { throw new Error("terminal herdr needs no call"); };
	expect(await currentSpace(unused, { HERDR_ENV: "1", HERDR_PANE_ID: "p1", HERDR_WORKSPACE_ID: "space-1" })).toBe("space-1");
	expect(await currentSpace(unused, {})).toBeUndefined();
});

const other = { pid: process.ppid, sessionId: "theirs", ui: true, name: "login page", space: "space-2" };

test("the same file in the same checkout is held once before it is overwritten, with who and what to do", async () => {
	const { main, agentDir } = repository();
	const s = await session(main, agentDir);
	const checkout = await checkoutOf(join(main, "a.ts"));
	s.board.claim(other, join(main, "a.ts"), checkout!, Date.now());
	expect(await s.edit("b.ts")).toBe("");
	const note = await s.edit("a.ts");
	expect(note).toStartWith("held: ");
	expect(note).toContain('space space-2 "login page" edited a.ts in this same checkout 1 min ago');
	expect(note).toContain("/parallel <task>");
	expect(await s.edit("a.ts")).toBe("");
});

test("of two edits at the same moment at least one is held, a held edit is not blamed later, and a deletion counts", async () => {
	const { main, agentDir } = repository();
	const s = await session(main, agentDir);
	const checkout = (await checkoutOf(join(main, "a.ts")))!;
	s.board.announce(other, join(main, "a.ts"), checkout, Date.now());
	const patch = { toolName: "apply_patch", input: { input: "*** Begin Patch\n*** Delete File: a.ts\n*** End Patch" } };
	expect(await s.emit("tool_call", patch)).toMatchObject({ block: true });
	expect(s.board.overlaps(other, join(main, "a.ts"), checkout, Date.now())).toEqual([]);
	expect(await s.emit("tool_call", patch)).toBeUndefined();
	expect(s.board.overlaps(other, join(main, "a.ts"), checkout, Date.now())).toHaveLength(1);
	await s.emit("tool_result", { ...patch, content: [], isError: true });
	expect(s.board.overlaps(other, join(main, "a.ts"), checkout, Date.now())).toEqual([]);
	s.board.withdraw(other, join(main, "a.ts"), checkout);
	s.board.announce(other, join(main, "b.ts"), checkout, Date.now() - 2 * 60_000);
	expect(await s.edit("b.ts")).toBe("");
	s.board.claim(other, join(main, "new.ts"), checkout, Date.now() - 5 * 60 * 60_000);
	s.board.announce(other, join(main, "new.ts"), checkout, Date.now());
	expect(await s.edit("new.ts")).toStartWith("held: ");
});

test("two sessions in one process see each other, a subagent and its own session do not collide", async () => {
	const { main, agentDir } = repository();
	const s = await session(main, agentDir);
	const checkout = (await checkoutOf(join(main, "a.ts")))!;
	s.board.claim({ ...other, pid: process.pid, ui: false }, join(main, "b.ts"), checkout, Date.now());
	expect(await s.edit("b.ts")).toBe("");
	s.board.claim({ ...other, pid: process.pid }, join(main, "a.ts"), checkout, Date.now());
	expect(await s.edit("a.ts")).toStartWith("held: ");
});

test("a checkout whose core.bare is true is watched like any other", async () => {
	const { main, linked, agentDir } = repository();
	expect(spawnSync("git", ["config", "core.bare", "true"], { cwd: main }).status).toBe(0);
	const s = await session(main, agentDir);
	const [own, theirs] = [await checkoutOf(join(main, "a.ts")), await checkoutOf(join(linked, "a.ts"))];
	expect(own).toMatchObject({ root: main, repository: theirs!.repository });
	s.board.claim(other, join(main, "a.ts"), own!, Date.now());
	expect(await s.edit("a.ts")).toStartWith("held: ");
});

test("the same file on another worktree's branch is a merge warning, and another repository is nothing", async () => {
	const { main, linked, agentDir } = repository();
	const elsewhere = repository();
	const s = await session(main, agentDir);
	s.board.claim(other, join(linked, "a.ts"), (await checkoutOf(join(linked, "a.ts")))!, Date.now());
	s.board.claim(other, join(elsewhere.main, "b.ts"), (await checkoutOf(join(elsewhere.main, "b.ts")))!, Date.now());
	const note = await s.edit("a.ts");
	expect(note).toStartWith("omo-mods spaces: ");
	expect(note).toContain("also edited a.ts on branch login");
	expect(await s.edit("b.ts")).toBe("");
});

test("an ended process and an old edit leave no warning", async () => {
	const { main, agentDir } = repository();
	const s = await session(main, agentDir);
	const checkout = (await checkoutOf(join(main, "a.ts")))!;
	const file = join(main, "a.ts");
	s.board.claim({ ...other, pid: 2 ** 22 + 1 }, file, checkout, Date.now());
	expect(await s.edit("a.ts")).toBe("");
	s.board.claim(other, file, checkout, Date.now() - 5 * 60 * 60_000);
	expect(await s.edit("a.ts")).toBe("");
	s.board.claim(other, file, checkout, Date.now());
	expect(await s.edit("a.ts")).toContain("in this same checkout");
});

test("a session that opens where another one works is told, in its own worktree it is not, and closing removes the claim", async () => {
	const { main, linked, agentDir } = repository();
	const board = new ClaimBoard(extensionDataDir(agentDir), () => true);
	board.open({ ...other, home: await checkoutOf(join(main, "x")) });
	expect((await session(linked, agentDir)).notices).toEqual([]);
	const s = await session(main, agentDir);
	expect(s.notices).toEqual([expect.stringContaining('space space-2 "login page" already works in this checkout')]);
	await s.edit("new/folder/c.ts");
	const mine = join(extensionDataDir(agentDir), "worktrees", "claims", `${process.pid}-mine.json`);
	expect(existsSync(mine)).toBe(true);
	await s.emit("session_shutdown");
	expect(existsSync(mine)).toBe(false);
});
